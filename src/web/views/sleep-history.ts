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

/** Older nights fold away, so the card cannot grow into a second page. */
const NIGHTS_SHOWN = 3;

interface SleepHistoryDependencies {
  editReport(report: SleepReport): void;
  onDeleted(): Promise<void>;
}

export function createSleepHistory(dependencies: SleepHistoryDependencies): View {
  const status = statusLine();
  const list = el('ol', { class: 'entry-list' });
  const heading = el('h2', {}, 'Recent nights');
  const olderList = el('ol', { class: 'entry-list' });
  const olderSummary = el('summary', {});
  const olderDisclosure = el('details', {}, olderSummary, olderList);
  const disclosure = el(
    'details',
    {},
    el('summary', {}, heading),
    list,
    olderDisclosure,
    status.element,
  );
  const element = el('section', { class: 'card history-card' }, disclosure);
  let renderedFolded: boolean | null = null;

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
          class: 'button button-row',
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
          { class: 'button button-row button-danger', 'aria-label': `Delete ${date}` },
        ),
      ),
    );
  }

  return {
    element,
    render({ dashboard, nightMode, compactLayout }) {
      // Collapse at night and on phones, without overriding a choice the user makes afterwards.
      const folded = nightMode || compactLayout;
      if (renderedFolded !== folded) {
        disclosure.open = !folded;
        renderedFolded = folded;
      }
      const reports = dashboard.recentReports;
      heading.textContent = reports.length ? `Recent nights (${reports.length})` : 'Recent nights';
      list.replaceChildren(
        ...(reports.length > 0
          ? reports.slice(0, NIGHTS_SHOWN).map(entry)
          : [el('li', { class: 'empty' }, 'Your logged nights will appear here.')]),
      );
      const older = reports.slice(NIGHTS_SHOWN);
      olderDisclosure.hidden = older.length === 0;
      olderSummary.textContent = `Earlier nights (${older.length})`;
      olderList.replaceChildren(...older.map(entry));
    },
  };
}
