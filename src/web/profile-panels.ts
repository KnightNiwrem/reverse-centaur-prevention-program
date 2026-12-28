/**
 * Everything that shows one profile's data: the conversation with its editors and cards, the saved
 * spaces and the privacy dialog. It is rebuilt when the profile changes, so a request that finishes
 * late can only reach panels that are no longer on the page.
 */
import type {
  BedtimeContentResult,
  CapturedIdea,
  CoachMessageResult,
  CoachUiAction,
  DemoStepNumber,
  DemoStepResponse,
  ExaResearchResult,
  ScheduleOverride,
  SleepCheckInResponse,
  UserProfile,
} from '../domain/types.ts';
import type { ResetResult } from './api.ts';
import { isAcuteCrisis } from './display-rules.ts';
import { revealAndFocus, scrollToElement } from './dom.ts';
import type { Shell, ShellContent } from './shell.ts';
import type { StableStore } from './stable-store.ts';
import type { View } from './view.ts';
import { createCheckInReceipt } from './views/artifacts/check-in-receipt.ts';
import { createDepositSlip } from './views/artifacts/deposit-slip.ts';
import { createGoalReceipt } from './views/artifacts/goal-receipt.ts';
import { createReadingCard } from './views/artifacts/reading-card.ts';
import { createResearchCard } from './views/artifacts/research-card.ts';
import { createScheduleReceipt } from './views/artifacts/schedule-receipt.ts';
import { createChatStream } from './views/chat-stream.ts';
import { createCoachBriefing } from './views/coach-briefing.ts';
import { createComposer } from './views/composer.ts';
import { createMemoryPrivacyView } from './views/memory-privacy.ts';
import { createGoalsSpace } from './views/spaces/goals.ts';
import { createHistorySpace } from './views/spaces/history.ts';
import { createInboxSpace } from './views/spaces/inbox.ts';
import { createGoalSetupWidget } from './views/widgets/goal-setup.ts';
import { createParkIdeaWidget } from './views/widgets/park-idea.ts';
import { createReadingWidget } from './views/widgets/reading-lookup.ts';
import { createResearchWidget } from './views/widgets/research-lookup.ts';
import { createScheduleAdjustmentWidget } from './views/widgets/schedule-adjustment.ts';
import { createCheckInWidget } from './views/widgets/sleep-check-in.ts';
import type { InlineWidget, WidgetKind } from './views/widgets/widget-frame.ts';

/** The beat of the tour that is about a saved space, and the one about the Mare. */
const DEMO_INBOX_STEP: DemoStepNumber = 5;
const DEMO_CAMEO_STEP: DemoStepNumber = 7;

interface PanelDependencies {
  store: StableStore;
  shell: Pick<Shell, 'goTo' | 'ensureChatVisible'>;
  redraw(): void;
  openLullaby(): void;
  onReset(result: ResetResult): Promise<void>;
}

export function createProfilePanels(dependencies: PanelDependencies) {
  const { store, shell, redraw, openLullaby } = dependencies;
  let cardCount = 0;

  const inCrisis = () => isAcuteCrisis(store.dashboard.coachHistory);

  function closeTonight(): void {
    store.closeTonight();
    redraw();
  }

  /** Puts one inline editor at the end of the conversation. */
  function showWidget(kind: WidgetKind): InlineWidget | null {
    if (inCrisis()) {
      return null;
    }
    const widget = widgets[kind];
    chat.showWidget(widget);
    redraw();
    return widget;
  }

  /** The user asked for an editor, so go to it. */
  function goToWidget(kind: WidgetKind): void {
    const widget = showWidget(kind);
    if (widget) {
      revealAndFocus(widget.heading, 'nearest');
    }
  }

  function openWidget(kind: WidgetKind): void {
    shell.ensureChatVisible();
    if (kind === 'sleep_checkin') {
      checkIn.open();
    } else if (kind === 'goal_setup') {
      goalSetup.open();
    } else if (kind === 'schedule_adjustment') {
      scheduleAdjustment.open();
    }
    goToWidget(kind);
  }

  /** Opens the plan already saved for one night. */
  function editAdjustment(localDate: string): void {
    shell.ensureChatVisible();
    scheduleAdjustment.open({ localDate });
    goToWidget('schedule_adjustment');
  }

  function openAdjustment(localDate?: string): void {
    if (localDate) {
      editAdjustment(localDate);
    } else {
      openWidget('schedule_adjustment');
    }
  }

  function editNight(localDate: string, { openNotes = false } = {}): void {
    shell.ensureChatVisible();
    checkIn.open({ localDate, openNotes });
    goToWidget('sleep_checkin');
  }

  /** The coach offers an editor. It comes into view without taking focus from the user. */
  function offerWidget(action: CoachUiAction): void {
    switch (action.kind) {
      case 'sleep_checkin':
        checkIn.open({ prefill: action.prefill });
        break;
      case 'goal_setup':
        goalSetup.open({ prefill: action.prefill });
        break;
      case 'schedule_adjustment':
        scheduleAdjustment.open({ prefill: action.prefill });
        break;
    }
    const widget = showWidget(action.kind);
    if (widget) {
      scrollToElement(widget.element);
    }
  }

  function dismissWidget(): void {
    chat.closeWidget();
    redraw();
    composer.focusTools();
  }

  /** Swaps a submitted editor for the card that records what it did. */
  function replaceWidget(widget: InlineWidget, card: HTMLElement): void {
    chat.closeWidget(widget);
    redraw();
    revealAndFocus(card, 'nearest');
  }

  const attachedCheckInDates = new Set<string>();
  const attachedScheduleDates = new Set<string>();

  async function onScheduleSaved({ localDate }: ScheduleOverride): Promise<void> {
    const receipt = createScheduleReceipt(localDate, {
      edit: () => editAdjustment(localDate),
      async reset() {
        await store.deleteScheduleOverride(localDate);
        composer.focusTools();
      },
    });
    attachedScheduleDates.add(localDate);
    chat.attach(`schedule:${localDate}`, receipt);
    replaceWidget(scheduleAdjustment, receipt.element);
    await store.refresh();
  }

  async function onCheckInSaved(response: SleepCheckInResponse): Promise<void> {
    if (!store.recordCheckIn(response)) {
      return;
    }
    const { localDate } = response.report;
    const receipt = createCheckInReceipt(response, (options) => editNight(localDate, options));
    attachedCheckInDates.add(localDate);
    chat.attach(`check-in:${localDate}`, receipt);
    // Shown at once, so the saved night stays even if the refresh fails.
    replaceWidget(checkIn, receipt.element);
    await store.refresh();
  }

  async function onGoalSaved(profile: UserProfile): Promise<void> {
    if (!store.recordProfile(profile)) {
      return;
    }
    const receipt = createGoalReceipt(profile, () => shell.goTo('goals'));
    chat.attach('goal', { element: receipt });
    replaceWidget(goalSetup, receipt);
    await store.refresh();
  }

  async function onSettingsSaved(profile: UserProfile): Promise<void> {
    if (store.recordProfile(profile)) {
      redraw();
      await store.refresh();
    }
  }

  async function onIdeaParkedInChat(idea: CapturedIdea, closureMessage: string): Promise<void> {
    if (!store.recordIdea(idea)) {
      return;
    }
    const slip = createDepositSlip((trigger) => shell.goTo('inbox', trigger), closureMessage);
    chat.attach(`idea:${idea.id}`, {
      element: slip.element,
      render: (model) =>
        slip.render(
          model.dashboard.ideas.find((known) => known.id === idea.id),
          model,
        ),
    });
    store.closeTonight();
    replaceWidget(parkIdea, slip.element);
    await store.refresh();
  }

  async function onIdeaParkedInInbox(idea: CapturedIdea): Promise<void> {
    if (store.recordIdea(idea)) {
      closeTonight();
      await store.refresh();
    }
  }

  function attachResearch(result: ExaResearchResult, afterTurnId?: string | null): HTMLElement {
    const card = createResearchCard(result);
    cardCount += 1;
    chat.attach(
      `research:${cardCount}`,
      {
        element: card.element,
        render: (model) => card.render(model.nightMode),
        cameo: result.cameo ? { memo: result.cameo, slot: card.cameoSlot } : undefined,
      },
      afterTurnId,
    );
    return card.element;
  }

  function attachReading(result: BedtimeContentResult, afterTurnId?: string | null): HTMLElement {
    const card = createReadingCard(result);
    cardCount += 1;
    chat.attach(`reading:${cardCount}`, { element: card }, afterTurnId);
    return card;
  }

  /** Shows what a search editor found, unless the moment has passed. */
  function showLookup(widget: InlineWidget, attach: () => HTMLElement): void {
    // Entertainment that arrives during an emergency is dropped.
    if (inCrisis()) {
      return;
    }
    const card = attach();
    chat.closeWidget(widget);
    redraw();
    revealAndFocus(card);
  }

  async function onCoachReply(result: CoachMessageResult): Promise<void> {
    if (!store.recordCoachReply(result)) {
      return;
    }
    chat.addReply(result);
    // Someone who needs urgent help is never sent to bed.
    const closes =
      result.suggestedAction !== 'urgent_support' &&
      (result.capturedIdea !== null ||
        result.suggestedAction === 'goodnight' ||
        result.suggestedAction === 'park_idea');
    if (closes) {
      store.closeTonight();
    }
    redraw();
    if (result.research) {
      attachResearch(result.research, result.turn.id);
    }
    if (result.bedtimeContent) {
      attachReading(result.bedtimeContent, result.turn.id);
    }
    redraw();
    if (result.uiAction) {
      offerWidget(result.uiAction);
    }
    // A parked idea has to appear in the Morning Inbox.
    await store.refresh();
  }

  const chat = createChatStream({
    openLullaby,
    openInbox: (trigger) => shell.goTo('inbox', trigger),
  });
  const composer = createComposer({ onReply: onCoachReply, openWidget, openLullaby });
  const checkIn = createCheckInWidget({ onSaved: onCheckInSaved, onDismiss: dismissWidget });
  const goalSetup = createGoalSetupWidget({
    currentPreferences: store.preferences,
    onSaved: onGoalSaved,
    openAllSettings: () => shell.goTo('goals'),
    onDismiss: dismissWidget,
  });
  const parkIdea = createParkIdeaWidget({
    onParked: onIdeaParkedInChat,
    onDismiss: dismissWidget,
  });
  const research = createResearchWidget({
    onResult: (result) => showLookup(research, () => attachResearch(result)),
    onDismiss: dismissWidget,
  });
  const reading = createReadingWidget({
    onResult: (result) => showLookup(reading, () => attachReading(result)),
    onDismiss: dismissWidget,
  });
  const scheduleAdjustment = createScheduleAdjustmentWidget({
    save: store.saveScheduleOverride,
    onSaved: onScheduleSaved,
    onDismiss: dismissWidget,
  });
  const widgets: Record<WidgetKind, InlineWidget> = {
    sleep_checkin: checkIn,
    goal_setup: goalSetup,
    schedule_adjustment: scheduleAdjustment,
    park_idea: parkIdea,
    research,
    bedtime_reading: reading,
  };
  const inbox = createInboxSpace({
    onParked: onIdeaParkedInInbox,
    onChanged: store.refresh,
    discuss(idea) {
      shell.ensureChatVisible();
      composer.prefill(
        `Let’s look at my saved idea “${idea.title}”. First step: ${idea.morningNextStep}`,
      );
    },
  });
  const history = createHistorySpace({
    logNight: () => openWidget('sleep_checkin'),
    editNight: (report) => editNight(report.localDate),
    async onDeleted(localDate) {
      store.forgetEarlierNightNotice();
      attachedCheckInDates.delete(localDate);
      chat.detach(`check-in:${localDate}`);
      await store.refresh();
    },
  });
  const goals = createGoalsSpace({
    currentPreferences: store.preferences,
    onSaved: onSettingsSaved,
    adjust: openAdjustment,
    reset: store.deleteScheduleOverride,
  });
  const briefing = createCoachBriefing({
    isFormOpen: () => chat.hasWidget,
    draftMessage(message) {
      shell.ensureChatVisible();
      composer.prefill(message);
    },
    openWidget,
    openLullaby,
    openInbox: (trigger) => shell.goTo('inbox', trigger),
    editAdjustment,
    async resetAdjustment(localDate) {
      await store.deleteScheduleOverride(localDate);
      composer.focusTools();
    },
    onDismiss: () => composer.focusTools(),
  });
  const memoryPrivacy = createMemoryPrivacyView({
    onChanged: store.refresh,
    onReset: dependencies.onReset,
  });

  const reconcileReceipts: View = {
    element: chat.element,
    render(next) {
      for (const localDate of attachedCheckInDates) {
        if (!next.reports.some((report) => report.localDate === localDate)) {
          attachedCheckInDates.delete(localDate);
          chat.detach(`check-in:${localDate}`);
        }
      }
      for (const localDate of attachedScheduleDates) {
        if (!next.dashboard.upcomingOverrides.some((known) => known.localDate === localDate)) {
          attachedScheduleDates.delete(localDate);
          chat.detach(`schedule:${localDate}`);
        }
      }
    },
  };

  const views: View[] = [
    reconcileReceipts,
    ...Object.values(widgets),
    chat,
    briefing,
    composer,
    inbox,
    history,
    goals,
    memoryPrivacy,
  ];
  const content: ShellContent = {
    safetySlot: chat.safetySlot,
    briefing: briefing.element,
    stream: chat.element,
    composer: composer.element,
    spaces: { inbox: inbox.element, history: history.element, goals: goals.element },
  };

  return {
    views,
    content,
    privacy: memoryPrivacy,
    openWidget,
    editNight,
    closeToolsMenu: composer.closeToolsMenu,
    /** Updates the countdown without redrawing everything. */
    refreshBriefing: briefing.render,
    discardGoalEdits: goals.discardEdits,
    /** Takes the inline editor off the page; what was typed stays in it. */
    closeWidget: () => chat.closeWidget(),

    /** Lays out a demo beat's scripted reply, reading and research in the conversation. */
    playDemoBeat({ beat, coachResult, researchResult, bedtimeResult }: DemoStepResponse): void {
      const { coachHistory } = store.dashboard;
      if (coachResult && !coachHistory.some((turn) => turn.id === coachResult.turn.id)) {
        store.recordCoachHistory(coachResult.history);
      }
      if (coachResult) {
        chat.addReply(coachResult);
      }
      redraw();
      if (beat.suggestedResearchObstacle) {
        research.suggest(beat.suggestedResearchObstacle);
      }
      if (beat.suggestedBedtimeInterest) {
        reading.suggest(beat.suggestedBedtimeInterest);
      }
      const story = bedtimeResult ?? coachResult?.bedtimeContent;
      if (story) {
        // The scripted reading belongs to the reply that announces it, not to the later offer.
        const announced = store.dashboard.coachHistory.find((turn) => turn.role === 'assistant');
        attachReading(story, announced?.id ?? null);
      }
      const notes = researchResult ?? coachResult?.research;
      if (notes) {
        attachResearch(notes, coachResult?.turn.id ?? null);
      }
      redraw();
    },

    /** Brings what the current demo beat is about into view. */
    showDemoHighlight(step: DemoStepNumber | null): void {
      if (step === DEMO_INBOX_STEP) {
        shell.goTo('inbox');
        return;
      }
      shell.ensureChatVisible();
      if (step === DEMO_CAMEO_STEP) {
        chat.revealCameo();
      } else {
        chat.revealLatestReply();
      }
    },
  };
}
