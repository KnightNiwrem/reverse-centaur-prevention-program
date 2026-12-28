/** The saved data on the page, and the rules for replacing it. Draws nothing itself. */
import type {
  CapturedIdea,
  CoachMessageResult,
  CoachTurn,
  DashboardState,
  ProfileUpdateInput,
  SleepCheckInResponse,
  SleepReport,
  UserProfile,
} from '../domain/types.ts';
import { ApiError, api } from './api.ts';
import { clockTimeIn, isAcuteCrisis, isDistressed, resolveNightMode } from './display-rules.ts';
import type { DisplayPreferences, ViewModel } from './view.ts';

export interface StableData {
  dashboard: DashboardState;
  reports: SleepReport[];
}

/** The parts of the view model that follow from the data, wherever the user is looking. */
type DataModel = Omit<ViewModel, 'quietClosure' | 'destination' | 'sidebarExpanded'> & {
  /** The stable has said goodnight and it is still night. */
  closedForTonight: boolean;
};

interface StoreEvents {
  /** The store itself changed what should be on screen. */
  changed(): void;
  /** A different profile, or a new revision of it, is now on screen. */
  profileReplaced(): void;
  /** A save or background request failed; `null` clears the message. */
  report(problem: string | null): void;
}

/** Keeps server-owned fields such as `id` and `onboarded` out of profile updates. */
function profileInput(profile: UserProfile, preferences: DisplayPreferences): ProfileUpdateInput {
  return {
    displayName: profile.displayName,
    timezone: profile.timezone,
    goalMinutes: profile.goalMinutes,
    bedtimeStart: profile.bedtimeStart,
    bedtimeEnd: profile.bedtimeEnd,
    routineNotes: profile.routineNotes,
    commonTriggers: profile.commonTriggers,
    playfulMode: profile.playfulMode,
    ...preferences,
  };
}

/** Replaces or adds one night, newest first like the server's list. */
function withReport(reports: SleepReport[], saved: SleepReport): SleepReport[] {
  return [saved, ...reports.filter((report) => report.localDate !== saved.localDate)].sort((a, b) =>
    b.localDate.localeCompare(a.localDate),
  );
}

/**
 * The `record…` methods take in what a request returned without redrawing, so that the caller can
 * redraw once everything about the event is in place. Those that return `false` were given a result
 * for a profile the page has since left, and ignored it.
 */
export function createStableStore(initialData: StableData, events: StoreEvents) {
  let { dashboard, reports } = initialData;
  /** The user's theme and sweater choices while they are ahead of the saved profile. */
  let chosenPreferences: DisplayPreferences | null = null;
  let updatedEarlierDate: string | null = null;
  /** Set once an idea is parked, the coach says goodnight or a lullaby starts after dark. */
  let closedTonight = false;
  let latestRefresh = 0;
  let sessionGeneration = 0;
  let preferenceSaves = Promise.resolve();

  /** Keeps writes bound to what is on screen, whatever was fetched and then set aside. */
  function bind(): void {
    api.setProfileContext(dashboard.profile.id, dashboard.profileRevision);
  }

  function preferences(): DisplayPreferences {
    const { nightModeOverride, festiveSweater } = chosenPreferences ?? dashboard.profile;
    return { nightModeOverride, festiveSweater };
  }

  function isNight(): boolean {
    const { profile } = dashboard;
    return resolveNightMode(
      preferences().nightModeOverride,
      clockTimeIn(profile.timezone, new Date()),
      profile.bedtimeStart,
      profile.bedtimeEnd,
    );
  }

  function describe(): DataModel {
    const { latestFeedback, avatar, recentReports, coachHistory } = dashboard;
    const nightMode = isNight();
    const acuteCrisis = isAcuteCrisis(coachHistory);
    return {
      dashboard,
      reports,
      preferences: preferences(),
      nightMode,
      acuteCrisis,
      distressed: acuteCrisis || isDistressed(recentReports[0], latestFeedback),
      closedForTonight: closedTonight && nightMode,
      nightFeedback: latestFeedback && {
        feedback: latestFeedback,
        localDate: avatar.lastReportDate,
      },
      updatedEarlierDate,
    };
  }

  function forgetSession(): void {
    sessionGeneration += 1;
    chosenPreferences = null;
    updatedEarlierDate = null;
    closedTonight = false;
  }

  /** Puts fetched data on the page. */
  function adopt(data: StableData): void {
    // A new revision means the same profile was reseeded or erased.
    const profileChanged =
      data.dashboard.profile.id !== dashboard.profile.id ||
      data.dashboard.profileRevision !== dashboard.profileRevision;
    if (data.dashboard.todayLocalDate !== dashboard.todayLocalDate) {
      updatedEarlierDate = null;
      closedTonight = false;
    }
    ({ dashboard, reports } = data);
    bind();
    if (profileChanged) {
      forgetSession();
      events.profileReplaced();
    }
    events.changed();
  }

  async function refresh(): Promise<void> {
    latestRefresh += 1;
    const thisRefresh = latestRefresh;
    const fetched = await api.loadConsistentSnapshot();
    // A slower, older response must not overwrite a newer one.
    if (thisRefresh === latestRefresh) {
      adopt(fetched);
    } else {
      bind();
    }
  }

  function isOnScreen(profileId: string): boolean {
    return profileId === dashboard.profile.id;
  }

  /** Shows a new idea before the server's list has been fetched again. */
  function recordIdea(idea: CapturedIdea): boolean {
    if (!isOnScreen(idea.profileId)) {
      return false;
    }
    dashboard = {
      ...dashboard,
      ideas: [idea, ...dashboard.ideas.filter((known) => known.id !== idea.id)],
    };
    return true;
  }

  return {
    get dashboard(): DashboardState {
      return dashboard;
    },
    preferences,
    isNight,
    describe,
    bind,
    refresh,

    refreshInBackground(): void {
      refresh().catch((error: unknown) => {
        if (!(error instanceof ApiError)) {
          throw error;
        }
        events.report(error.message);
      });
    },

    /** Replaces the data with what the server says is left, such as after leaving the demo. */
    replace(replacement: DashboardState): void {
      latestRefresh += 1;
      adopt({ dashboard: replacement, reports: replacement.recentReports });
    },

    /**
     * Shows a demo beat. Each is its own scene, so it replaces the profile even when the id and
     * revision are unchanged, and `changed` is left to the caller.
     */
    showDemoBeat(scene: DashboardState): void {
      latestRefresh += 1;
      dashboard = scene;
      reports = scene.recentReports;
      bind();
      forgetSession();
      events.profileReplaced();
    },

    /** Fills in the nights older than those a dashboard carries. */
    async loadFullHistory(): Promise<void> {
      const thisRefresh = latestRefresh;
      const { id } = dashboard.profile;
      const revision = dashboard.profileRevision;
      const fetched = await api.getSleepReports();
      if (
        thisRefresh === latestRefresh &&
        fetched.profileId === id &&
        fetched.profileRevision === revision &&
        dashboard.profile.id === id &&
        dashboard.profileRevision === revision
      ) {
        reports = fetched.reports;
        events.changed();
      }
    },

    changePreferences(change: Partial<DisplayPreferences>): void {
      chosenPreferences = { ...preferences(), ...change };
      events.changed();
      // Before onboarding the choice stays on this page and is saved with the settings form.
      if (!dashboard.profile.onboarded) {
        return;
      }
      const profileId = dashboard.profile.id;
      const profileRevision = dashboard.profileRevision;
      const generation = sessionGeneration;
      const isSameSession = () =>
        generation === sessionGeneration &&
        dashboard.profile.id === profileId &&
        dashboard.profileRevision === profileRevision;
      preferenceSaves = preferenceSaves.then(async () => {
        // The demo may have been entered, left, or reset since this choice was made.
        if (!isSameSession()) {
          return;
        }
        try {
          const sent = preferences();
          const { profile } = await api.saveProfile(profileInput(dashboard.profile, sent));
          if (!isSameSession()) {
            return;
          }
          dashboard = { ...dashboard, profile };
          const latest = preferences();
          if (
            latest.nightModeOverride === sent.nightModeOverride &&
            latest.festiveSweater === sent.festiveSweater
          ) {
            chosenPreferences = null;
          }
          events.report(null);
        } catch (error) {
          if (!(error instanceof ApiError)) {
            throw error;
          }
          if (!isSameSession()) {
            return;
          }
          chosenPreferences = null;
          events.changed();
          events.report(`Couldn’t save your preference. ${error.message}`);
        }
      });
    },

    closeTonight(): void {
      closedTonight = isNight();
    },

    /** Daylight ends the quiet, so that switching back to night does not resume it. */
    reopenInDaylight(): void {
      if (!isNight()) {
        closedTonight = false;
      }
    },

    recordCheckIn({ report, editedEarlierNight, unchanged }: SleepCheckInResponse): boolean {
      if (!isOnScreen(report.profileId)) {
        return false;
      }
      reports = withReport(reports, report);
      updatedEarlierDate = editedEarlierNight && !unchanged ? report.localDate : null;
      return true;
    },

    forgetEarlierNightNotice(): void {
      updatedEarlierDate = null;
    },

    /** A saved form carries the theme and sweater choices with it. */
    recordProfile(profile: UserProfile): boolean {
      if (!isOnScreen(profile.id)) {
        return false;
      }
      latestRefresh += 1;
      chosenPreferences = null;
      dashboard = { ...dashboard, profile };
      return true;
    },

    recordIdea,

    recordCoachReply(result: CoachMessageResult): boolean {
      // A reply for the other profile must not appear after entering or leaving the demo.
      if (!isOnScreen(result.profileId) || result.profileRevision !== dashboard.profileRevision) {
        return false;
      }
      dashboard = { ...dashboard, coachHistory: result.history };
      if (result.capturedIdea) {
        recordIdea(result.capturedIdea);
      }
      return true;
    },

    recordCoachHistory(coachHistory: CoachTurn[]): void {
      dashboard = { ...dashboard, coachHistory };
    },
  };
}

export type StableStore = ReturnType<typeof createStableStore>;
