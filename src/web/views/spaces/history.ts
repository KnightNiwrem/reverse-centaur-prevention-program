import type { SleepReport } from '../../../domain/types.ts';
import { api } from '../../api.ts';
import { button, el, runOnce, statusLine } from '../../dom.ts';
import {
  CAUSE_LABELS,
  formatDuration,
  formatLocalDate,
  formatScoreDelta,
  QUALITY_LABELS,
  STAGE_LABELS,
} from '../../format.ts';
import type { View } from '../../view.ts';

/** Older nights fold away, so the list cannot grow into a wall. */
const NIGHTS_SHOWN = 5;

interface HistoryDependencies {
  logNight(): void;
  editNight(report: SleepReport): void;
  onDeleted(localDate: string): Promise<void>;
}

export function createHistorySpace(dependencies: HistoryDependencies): View {
  const status = statusLine();
  const logButton = button('+ Log a night', () => dependencies.logNight(), { class: 'button' });
  const logActions = el('div', { class: 'actions' }, logButton);
  const list = el('ol', { class: 'entry-list', tabindex: -1 });
  const olderList = el('ol', { class: 'entry-list' });
  const olderSummary = el('summary', {});
  const older = el('details', { class: 'older-nights' }, olderSummary, olderList);
  const element = el('div', { class: 'history-space' }, logActions, list, older, status.element);
  /** What the lists were last built from, so that unrelated renders keep focus where it is. */
  let rendered: string | null = null;

  function entry(report: SleepReport, editable: boolean): HTMLElement {
    const date = formatLocalDate(report.localDate);
    const quality = QUALITY_LABELS.find((option) => option.quality === report.quality);
    return el(
      'li',
      { class: 'entry' },
      el(
        'div',
        { class: 'entry-heading' },
        el('time', { datetime: report.localDate }, date),
        report.isSimulated && el('span', { class: 'badge' }, 'Simulated'),
      ),
      el(
        'p',
        { class: 'metric' },
        `${formatDuration(report.durationMinutes)} of ${formatDuration(report.goalMinutesSnapshot)} goal`,
      ),
      el(
        'p',
        { class: 'hint' },
        `${quality?.label ?? report.quality} · ${CAUSE_LABELS[report.causeCategory]}`,
      ),
      el(
        'p',
        { class: 'metric' },
        `${formatScoreDelta(report.scoreBeforeHundredths, report.scoreAfterHundredths)} · ${STAGE_LABELS[report.stageAfter]}`,
      ),
      el(
        'div',
        { class: 'actions' },
        editable &&
          button('Edit', () => dependencies.editNight(report), {
            class: 'button button-row',
            'aria-label': `Edit ${date}`,
          }),
        button(
          'Delete',
          (trigger) => {
            if (
              !window.confirm(`Delete the check-in for ${date}? Later scores will be recalculated.`)
            ) {
              return;
            }
            void runOnce(trigger, status, async () => {
              await api.deleteCheckIn(report.localDate);
              await dependencies.onDeleted(report.localDate);
              status.show(`Deleted ${date}.`);
              list.focus({ preventScroll: true });
            });
          },
          { class: 'button button-row button-danger', 'aria-label': `Delete ${date}` },
        ),
      ),
    );
  }

  return {
    element,
    render({ reports, acuteCrisis }) {
      // The inline check-in is not offered while urgent guidance is active.
      logActions.hidden = acuteCrisis;
      const state = JSON.stringify([reports, acuteCrisis]);
      if (state === rendered) {
        return;
      }
      rendered = state;
      const rows = reports.map((report) => entry(report, !acuteCrisis));
      list.replaceChildren(
        ...(rows.length > 0
          ? rows.slice(0, NIGHTS_SHOWN)
          : [el('li', { class: 'empty' }, 'Your logged nights will appear here.')]),
      );
      older.hidden = rows.length <= NIGHTS_SHOWN;
      olderSummary.textContent = `Older nights (${rows.length - NIGHTS_SHOWN})`;
      olderList.replaceChildren(...rows.slice(NIGHTS_SHOWN));
    },
  };
}
