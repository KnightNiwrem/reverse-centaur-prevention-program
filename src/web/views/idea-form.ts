import type { CapturedIdea } from '../../domain/types.ts';
import { api, createClientRequestIds } from '../api.ts';
import { el, field, runOnce, statusLine } from '../dom.ts';

interface IdeaFormDependencies {
  onParked(idea: CapturedIdea, closureMessage: string): Promise<void>;
  /** A further button beside "Park it". */
  secondaryAction?: HTMLButtonElement;
}

/** Parks an idea directly, with no model call. A retry after a lost reply cannot save it twice. */
export function createIdeaForm({ onParked, secondaryAction }: IdeaFormDependencies) {
  const title = el('input', { type: 'text', maxlength: 120, autocomplete: 'off' });
  const essence = el('textarea', { rows: 2, maxlength: 500 });
  const nextStep = el('input', { type: 'text', maxlength: 200, autocomplete: 'off' });
  const titleField = field('Idea title', title);
  const essenceField = field('What’s the idea?', essence, 'A sentence or two is plenty.');
  const nextStepField = field('First step for tomorrow', nextStep);
  const status = statusLine();
  const submit = el(
    'button',
    { type: 'submit', class: 'button button-primary' },
    'Save for morning',
  );
  // One id for the note being written, kept across retries so it is saved once.
  const requestIds = createClientRequestIds();

  const element = el(
    'form',
    { novalidate: true, class: 'idea-form' },
    titleField.element,
    essenceField.element,
    nextStepField.element,
    el('div', { class: 'actions' }, submit, secondaryAction ?? null),
    status.element,
  );

  element.addEventListener('input', () => {
    // Emptying the form abandons that note; whatever comes next is a new one.
    if (![title, essence, nextStep].some((control) => control.value.trim())) {
      requestIds.rotate();
    }
  });

  element.addEventListener('submit', (event) => {
    event.preventDefault();
    const required = [
      { control: title, entry: titleField, message: 'Give your idea a short title.' },
      {
        control: essence,
        entry: essenceField,
        message: 'Add a quick summary — a sentence or two is plenty.',
      },
      { control: nextStep, entry: nextStepField, message: 'Add one small next step for tomorrow.' },
    ];
    for (const { control, entry, message } of required) {
      entry.setError(control.value.trim() ? null : message);
    }
    if (required.some(({ control }) => !control.value.trim())) {
      return;
    }
    void runOnce(submit, status, async () => {
      const note = {
        title: title.value.trim(),
        essence: essence.value.trim(),
        morningNextStep: nextStep.value.trim(),
      };
      const response = await api.createIdea({ ...note, clientRequestId: requestIds.idFor('note') });
      let { idea } = response;
      // A retry after a lost reply returns the first save; bring it up to the latest wording.
      if (
        idea.title !== note.title ||
        idea.essence !== note.essence ||
        idea.morningNextStep !== note.morningNextStep
      ) {
        ({ idea } = await api.updateIdea(idea.id, note));
      }
      requestIds.rotate();
      // Only clear fields the user has not edited while the request was in flight.
      if (title.value.trim() === note.title) {
        title.value = '';
      }
      if (essence.value.trim() === note.essence) {
        essence.value = '';
      }
      if (nextStep.value.trim() === note.morningNextStep) {
        nextStep.value = '';
      }
      await onParked(idea, response.closureMessage);
    });
  });

  return { element };
}
