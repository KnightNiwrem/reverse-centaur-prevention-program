import { addDaysToLocalDate, isValidScheduleDate } from '../../../domain/dates.ts';
import type {
  ScheduleAdjustmentPrefill,
  ScheduleOverride,
  ScheduleOverrideInput,
} from '../../../domain/types.ts';
import { ApiError } from '../../api.ts';
import { button, el, field, runOnce, statusLine } from '../../dom.ts';
import { formatBedtimeWindow, parseDurationMinutes } from '../../format.ts';
import type { ViewModel } from '../../view.ts';
import { createWidgetFrame, dismissButton, type InlineWidget } from './widget-frame.ts';

const OCCASIONS = [
  'Late-night wedding / event',
  'Early morning / flight',
  'Late deadline',
  'Travel',
];

/** How far ahead the server accepts an adjustment. */
const DAYS_AHEAD = 14;
/** The server's shortest one-night sleep target. */
const SHORTEST_TARGET_MINUTES = 60;

interface ScheduleAdjustmentDependencies {
  /** Resolves to `null` when the page has moved to another profile meanwhile. */
  save(input: ScheduleOverrideInput): Promise<ScheduleOverride | null>;
  onSaved(override: ScheduleOverride): Promise<void>;
  onDismiss(): void;
}

export interface ScheduleAdjustmentWidget extends InlineWidget {
  /** `localDate` edits that night's saved plan; `prefill` is what the coach heard. */
  open(opening?: { localDate?: string; prefill?: ScheduleAdjustmentPrefill }): void;
}

/** Changes bedtime for one night, leaving the regular schedule alone. */
export function createScheduleAdjustmentWidget(
  dependencies: ScheduleAdjustmentDependencies,
): ScheduleAdjustmentWidget {
  const reason = el('input', { type: 'text', maxlength: 120, autocomplete: 'off' });
  const date = el('input', { type: 'date' });
  const bedtimeStart = el('input', { type: 'time' });
  const bedtimeEnd = el('input', { type: 'time' });
  const targetHours = el('input', { type: 'number', min: 0, max: 24, inputmode: 'numeric' });
  const targetMinutes = el('input', { type: 'number', min: 0, max: 59, inputmode: 'numeric' });
  const note = el('textarea', { rows: 2, maxlength: 500 });

  /** Named as the server names them, so its field errors land on the right control. */
  const fields = {
    reason: field('Occasion', reason),
    localDate: field('Night of', date, 'Tonight, or up to two weeks ahead.'),
    bedtimeStart: field('Adjusted bedtime', bedtimeStart),
    bedtimeEnd: field('Adjusted wake time', bedtimeEnd),
    goalMinutes: field('Target sleep (hours, optional)', targetHours),
    targetRemainder: field('Minutes', targetMinutes),
    note: field('Recovery note (optional)', note),
  };
  const occasionChips = OCCASIONS.map((occasion) =>
    button(
      occasion,
      () => {
        reason.value = occasion;
        edited.add(reason);
        fields.reason.setError(null);
        showPressedOccasion();
      },
      { class: 'chip-button occasion-chip', 'aria-pressed': 'false' },
    ),
  );
  const resumes = el('p', { class: 'hint' });
  const status = statusLine();
  const submit = el(
    'button',
    { type: 'submit', class: 'button button-primary' },
    'Save for this night',
  );

  let model: ViewModel | null = null;
  let prefill: ScheduleAdjustmentPrefill = {};
  let requestedDate: string | undefined;
  /** Controls the user has changed, which newer data must not overwrite. */
  const edited = new Set<EventTarget>();

  function discard(): void {
    prefill = {};
    requestedDate = undefined;
    edited.clear();
    status.clear();
    for (const entry of Object.values(fields)) {
      entry.setError(null);
    }
  }

  const form = el(
    'form',
    { novalidate: true },
    el(
      'div',
      { class: 'chip-group', role: 'group', 'aria-label': 'Quick occasions' },
      ...occasionChips,
    ),
    fields.reason.element,
    fields.localDate.element,
    el('div', { class: 'field-pair' }, fields.bedtimeStart.element, fields.bedtimeEnd.element),
    el('div', { class: 'field-pair' }, fields.goalMinutes.element, fields.targetRemainder.element),
    fields.note.element,
    resumes,
    el(
      'div',
      { class: 'actions' },
      submit,
      dismissButton(() => {
        discard();
        dependencies.onDismiss();
      }),
    ),
    status.element,
  );
  const frame = createWidgetFrame('schedule-widget', 'schedule', 'Adjust tonight’s plan', form);

  function showPressedOccasion(): void {
    for (const [index, chip] of occasionChips.entries()) {
      chip.setAttribute('aria-pressed', String(reason.value === OCCASIONS[index]));
    }
  }

  function setValue(control: HTMLInputElement | HTMLTextAreaElement, value: string): void {
    if (!edited.has(control) && control.value !== value) {
      control.value = value;
    }
  }

  /** Each untouched field shows what the coach heard, else that night's plan, else the usual. */
  function show(): void {
    if (!model) {
      return;
    }
    const { profile, todayLocalDate, upcomingOverrides } = model.dashboard;
    date.min = todayLocalDate;
    date.max = addDaysToLocalDate(todayLocalDate, DAYS_AHEAD);
    setValue(date, requestedDate ?? prefill.localDate ?? todayLocalDate);
    const saved = upcomingOverrides.find((override) => override.localDate === date.value);
    const target = prefill.goalMinutes ?? saved?.goalMinutes ?? null;
    setValue(reason, prefill.reason ?? saved?.reason ?? '');
    setValue(bedtimeStart, prefill.bedtimeStart ?? saved?.bedtimeStart ?? profile.bedtimeStart);
    setValue(bedtimeEnd, prefill.bedtimeEnd ?? saved?.bedtimeEnd ?? profile.bedtimeEnd);
    setValue(targetHours, target === null ? '' : String(Math.floor(target / 60)));
    setValue(targetMinutes, target === null ? '' : String(target % 60));
    setValue(note, prefill.note ?? saved?.note ?? '');
    resumes.textContent = `Regular schedule (${formatBedtimeWindow(profile.bedtimeStart, profile.bedtimeEnd)}) resumes automatically afterward.`;
    frame.setPrefilled(Object.keys(prefill).length > 0);
    showPressedOccasion();
  }

  function read(todayLocalDate: string): ScheduleOverrideInput | null {
    let valid = true;
    const check = (name: keyof typeof fields, passes: boolean, message: string) => {
      fields[name].setError(passes ? null : message);
      valid &&= passes;
    };
    const noTarget = !targetHours.value.trim() && !targetMinutes.value.trim();
    const goalMinutes = noTarget
      ? null
      : parseDurationMinutes(targetHours.value, targetMinutes.value);
    check('reason', reason.value.trim() !== '', 'Name the occasion, or tap one above.');
    check(
      'localDate',
      isValidScheduleDate(date.value, todayLocalDate, DAYS_AHEAD),
      'Pick a night from today to two weeks ahead.',
    );
    check('bedtimeStart', bedtimeStart.value !== '', 'Choose a bedtime.');
    check('bedtimeEnd', bedtimeEnd.value !== '', 'Choose a wake time.');
    check(
      'goalMinutes',
      noTarget || (goalMinutes !== null && goalMinutes >= SHORTEST_TARGET_MINUTES),
      'Enter between 1 and 24 hours, or leave it blank.',
    );
    return valid
      ? {
          localDate: date.value,
          bedtimeStart: bedtimeStart.value,
          bedtimeEnd: bedtimeEnd.value,
          goalMinutes,
          reason: reason.value.trim(),
          note: note.value.trim(),
        }
      : null;
  }

  function showServerErrors(fieldErrors: Record<string, string>): void {
    for (const [name, entry] of Object.entries(fields)) {
      if (fieldErrors[name]) {
        entry.setError(fieldErrors[name]);
      }
    }
  }

  form.addEventListener('input', (event) => {
    if (!event.target) {
      return;
    }
    edited.add(event.target);
    // Another night has its own saved plan to start from.
    if (event.target === date) {
      show();
    }
    showPressedOccasion();
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = model && read(model.dashboard.todayLocalDate);
    if (!input) {
      status.show('Check the highlighted fields.', 'error');
      return;
    }
    void runOnce(submit, status, async () => {
      const saved = await dependencies.save(input).catch((error: unknown) => {
        if (error instanceof ApiError) {
          showServerErrors(error.fieldErrors);
        }
        throw error;
      });
      if (saved) {
        discard();
        await dependencies.onSaved(saved);
      }
    });
  });

  return {
    element: frame.element,
    heading: frame.heading,
    render(next) {
      model = next;
      show();
    },
    open({ localDate, prefill: heard } = {}) {
      status.clear();
      if (localDate) {
        discard();
        requestedDate = localDate;
      } else if (heard) {
        // The newest words win over an earlier prefill, but never over the user's own typing.
        prefill = heard;
        requestedDate = undefined;
      } else {
        // Asked for directly, so this is about tonight.
        requestedDate = undefined;
        edited.delete(date);
        if (prefill.localDate !== model?.dashboard.todayLocalDate) {
          prefill = {};
        }
      }
      show();
    },
  };
}
