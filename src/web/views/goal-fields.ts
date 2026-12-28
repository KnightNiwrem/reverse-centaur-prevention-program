import type { GoalSetupPrefill, UserProfile } from '../../domain/types.ts';
import { el, field } from '../dom.ts';
import { isValidTimeZone, parseDurationMinutes } from '../format.ts';

/** The sleep-goal settings shared by the inline widget and the Sleep Goals space. */
type GoalValues = Pick<
  UserProfile,
  'displayName' | 'timezone' | 'goalMinutes' | 'bedtimeStart' | 'bedtimeEnd' | 'playfulMode'
>;

let nextFieldsId = 0;

export function createGoalFields() {
  nextFieldsId += 1;
  const timezoneListId = `timezone-options-${nextFieldsId}`;
  const displayName = el('input', { type: 'text', maxlength: 60, autocomplete: 'nickname' });
  const timezone = el('input', { type: 'text', list: timezoneListId, autocomplete: 'off' });
  const goalHours = el('input', { type: 'number', min: 0, max: 24, inputmode: 'numeric' });
  const goalMinutes = el('input', { type: 'number', min: 0, max: 59, inputmode: 'numeric' });
  const bedtimeStart = el('input', { type: 'time' });
  const bedtimeEnd = el('input', { type: 'time' });
  const playfulMode = el('input', { type: 'checkbox' });

  const fields = {
    displayName: field('Name (optional)', displayName),
    timezone: field('Time zone', timezone, 'Detected automatically. Change if needed.'),
    goalHours: field('Sleep goal (hours)', goalHours),
    goalRemainder: field('Minutes', goalMinutes),
    bedtimeStart: field('Bedtime', bedtimeStart),
    bedtimeEnd: field('Wake time', bedtimeEnd),
  };
  /** Controls the user has changed since the last save, which new data must not overwrite. */
  const edited = new Set<HTMLInputElement>();
  for (const control of [
    displayName,
    timezone,
    goalHours,
    goalMinutes,
    bedtimeStart,
    bedtimeEnd,
    playfulMode,
  ]) {
    control.addEventListener('input', () => edited.add(control));
  }

  function setText(control: HTMLInputElement, value: string): void {
    if (!edited.has(control) && control.value !== value) {
      control.value = value;
    }
  }

  function clearErrors(): void {
    for (const entry of Object.values(fields)) {
      entry.setError(null);
    }
  }

  /** Each part on its own, for a form that lays them out itself. */
  const parts = {
    displayName: fields.displayName.element,
    timezone: el(
      'div',
      {},
      fields.timezone.element,
      el(
        'datalist',
        { id: timezoneListId },
        ...Intl.supportedValuesOf('timeZone').map((name) => el('option', { value: name })),
      ),
    ),
    goal: el(
      'div',
      { class: 'field-pair' },
      fields.goalHours.element,
      fields.goalRemainder.element,
    ),
    bedtimeWindow: el(
      'div',
      { class: 'field-pair' },
      fields.bedtimeStart.element,
      fields.bedtimeEnd.element,
    ),
    playfulMode: el(
      'label',
      { class: 'checkbox' },
      playfulMode,
      el('span', {}, 'Playful mode: AI jokes and the odd Chief Safety Mare'),
    ),
  };

  return {
    parts,
    /** Every setting but playful mode, in the compact order the settings forms use. */
    identityGrid(): HTMLElement {
      return el(
        'div',
        { class: 'field-grid' },
        parts.displayName,
        parts.timezone,
        parts.goal,
        parts.bedtimeWindow,
      );
    },
    /** The goal as typed so far, or `null` while it does not add up. */
    typedGoalMinutes: () => parseDurationMinutes(goalHours.value, goalMinutes.value),
    /** Takes a goal picked from a shortcut as the user's own answer. */
    chooseGoal(totalMinutes: number): void {
      goalHours.value = String(Math.floor(totalMinutes / 60));
      goalMinutes.value = String(totalMinutes % 60);
      edited.add(goalHours).add(goalMinutes);
      fields.goalHours.setError(null);
    },
    /** Shows the saved profile, overlaid with what the coach heard, in every untouched field. */
    fill(profile: UserProfile, prefill: GoalSetupPrefill = {}): void {
      const detectedTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const shown = { ...profile, ...prefill };
      setText(displayName, shown.displayName);
      setText(timezone, profile.onboarded ? profile.timezone : detectedTimezone);
      setText(goalHours, String(Math.floor(shown.goalMinutes / 60)));
      setText(goalMinutes, String(shown.goalMinutes % 60));
      setText(bedtimeStart, shown.bedtimeStart);
      setText(bedtimeEnd, shown.bedtimeEnd);
      if (!edited.has(playfulMode)) {
        playfulMode.checked = profile.playfulMode;
      }
    },
    /** Forgets what was typed, so the next `fill` shows saved values again. */
    discardEdits(): void {
      edited.clear();
      clearErrors();
    },
    /** Returns the values when every field is valid, otherwise marks the errors. */
    read(): GoalValues | null {
      clearErrors();
      const goal = parseDurationMinutes(goalHours.value, goalMinutes.value);
      let valid = true;
      const reject = (target: keyof typeof fields, message: string) => {
        fields[target].setError(message);
        valid = false;
      };
      if (!isValidTimeZone(timezone.value.trim())) {
        reject('timezone', 'Enter a valid time zone like America/New_York or Asia/Singapore.');
      }
      if (goal === null || goal === 0) {
        reject('goalHours', 'Enter a goal between 1 minute and 24 hours.');
      }
      if (!bedtimeStart.value) {
        reject('bedtimeStart', 'Choose a bedtime.');
      }
      if (!bedtimeEnd.value) {
        reject('bedtimeEnd', 'Choose a wake time.');
      }
      if (!valid || goal === null) {
        return null;
      }
      return {
        displayName: displayName.value.trim(),
        timezone: timezone.value.trim(),
        goalMinutes: goal,
        bedtimeStart: bedtimeStart.value,
        bedtimeEnd: bedtimeEnd.value,
        playfulMode: playfulMode.checked,
      };
    },
    showServerErrors(fieldErrors: Record<string, string>): void {
      const targets = { ...fields, goalMinutes: fields.goalHours };
      for (const [name, entry] of Object.entries(targets)) {
        if (fieldErrors[name]) {
          entry.setError(fieldErrors[name]);
        }
      }
    },
  };
}

export type GoalFields = ReturnType<typeof createGoalFields>;
