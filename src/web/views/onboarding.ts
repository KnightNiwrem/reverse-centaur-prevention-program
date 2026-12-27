import type { UserProfile } from '../../domain/types.ts';
import { ApiError, api } from '../api.ts';
import { button, el, field, runOnce, scrollToElement, statusLine } from '../dom.ts';
import { isValidTimeZone, parseDurationMinutes } from '../format.ts';
import type { DisplayPreferences, View, ViewModel } from '../view.ts';
import { centaurComparisonFigures } from './centaur-comparison.ts';

interface SettingsDependencies {
  currentPreferences(): DisplayPreferences;
  onSaved(): Promise<void>;
  startDemoTour(): void;
}

export interface SettingsView extends View {
  open(): void;
}

const COMMON_TRIGGERS = [
  'Coding agents still running',
  'Brilliant project ideas',
  'Racing thoughts',
  'Doomscrolling',
  'Work deadlines',
  'Late caffeine',
  'Stress or worry',
];

/** A welcome on the first visit, then the onboarding form, which doubles as settings afterwards. */
export function createSettingsView(dependencies: SettingsDependencies): SettingsView {
  const displayName = el('input', { type: 'text', maxlength: 60, autocomplete: 'nickname' });
  const timezone = el('input', { type: 'text', list: 'timezone-options', autocomplete: 'off' });
  const goalHours = el('input', { type: 'number', min: 0, max: 24, inputmode: 'numeric' });
  const goalMinutes = el('input', { type: 'number', min: 0, max: 59, inputmode: 'numeric' });
  const bedtimeStart = el('input', { type: 'time' });
  const bedtimeEnd = el('input', { type: 'time' });
  const routineNotes = el('textarea', { rows: 2, maxlength: 500 });
  const playfulMode = el('input', { type: 'checkbox' });
  const triggerList = el('div', { class: 'chip-group' });
  const status = statusLine();
  let triggerInputs: HTMLInputElement[] = [];

  const fields = {
    displayName: field(
      'What should the stablekeeper call you?',
      displayName,
      'A nickname is fine.',
    ),
    timezone: field('Timezone', timezone, 'Detected from your browser. Edit if it is wrong.'),
    goalHours: field('Sleep goal: hours', goalHours),
    goalRemainder: field('and minutes', goalMinutes),
    bedtimeStart: field('Bedtime', bedtimeStart),
    bedtimeEnd: field('Wake time', bedtimeEnd),
    routineNotes: field('Wind-down routine (optional)', routineNotes),
  };
  const serverFieldNames = { ...fields, goalMinutes: fields.goalHours };

  const title = el('h2', { tabindex: -1 });
  const intro = el('p', { class: 'hint' });
  const submit = el('button', { type: 'submit', class: 'button button-primary' });
  const cancel = button('Close', () => close(), { class: 'button button-quiet' });
  let dirty = false;
  let openedByUser = false;
  let model: ViewModel | null = null;

  const form = el(
    'form',
    { novalidate: true },
    el(
      'div',
      { class: 'field-grid' },
      fields.displayName.element,
      fields.timezone.element,
      el('div', { class: 'field-pair' }, fields.goalHours.element, fields.goalRemainder.element),
      el('div', { class: 'field-pair' }, fields.bedtimeStart.element, fields.bedtimeEnd.element),
    ),
    fields.routineNotes.element,
    el('fieldset', {}, el('legend', {}, 'What usually keeps you up?'), triggerList),
    el(
      'label',
      { class: 'checkbox' },
      playfulMode,
      el('span', {}, 'Playful mode: horse jokes and the occasional Chief Safety Mare'),
    ),
    el(
      'datalist',
      { id: 'timezone-options' },
      ...Intl.supportedValuesOf('timeZone').map((name) => el('option', { value: name })),
    ),
    el('div', { class: 'actions' }, submit, cancel),
    status.element,
  );
  const formCard = el('section', { class: 'card settings-card', hidden: true }, title, intro, form);
  const welcomePortraits = el('div', { class: 'comparison' });
  const welcomeCard = el(
    'section',
    { class: 'card welcome-card', 'aria-labelledby': 'welcome-hook', hidden: true },
    welcomePortraits,
    el(
      'div',
      {},
      el(
        'h2',
        { id: 'welcome-hook' },
        'Sleep well and become a centaur. Let AI run your nights and become a reverse centaur.',
      ),
      el(
        'div',
        { class: 'actions' },
        button('Watch the 90-second tour', () => dependencies.startDemoTour(), {
          class: 'button button-primary',
        }),
        button('Set up my stable', () => open()),
      ),
    ),
  );
  const element = el('div', {}, welcomeCard, formCard);
  /** The lighting the welcome portraits were drawn for, or `null` when they are not on the page. */
  let welcomeNightMode: boolean | null = null;

  /** A first visit shows the welcome; the form appears only when asked for. */
  function showCards(): void {
    const onboarded = model?.dashboard.profile.onboarded ?? false;
    const welcoming = model !== null && !onboarded && !openedByUser;
    const nightMode = welcoming ? (model?.nightMode ?? false) : null;
    if (nightMode !== welcomeNightMode) {
      welcomeNightMode = nightMode;
      welcomePortraits.replaceChildren(
        ...(nightMode === null ? [] : centaurComparisonFigures(nightMode)),
      );
    }
    welcomeCard.hidden = !welcoming;
    formCard.hidden = !openedByUser;
  }

  function open(): void {
    openedByUser = true;
    // Edits abandoned with "Close" must not reappear.
    if (!dirty && model) {
      fill(model.dashboard.profile);
    }
    showCards();
    scrollToElement(formCard);
    title.focus({ preventScroll: true });
  }

  function fill(profile: UserProfile): void {
    const detectedTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    displayName.value = profile.displayName;
    timezone.value = profile.onboarded ? profile.timezone : detectedTimezone;
    goalHours.value = String(Math.floor(profile.goalMinutes / 60));
    goalMinutes.value = String(profile.goalMinutes % 60);
    bedtimeStart.value = profile.bedtimeStart;
    bedtimeEnd.value = profile.bedtimeEnd;
    routineNotes.value = profile.routineNotes;
    playfulMode.checked = profile.playfulMode;

    // Keep triggers saved elsewhere, so saving this form never drops them.
    const triggers = [...new Set([...COMMON_TRIGGERS, ...profile.commonTriggers])];
    triggerInputs = triggers.map((trigger) => {
      const input = el('input', { type: 'checkbox', value: trigger });
      input.checked = profile.commonTriggers.includes(trigger);
      return input;
    });
    triggerList.replaceChildren(
      ...triggerInputs.map((input) =>
        el('label', { class: 'chip' }, input, el('span', {}, input.value)),
      ),
    );
  }

  function close(): void {
    openedByUser = false;
    dirty = false;
    status.clear();
    for (const entry of Object.values(fields)) {
      entry.setError(null);
    }
    showCards();
  }

  /** Returns the sleep goal in minutes when every field is valid, otherwise marks the errors. */
  function validate(): number | null {
    for (const entry of Object.values(fields)) {
      entry.setError(null);
    }
    const goal = parseDurationMinutes(goalHours.value, goalMinutes.value);
    let valid = true;
    const reject = (target: keyof typeof fields, message: string) => {
      fields[target].setError(message);
      valid = false;
    };
    if (!isValidTimeZone(timezone.value.trim())) {
      reject('timezone', 'Use an IANA timezone such as Asia/Singapore or Europe/London.');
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
    return valid ? goal : null;
  }

  form.addEventListener('input', () => {
    dirty = true;
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const goal = validate();
    if (goal === null) {
      status.show('Check the highlighted fields.', 'error');
      return;
    }
    void runOnce(submit, status, async () => {
      try {
        await api.saveProfile({
          displayName: displayName.value.trim(),
          timezone: timezone.value.trim(),
          goalMinutes: goal,
          bedtimeStart: bedtimeStart.value,
          bedtimeEnd: bedtimeEnd.value,
          routineNotes: routineNotes.value.trim(),
          commonTriggers: triggerInputs
            .filter((input) => input.checked)
            .map((input) => input.value),
          playfulMode: playfulMode.checked,
          ...dependencies.currentPreferences(),
        });
      } catch (error) {
        if (error instanceof ApiError) {
          for (const [name, entry] of Object.entries(serverFieldNames)) {
            entry.setError(error.fieldErrors[name] ?? null);
          }
        }
        throw error;
      }
      dirty = false;
      openedByUser = false;
      await dependencies.onSaved();
    });
  });

  return {
    element,
    render(next) {
      model = next;
      const { profile } = next.dashboard;
      title.textContent = profile.onboarded ? 'Stable settings' : 'Welcome to the stable';
      intro.textContent = profile.onboarded
        ? 'Changes apply to future check-ins. Past nights keep the goal and timezone they had.'
        : 'Set a sleep goal so the stablekeeper knows what a good night looks like for you.';
      submit.textContent = profile.onboarded ? 'Save settings' : 'Open my stable';
      cancel.hidden = !profile.onboarded;
      showCards();
      if (!dirty) {
        fill(profile);
      }
    },
    open,
  };
}
