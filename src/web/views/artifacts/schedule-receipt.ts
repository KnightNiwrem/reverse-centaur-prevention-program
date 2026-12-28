import { button, el, runOnce, statusLine } from '../../dom.ts';
import { formatBedtimeWindow, formatDuration, formatLocalDate } from '../../format.ts';
import type { ViewModel } from '../../view.ts';

interface ScheduleReceiptActions {
  edit(): void;
  reset(): Promise<void>;
}

export interface ScheduleReceipt {
  element: HTMLElement;
  render(model: ViewModel): void;
}

/** Confirms one night's adjustment, following later edits to it. */
export function createScheduleReceipt(
  localDate: string,
  actions: ScheduleReceiptActions,
): ScheduleReceipt {
  const summary = el('p', { class: 'receipt-plan' });
  const note = el('p', { class: 'hint' });
  const resumes = el('p', { class: 'hint' });
  const status = statusLine();
  const edit = button('Edit', () => actions.edit(), {
    class: 'button button-row',
    'aria-label': `Edit ${formatLocalDate(localDate)}`,
  });
  const reset = button(
    'Reset to regular',
    (trigger) => void runOnce(trigger, status, actions.reset),
    {
      class: 'button button-row',
    },
  );
  const element = el(
    'article',
    { class: 'schedule-receipt', tabindex: -1 },
    el('p', { class: 'eyebrow' }, `One-night change · ${formatLocalDate(localDate)}`),
    summary,
    note,
    resumes,
    el('div', { class: 'actions' }, edit, reset),
    status.element,
  );

  return {
    element,
    render({ dashboard, acuteCrisis }) {
      const override = dashboard.upcomingOverrides.find((known) => known.localDate === localDate);
      if (!override) {
        return;
      }
      const { bedtimeStart, bedtimeEnd, goalMinutes, reason } = override;
      summary.textContent = [
        formatBedtimeWindow(bedtimeStart, bedtimeEnd),
        goalMinutes === null ? null : `${formatDuration(goalMinutes)} target`,
        reason,
      ]
        .filter(Boolean)
        .join(' · ');
      note.textContent = override.note;
      note.hidden = !override.note;
      const { profile, todayLocalDate } = dashboard;
      resumes.textContent = `Your regular schedule (${formatBedtimeWindow(profile.bedtimeStart, profile.bedtimeEnd)}) resumes afterward.`;
      // A night already under way can be reset, but the server no longer accepts edits to it.
      edit.hidden = acuteCrisis || localDate < todayLocalDate;
    },
  };
}
