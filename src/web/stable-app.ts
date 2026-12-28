/**
 * Puts the app together: the first-run gate or the workspace and its chrome, redrawing, the clock
 * and the demo tour.
 */
import type {
  DashboardState,
  DemoStepResponse,
  SleepReport,
  UserProfile,
} from '../domain/types.ts';
import { ApiError, api, type ResetResult } from './api.ts';
import { createBedtimeReminder } from './bedtime-reminder.ts';
import { calendarDateIn } from './display-rules.ts';
import { button, el, runOnce, statusLine } from './dom.ts';
import { createProfilePanels } from './profile-panels.ts';
import { createShell, MAIN_CONTENT_ID } from './shell.ts';
import { createStableStore, type StableData } from './stable-store.ts';
import type { ViewModel } from './view.ts';
import { createAvatarSheet } from './views/avatar-sheet.ts';
import { createDemoBar } from './views/demo-bar.ts';
import { createLullabyOverlay } from './views/lullaby-overlay.ts';
import { createOnboardingGate } from './views/onboarding-gate.ts';
import { createSidebar } from './views/sidebar.ts';
import { createTopBar } from './views/top-bar.ts';
import { createUrgentHelpDialog } from './views/urgent-help-dialog.ts';

const CLOCK_CHECK_INTERVAL_MS = 60_000;
const FINAL_DEMO_STEP = 8;

/** Stops the clock and the page-wide listeners. */
type Dispose = () => void;

function startApp(root: HTMLElement, initialData: StableData): Dispose {
  const pageStatus = statusLine();
  const staleStatus = statusLine();
  const store = createStableStore(initialData, {
    changed: () => render(),
    profileReplaced,
    report(problem) {
      if (problem === null) {
        pageStatus.clear();
      } else {
        pageStatus.show(problem, 'error');
      }
    },
  });
  const staleBanner = el(
    'div',
    { class: 'stale-banner', role: 'alert', hidden: true },
    el('p', {}, 'This page is out of date. Refresh to continue.'),
    button('Refresh view', (trigger) => void runOnce(trigger, staleStatus, store.refresh), {
      class: 'button button-primary stale-refresh',
    }),
    staleStatus.element,
  );

  function viewModel(): ViewModel {
    const { closedForTonight, ...data } = store.describe();
    return {
      ...data,
      quietClosure: lullaby.active || closedForTonight,
      destination: shell.destination,
      sidebarExpanded: shell.sidebarExpanded,
    };
  }

  /** A first visit gets the gate. The demo and urgent guidance belong to the workspace. */
  function showsGate({ dashboard, acuteCrisis }: ViewModel): boolean {
    return (
      !dashboard.demoActive && dashboard.profile.onboardingStatus === 'pending' && !acuteCrisis
    );
  }

  function mountScreen(model: ViewModel): void {
    const screen = showsGate(model) ? gate.element : shell.element;
    if (screenSlot.contains(screen)) {
      return;
    }
    if (screen === gate.element) {
      shell.closeDrawer();
      avatarSheet.element.close();
    }
    // Wherever the user is, an out-of-date page has to be able to say so.
    screen.prepend(staleBanner);
    screenSlot.replaceChildren(screen);
  }

  /** What would make the page look different if only the clock had moved. */
  function clockState(): string {
    const { bedtimeStart, bedtimeEnd, override } = store.tonight();
    return JSON.stringify([store.isNight(), bedtimeStart, bedtimeEnd, override?.id]);
  }

  function render(): void {
    store.reopenInDaylight();
    renderedClockState = clockState();
    const model = viewModel();
    if (model.acuteCrisis) {
      if (lullaby.active) {
        // Close any open consent or playback modal immediately when urgent safety guidance
        // arrives. Closing renders again.
        lullaby.close();
        return;
      }
      // Dismiss any blocking surfaces so urgent guidance is immediately visible and reachable.
      if (panels.privacy.element.open) {
        panels.privacy.element.close();
      }
      if (avatarSheet.element.open) {
        avatarSheet.element.close();
      }
      shell.ensureChatVisible();
      // Drafts stay with their editors; nothing reopens by itself afterwards.
      panels.closeWidget();
    }
    const page = document.documentElement;
    page.dataset.theme = model.nightMode ? 'night' : 'day';
    page.dataset.sweater = model.preferences.festiveSweater && !model.distressed ? 'on' : 'off';
    document
      .querySelector?.('meta[name="theme-color"]')
      ?.setAttribute('content', model.nightMode ? '#13161e' : '#f7f2e8');
    // Attached first, so that anything scrolling into view is on the page to do it.
    mountScreen(model);
    for (const view of [topBar, sidebar, avatarSheet, demoBar, ...panels.views]) {
      view.render(model);
    }
    if (showsGate(model)) {
      gate.render(model, { demoCompleted: reachedFinalDemoStep });
    }
  }

  function mountPanels(): void {
    shell.mount(panels.content);
    privacySlot.replaceChildren(panels.privacy.element);
  }

  /** Drops everything on screen that belongs to the previous profile or demo beat. */
  function profileReplaced(): void {
    lullaby.close();
    pageStatus.clear();
    staleStatus.clear();
    staleBanner.hidden = true;
    gate.reset();
    panels = createPanels();
    mountPanels();
  }

  function showStaleProfile(): void {
    // A modal dialog or drawer would hide the banner.
    panels.privacy.element.close();
    avatarSheet.element.close();
    shell.closeDrawer();
    staleBanner.hidden = false;
  }

  async function startDemoTour(): Promise<void> {
    shell.goTo('chat');
    await demoBar.goToStep(1);
    // The button that started the tour is usually gone by now.
    demoBar.focus();
  }

  function noteDemoProgress(): void {
    reachedFinalDemoStep ||= store.dashboard.demoStep === FINAL_DEMO_STEP;
  }

  async function onDemoStep(response: DemoStepResponse): Promise<void> {
    // Shown at once: writes are already bound to this beat.
    store.showDemoBeat(response.dashboard);
    noteDemoProgress();
    shell.goTo('chat');
    panels.playDemoBeat(response);
    await store.loadFullHistory();
  }

  async function onDemoExit(restored: DashboardState): Promise<void> {
    // A reload part-way through the tour only learns the step from the server.
    noteDemoProgress();
    shell.goTo('chat');
    store.replace(restored);
    if (showsGate(viewModel())) {
      gate.focusHeading();
    } else {
      topBar.sidebarToggle.focus();
    }
    await store.loadFullHistory();
  }

  async function startDemoFromGate(): Promise<void> {
    await demoBar.start();
    demoBar.focus();
  }

  async function skipSetup(): Promise<void> {
    await store.changeOnboardingStatus('skipped');
    shell.focusMain();
  }

  function onSetupSaved(profile: UserProfile): void {
    if (store.recordProfile(profile)) {
      render();
      shell.focusMain();
      store.refreshInBackground();
    }
  }

  async function onReset({ scope, dashboard }: ResetResult): Promise<void> {
    if (scope === 'local') {
      // Start from a blank page so no erased text lingers in any form or result.
      window.location.reload();
      return;
    }
    store.replace(dashboard);
    pageStatus.show('Demo session reset. Your personal data wasn’t touched.');
  }

  const lullaby = createLullabyOverlay({
    onRefreshView: store.refreshInBackground,
    onActiveChange(active) {
      if (active) {
        store.closeTonight();
      }
      render();
    },
  });
  const demoBar = createDemoBar({
    onStep: onDemoStep,
    onExit: onDemoExit,
    openLullaby: () => lullaby.open(),
    showHighlight: () => panels.showDemoHighlight(store.dashboard.demoStep),
  });
  const urgentHelp = createUrgentHelpDialog();
  function openUrgentHelp(): void {
    // The dialog returns focus to whatever had it, which must still be reachable.
    shell.closeDrawer();
    urgentHelp.open();
  }
  const gate = createOnboardingGate({
    changePreferences: store.changePreferences,
    currentPreferences: store.preferences,
    openUrgentHelp,
    startDemo: startDemoFromGate,
    skip: skipSetup,
    onSetupSaved,
  });
  const topBar = createTopBar({
    toggleSidebar: () => shell.toggleSidebar(),
    openAvatarSheet: (trigger) => avatarSheet.open(trigger),
    changePreferences: store.changePreferences,
    openDemoTour() {
      if (store.dashboard.demoActive) {
        demoBar.focus();
      } else {
        void startDemoTour();
      }
    },
    openUrgentHelp,
  });
  const addNote = (report: SleepReport) => panels.editNight(report.localDate, { openNotes: true });
  const sidebar = createSidebar({
    goTo: (destination, opener) => shell.goTo(destination, opener),
    openPrivacy() {
      // The dialog returns focus to whatever had it, which must still be reachable.
      shell.closeDrawer();
      panels.privacy.open();
    },
    close: () => shell.closeDrawer(),
    toggleSweater: () =>
      store.changePreferences({ festiveSweater: !store.preferences().festiveSweater }),
    startDemoTour: () => void startDemoTour(),
    addNote,
    openUrgentHelp,
  });
  const avatarSheet = createAvatarSheet(addNote);
  const privacySlot = el('div', {});
  const shell = createShell({
    banner: staleBanner,
    header: topBar.element,
    sidebarToggle: topBar.sidebarToggle,
    demoBar: demoBar.element,
    status: pageStatus.element,
    sidebar,
    dialogs: el('div', {}, privacySlot, avatarSheet.element, lullaby.element),
    onChange: render,
    onLeaveSpace(space) {
      if (space === 'goals') {
        panels.discardGoalEdits();
      }
    },
  });
  const createPanels = () =>
    createProfilePanels({
      store,
      shell,
      redraw: render,
      openLullaby: () => lullaby.open(),
      onReset,
    });
  let panels = createPanels();
  const screenSlot = el('div', { class: 'screen' });
  let reachedFinalDemoStep = false;
  let renderedClockState = '';
  const remindIfDue = createBedtimeReminder();

  store.bind();
  api.onProfileChanged(showStaleProfile);
  // The help dialog sits outside both screens, so that changing screens never closes it.
  root.replaceChildren(screenSlot, urgentHelp.element);
  mountPanels();

  // A page left open moves into night mode, and on to the next day, by itself.
  const currentDate = () => calendarDateIn(store.dashboard.profile.timezone, new Date());
  let observedDate = currentDate();
  const clock = setInterval(() => {
    if (clockState() !== renderedClockState) {
      render();
    } else {
      panels.refreshBriefing(viewModel());
    }
    remindIfDue(viewModel(), new Date());
    // Compare with what this browser saw last, so a skewed clock cannot cause endless reloads.
    if (currentDate() !== observedDate) {
      observedDate = currentDate();
      store.refreshInBackground();
    }
  }, CLOCK_CHECK_INTERVAL_MS);
  // Coming back in the morning should show the new day.
  const refreshWhenVisible = () => {
    if (document.visibilityState === 'visible') {
      store.refreshInBackground();
    }
  };
  const closeToolsMenu = (event: Event) =>
    panels.closeToolsMenu(event.target instanceof Node ? event.target : undefined);
  document.addEventListener('visibilitychange', refreshWhenVisible);
  document.addEventListener('click', closeToolsMenu);

  render();

  return () => {
    clearInterval(clock);
    document.removeEventListener('visibilitychange', refreshWhenVisible);
    document.removeEventListener('click', closeToolsMenu);
    shell.dispose();
    lullaby.close();
  };
}

/** Loads the saved data and puts the app into `root`. */
export async function boot(root: HTMLElement): Promise<Dispose> {
  root.replaceChildren(el('p', { class: 'loading' }, 'Loading…'));
  try {
    return startApp(root, await api.loadConsistentSnapshot());
  } catch (error) {
    if (!(error instanceof ApiError)) {
      throw error;
    }
    root.replaceChildren(
      el(
        'main',
        { id: MAIN_CONTENT_ID, class: 'boot-error', role: 'alert', tabindex: -1 },
        el('h1', {}, 'Couldn’t load the app'),
        el('p', {}, error.message),
        button('Try again', () => void boot(root)),
      ),
    );
    return () => {};
  }
}
