import type { AgentMemory, ConnectorStatusSummary, DashboardState } from '../../domain/types.ts';
import { api, type ResetResult } from '../api.ts';
import { button, el, field, runOnce, statusLine } from '../dom.ts';
import { MEMORY_CATEGORY_LABELS, SOURCE_MODE_LABELS } from '../format.ts';
import type { View, ViewModel } from '../view.ts';

interface MemoryPrivacyDependencies {
  onChanged(): Promise<void>;
  onReset(result: ResetResult): Promise<void>;
}

/** The wording of the danger zone, which must say whose data is about to go. */
const RESET_COPY = {
  demo: {
    heading: 'Reset simulated demo data',
    explanation:
      'Clears only this simulated demo session. Your personal sleep data is never touched.',
    confirmation: 'I understand, reset this demo session',
    action: 'Reset Demo Data',
  },
  personal: {
    heading: 'Erase personal data',
    explanation:
      'Deletes your settings, check-ins, ideas, memories and coach conversations. This cannot be undone.',
    confirmation: 'I understand, erase all of my data',
    action: 'Reset All Personal Data',
  },
};

export interface MemoryPrivacyView extends View {
  element: HTMLDialogElement;
  open(): void;
}

function isMemoryCategory(value: string): value is AgentMemory['category'] {
  return Object.hasOwn(MEMORY_CATEGORY_LABELS, value);
}

function categorySelect(selected: AgentMemory['category']): HTMLSelectElement {
  const select = el(
    'select',
    {},
    ...Object.entries(MEMORY_CATEGORY_LABELS).map(([value, label]) =>
      el('option', { value }, label),
    ),
  );
  select.value = selected;
  return select;
}

function languageModelStatus({
  configured,
  model,
  reasoningEffort,
  detail,
}: ConnectorStatusSummary['llm']): string {
  if (!configured) {
    return `Not connected. ${detail}`;
  }
  const settings = [model, reasoningEffort && `${reasoningEffort} reasoning effort`]
    .filter(Boolean)
    .join(', ');
  return `OpenAI Responses API${settings ? ` (${settings})` : ''}. ${detail}`;
}

/** What the agent remembers, where data goes, and how to erase it. */
export function createMemoryPrivacyView(
  dependencies: MemoryPrivacyDependencies,
): MemoryPrivacyView {
  const policies = el('dl', { class: 'policies' });
  const memoryList = el('ul', { class: 'entry-list' });
  const memoryStatus = statusLine();
  const resetStatus = statusLine();
  let dashboard: DashboardState | null = null;
  let memories: AgentMemory[] = [];
  let editingId: string | null = null;

  function change(trigger: HTMLButtonElement, action: () => Promise<unknown>): void {
    void runOnce(trigger, memoryStatus, async () => {
      await action();
      editingId = null;
      await dependencies.onChanged();
    });
  }

  function editor(memory: AgentMemory): HTMLElement {
    const category = categorySelect(memory.category);
    const content = el('textarea', { rows: 2, maxlength: 500 });
    content.value = memory.content;
    return el(
      'li',
      { class: 'entry' },
      field('Category', category).element,
      field('Memory', content).element,
      el(
        'div',
        { class: 'actions' },
        button('Save', (trigger) => {
          const text = content.value.trim();
          if (!text || !isMemoryCategory(category.value)) {
            memoryStatus.show('A memory cannot be empty.', 'error');
            return;
          }
          const update = { category: category.value, content: text };
          change(trigger, () => api.updateMemory(memory.id, update));
        }),
        button(
          'Cancel',
          () => {
            editingId = null;
            renderMemories();
          },
          { class: 'button button-quiet' },
        ),
      ),
    );
  }

  function entry(memory: AgentMemory): HTMLElement {
    return el(
      'li',
      { class: 'entry' },
      el('span', { class: 'badge' }, MEMORY_CATEGORY_LABELS[memory.category]),
      el('p', {}, memory.content),
      el(
        'div',
        { class: 'actions' },
        button(
          'Edit',
          () => {
            editingId = memory.id;
            renderMemories();
          },
          { class: 'button button-quiet', 'aria-label': `Edit memory: ${memory.content}` },
        ),
        button(
          'Delete',
          (trigger) => {
            if (window.confirm('Delete this memory?')) {
              change(trigger, () => api.deleteMemory(memory.id));
            }
          },
          {
            class: 'button button-quiet button-danger',
            'aria-label': `Delete memory: ${memory.content}`,
          },
        ),
      ),
    );
  }

  function renderMemories(): void {
    memoryList.replaceChildren(
      ...(memories.length > 0
        ? memories.map((memory) => (memory.id === editingId ? editor(memory) : entry(memory)))
        : [el('li', { class: 'empty' }, 'Nothing remembered yet.')]),
    );
  }

  const newCategory = categorySelect('preference');
  const newContent = el('textarea', { rows: 2, maxlength: 500 });
  const newContentField = field('New memory', newContent);
  const addSubmit = el('button', { type: 'submit', class: 'button' }, 'Remember this');
  const addForm = el(
    'form',
    { novalidate: true },
    field('Category', newCategory).element,
    newContentField.element,
    el('div', { class: 'actions' }, addSubmit),
  );
  addForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const content = newContent.value.trim();
    newContentField.setError(content ? null : 'Write something to remember.');
    const category = newCategory.value;
    if (!content || !isMemoryCategory(category)) {
      return;
    }
    change(addSubmit, async () => {
      await api.createMemory({ category, content });
      addForm.reset();
    });
  });

  const resetConfirmation = el('input', { type: 'checkbox' });
  const resetButton = button(
    RESET_COPY.personal.action,
    (trigger) => {
      void runOnce(trigger, resetStatus, async () => {
        if (!dashboard) {
          return;
        }
        const result = await api.resetAllData(dashboard.profile.id, dashboard.profileRevision);
        editingId = null;
        resetConfirmation.checked = false;
        element.close();
        await dependencies.onReset(result);
      }).then(() => {
        trigger.disabled = !resetConfirmation.checked;
      });
    },
    { class: 'button button-danger', disabled: true },
  );
  resetConfirmation.addEventListener('change', () => {
    resetButton.disabled = !resetConfirmation.checked;
  });

  const resetHeading = el('h3', {});
  const resetExplanation = el('p', {});
  const resetConfirmationLabel = el('span', {});
  const heading = el('h2', { id: 'privacy-heading' }, 'Memory & privacy');
  const element = el(
    'dialog',
    { class: 'privacy-dialog', 'aria-labelledby': heading.id },
    el(
      'div',
      { class: 'dialog-header' },
      heading,
      button('Close', () => element.close(), { class: 'button button-quiet' }),
    ),
    policies,
    el('h3', {}, 'What the stablekeeper remembers'),
    memoryList,
    memoryStatus.element,
    addForm,
    el(
      'section',
      { class: 'danger-zone' },
      resetHeading,
      resetExplanation,
      el('label', { class: 'checkbox' }, resetConfirmation, resetConfirmationLabel),
      el('div', { class: 'actions' }, resetButton),
      resetStatus.element,
    ),
  );

  function renderDangerZone(demoActive: boolean): void {
    const copy = RESET_COPY[demoActive ? 'demo' : 'personal'];
    resetHeading.textContent = copy.heading;
    resetExplanation.textContent = copy.explanation;
    resetConfirmationLabel.textContent = copy.confirmation;
    resetButton.textContent = copy.action;
  }

  function renderPolicies({ dashboard }: ViewModel): void {
    const { privacy, connectors } = dashboard;
    const rows = [
      ['Stored', 'Settings, sleep check-ins, ideas, memories and coach conversations.'],
      ['Where', privacy.storageLocation],
      ['Sent to Exa', privacy.outboundExaPolicy],
      ['Sent to OpenAI', privacy.outboundLlmPolicy],
      ['Fonts', 'This page requests its typefaces from Google Fonts.'],
      ['Exa connection', `${SOURCE_MODE_LABELS[connectors.exa.mode]}. ${connectors.exa.detail}`],
      ['OpenAI connection', languageModelStatus(connectors.llm)],
      [
        'Narration voice',
        `${connectors.tts.configured ? 'Connected' : 'Not connected'}. ${connectors.tts.detail}`,
      ],
    ];
    policies.replaceChildren(
      ...rows.flatMap(([term, description]) => [el('dt', {}, term), el('dd', {}, description)]),
    );
  }

  return {
    element,
    render(model) {
      dashboard = model.dashboard;
      renderDangerZone(dashboard.demoActive);
      memories = model.dashboard.memories;
      renderPolicies(model);
      // Rebuilding the list would discard an edit in progress.
      if (editingId === null) {
        renderMemories();
      }
    },
    open() {
      editingId = null;
      renderMemories();
      memoryStatus.clear();
      resetStatus.clear();
      element.showModal();
    },
  };
}
