import type {
  CoachMessageResult,
  DashboardState,
  DemoStepResponse,
  ProfileUpdateInput,
  SleepCheckInResponse,
  SleepReport,
  UserProfile,
} from '../domain/types.ts';
import { ApiError, api, type ResetResult } from './api.ts';
import {
  calendarDateIn,
  clockTimeIn,
  isAcuteCrisis,
  isDistressed,
  resolveNightMode,
} from './display-rules.ts';
import { button, el, runOnce, scrollToElement, statusLine } from './dom.ts';
import type { DisplayPreferences, View, ViewModel } from './view.ts';
import { createAvatarHero } from './views/avatar-hero.ts';
import { createCheckInView } from './views/check-in.ts';
import { createCoachView } from './views/coach.ts';
import { createCompanion } from './views/companion.ts';
import { createDemoBar } from './views/demo-bar.ts';
import { createIdeaInbox } from './views/idea-inbox.ts';
import { createLullabyCard } from './views/lullaby-card.ts';
import { createLullabyOverlay } from './views/lullaby-overlay.ts';
import { createMemoryPrivacyView } from './views/memory-privacy.ts';
import { createSettingsView } from './views/onboarding.ts';
import { createSleepHistory } from './views/sleep-history.ts';
import { createTopBar } from './views/top-bar.ts';

const CLOCK_CHECK_INTERVAL_MS = 60_000;
const WIDE_LAYOUT_QUERY = '(min-width: 960px)';
/** Matches the phone breakpoint in `styles.css`. */
const COMPACT_LAYOUT_QUERY = '(max-width: 639px)';
/** Skip-link target, also named in `index.html`. */
const MAIN_CONTENT_ID = 'main-content';
/** Space kept between the sticky stale-page banner and whatever is scrolled to. */
const BANNER_CLEARANCE_PX = 16;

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

function loadStableData(): Promise<StableData> {
  return api.loadConsistentSnapshot();
}

/** Replaces or adds one night, newest first like the server's list. */
function withReport(reports: SleepReport[], saved: SleepReport): SleepReport[] {
  return [saved, ...reports.filter((report) => report.localDate !== saved.localDate)].sort((a, b) =>
    b.localDate.localeCompare(a.localDate),
  );
}

function startApp(root: HTMLElement, initialData: StableData): void {
  let { dashboard, reports } = initialData;
  /** The user's theme and sweater choices while they are ahead of the saved profile. */
  let chosenPreferences: DisplayPreferences | null = null;
  let updatedEarlierDate: string | null = null;
  /** Set once an idea is parked, the coach says goodnight or a lullaby starts after dark. */
  let closedTonight = false;
  let latestRefresh = 0;
  let preferenceSaves = Promise.resolve();
  const pageStatus = statusLine();
  const staleStatus = statusLine();
  const staleBanner = el(
    'div',
    { class: 'stale-banner', role: 'alert', hidden: true },
    el('p', {}, 'This page is out of date. Refresh to continue.'),
    button('Refresh view', (trigger) => void runOnce(trigger, staleStatus, refresh), {
      class: 'button button-primary stale-refresh',
    }),
    staleStatus.element,
  );

  /** Keeps writes bound to what is on screen, whatever was fetched and then set aside. */
  function bindDisplayedProfile(): void {
    api.setProfileContext(dashboard.profile.id, dashboard.profileRevision);
  }

  function showStaleProfile(): void {
    // A modal dialog would hide the banner.
    cards.memoryPrivacy.element.close();
    staleBanner.hidden = false;
  }

  function currentPreferences(): DisplayPreferences {
    const { nightModeOverride, festiveSweater } = chosenPreferences ?? dashboard.profile;
    return { nightModeOverride, festiveSweater };
  }

  function viewModel(): ViewModel {
    const { profile, latestFeedback, avatar, recentReports } = dashboard;
    const preferences = currentPreferences();
    const nightMode = resolveNightMode(
      preferences.nightModeOverride,
      clockTimeIn(profile.timezone, new Date()),
      profile.bedtimeStart,
      profile.bedtimeEnd,
    );
    return {
      dashboard,
      reports,
      preferences,
      nightMode,
      compactLayout: compactLayout.matches,
      distressed:
        isDistressed(recentReports[0], latestFeedback) || isAcuteCrisis(dashboard.coachHistory),
      quietClosure: lullaby.active || (closedTonight && nightMode),
      nightFeedback: latestFeedback && {
        feedback: latestFeedback,
        localDate: avatar.lastReportDate,
      },
      updatedEarlierDate,
    };
  }

  function closeTonight(): void {
    closedTonight = viewModel().nightMode;
    render();
  }

  /** Puts fetched data on the page, starting the cards afresh when the profile has changed. */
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
    bindDisplayedProfile();
    if (profileChanged) {
      startAfresh();
    }
    render();
  }

  /** Drops everything on screen that belongs to the previous profile or demo beat. */
  function startAfresh(): void {
    lullaby.close();
    chosenPreferences = null;
    updatedEarlierDate = null;
    closedTonight = false;
    pageStatus.clear();
    staleStatus.clear();
    staleBanner.hidden = true;
    cards = createCards();
    mountCards();
  }

  async function refresh(): Promise<void> {
    latestRefresh += 1;
    const thisRefresh = latestRefresh;
    const fetched = await loadStableData();
    // A slower, older response must not overwrite a newer one.
    if (thisRefresh === latestRefresh) {
      adopt(fetched);
    } else {
      bindDisplayedProfile();
    }
  }

  /** Fills in the nights older than those a dashboard carries. */
  async function loadFullHistory(): Promise<void> {
    const thisRefresh = latestRefresh;
    const expectedProfileId = dashboard.profile.id;
    const expectedRevision = dashboard.profileRevision;
    const fetched = await api.getSleepReports();
    if (
      thisRefresh === latestRefresh &&
      fetched.profileId === expectedProfileId &&
      fetched.profileRevision === expectedRevision &&
      dashboard.profile.id === expectedProfileId &&
      dashboard.profileRevision === expectedRevision
    ) {
      reports = fetched.reports;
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
    const profileId = dashboard.profile.id;
    preferenceSaves = preferenceSaves.then(async () => {
      // The demo may have been entered or left since this choice was made.
      if (dashboard.profile.id !== profileId) {
        return;
      }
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

  async function onCheckInSaved(response: SleepCheckInResponse): Promise<void> {
    const { report, editedEarlierNight, unchanged } = response;
    // The demo may have been entered or left while this save was in flight.
    if (report.profileId !== dashboard.profile.id) {
      return;
    }
    reports = withReport(reports, report);
    updatedEarlierDate = editedEarlierNight && !unchanged ? report.localDate : null;
    // Show the saved night at once, so the form keeps it even if the refresh fails.
    render();
    await refresh();
    cards.hero.reveal();
  }

  async function onCoachReply(result: CoachMessageResult): Promise<void> {
    // A reply for the other profile must not appear after entering or leaving the demo.
    if (
      result.profileId !== dashboard.profile.id ||
      result.profileRevision !== dashboard.profileRevision
    ) {
      return;
    }
    dashboard = { ...dashboard, coachHistory: result.history };
    // Someone who needs urgent help is never sent to bed.
    const closes =
      result.suggestedAction !== 'urgent_support' &&
      (result.capturedIdea !== null ||
        result.suggestedAction === 'goodnight' ||
        result.suggestedAction === 'park_idea');
    if (closes) {
      closeTonight();
    } else {
      render();
    }
    if (result.research) {
      cards.companion.showResearch(result.research);
    }
    if (result.bedtimeContent) {
      cards.companion.showReading(result.bedtimeContent);
    }
    // A parked idea has to appear in the Morning Inbox.
    await refresh();
  }

  async function onDemoStep(response: DemoStepResponse): Promise<void> {
    latestRefresh += 1;
    const { beat, coachResult, researchResult, bedtimeResult } = response;
    // Shown at once: writes are already bound to this beat.
    dashboard = response.dashboard;
    reports = dashboard.recentReports;
    bindDisplayedProfile();
    // Each beat is its own scene: nothing from the previous one may linger.
    startAfresh();
    if (coachResult && !dashboard.coachHistory.some((turn) => turn.id === coachResult.turn.id)) {
      dashboard = { ...dashboard, coachHistory: coachResult.history };
    }
    render();
    cards.companion.suggest({
      obstacle: beat.suggestedResearchObstacle,
      interest: beat.suggestedBedtimeInterest,
    });
    if (bedtimeResult) {
      cards.companion.showReading(bedtimeResult);
    }
    if (researchResult) {
      cards.companion.showResearch(researchResult);
    }
    if (coachResult) {
      cards.coach.showReply(coachResult);
    }
    await loadFullHistory();
  }

  /** Brings what the current demo beat is about into view. */
  function showHighlight(): void {
    switch (dashboard.demoStep) {
      case 5:
        cards.ideaInbox.revealInbox();
        break;
      case 7:
        cards.companion.revealCameo();
        break;
      default:
        cards.coach.revealLatestReply();
    }
  }

  function startDemoTour(): void {
    demoBar.goToStep(1);
    scrollToElement(demoBar.element);
  }

  async function onDemoExit(restored: DashboardState): Promise<void> {
    latestRefresh += 1;
    adopt({ dashboard: restored, reports: restored.recentReports });
    await loadFullHistory();
  }

  async function onReset({ scope, dashboard: emptied }: ResetResult): Promise<void> {
    if (scope === 'local') {
      // Start from a blank page so no erased text lingers in any form or result.
      window.location.reload();
      return;
    }
    latestRefresh += 1;
    adopt({ dashboard: emptied, reports: emptied.recentReports });
    pageStatus.show('The simulated demo session was reset. Your personal data was not touched.');
  }

  /** The cards showing one profile's data. They are rebuilt when that profile changes. */
  function createCards() {
    const checkIn = createCheckInView({ onSaved: onCheckInSaved });
    const hero = createAvatarHero({
      editReport: (report) => checkIn.edit(report, { openNotes: true }),
    });
    const history = createSleepHistory({
      editReport: (report) => checkIn.edit(report),
      async onDeleted() {
        updatedEarlierDate = null;
        await refresh();
      },
    });
    const settings = createSettingsView({
      currentPreferences,
      startDemoTour,
      async onSaved() {
        chosenPreferences = null;
        await refresh();
        cards.hero.reveal();
      },
    });
    const memoryPrivacy = createMemoryPrivacyView({ onChanged: refresh, onReset });
    const ideaInbox = createIdeaInbox({ onCaptured: closeTonight, onChanged: refresh });
    const coach = createCoachView({ onReply: onCoachReply, openLullaby: () => lullaby.open() });
    const companion = createCompanion({ openLullaby: () => lullaby.open() });
    const lullabyCard = createLullabyCard({
      openLullaby: () => lullaby.open(),
      readSomething: () => companion.openReading(),
    });
    const views: View[] = [
      settings,
      hero,
      checkIn,
      coach,
      lullabyCard,
      ideaInbox,
      companion,
      history,
      memoryPrivacy,
    ];
    return {
      views,
      settings,
      hero,
      checkIn,
      coach,
      lullabyCard,
      ideaInbox,
      companion,
      history,
      memoryPrivacy,
    };
  }

  const lullaby = createLullabyOverlay({
    onRefreshView: refreshInBackground,
    onActiveChange(active) {
      if (active) {
        closeTonight();
      } else {
        render();
      }
    },
  });
  const demoBar = createDemoBar({
    onStep: onDemoStep,
    onExit: onDemoExit,
    openLullaby: () => lullaby.open(),
    showHighlight,
  });
  const topBar = createTopBar({
    changePreferences,
    openSettings: () => cards.settings.open(),
    openPrivacy: () => cards.memoryPrivacy.open(),
    startDemoTour,
  });
  const wideLayout = window.matchMedia(WIDE_LAYOUT_QUERY);
  const compactLayout = window.matchMedia(COMPACT_LAYOUT_QUERY);
  let cards = createCards();
  const primaryColumn = el('div', { class: 'column' });
  const actionColumn = el('div', { class: 'column' });
  /** The second row on wide screens, whose cards flow into two columns of similar height. */
  const lowerRow = el('div', { class: 'card-columns' });
  const main = el('main', { id: MAIN_CONTENT_ID, tabindex: -1 });
  const privacySlot = el('div', {});

  /** Where each card goes. Reading and focus order always match what is on screen. */
  function cardPlaces(nightMode: boolean): Array<[HTMLElement, View[]]> {
    const { hero, checkIn, coach, lullabyCard, ideaInbox, companion, history } = cards;
    // At night the coach leads and the morning check-in waits at the end.
    const lead = nightMode ? [coach, lullabyCard] : [checkIn, coach];
    const rest = nightMode
      ? [ideaInbox, checkIn, companion, history]
      : [ideaInbox, history, companion];
    const singleColumn = nightMode
      ? [...lead, ideaInbox, companion, checkIn, history]
      : [...lead, ideaInbox, companion, history];
    return wideLayout.matches
      ? [
          [primaryColumn, [hero]],
          [actionColumn, lead],
          [lowerRow, rest],
        ]
      : [
          [primaryColumn, [hero]],
          [actionColumn, singleColumn],
          [lowerRow, []],
        ];
  }

  function arrangeCards(nightMode: boolean): void {
    const focused = document.activeElement;
    let moved = false;
    for (const [container, views] of cardPlaces(nightMode)) {
      const wanted = views.map((view) => view.element);
      const inPlace =
        container.children.length === wanted.length &&
        wanted.every((card, index) => container.children[index] === card);
      if (!inPlace) {
        container.replaceChildren(...wanted);
        moved = true;
      }
    }
    // Moving a card drops focus from inside it.
    if (moved && focused instanceof HTMLElement && focused.isConnected) {
      focused.focus({ preventScroll: true });
    }
  }

  /** Swaps only the cards, so the top bar and demo controls keep focus. */
  function mountCards(): void {
    main.replaceChildren(
      cards.settings.element,
      el('div', { class: 'layout' }, primaryColumn, actionColumn),
      lowerRow,
    );
    privacySlot.replaceChildren(cards.memoryPrivacy.element);
  }

  function render(): void {
    if (isAcuteCrisis(dashboard.coachHistory) && lullaby.active) {
      // Close any open consent or playback modal immediately when urgent safety guidance arrives.
      lullaby.close();
      return;
    }
    const model = viewModel();
    if (!model.nightMode) {
      closedTonight = false;
    }
    const page = document.documentElement;
    page.dataset.theme = model.nightMode ? 'night' : 'day';
    page.dataset.sweater = model.preferences.festiveSweater && !model.distressed ? 'on' : 'off';
    arrangeCards(model.nightMode);
    for (const view of [topBar, demoBar, ...cards.views]) {
      view.render(model);
    }
  }

  wideLayout.addEventListener('change', () => arrangeCards(viewModel().nightMode));
  compactLayout.addEventListener('change', render);
  // Focused and scrolled-to content must not end up underneath the sticky banner.
  new ResizeObserver(() => {
    const height = staleBanner.offsetHeight;
    document.documentElement.style.scrollPaddingBlockStart = height
      ? `${height + BANNER_CLEARANCE_PX}px`
      : '';
  }).observe(staleBanner);
  bindDisplayedProfile();
  api.onProfileChanged(showStaleProfile);
  root.replaceChildren(
    staleBanner,
    topBar.element,
    demoBar.element,
    pageStatus.element,
    main,
    privacySlot,
    lullaby.element,
  );
  mountCards();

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
        { id: MAIN_CONTENT_ID, class: 'card boot-error', role: 'alert', tabindex: -1 },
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
