import type { ScheduleOverride } from '../../domain/types.ts';
import { button, el, runOnce, statusLine } from '../dom.ts';
import { formatBedtimeWindow, formatDuration, formatLocalDate } from '../format.ts';
import type { View, ViewModel } from '../view.ts';

export interface TonightPlanActions {
  /** Opens the adjustment form, for tonight unless a night is named. */
  adjust(localDate?: string): void;
  reset(localDate: string): Promise<void>;
}

/** What bedtime is tonight and which nights ahead differ from the regular schedule. */
export function createTonightPlanCard(actions: TonightPlanActions): View {
  const heading = el('h3', { tabindex: -1 }, 'Tonight’s plan');
  const body = el('div', {});
  const status = statusLine();
  const element = el('section', { class: 'tonight-card' }, heading, body, status.element);
  /** What the card was last built from, so that unrelated renders keep focus where it is. */
  let rendered: string | null = null;

  function planActions(
    override: ScheduleOverride,
    todayLocalDate: string,
    acuteCrisis: boolean,
  ): HTMLElement {
    const date = formatLocalDate(override.localDate);
    return el(
      'div',
      { class: 'actions' },
      // A night already under way can be reset, but the server no longer accepts edits to it.
      !acuteCrisis &&
        override.localDate >= todayLocalDate &&
        button('Edit', () => actions.adjust(override.localDate), {
          class: 'button button-row',
          'aria-label': `Edit ${date}`,
        }),
      button(
        'Reset to regular',
        (trigger) =>
          void runOnce(trigger, status, async () => {
            await actions.reset(override.localDate);
            heading.focus({ preventScroll: true });
          }),
        { class: 'button button-row', 'aria-label': `Reset to regular: ${date}` },
      ),
    );
  }

  function planSummary(override: ScheduleOverride): string {
    return `${formatBedtimeWindow(override.bedtimeStart, override.bedtimeEnd)} · ${override.reason}`;
  }

  function content({ dashboard, tonight, acuteCrisis }: ViewModel): HTMLElement[] {
    const { profile, todayLocalDate, upcomingOverrides } = dashboard;
    const regular = formatBedtimeWindow(profile.bedtimeStart, profile.bedtimeEnd);
    const active = tonight.override;
    const upcoming = upcomingOverrides.filter(
      (override) =>
        override.localDate >= todayLocalDate && override.localDate !== active?.localDate,
    );
    const shown: HTMLElement[] = [];
    if (active) {
      shown.push(el('p', { class: 'tonight-plan' }, planSummary(active)));
      if (active.goalMinutes !== null) {
        shown.push(el('p', { class: 'metric' }, `${formatDuration(active.goalMinutes)} target`));
      }
      if (active.note) {
        shown.push(el('p', {}, active.note));
      }
      shown.push(
        el(
          'p',
          { class: 'hint' },
          `Regular schedule (${regular}) resumes automatically afterward.`,
        ),
        planActions(active, todayLocalDate, acuteCrisis),
      );
    } else {
      shown.push(el('p', {}, `Following regular schedule (${regular}).`));
      if (!acuteCrisis) {
        shown.push(
          el(
            'div',
            { class: 'actions' },
            button('Adjust tonight only', () => actions.adjust()),
          ),
        );
      }
    }
    if (upcoming.length > 0) {
      shown.push(
        el('h4', {}, 'Coming up'),
        el(
          'ul',
          { class: 'entry-list upcoming-nights' },
          ...upcoming.map((override) =>
            el(
              'li',
              { class: 'entry' },
              el(
                'p',
                {},
                el('time', { datetime: override.localDate }, formatLocalDate(override.localDate)),
                ` · ${planSummary(override)}`,
              ),
              planActions(override, todayLocalDate, acuteCrisis),
            ),
          ),
        ),
      );
    }
    return shown;
  }

  return {
    element,
    render(model) {
      const { dashboard, tonight, acuteCrisis } = model;
      const state = JSON.stringify([
        tonight.override,
        dashboard.upcomingOverrides,
        dashboard.profile.bedtimeStart,
        dashboard.profile.bedtimeEnd,
        dashboard.todayLocalDate,
        acuteCrisis,
      ]);
      if (state !== rendered) {
        rendered = state;
        body.replaceChildren(...content(model));
      }
    },
  };
}
