/** The coach's short check-in above the conversation, which changes with the time of day. */
import { button, el, reconcileChildren, runOnce, statusLine } from '../dom.ts';
import { formatBedtimeWindow } from '../format.ts';
import type { View, ViewModel } from '../view.ts';
import { icon, type IconName } from './icons.ts';
import type { WidgetKind } from './widgets/widget-frame.ts';

/** How long before bedtime the coach starts mentioning it. */
const APPROACHING_BEDTIME_MINUTES = 90;

const WRAP_UP_MESSAGE = 'Help me wrap up for bed.';

interface CoachBriefingDependencies {
  /** An inline form is on screen, which the briefing must not compete with. */
  isFormOpen(): boolean;
  /** Puts words in the message field without sending them. */
  draftMessage(message: string): void;
  openWidget(kind: WidgetKind): void;
  openInbox(trigger: HTMLElement): void;
  editAdjustment(localDate: string): void;
  resetAdjustment(localDate: string): Promise<void>;
  onDismiss(): void;
}

type BriefingPhase = 'approaching' | 'night' | 'morning' | 'day';

type BriefingAction =
  | 'wrapUp'
  | 'park'
  | 'different'
  | 'adjust'
  | 'log'
  | 'inbox'
  | 'edit'
  | 'reset';

const PHASE_ICONS: Record<BriefingPhase, IconName> = {
  approaching: 'schedule',
  night: 'night',
  morning: 'day',
  day: 'history',
};

interface Briefing {
  phase: BriefingPhase;
  message: string;
  actions: BriefingAction[];
}

/** `null` when the coach has no business checking in. */
function briefingFor(model: ViewModel): Briefing | null {
  const { dashboard, tonight, nightMode, acuteCrisis, reports } = model;
  if (acuteCrisis || dashboard.demoActive) {
    return null;
  }
  const { override, bedtimeStart, bedtimeEnd, minutesUntilBedtime } = tonight;
  const window = formatBedtimeWindow(bedtimeStart, bedtimeEnd);

  if (nightMode) {
    const opening = override
      ? `Tonight’s adjusted bedtime: ${bedtimeStart} (${override.reason}).`
      : `Wind-down window (${bedtimeStart}).`;
    return {
      phase: 'night',
      message: `${opening} Keep it light.`,
      actions: ['park', 'adjust'],
    };
  }
  if (minutesUntilBedtime > 0 && minutesUntilBedtime <= APPROACHING_BEDTIME_MINUTES) {
    return {
      phase: 'approaching',
      message: `Bedtime is in ${minutesUntilBedtime} min (${bedtimeStart}). Ready to wrap up or adjust tonight’s plan?`,
      actions: ['wrapUp', 'park', 'different'],
    };
  }
  if (!reports.some((report) => report.localDate === dashboard.todayLocalDate)) {
    const adjusted = override ? ` Tonight is adjusted to ${window}.` : '';
    const hasOpenIdeas = dashboard.ideas.some((idea) => idea.status !== 'done');
    return {
      phase: 'morning',
      message: `Ready to log last night?${adjusted}`,
      actions: ['log', 'adjust', ...(hasOpenIdeas ? (['inbox'] as const) : [])],
    };
  }
  if (override) {
    const canEdit = override.localDate >= dashboard.todayLocalDate;
    return {
      phase: 'day',
      message: `Tonight adjusted: ${window} · ${override.reason}`,
      actions: canEdit ? ['edit', 'reset'] : ['reset'],
    };
  }
  return {
    phase: 'day',
    message: `Tonight: ${window}, your regular schedule.`,
    actions: ['adjust'],
  };
}

export function createCoachBriefing(dependencies: CoachBriefingDependencies): View {
  let model: ViewModel | null = null;
  /** Each dismissal lasts for that part of that day. */
  const dismissed = new Set<string>();
  let shownKey = '';

  const adjustedDate = () => model?.tonight.override?.localDate;
  const action = (label: string, run: (trigger: HTMLButtonElement) => void) =>
    button(label, run, { class: 'chip-button' });
  const status = statusLine();

  const buttons: Record<BriefingAction, HTMLButtonElement> = {
    wrapUp: action('Wrap up with coach', () => dependencies.draftMessage(WRAP_UP_MESSAGE)),
    park: action('Park a thought', () => dependencies.openWidget('park_idea')),
    different: action('Tonight’s different', () => dependencies.openWidget('schedule_adjustment')),
    adjust: action('Adjust tonight', () => dependencies.openWidget('schedule_adjustment')),
    log: action('Log last night', () => dependencies.openWidget('sleep_checkin')),
    inbox: action('Morning Inbox', (trigger) => dependencies.openInbox(trigger)),
    edit: action('Edit', () => {
      const localDate = adjustedDate();
      if (localDate) {
        dependencies.editAdjustment(localDate);
      }
    }),
    reset: action('Reset', (trigger) => {
      const localDate = adjustedDate();
      if (localDate) {
        void runOnce(trigger, status, () => dependencies.resetAdjustment(localDate));
      }
    }),
  };

  const phaseIcon = el('span', { class: 'briefing-icon' });
  const message = el('p', { class: 'briefing-message' });
  const actionRow = el('div', { class: 'briefing-actions' });
  const dismiss = button(
    '×',
    () => {
      dismissed.add(shownKey);
      element.hidden = true;
      dependencies.onDismiss();
    },
    { class: 'briefing-dismiss', 'aria-label': 'Dismiss check-in' },
  );
  const element = el(
    'section',
    { class: 'coach-briefing', 'aria-label': 'Coach check-in', hidden: true },
    phaseIcon,
    message,
    dismiss,
    actionRow,
    status.element,
  );

  return {
    element,
    render(next) {
      model = next;
      const briefing = briefingFor(next);
      const key = briefing ? `${briefing.phase}:${next.dashboard.todayLocalDate}` : '';
      if (key !== shownKey) {
        shownKey = key;
        status.clear();
      }
      element.hidden = !briefing || dismissed.has(key) || dependencies.isFormOpen();
      if (!briefing) {
        return;
      }
      if (element.dataset.phase !== briefing.phase) {
        element.dataset.phase = briefing.phase;
        phaseIcon.replaceChildren(icon(PHASE_ICONS[briefing.phase]));
      }
      if (message.textContent !== briefing.message) {
        message.textContent = briefing.message;
      }
      const openIdeas = next.dashboard.ideas.filter((idea) => idea.status !== 'done').length;
      buttons.inbox.textContent = `Morning Inbox (${openIdeas})`;
      reconcileChildren(
        actionRow,
        briefing.actions.map((name) => buttons[name]),
      );
    },
  };
}
