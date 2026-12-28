import type { UserProfile } from '../../../domain/types.ts';
import { el, field, runOnce, statusLine } from '../../dom.ts';
import type { DisplayPreferences, View, ViewModel } from '../../view.ts';
import { createGoalFields } from '../goal-fields.ts';
import { createReminderField } from '../reminder-field.ts';
import { saveProfile } from '../save-profile.ts';
import { createTonightPlanCard, type TonightPlanActions } from '../tonight-plan-card.ts';
import { createTriggerPicker } from '../trigger-picker.ts';

interface GoalsDependencies extends TonightPlanActions {
  currentPreferences(): DisplayPreferences;
  onSaved(profile: UserProfile): Promise<void>;
}

export interface GoalsSpace extends View {
  /** Abandons unsaved changes, so they do not reappear the next time the space opens. */
  discardEdits(): void;
}

/** Tonight's plan, then every setting: the sleep goal, routine, triggers, reminder and tone. */
export function createGoalsSpace(dependencies: GoalsDependencies): GoalsSpace {
  const fields = createGoalFields();
  const routineNotes = el('textarea', { rows: 2, maxlength: 500 });
  const triggers = createTriggerPicker();
  const reminder = createReminderField('Pre-bedtime coach reminder');
  const tonightPlan = createTonightPlanCard(dependencies);
  const festiveSweater = el('input', { type: 'checkbox' });
  const intro = el('p', { class: 'hint' });
  const status = statusLine();
  const submit = el('button', { type: 'submit', class: 'button button-primary' });
  let model: ViewModel | null = null;
  let routineEdited = false;
  let sweaterEdited = false;

  const form = el(
    'form',
    { novalidate: true },
    fields.identityGrid(),
    field('Wind-down routine (optional)', routineNotes).element,
    el('fieldset', {}, el('legend', {}, 'What usually keeps you up?'), triggers.element),
    reminder.element,
    fields.parts.playfulMode,
    el(
      'label',
      { class: 'checkbox' },
      festiveSweater,
      el('span', {}, 'Festive sweater — adds holiday knitwear to your avatar during the day'),
    ),
    el('div', { class: 'actions' }, submit),
    status.element,
  );
  const element = el('div', { class: 'goals-space' }, tonightPlan.element, intro, form);

  routineNotes.addEventListener('input', () => {
    routineEdited = true;
  });
  festiveSweater.addEventListener('input', () => {
    sweaterEdited = true;
  });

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
    triggers.show(profile.commonTriggers);
    reminder.show(profile.reminderLeadMinutes);
  }

  function discardEdits(): void {
    routineEdited = false;
    sweaterEdited = false;
    triggers.discardEdits();
    reminder.discardEdits();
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
      commonTriggers: triggers.selected(),
      reminderLeadMinutes: reminder.leadMinutes(),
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
      tonightPlan.render(next);
      show();
    },
    discardEdits,
  };
}
