import type { CheckInFeedback, SleepCauseCategory, SleepReport } from '../../domain/types.ts';
import { api } from '../api.ts';
import { el, field, runOnce, scrollToElement, statusLine } from '../dom.ts';
import {
  CAUSE_LABELS,
  formatDuration,
  formatLocalDate,
  parseDurationMinutes,
  QUALITY_LABELS,
} from '../format.ts';
import { reportFor, type View, type ViewModel } from '../view.ts';

interface CheckInDependencies {
  onSaved(feedback: CheckInFeedback, localDate: string): Promise<void>;
}

export interface CheckInView extends View {
  edit(report: SleepReport): void;
}

function isCause(value: string): value is SleepCauseCategory {
  return Object.hasOwn(CAUSE_LABELS, value);
}

export function createCheckInView(dependencies: CheckInDependencies): CheckInView {
  const wakeDate = el('input', { type: 'date', required: true });
  const hours = el('input', { type: 'number', min: 0, max: 24, inputmode: 'numeric' });
  const minutes = el('input', { type: 'number', min: 0, max: 59, inputmode: 'numeric' });
  const qualityInputs = QUALITY_LABELS.map(({ quality }) =>
    el('input', { type: 'radio', name: 'quality', value: quality }),
  );
  const causeInputs = Object.keys(CAUSE_LABELS).map((cause) =>
    el('input', { type: 'radio', name: 'cause', value: cause }),
  );
  const aiUsageNote = el('textarea', { rows: 2, maxlength: 500 });
  const interruptionNote = el('textarea', { rows: 2, maxlength: 500 });
  const helpfulNote = el('textarea', { rows: 2, maxlength: 500 });
  const notes = el(
    'details',
    { class: 'notes' },
    el('summary', {}, 'Add notes (optional)'),
    field('AI use last night', aiUsageNote).element,
    field('Interruptions', interruptionNote).element,
    field('What helped', helpfulNote).element,
  );

  const dateField = field('Wake date', wakeDate, 'The morning you woke up.');
  const hoursField = field('Hours slept', hours);
  const minutesField = field('Minutes', minutes);
  const errorLine = () => el('p', { class: 'field-error', hidden: true });
  const qualityError = errorLine();
  const causeError = errorLine();
  const existingNightHint = el('p', { class: 'hint existing-night', hidden: true });
  const status = statusLine();
  const submit = el('button', { type: 'submit', class: 'button button-primary' }, 'Log this night');

  const form = el(
    'form',
    { novalidate: true },
    dateField.element,
    existingNightHint,
    el('div', { class: 'field-pair' }, hoursField.element, minutesField.element),
    el(
      'fieldset',
      {},
      el('legend', {}, 'Sleep quality'),
      el(
        'div',
        { class: 'quality-group' },
        ...qualityInputs.map((input, index) =>
          el(
            'label',
            { class: 'quality-option' },
            input,
            el('span', {}, el('b', {}, input.value), el('small', {}, QUALITY_LABELS[index].label)),
          ),
        ),
      ),
      qualityError,
    ),
    el(
      'fieldset',
      {},
      el('legend', {}, 'What was going on?'),
      el(
        'div',
        { class: 'chip-group' },
        ...causeInputs.map((input) =>
          el(
            'label',
            { class: 'chip' },
            input,
            el('span', {}, isCause(input.value) ? CAUSE_LABELS[input.value] : input.value),
          ),
        ),
      ),
      causeError,
    ),
    notes,
    el('div', { class: 'actions' }, submit),
    status.element,
  );
  const title = el('h2', { tabindex: -1 }, 'Sleep check-in');
  const element = el('section', { class: 'card check-in-card' }, title, form);

  let model: ViewModel | null = null;
  /** Whether the user has entered anything that a refresh or date change must not overwrite. */
  let dirty = false;
  /** The wake date whose saved report currently fills the form. */
  let loadedDate: string | null = null;

  function showExistingNight(): void {
    const existing = model && reportFor(model, wakeDate.value);
    existingNightHint.hidden = !existing;
    existingNightHint.textContent = existing
      ? `${formatLocalDate(existing.localDate)} is already logged (${formatDuration(existing.durationMinutes)}). Saving updates that night.`
      : '';
    submit.textContent = existing ? 'Update this night' : 'Log this night';
  }

  function fill(report: SleepReport): void {
    loadedDate = report.localDate;
    wakeDate.value = report.localDate;
    hours.value = String(Math.floor(report.durationMinutes / 60));
    minutes.value = String(report.durationMinutes % 60);
    for (const input of qualityInputs) {
      input.checked = Number(input.value) === report.quality;
    }
    for (const input of causeInputs) {
      input.checked = input.value === report.causeCategory;
    }
    aiUsageNote.value = report.aiUsageNote;
    interruptionNote.value = report.interruptionNote;
    helpfulNote.value = report.helpfulNote;
    notes.open = Boolean(report.aiUsageNote || report.interruptionNote || report.helpfulNote);
    showExistingNight();
  }

  function clear(): void {
    form.reset();
    notes.open = false;
    dirty = false;
    loadedDate = null;
    wakeDate.value = model?.dashboard.todayLocalDate ?? '';
    showExistingNight();
  }

  function setChoiceError(target: HTMLElement, message: string | null): void {
    target.textContent = message ?? '';
    target.hidden = message === null;
  }

  /** Returns the request body when every field is valid, otherwise marks the errors. */
  function readInput() {
    const today = model?.dashboard.todayLocalDate ?? '';
    const durationMinutes = parseDurationMinutes(hours.value, minutes.value);
    const quality = qualityInputs.find((input) => input.checked)?.value;
    const cause = causeInputs.find((input) => input.checked)?.value;
    const dateIsValid = wakeDate.value !== '' && wakeDate.value <= today;

    dateField.setError(dateIsValid ? null : 'Choose today or an earlier date.');
    hoursField.setError(
      durationMinutes === null
        ? 'Enter whole hours and minutes, up to 24 hours. Use 0 if you did not sleep.'
        : null,
    );
    setChoiceError(qualityError, quality ? null : 'Rate the night from 1 to 5.');
    setChoiceError(causeError, cause ? null : 'Pick the closest reason.');

    if (!dateIsValid || durationMinutes === null || !quality || !cause || !isCause(cause)) {
      return null;
    }
    return {
      localDate: wakeDate.value,
      durationMinutes,
      quality: Number(quality),
      causeCategory: cause,
      aiUsageNote: aiUsageNote.value.trim(),
      interruptionNote: interruptionNote.value.trim(),
      helpfulNote: helpfulNote.value.trim(),
    };
  }

  form.addEventListener('input', (event) => {
    if (event.target !== wakeDate) {
      dirty = true;
      status.clear();
    }
  });

  wakeDate.addEventListener('change', () => {
    const existing = model && reportFor(model, wakeDate.value);
    if (existing && !dirty) {
      fill(existing);
      return;
    }
    // Another night's saved values must not be carried over to this date by accident.
    if (loadedDate && !dirty) {
      const chosenDate = wakeDate.value;
      clear();
      wakeDate.value = chosenDate;
    }
    showExistingNight();
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const input = readInput();
    if (!input) {
      status.show('Check the highlighted fields.', 'error');
      return;
    }
    void runOnce(submit, status, async () => {
      const { feedback, unchanged, report } = await api.saveCheckIn(input);
      clear();
      status.show(
        unchanged
          ? 'Already logged exactly like that. Nothing changed.'
          : `Saved ${formatDuration(report.durationMinutes)} for ${formatLocalDate(report.localDate)}.`,
      );
      await dependencies.onSaved(feedback, report.localDate);
    });
  });

  return {
    element,
    render(next) {
      model = next;
      const today = next.dashboard.todayLocalDate;
      wakeDate.max = today;
      if (loadedDate && !reportFor(next, loadedDate)) {
        clear();
      }
      if (!dirty) {
        // Follow "today" across midnight, but keep a past date the user picked on purpose.
        if (!wakeDate.value || wakeDate.value === wakeDate.dataset.today) {
          wakeDate.value = today;
        }
      }
      wakeDate.dataset.today = today;
      showExistingNight();
    },
    edit(report) {
      status.clear();
      fill(report);
      dirty = true;
      scrollToElement(element);
      title.focus({ preventScroll: true });
    },
  };
}
