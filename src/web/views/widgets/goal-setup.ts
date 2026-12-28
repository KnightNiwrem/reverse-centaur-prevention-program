import type { GoalSetupPrefill, UserProfile } from '../../../domain/types.ts';
import { button, el, field, runOnce, statusLine } from '../../dom.ts';
import type { DisplayPreferences, ViewModel } from '../../view.ts';
import { createGoalFields } from '../goal-fields.ts';
import { saveProfile } from '../save-profile.ts';
import { createWidgetFrame, dismissButton, type InlineWidget } from './widget-frame.ts';

interface GoalSetupDependencies {
  currentPreferences(): DisplayPreferences;
  onSaved(profile: UserProfile): Promise<void>;
  openAllSettings(): void;
  onDismiss(): void;
}

export interface GoalSetupWidget extends InlineWidget {
  open(opening?: { prefill?: GoalSetupPrefill }): void;
}

/** The compact sleep-goal form that the coach, or a first visitor, opens in the chat. */
export function createGoalSetupWidget(dependencies: GoalSetupDependencies): GoalSetupWidget {
  const fields = createGoalFields();
  const routineNotes = el('textarea', { rows: 2, maxlength: 500 });
  const routineField = field('Wind-down routine', routineNotes);
  const status = statusLine();
  const submit = el(
    'button',
    { type: 'submit', class: 'button button-primary' },
    'Save sleep goal',
  );
  let model: ViewModel | null = null;
  let prefill: GoalSetupPrefill = {};
  let routineEdited = false;

  function discard(): void {
    prefill = {};
    routineEdited = false;
    fields.discardEdits();
    status.clear();
  }

  const form = el(
    'form',
    { novalidate: true },
    fields.identityGrid(),
    routineField.element,
    fields.parts.playfulMode,
    el(
      'div',
      { class: 'actions' },
      submit,
      button('All settings', () => dependencies.openAllSettings(), {
        class: 'button button-quiet',
      }),
      dismissButton(() => {
        discard();
        dependencies.onDismiss();
      }),
    ),
    status.element,
  );
  const frame = createWidgetFrame('goal-widget', 'goals', 'Sleep goals', form);

  function show(): void {
    if (!model) {
      return;
    }
    const { profile } = model.dashboard;
    fields.fill(profile, prefill);
    // Only shown when the coach heard a routine, so nothing is saved unseen.
    routineField.element.hidden = prefill.routineNotes === undefined;
    if (!routineEdited) {
      routineNotes.value = prefill.routineNotes ?? profile.routineNotes;
    }
    frame.setPrefilled(Object.keys(prefill).length > 0);
  }

  routineNotes.addEventListener('input', () => {
    routineEdited = true;
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const values = fields.read();
    if (!values || !model) {
      status.show('Check the highlighted fields.', 'error');
      return;
    }
    const { profile } = model.dashboard;
    const input = {
      ...values,
      routineNotes: routineField.element.hidden ? profile.routineNotes : routineNotes.value.trim(),
      commonTriggers: profile.commonTriggers,
      reminderLeadMinutes: profile.reminderLeadMinutes,
      ...dependencies.currentPreferences(),
    };
    void runOnce(submit, status, async () => {
      const saved = await saveProfile(input, fields);
      discard();
      await dependencies.onSaved(saved);
    });
  });

  return {
    element: frame.element,
    heading: frame.heading,
    render(next) {
      model = next;
      show();
    },
    open(opening = {}) {
      status.clear();
      if (opening.prefill) {
        // The newest words win over an earlier prefill, but never over the user's own typing.
        prefill = opening.prefill;
      }
      show();
    },
  };
}
