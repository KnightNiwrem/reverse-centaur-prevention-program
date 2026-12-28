/**
 * The first-run screen shown in place of the workspace: a welcome, then a two-step sleep goal.
 * Everything here is fixed controls, so no model is involved.
 */
import type { ProfileUpdateInput, UserProfile } from '../../domain/types.ts';
import { ApiError } from '../api.ts';
import { button, el, field, revealAndFocus, runOnce, statusLine } from '../dom.ts';
import type { DisplayPreferences, ViewModel } from '../view.ts';
import { centaurComparisonFigures } from './centaur-comparison.ts';
import { createGoalFields } from './goal-fields.ts';
import { createReminderField } from './reminder-field.ts';
import { saveProfile } from './save-profile.ts';
import { createSpectrum } from './spectrum.ts';
import { createThemeSwitch } from './theme-switch.ts';
import { createTriggerPicker } from './trigger-picker.ts';
import { urgentHelpButton } from './urgent-help-dialog.ts';

const QUICK_GOALS: ReadonlyArray<{ minutes: number; label: string }> = [
  { minutes: 420, label: '7h' },
  { minutes: 450, label: '7.5h' },
  { minutes: 480, label: '8h' },
  { minutes: 510, label: '8.5h' },
];

/** Server field names whose controls are on the first step. */
const SCHEDULE_FIELDS = ['displayName', 'timezone', 'goalMinutes', 'bedtimeStart', 'bedtimeEnd'];

type GateStep = 'welcome' | 'schedule' | 'coaching';

interface OnboardingGateDependencies {
  changePreferences(change: Partial<DisplayPreferences>): void;
  currentPreferences(): DisplayPreferences;
  openUrgentHelp(): void;
  /** Rejects with an `ApiError` when the tour cannot start. */
  startDemo(): Promise<void>;
  /** Enters the workspace without a sleep goal. */
  skip(): Promise<void>;
  onSetupSaved(profile: UserProfile): void;
}

export interface OnboardingGate {
  element: HTMLElement;
  render(model: ViewModel, progress: { demoCompleted: boolean }): void;
  /** Returns to the welcome and forgets anything typed. */
  reset(): void;
  focusHeading(): void;
}

export function createOnboardingGate(dependencies: OnboardingGateDependencies): OnboardingGate {
  let step: GateStep = 'welcome';
  let renderedNight: boolean | null = null;

  /* Welcome */

  const comparison = el('div', { class: 'comparison gate-comparison' });
  const spectrum = createSpectrum('gate-spectrum');
  spectrum.element.setAttribute('aria-hidden', 'true');
  // Everyone starts in the middle.
  spectrum.render({ stage: 'human', scoreHundredths: 5000 });

  const headline = el('h1', { class: 'gate-headline', tabindex: -1 });
  const lede = el('p', { class: 'gate-lede' });
  const demoHint = el(
    'p',
    { class: 'gate-hint', role: 'status', hidden: true },
    'Demo complete — ready to set up your own schedule?',
  );
  const welcomeStatus = statusLine();
  const skipWith = (trigger: HTMLButtonElement) =>
    void runOnce(trigger, welcomeStatus, dependencies.skip);
  const setGoal = button('Set my sleep goal', () => showStep('schedule'));
  const tryDemo = button('', (trigger) => {
    void runOnce(trigger, welcomeStatus, dependencies.startDemo);
  });
  const skip = button('Skip for now', skipWith, { class: 'link-button' });
  const windDown = button('Skip straight to quiet wind-down', skipWith, {
    class: 'button button-primary',
  });
  const welcomeActions = el('div', { class: 'gate-actions' });
  const welcome = el(
    'div',
    { class: 'gate-welcome' },
    el(
      'div',
      { class: 'gate-visual' },
      comparison,
      spectrum.element,
      el(
        'p',
        { class: 'spectrum-ends' },
        el('span', {}, 'Reverse Centaur'),
        el('span', {}, 'Human (start)'),
        el('span', {}, 'True Centaur'),
      ),
    ),
    el(
      'div',
      { class: 'gate-pitch' },
      el('p', { class: 'eyebrow' }, 'Your AI sleep coach'),
      headline,
      lede,
      demoHint,
      welcomeActions,
      welcomeStatus.element,
    ),
  );

  /* Two-step sleep goal */

  const fields = createGoalFields();
  const triggers = createTriggerPicker();
  const reminder = createReminderField('Pre-bedtime browser reminder');
  const customTrigger = el('input', { type: 'text', maxlength: 120, autocomplete: 'off' });
  const routine = el('input', { type: 'text', maxlength: 500, autocomplete: 'off' });
  let routineEdited = false;
  routine.addEventListener('input', () => {
    routineEdited = true;
  });

  const goalChips = QUICK_GOALS.map(({ minutes, label }) =>
    button(
      label,
      () => {
        fields.chooseGoal(minutes);
        showPressedGoal();
      },
      { class: 'chip-button', 'aria-pressed': 'false' },
    ),
  );

  function showPressedGoal(): void {
    const typed = fields.typedGoalMinutes();
    for (const [index, chip] of goalChips.entries()) {
      chip.setAttribute('aria-pressed', String(QUICK_GOALS[index].minutes === typed));
    }
  }

  const setupStatus = statusLine();
  const saveNow = button('Save & enter', (trigger) => finish(trigger));
  const meetCoach = el(
    'button',
    { type: 'submit', class: 'button button-primary' },
    'Meet my sleep coach →',
  );
  const backButton = (to: GateStep) =>
    button('← Back', () => showStep(to), { class: 'button button-quiet' });

  const scheduleHeading = el('h1', { tabindex: -1 }, 'Your regular schedule');
  const scheduleStep = el(
    'section',
    { class: 'gate-step' },
    el('p', { class: 'eyebrow' }, 'Step 1 of 2'),
    scheduleHeading,
    el(
      'fieldset',
      {},
      el('legend', {}, 'Target sleep'),
      el('div', { class: 'chip-group goal-chips' }, ...goalChips),
      fields.parts.goal,
    ),
    fields.parts.bedtimeWindow,
    fields.parts.timezone,
    fields.parts.displayName,
    el(
      'div',
      { class: 'gate-footer' },
      backButton('welcome'),
      saveNow,
      button('Next: Wind-down style →', () => next(), { class: 'button button-primary' }),
    ),
  );

  const coachingHeading = el('h1', { tabindex: -1 }, 'How should your coach help?');
  const coachingStep = el(
    'section',
    { class: 'gate-step' },
    el('p', { class: 'eyebrow' }, 'Step 2 of 2'),
    coachingHeading,
    el('fieldset', {}, el('legend', {}, 'What usually keeps you up?'), triggers.element),
    field('Something else (optional)', customTrigger).element,
    field('Wind-down routine (optional)', routine).element,
    fields.parts.playfulMode,
    reminder.element,
    el('div', { class: 'gate-footer' }, backButton('schedule'), meetCoach),
  );
  const setup = el(
    'form',
    { novalidate: true, class: 'gate-setup' },
    scheduleStep,
    coachingStep,
    setupStatus.element,
  );

  /* Frame */

  const themeSwitch = createThemeSwitch((nightModeOverride) =>
    dependencies.changePreferences({ nightModeOverride }),
  );
  const card = el('div', { class: 'gate-card' });
  const element = el(
    'div',
    { class: 'onboarding-gate' },
    el(
      'header',
      { class: 'gate-top-bar' },
      el('p', { class: 'gate-brand' }, 'Reverse Centaur Prevention Program'),
      themeSwitch.element,
      urgentHelpButton(
        () => dependencies.openUrgentHelp(),
        'button button-quiet urgent-help-button',
      ),
    ),
    el('main', { id: 'main-content', class: 'gate-main', tabindex: -1 }, card),
  );

  function showCurrentStep(): void {
    card.dataset.step = step;
    scheduleStep.hidden = step !== 'schedule';
    coachingStep.hidden = step !== 'coaching';
    card.replaceChildren(step === 'welcome' ? welcome : setup);
  }

  function currentHeading(): HTMLElement {
    const headings = { welcome: headline, schedule: scheduleHeading, coaching: coachingHeading };
    return headings[step];
  }

  function showStep(target: GateStep): void {
    step = target;
    setupStatus.clear();
    showCurrentStep();
    revealAndFocus(currentHeading(), 'nearest');
  }

  /** Moves on from the schedule once it is complete. */
  function next(): void {
    if (fields.read()) {
      showStep('coaching');
    } else {
      setupStatus.show('Check the highlighted fields.', 'error');
    }
  }

  function finish(trigger: HTMLButtonElement): void {
    const values = fields.read();
    if (!values) {
      showStep('schedule');
      setupStatus.show('Check the highlighted fields.', 'error');
      return;
    }
    const custom = customTrigger.value.trim();
    const input: ProfileUpdateInput = {
      ...values,
      routineNotes: routine.value.trim(),
      commonTriggers: [...new Set([...triggers.selected(), ...(custom ? [custom] : [])])],
      reminderLeadMinutes: reminder.leadMinutes(),
      ...dependencies.currentPreferences(),
    };
    void runOnce(trigger, setupStatus, async () => {
      const saved = await saveProfile(input, fields).catch((error: unknown) => {
        // Bring a rejected value into view, with its message beside it.
        if (
          error instanceof ApiError &&
          SCHEDULE_FIELDS.some((name) => error.fieldErrors[name] !== undefined)
        ) {
          step = 'schedule';
          showCurrentStep();
        }
        throw error;
      });
      dependencies.onSetupSaved(saved);
    });
  }

  // Also reached by pressing Enter in a field.
  setup.addEventListener('submit', (event) => {
    event.preventDefault();
    if (step === 'schedule') {
      next();
    } else {
      finish(meetCoach);
    }
  });
  setup.addEventListener('input', showPressedGoal);

  /** After dark the welcome is shorter, and going to bed comes first. */
  function showWelcomeFor(night: boolean): void {
    if (night === renderedNight) {
      return;
    }
    renderedNight = night;
    comparison.replaceChildren(...centaurComparisonFigures(night));
    headline.textContent = night
      ? 'It’s late. Let’s keep this brief.'
      : 'I’m an AI. Stop using AI and go to sleep.';
    lede.textContent = night
      ? 'I’m your AI sleep coach. Head to bed now; setting up can wait for daylight.'
      : 'I’m your sleep coach: log a night to watch your avatar shift, and park 2 a.m. ideas for the morning. When real life gets in the way, we move tonight’s bedtime and leave your usual week alone.';
    tryDemo.textContent = night ? 'Try the demo' : 'Try the 8-step demo';
    setGoal.setAttribute('class', night ? 'button' : 'button button-primary');
    welcomeActions.replaceChildren(
      ...(night ? [windDown, setGoal, tryDemo] : [setGoal, tryDemo, skip]),
    );
  }

  showCurrentStep();

  return {
    element,
    render(model, { demoCompleted }) {
      const { profile } = model.dashboard;
      themeSwitch.render(model.preferences.nightModeOverride);
      showWelcomeFor(model.nightMode);
      demoHint.hidden = !demoCompleted;
      fields.fill(profile);
      triggers.show(profile.commonTriggers);
      reminder.show(profile.reminderLeadMinutes);
      if (!routineEdited) {
        routine.value = profile.routineNotes;
      }
      showPressedGoal();
    },
    reset() {
      step = 'welcome';
      routineEdited = false;
      customTrigger.value = '';
      fields.discardEdits();
      triggers.discardEdits();
      reminder.discardEdits();
      welcomeStatus.clear();
      setupStatus.clear();
      showCurrentStep();
    },
    focusHeading() {
      revealAndFocus(currentHeading(), 'nearest');
    },
  };
}
