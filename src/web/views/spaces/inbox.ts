import type { CapturedIdea, IdeaStatus } from '../../../domain/types.ts';
import { api } from '../../api.ts';
import { button, el, runOnce, statusLine } from '../../dom.ts';
import type { View, ViewModel } from '../../view.ts';
import { createIdeaForm } from '../idea-form.ts';

interface InboxDependencies {
  onParked(idea: CapturedIdea): Promise<void>;
  onChanged(): Promise<void>;
  /** Puts the idea into the composer, without sending it. */
  discuss(idea: CapturedIdea): void;
}

/** Parked ideas, to review in daylight. */
export function createInboxSpace(dependencies: InboxDependencies): View {
  const nightBanner = el(
    'p',
    { class: 'calm-banner' },
    'Saved for morning — no midnight brainstorming.',
  );
  const status = statusLine();
  const heading = el('h3', { tabindex: -1 });
  const activeList = el('ul', { class: 'entry-list' });
  const doneList = el('ul', { class: 'entry-list' });
  const doneSummary = el('summary', {});
  const doneDisclosure = el('details', { class: 'done-ideas' }, doneSummary, doneList);

  const toggle = button(
    '+ Park an idea',
    () => showForm(toggle.getAttribute('aria-expanded') !== 'true'),
    {
      class: 'button',
      'aria-expanded': 'false',
    },
  );
  const closure = el('blockquote', { class: 'stablekeeper', tabindex: -1, hidden: true });
  const form = createIdeaForm({
    async onParked(idea, closureMessage) {
      showForm(false);
      closure.textContent = closureMessage;
      closure.hidden = false;
      closure.focus({ preventScroll: true });
      await dependencies.onParked(idea);
    },
  });
  const formSlot = el('div', { class: 'park-slot', hidden: true }, form.element);

  function showForm(shown: boolean): void {
    formSlot.hidden = !shown;
    toggle.setAttribute('aria-expanded', String(shown));
    if (shown) {
      closure.hidden = true;
    }
  }

  const parkActions = el('div', { class: 'actions' }, toggle);
  const element = el(
    'div',
    { class: 'inbox-space' },
    nightBanner,
    parkActions,
    formSlot,
    closure,
    heading,
    activeList,
    doneDisclosure,
    status.element,
  );

  function change(trigger: HTMLButtonElement, action: () => Promise<unknown>): void {
    void runOnce(trigger, status, async () => {
      await action();
      await dependencies.onChanged();
      // The button that was pressed is gone after the list re-renders.
      heading.focus({ preventScroll: true });
    });
  }

  function statusButton(idea: CapturedIdea, next: IdeaStatus, label: string): HTMLButtonElement {
    return button(
      label,
      (trigger) => change(trigger, () => api.updateIdea(idea.id, { status: next })),
      { class: 'button button-row', 'aria-label': `${label}: ${idea.title}` },
    );
  }

  function entry(idea: CapturedIdea, canDiscuss: boolean): HTMLElement {
    return el(
      'li',
      { class: 'entry' },
      el(
        'div',
        { class: 'entry-heading' },
        el('h4', {}, idea.title),
        idea.status === 'reviewed' && el('span', { class: 'badge' }, 'Reviewed'),
        idea.isSimulated && el('span', { class: 'badge' }, 'Simulated'),
      ),
      el('p', {}, idea.essence),
      el('p', { class: 'next-step' }, el('strong', {}, 'First step: '), idea.morningNextStep),
      el('p', { class: 'metric hint' }, `Saved at ${idea.capturedLocalTime}`),
      el(
        'div',
        { class: 'actions' },
        canDiscuss &&
          button('Discuss in chat', () => dependencies.discuss(idea), {
            class: 'button button-row',
            'aria-label': `Discuss in chat: ${idea.title}`,
          }),
        idea.status === 'inbox' && statusButton(idea, 'reviewed', 'Mark reviewed'),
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

  /** What the lists were last built from, so that unrelated renders keep focus where it is. */
  let rendered: string | null = null;

  function renderLists({ dashboard, nightMode, acuteCrisis }: ViewModel): void {
    const canDiscuss = !nightMode && !acuteCrisis;
    const state = JSON.stringify([dashboard.ideas, canDiscuss]);
    if (state === rendered) {
      return;
    }
    rendered = state;
    const active = dashboard.ideas.filter((idea) => idea.status !== 'done');
    const done = dashboard.ideas.filter((idea) => idea.status === 'done');
    heading.textContent = `Saved for morning (${active.length})`;
    activeList.replaceChildren(
      ...(active.length > 0
        ? active.map((idea) => entry(idea, canDiscuss))
        : [el('li', { class: 'empty' }, 'No active ideas.')]),
    );
    doneSummary.textContent = `Done (${done.length})`;
    doneDisclosure.hidden = done.length === 0;
    doneList.replaceChildren(...done.map((idea) => entry(idea, false)));
  }

  return {
    element,
    render(model) {
      nightBanner.hidden = !model.nightMode;
      // Nothing casual, the closing quip included, is offered while urgent guidance is active.
      parkActions.hidden = model.acuteCrisis;
      if (model.acuteCrisis) {
        showForm(false);
        closure.hidden = true;
      }
      renderLists(model);
    },
  };
}
