import type { AgentMemory } from '../../domain/types.ts';
import { api } from '../api.ts';
import { button, el, field, runOnce, statusLine } from '../dom.ts';
import { MEMORY_CATEGORY_LABELS, SOURCE_MODE_LABELS } from '../format.ts';
import type { View, ViewModel } from '../view.ts';

interface MemoryPrivacyDependencies {
  onChanged(): Promise<void>;
  onReset(): Promise<void>;
}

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

/** What the agent remembers, where data goes, and how to erase it. */
export function createMemoryPrivacyView(
  dependencies: MemoryPrivacyDependencies,
): MemoryPrivacyView {
  const policies = el('dl', { class: 'policies' });
  const memoryList = el('ul', { class: 'entry-list' });
  const memoryStatus = statusLine();
  const resetStatus = statusLine();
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
    'Reset All Data',
    (trigger) => {
      void runOnce(trigger, resetStatus, async () => {
        await api.resetAllData();
        editingId = null;
        resetConfirmation.checked = false;
        element.close();
        await dependencies.onReset();
      }).then(() => {
        trigger.disabled = !resetConfirmation.checked;
      });
    },
    { class: 'button button-danger', disabled: true },
  );
  resetConfirmation.addEventListener('change', () => {
    resetButton.disabled = !resetConfirmation.checked;
  });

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
      el('h3', {}, 'Erase everything'),
      el(
        'p',
        {},
        'Deletes your settings, check-ins, ideas, memories and coach conversations. This cannot be undone.',
      ),
      el(
        'label',
        { class: 'checkbox' },
        resetConfirmation,
        el('span', {}, 'I understand, erase all of my data'),
      ),
      el('div', { class: 'actions' }, resetButton),
      resetStatus.element,
    ),
  );

  function renderPolicies({ dashboard }: ViewModel): void {
    const { privacy, connectors } = dashboard;
    const rows = [
      ['Stored', 'Settings, sleep check-ins, ideas, memories and coach conversations.'],
      ['Where', privacy.storageLocation],
      ['Sent to Exa', privacy.outboundExaPolicy],
      ['Sent to a language model', privacy.outboundLlmPolicy],
      ['Fonts', 'This page requests its typefaces from Google Fonts.'],
      ['Exa connection', `${SOURCE_MODE_LABELS[connectors.exa.mode]}. ${connectors.exa.detail}`],
      [
        'Language model',
        `${connectors.llm.configured ? 'Connected' : 'Not connected'}. ${connectors.llm.detail}`,
      ],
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
