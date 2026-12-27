import type {
  DashboardState,
  ProfileUpdateInput,
  SleepReport,
  UserProfile,
} from '../domain/types.ts';
import { ApiError, api } from './api.ts';
import { calendarDateIn, clockTimeIn, isDistressed, resolveNightMode } from './display-rules.ts';
import { button, el, statusLine } from './dom.ts';
import type { DisplayPreferences, NightFeedback, View, ViewModel } from './view.ts';
import { createAvatarHero } from './views/avatar-hero.ts';
import { createCheckInView } from './views/check-in.ts';
import { createCompanion } from './views/companion.ts';
import { createIdeaInbox } from './views/idea-inbox.ts';
import { createMemoryPrivacyView } from './views/memory-privacy.ts';
import { createSettingsView } from './views/onboarding.ts';
import { createSleepHistory } from './views/sleep-history.ts';
import { createTopBar } from './views/top-bar.ts';

const CLOCK_CHECK_INTERVAL_MS = 60_000;
const WIDE_LAYOUT_QUERY = '(min-width: 960px)';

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

interface StableData {
  dashboard: DashboardState;
  reports: SleepReport[];
}

async function loadStableData(): Promise<StableData> {
  const [dashboard, { reports }] = await Promise.all([api.getDashboard(), api.getSleepReports()]);
  return { dashboard, reports };
}

function startApp(root: HTMLElement, initialData: StableData): void {
  let { dashboard, reports } = initialData;
  /** The user's theme and sweater choices while they are ahead of the saved profile. */
  let chosenPreferences: DisplayPreferences | null = null;
  let savedFeedback: NightFeedback | null = null;
  let latestRefresh = 0;
  let preferenceSaves = Promise.resolve();
  const pageStatus = statusLine();

  function currentPreferences(): DisplayPreferences {
    const { nightModeOverride, festiveSweater } = chosenPreferences ?? dashboard.profile;
    return { nightModeOverride, festiveSweater };
  }

  function viewModel(): ViewModel {
    const { profile, latestFeedback, avatar, recentReports } = dashboard;
    const preferences = currentPreferences();
    const nightFeedback =
      savedFeedback ??
      (latestFeedback && { feedback: latestFeedback, localDate: avatar.lastReportDate });
    return {
      dashboard,
      reports,
      preferences,
      nightFeedback,
      nightMode: resolveNightMode(
        preferences.nightModeOverride,
        clockTimeIn(profile.timezone, new Date()),
        profile.bedtimeStart,
        profile.bedtimeEnd,
      ),
      distressed: isDistressed(recentReports[0], nightFeedback?.feedback ?? null),
    };
  }

  async function refresh(): Promise<void> {
    latestRefresh += 1;
    const thisRefresh = latestRefresh;
    const fetched = await loadStableData();
    // A slower, older response must not overwrite a newer one.
    if (thisRefresh === latestRefresh) {
      if (fetched.dashboard.todayLocalDate !== dashboard.todayLocalDate) {
        savedFeedback = null;
      }
      ({ dashboard, reports } = fetched);
      render();
    }
  }

  function refreshInBackground(): void {
    refresh().catch((error: unknown) => {
      if (!(error instanceof ApiError)) {
        throw error;
      }
      pageStatus.show(error.message, 'error');
    });
  }

  function changePreferences(change: Partial<DisplayPreferences>): void {
    chosenPreferences = { ...currentPreferences(), ...change };
    render();
    // Before onboarding the choice stays on this page and is saved with the settings form.
    if (!dashboard.profile.onboarded) {
      return;
    }
    preferenceSaves = preferenceSaves.then(async () => {
      try {
        const sent = currentPreferences();
        const { profile } = await api.saveProfile(profileInput(dashboard.profile, sent));
        // A refresh requested before this save would bring back the old choice.
        latestRefresh += 1;
        dashboard = { ...dashboard, profile };
        const latest = currentPreferences();
        if (
          latest.nightModeOverride === sent.nightModeOverride &&
          latest.festiveSweater === sent.festiveSweater
        ) {
          chosenPreferences = null;
        }
        pageStatus.clear();
      } catch (error) {
        if (!(error instanceof ApiError)) {
          throw error;
        }
        chosenPreferences = null;
        render();
        pageStatus.show(`Could not save that choice. ${error.message}`, 'error');
      }
    });
  }

  const hero = createAvatarHero({ editReport: (report) => checkIn.edit(report) });
  const checkIn = createCheckInView({
    async onSaved(feedback, localDate) {
      savedFeedback = { feedback, localDate };
      await refresh();
      hero.reveal();
    },
  });
  const history = createSleepHistory({
    editReport: (report) => checkIn.edit(report),
    async onDeleted() {
      savedFeedback = null;
      await refresh();
    },
  });
  const settings = createSettingsView({
    currentPreferences,
    async onSaved() {
      chosenPreferences = null;
      // The stablekeeper's tone may have changed with the settings.
      savedFeedback = null;
      await refresh();
      hero.reveal();
    },
  });
  const memoryPrivacy = createMemoryPrivacyView({
    onChanged: refresh,
    async onReset() {
      // Start from a blank page so no erased text lingers in any form or result.
      window.location.reload();
    },
  });
  const ideaInbox = createIdeaInbox({ onChanged: refresh });
  const companion = createCompanion();
  const topBar = createTopBar({
    changePreferences,
    openSettings: () => settings.open(),
    openPrivacy: () => memoryPrivacy.open(),
  });
  const views: View[] = [
    topBar,
    settings,
    hero,
    checkIn,
    ideaInbox,
    companion,
    history,
    memoryPrivacy,
  ];
  const demoBanner = el('p', { class: 'demo-banner', hidden: true });
  const primaryColumn = el('div', { class: 'column' }, hero.element);
  const secondaryColumn = el(
    'div',
    { class: 'column' },
    checkIn.element,
    ideaInbox.element,
    companion.element,
  );
  // History sits under the avatar when there are two columns, and last when there is one,
  // so reading and focus order always match what is on screen.
  const wideLayout = window.matchMedia(WIDE_LAYOUT_QUERY);
  const placeHistory = () =>
    (wideLayout.matches ? primaryColumn : secondaryColumn).append(history.element);
  wideLayout.addEventListener('change', placeHistory);
  placeHistory();

  root.replaceChildren(
    topBar.element,
    demoBanner,
    pageStatus.element,
    el(
      'main',
      {},
      settings.element,
      el('div', { class: 'layout' }, primaryColumn, secondaryColumn),
    ),
    memoryPrivacy.element,
  );

  function render(): void {
    const model = viewModel();
    const page = document.documentElement;
    page.dataset.theme = model.nightMode ? 'night' : 'day';
    page.dataset.sweater = model.preferences.festiveSweater && !model.distressed ? 'on' : 'off';
    demoBanner.hidden = !model.dashboard.demoActive;
    demoBanner.textContent = ['Simulated Demo Data', model.dashboard.demoScenarioLabel]
      .filter(Boolean)
      .join(' · ');
    for (const view of views) {
      view.render(model);
    }
  }

  // A page left open moves into night mode, and on to the next day, by itself.
  const currentDate = () => calendarDateIn(dashboard.profile.timezone, new Date());
  let observedDate = currentDate();
  setInterval(() => {
    const theme = viewModel().nightMode ? 'night' : 'day';
    if (theme !== document.documentElement.dataset.theme) {
      render();
    }
    // Compare with what this browser saw last, so a skewed clock cannot cause endless reloads.
    if (currentDate() !== observedDate) {
      observedDate = currentDate();
      refreshInBackground();
    }
  }, CLOCK_CHECK_INTERVAL_MS);
  // Coming back in the morning should show the new day.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      refreshInBackground();
    }
  });

  render();
}

async function boot(root: HTMLElement): Promise<void> {
  root.replaceChildren(el('p', { class: 'loading' }, 'Opening the stable…'));
  try {
    startApp(root, await loadStableData());
  } catch (error) {
    if (!(error instanceof ApiError)) {
      throw error;
    }
    root.replaceChildren(
      el(
        'main',
        { class: 'card boot-error', role: 'alert' },
        el('h1', {}, 'The stable door is stuck'),
        el('p', {}, error.message),
        button('Try again', () => void boot(root)),
      ),
    );
  }
}

const appRoot = document.getElementById('app');
if (!appRoot) {
  throw new Error('index.html must contain an element with id "app".');
}
void boot(appRoot);
