import type { SleepCauseCategory, SleepCheckInResponse, SleepReport } from '../../domain/types.ts';
import { api } from '../api.ts';
import { createFold, el, field, runOnce, scrollToElement, statusLine } from '../dom.ts';
import {
  CAUSE_LABELS,
  formatDuration,
  formatLocalDate,
  parseDurationMinutes,
  QUALITY_LABELS,
} from '../format.ts';
import { reportFor, type View, type ViewModel } from '../view.ts';

/** The check-in form's controls, as the text each one holds. */
export interface CheckInValues {
  hours: string;
  minutes: string;
  quality: string;
  causeCategory: string;
  aiUsageNote: string;
  interruptionNote: string;
  helpfulNote: string;
}

const BLANK_VALUES: CheckInValues = {
  hours: '',
  minutes: '',
  quality: '',
  causeCategory: '',
  aiUsageNote: '',
  interruptionNote: '',
  helpfulNote: '',
};

function storedValues(report: SleepReport | undefined): CheckInValues {
  if (!report) {
    return BLANK_VALUES;
  }
  return {
    hours: String(Math.floor(report.durationMinutes / 60)),
    minutes: String(report.durationMinutes % 60),
    quality: String(report.quality),
    causeCategory: report.causeCategory,
    aiUsageNote: report.aiUsageNote,
    interruptionNote: report.interruptionNote,
    helpfulNote: report.helpfulNote,
  };
}

const NOTE_FIELDS = ['aiUsageNote', 'interruptionNote', 'helpfulNote'] as const;

/**
 * What the check-in form should show: the stored report for the selected date, overlaid with the
 * fields the user has changed. Untouched fields always follow the stored report, so saving an edit
 * cannot blank a note, and unsaved edits stay with the date they were typed for.
 */
export function createCheckInDrafts(findReport: (localDate: string) => SleepReport | undefined) {
  const editsByDate = new Map<string, Partial<CheckInValues>>();
  let selectedDate = '';
  let today = '';

  return {
    get selectedDate(): string {
      return selectedDate;
    },
    values(): CheckInValues {
      return { ...storedValues(findReport(selectedDate)), ...editsByDate.get(selectedDate) };
    },
    edit(name: keyof CheckInValues, value: string): void {
      editsByDate.set(selectedDate, { ...editsByDate.get(selectedDate), [name]: value });
    },
    /** Switches dates. Returns the date whose unsaved edits were set aside, if any. */
    select(localDate: string): string | null {
      if (localDate === selectedDate) {
        return null;
      }
      const previousDate = selectedDate;
      const edits = editsByDate.get(previousDate);
      selectedDate = localDate;
      if (!edits) {
        return null;
      }
      // Moving a new entry to another unlogged date corrects its date, so the typing moves too.
      if (!findReport(previousDate) && !findReport(localDate) && !editsByDate.has(localDate)) {
        editsByDate.delete(previousDate);
        editsByDate.set(localDate, edits);
        return null;
      }
      return previousDate;
    },
    /** Follows "today" across midnight, but keeps a date with edits or one picked on purpose. */
    followToday(nextToday: string): void {
      if (selectedDate === '' || (selectedDate === today && !editsByDate.has(selectedDate))) {
        selectedDate = nextToday;
      }
      today = nextToday;
    },
    /** Drops the edits that were saved; anything typed while the save was in flight stays. */
    markSaved(localDate: string, submitted: CheckInValues): void {
      const unsaved = Object.entries(editsByDate.get(localDate) ?? {}).filter(
        ([name, value]) => value.trim() !== submitted[name as keyof CheckInValues].trim(),
      );
      if (unsaved.length === 0) {
        editsByDate.delete(localDate);
      } else {
        editsByDate.set(localDate, Object.fromEntries(unsaved));
      }
    },
  };
}

interface CheckInDependencies {
  onSaved(response: SleepCheckInResponse): Promise<void>;
}

export interface CheckInView extends View {
  /** Loads a logged night into the form, unfolding the notes when one is about to be added. */
  edit(report: SleepReport, options?: { openNotes?: boolean }): void;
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
  const notesSummary = el('summary', {}, 'Add notes (optional)');
  const notes = el(
    'details',
    { class: 'notes' },
    notesSummary,
    field('AI use last night', aiUsageNote).element,
    field('Interruptions', interruptionNote).element,
    field('What helped', helpfulNote).element,
  );
  const textControls = { hours, minutes, aiUsageNote, interruptionNote, helpfulNote };
  const choiceControls = { quality: qualityInputs, causeCategory: causeInputs };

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
  // At night the form folds away, so bedtime does not open on a wall of fields.
  const fold = createFold('Log a morning check-in', 'check-in-fold', title, form);
  const element = el('section', { class: 'card check-in-card' }, fold.element);

  let model: ViewModel | null = null;
  const drafts = createCheckInDrafts((localDate) =>
    model ? reportFor(model, localDate) : undefined,
  );
  /** The logged night the notes section was last folded for. */
  let notesShownFor: string | null = null;

  function setValue(control: HTMLInputElement | HTMLTextAreaElement, value: string): void {
    // Rewriting an unchanged value would move the caret while the user types.
    if (control.value !== value) {
      control.value = value;
    }
  }

  function showDraft(): void {
    const values = drafts.values();
    setValue(wakeDate, drafts.selectedDate);
    for (const [name, control] of Object.entries(textControls)) {
      setValue(control, values[name as keyof typeof textControls]);
    }
    for (const [name, inputs] of Object.entries(choiceControls)) {
      for (const input of inputs) {
        input.checked = input.value === values[name as keyof typeof choiceControls];
      }
    }
    const existing = model && reportFor(model, drafts.selectedDate);
    existingNightHint.hidden = !existing;
    existingNightHint.textContent = existing
      ? `${formatLocalDate(existing.localDate)} is already logged (${formatDuration(existing.durationMinutes)}). Saving updates that night.`
      : '';
    submit.textContent = existing ? 'Update this night' : 'Log this night';
    const stored = storedValues(existing ?? undefined);
    const savedNotes = NOTE_FIELDS.filter((name) => stored[name]).length;
    notesSummary.textContent = savedNotes
      ? `Add notes (${savedNotes} saved)`
      : 'Add notes (optional)';
    const shownFor = existing ? existing.localDate : null;
    if (shownFor !== notesShownFor) {
      notesShownFor = shownFor;
      // Saved notes stay folded; unsaved typing must stay in sight.
      notes.open = NOTE_FIELDS.some((name) => values[name] !== stored[name]);
    }
  }

  function setChoiceError(target: HTMLElement, message: string | null): void {
    target.textContent = message ?? '';
    target.hidden = message === null;
  }

  /** Returns the request body when every field is valid, otherwise marks the errors. */
  function readInput() {
    const today = model?.dashboard.todayLocalDate ?? '';
    const values = drafts.values();
    const durationMinutes = parseDurationMinutes(values.hours, values.minutes);
    const { quality, causeCategory } = values;
    const dateIsValid = wakeDate.value !== '' && wakeDate.value <= today;

    dateField.setError(dateIsValid ? null : 'Choose today or an earlier date.');
    hoursField.setError(
      durationMinutes === null
        ? 'Enter whole hours and minutes, up to 24 hours. Use 0 if you did not sleep.'
        : null,
    );
    setChoiceError(qualityError, quality ? null : 'Rate the night from 1 to 5.');
    setChoiceError(causeError, isCause(causeCategory) ? null : 'Pick the closest reason.');

    if (!dateIsValid || durationMinutes === null || !quality || !isCause(causeCategory)) {
      return null;
    }
    return {
      values,
      input: {
        localDate: wakeDate.value,
        durationMinutes,
        quality: Number(quality),
        causeCategory,
        aiUsageNote: values.aiUsageNote.trim(),
        interruptionNote: values.interruptionNote.trim(),
        helpfulNote: values.helpfulNote.trim(),
      },
    };
  }

  form.addEventListener('input', (event) => {
    const target = event.target;
    for (const [name, control] of Object.entries(textControls)) {
      if (target === control) {
        drafts.edit(name as keyof typeof textControls, control.value);
        status.clear();
      }
    }
    for (const [name, inputs] of Object.entries(choiceControls)) {
      const chosen = inputs.find((input) => input === target);
      if (chosen) {
        drafts.edit(name as keyof typeof choiceControls, chosen.value);
        status.clear();
      }
    }
  });

  wakeDate.addEventListener('change', () => {
    // A cleared date is left for the user to finish; submitting it is rejected.
    if (!wakeDate.value) {
      return;
    }
    const setAside = drafts.select(wakeDate.value);
    showDraft();
    if (setAside) {
      status.show(
        `Your unsaved changes for ${formatLocalDate(setAside)} are kept. Switch back to that date to finish them.`,
      );
    } else {
      status.clear();
    }
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const submission = readInput();
    if (!submission) {
      status.show('Check the highlighted fields.', 'error');
      return;
    }
    void runOnce(submit, status, async () => {
      const response = await api.saveCheckIn(submission.input);
      const { report, unchanged } = response;
      drafts.markSaved(submission.input.localDate, submission.values);
      status.show(
        unchanged
          ? 'Already logged exactly like that. Nothing changed.'
          : `Saved ${formatDuration(report.durationMinutes)} for ${formatLocalDate(report.localDate)}.`,
      );
      await dependencies.onSaved(response);
    });
  });

  return {
    element,
    render(next) {
      model = next;
      wakeDate.max = next.dashboard.todayLocalDate;
      drafts.followToday(next.dashboard.todayLocalDate);
      fold.follow(next.nightMode);
      showDraft();
    },
    edit(report, { openNotes = false } = {}) {
      status.clear();
      drafts.select(report.localDate);
      showDraft();
      if (openNotes) {
        notes.open = true;
      }
      fold.open();
      scrollToElement(element);
      title.focus({ preventScroll: true });
    },
  };
}
