import type { CapturedIdea, IdeaStatus } from '../../domain/types.ts';
import { api, createClientRequestIds } from '../api.ts';
import { button, createFold, el, field, revealAndFocus, runOnce, statusLine } from '../dom.ts';
import type { View } from '../view.ts';

interface IdeaInboxDependencies {
  /** A new idea was just parked. */
  onCaptured(): void;
  onChanged(): Promise<void>;
}

export interface IdeaInboxView extends View {
  /** Unfolds the Morning Inbox and scrolls to it. */
  revealInbox(): void;
}

/** Capture ends with a closure message instead of an invitation to keep brainstorming. */
export function createIdeaInbox(dependencies: IdeaInboxDependencies): IdeaInboxView {
  const title = el('input', { type: 'text', maxlength: 120, autocomplete: 'off' });
  const essence = el('textarea', { rows: 2, maxlength: 500 });
  const nextStep = el('input', { type: 'text', maxlength: 200, autocomplete: 'off' });
  const titleField = field('Title', title);
  const essenceField = field('Essence', essence, 'A sentence or two is plenty.');
  const nextStepField = field('First step for tomorrow', nextStep);
  const captureStatus = statusLine();
  const listStatus = statusLine();
  const submit = el('button', { type: 'submit', class: 'button button-primary' }, 'Park it');
  // One id for the note being written, kept across retries so it is saved once.
  const requestIds = createClientRequestIds();

  const form = el(
    'form',
    { novalidate: true },
    titleField.element,
    essenceField.element,
    nextStepField.element,
    el('div', { class: 'actions' }, submit),
    captureStatus.element,
  );
  const closureMessage = el('blockquote', { class: 'stablekeeper', tabindex: -1 });
  const closure = el(
    'div',
    { class: 'closure', hidden: true },
    closureMessage,
    button(
      'Add another note',
      () => {
        closure.hidden = true;
        form.hidden = false;
        title.focus();
      },
      { class: 'button button-quiet' },
    ),
  );

  const activeList = el('ul', { class: 'entry-list' });
  const doneList = el('ul', { class: 'entry-list' });
  const activeSummary = el('summary', {});
  const doneSummary = el('summary', {});
  const activeDisclosure = el('details', {}, activeSummary, activeList);
  const doneDisclosure = el('details', {}, doneSummary, doneList);
  const heading = el('h2', { tabindex: -1 }, 'Midnight idea dump');
  // By day a phone is for reviewing the inbox, and at night the coach is the way in.
  const manualCapture = createFold('Park an idea manually', 'manual-capture', form, closure);
  const element = el(
    'section',
    { class: 'card ideas-card' },
    heading,
    el('p', { class: 'hint secondary' }, 'Put the idea down. It will be in your Morning Inbox.'),
    manualCapture.element,
    activeDisclosure,
    doneDisclosure,
    listStatus.element,
  );
  let renderedNightMode: boolean | null = null;

  function change(trigger: HTMLButtonElement, action: () => Promise<unknown>): void {
    void runOnce(trigger, listStatus, async () => {
      await action();
      await dependencies.onChanged();
      // The button that was pressed is gone after the list re-renders.
      heading.focus({ preventScroll: true });
    });
  }

  function statusButton(idea: CapturedIdea, status: IdeaStatus, label: string): HTMLButtonElement {
    return button(label, (trigger) => change(trigger, () => api.updateIdea(idea.id, { status })), {
      class: 'button button-row',
      'aria-label': `${label}: ${idea.title}`,
    });
  }

  function entry(idea: CapturedIdea): HTMLElement {
    return el(
      'li',
      { class: 'entry' },
      el(
        'div',
        { class: 'entry-heading' },
        el('h3', {}, idea.title),
        idea.status === 'reviewed' && el('span', { class: 'badge' }, 'Reviewed'),
        idea.isSimulated && el('span', { class: 'badge' }, 'Simulated'),
      ),
      el('p', {}, idea.essence),
      el('p', { class: 'next-step' }, el('strong', {}, 'First step: '), idea.morningNextStep),
      el('p', { class: 'metric hint' }, `Captured ${idea.capturedLocalTime}`),
      el(
        'div',
        { class: 'actions' },
        idea.status === 'inbox' && statusButton(idea, 'reviewed', 'Mark Reviewed'),
        idea.status !== 'done' && statusButton(idea, 'done', 'Done'),
        button(
          'Delete',
          (trigger) => {
            if (window.confirm(`Delete the idea “${idea.title}”?`)) {
              change(trigger, () => api.deleteIdea(idea.id));
            }
          },
          { class: 'button button-row button-danger', 'aria-label': `Delete: ${idea.title}` },
        ),
      ),
    );
  }

  form.addEventListener('input', () => {
    // Emptying the form abandons that note; whatever comes next is a new one.
    if (![title, essence, nextStep].some((control) => control.value.trim())) {
      requestIds.rotate();
    }
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const required = [
      { control: title, entry: titleField, message: 'Give the idea a name.' },
      { control: essence, entry: essenceField, message: 'Note the gist in a few words.' },
      { control: nextStep, entry: nextStepField, message: 'Name one small step for daylight.' },
    ];
    for (const { control, entry: target, message } of required) {
      target.setError(control.value.trim() ? null : message);
    }
    if (required.some(({ control }) => !control.value.trim())) {
      return;
    }
    void runOnce(submit, captureStatus, async () => {
      const note = {
        title: title.value.trim(),
        essence: essence.value.trim(),
        morningNextStep: nextStep.value.trim(),
      };
      const response = await api.createIdea({ ...note, clientRequestId: requestIds.idFor('note') });
      const { idea } = response;
      // A retry after a lost reply returns the first save; bring it up to the latest wording.
      if (
        idea.title !== note.title ||
        idea.essence !== note.essence ||
        idea.morningNextStep !== note.morningNextStep
      ) {
        await api.updateIdea(idea.id, note);
      }
      requestIds.rotate();
      dependencies.onCaptured();
      form.reset();
      form.hidden = true;
      closureMessage.textContent = response.closureMessage;
      closure.hidden = false;
      closureMessage.focus({ preventScroll: true });
      await dependencies.onChanged();
    });
  });

  return {
    element,
    render({ dashboard, nightMode, compactLayout }) {
      // A half-typed note or a fresh closure message stays on screen as night falls.
      const inUse = !closure.hidden || [title, essence, nextStep].some((control) => control.value);
      manualCapture.follow(nightMode || compactLayout, inUse);
      if (renderedNightMode !== nightMode) {
        activeDisclosure.open = !nightMode;
        doneDisclosure.open = false;
        renderedNightMode = nightMode;
      }
      const active = dashboard.ideas.filter((idea) => idea.status !== 'done');
      const done = dashboard.ideas.filter((idea) => idea.status === 'done');
      activeSummary.textContent = `Morning Inbox (${active.length})`;
      activeList.replaceChildren(
        ...(active.length > 0
          ? active.map(entry)
          : [el('li', { class: 'empty' }, 'The inbox is empty. The stable is quiet.')]),
      );
      doneSummary.textContent = `Done (${done.length})`;
      doneDisclosure.hidden = done.length === 0;
      doneList.replaceChildren(...done.map(entry));
    },
    revealInbox() {
      activeDisclosure.open = true;
      revealAndFocus(activeSummary);
    },
  };
}
