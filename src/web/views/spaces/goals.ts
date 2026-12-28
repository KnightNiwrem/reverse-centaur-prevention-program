import type { UserProfile } from '../../../domain/types.ts';
import { el, field, runOnce, statusLine } from '../../dom.ts';
import type { DisplayPreferences, View, ViewModel } from '../../view.ts';
import { createGoalFields } from '../goal-fields.ts';
import { saveProfile } from '../save-profile.ts';

interface GoalsDependencies {
  currentPreferences(): DisplayPreferences;
  onSaved(profile: UserProfile): Promise<void>;
}

export interface GoalsSpace extends View {
  /** Abandons unsaved changes, so they do not reappear the next time the space opens. */
  discardEdits(): void;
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

/** Every setting: the sleep goal, routine, triggers and how playful the stable is. */
export function createGoalsSpace(dependencies: GoalsDependencies): GoalsSpace {
  const fields = createGoalFields();
  const routineNotes = el('textarea', { rows: 2, maxlength: 500 });
  const triggerList = el('div', { class: 'chip-group' });
  const festiveSweater = el('input', { type: 'checkbox' });
  const intro = el('p', { class: 'hint' });
  const status = statusLine();
  const submit = el('button', { type: 'submit', class: 'button button-primary' });
  let model: ViewModel | null = null;
  let routineEdited = false;
  let sweaterEdited = false;
  let triggersEdited = false;
  let triggerInputs: HTMLInputElement[] = [];

  const form = el(
    'form',
    { novalidate: true },
    fields.elements.identity,
    field('Wind-down routine (optional)', routineNotes).element,
    el('fieldset', {}, el('legend', {}, 'What usually keeps you up?'), triggerList),
    fields.elements.playfulMode,
    el(
      'label',
      { class: 'checkbox' },
      festiveSweater,
      el('span', {}, 'Festive sweater — adds holiday knitwear to your avatar during the day'),
    ),
    el('div', { class: 'actions' }, submit),
    status.element,
  );
  const element = el('div', { class: 'goals-space' }, intro, form);

  routineNotes.addEventListener('input', () => {
    routineEdited = true;
  });
  festiveSweater.addEventListener('input', () => {
    sweaterEdited = true;
  });
  triggerList.addEventListener('input', () => {
    triggersEdited = true;
  });

  function showTriggers(selected: string[]): void {
    // Keep triggers saved elsewhere, so saving this form never drops them.
    const triggers = [...new Set([...COMMON_TRIGGERS, ...selected])];
    if (triggers.join('\n') !== triggerInputs.map((input) => input.value).join('\n')) {
      triggerInputs = triggers.map((trigger) => el('input', { type: 'checkbox', value: trigger }));
      triggerList.replaceChildren(
        ...triggerInputs.map((input) =>
          el('label', { class: 'chip' }, input, el('span', {}, input.value)),
        ),
      );
    }
    for (const input of triggerInputs) {
      input.checked = selected.includes(input.value);
    }
  }

  function show(): void {
    if (!model) {
      return;
    }
    const { profile } = model.dashboard;
    intro.textContent = profile.onboarded
      ? 'Changes apply to future check-ins. Past nights keep the goal and time zone they were logged with.'
      : 'Set your sleep target and bedtime window so the coach knows what a good night looks like for you.';
    submit.textContent = profile.onboarded ? 'Save settings' : 'Save sleep goal';
    fields.fill(profile);
    if (!routineEdited) {
      routineNotes.value = profile.routineNotes;
    }
    if (!sweaterEdited) {
      festiveSweater.checked = model.preferences.festiveSweater;
    }
    if (!triggersEdited) {
      showTriggers(profile.commonTriggers);
    }
  }

  function discardEdits(): void {
    routineEdited = false;
    sweaterEdited = false;
    triggersEdited = false;
    fields.discardEdits();
    status.clear();
    show();
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const values = fields.read();
    if (!values) {
      status.show('Check the highlighted fields.', 'error');
      return;
    }
    const input = {
      ...values,
      routineNotes: routineNotes.value.trim(),
      commonTriggers: triggerInputs.filter((input) => input.checked).map((input) => input.value),
      nightModeOverride: dependencies.currentPreferences().nightModeOverride,
      festiveSweater: festiveSweater.checked,
    };
    void runOnce(submit, status, async () => {
      const saved = await saveProfile(input, fields);
      discardEdits();
      status.show('Saved.');
      await dependencies.onSaved(saved);
    });
  });

  return {
    element,
    render(next) {
      model = next;
      show();
    },
    discardEdits,
  };
}
