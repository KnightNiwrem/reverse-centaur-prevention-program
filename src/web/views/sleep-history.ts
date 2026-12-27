import type { SleepReport } from '../../domain/types.ts';
import { api } from '../api.ts';
import { button, el, runOnce, statusLine } from '../dom.ts';
import {
  CAUSE_LABELS,
  formatDuration,
  formatLocalDate,
  formatScore,
  QUALITY_LABELS,
  STAGE_LABELS,
} from '../format.ts';
import type { View } from '../view.ts';

interface SleepHistoryDependencies {
  editReport(report: SleepReport): void;
  onDeleted(): Promise<void>;
}

export function createSleepHistory(dependencies: SleepHistoryDependencies): View {
  const status = statusLine();
  const list = el('ol', { class: 'entry-list' });
  const summary = el('summary', {}, el('h2', {}, 'Recent nights'));
  const disclosure = el('details', {}, summary, list, status.element);
  const element = el('section', { class: 'card history-card' }, disclosure);
  let renderedNightMode: boolean | null = null;

  function entry(report: SleepReport): HTMLElement {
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
        `${formatScore(report.scoreBeforeHundredths)} → ${formatScore(report.scoreAfterHundredths)} · ${STAGE_LABELS[report.stageAfter]}`,
      ),
      el(
        'div',
        { class: 'actions' },
        button('Edit', () => dependencies.editReport(report), {
          class: 'button button-quiet',
          'aria-label': `Edit ${date}`,
        }),
        button(
          'Delete',
          (trigger) => {
            if (
              !window.confirm(`Delete the check-in for ${date}? Later scores are recalculated.`)
            ) {
              return;
            }
            void runOnce(trigger, status, async () => {
              await api.deleteCheckIn(report.localDate);
              await dependencies.onDeleted();
              status.show(`Deleted ${date}.`);
            });
          },
          { class: 'button button-quiet button-danger', 'aria-label': `Delete ${date}` },
        ),
      ),
    );
  }

  return {
    element,
    render({ dashboard, nightMode }) {
      // Collapse at night, without overriding a choice the user makes afterwards.
      if (renderedNightMode !== nightMode) {
        disclosure.open = !nightMode;
        renderedNightMode = nightMode;
      }
      const reports = dashboard.recentReports;
      list.replaceChildren(
        ...(reports.length > 0
          ? reports.map(entry)
          : [el('li', { class: 'empty' }, 'Your logged nights will appear here.')]),
      );
    },
  };
}
