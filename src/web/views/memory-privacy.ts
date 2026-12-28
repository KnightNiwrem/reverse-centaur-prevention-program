import type { AgentMemory, ConnectorStatusSummary, DashboardState } from '../../domain/types.ts';
import { api, type ResetResult } from '../api.ts';
import { button, el, field, runOnce, statusLine } from '../dom.ts';
import { MEMORY_CATEGORY_LABELS, SOURCE_MODE_LABELS } from '../format.ts';
import type { View, ViewModel } from '../view.ts';
import { icon } from './icons.ts';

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
    heading: 'Reset personal data',
    explanation:
      'Deletes your settings, check-ins, ideas, memories, and chat history. This cannot be undone.',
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

function languageModelStatus({ configured, mode, detail }: ConnectorStatusSummary['llm']): string {
  if (!configured) {
    return `Not connected. ${detail}`;
  }
  if (mode === 'sprites_gateway') {
    return 'Connected via OpenAI Sprites connector (Auto mode).';
  }
  if (mode === 'direct_api') {
    return 'Connected via OpenAI API (Auto mode).';
  }
  return 'Connected to OpenAI (Auto mode).';
}

function narrationStatus({ configured, mode, detail }: ConnectorStatusSummary['tts']): string {
  if (!configured) {
    return `Not connected. ${detail}`;
  }
  if (mode === 'sprites_gateway') {
    return 'Connected. Speechify via Sprites connector.';
  }
  if (mode === 'direct_api') {
    return 'Connected. Speechify direct API.';
  }
  return 'Connected. Speechify narration.';
}

/** What the agent remembers, where data goes, and how to erase it. */
export function createMemoryPrivacyView(
  dependencies: MemoryPrivacyDependencies,
): MemoryPrivacyView {
  const demoReassurance = el(
    'p',
    { class: 'notice', hidden: true },
    'You’re in the simulated demo. Nothing here touches your personal data.',
  );
  const policies = el('dl', { class: 'policies' });
  const memoryList = el('ul', { class: 'entry-list' });
  const memoryStatus = statusLine();
  const resetStatus = statusLine();
  let dashboard: DashboardState | null = null;
  let memories: AgentMemory[] = [];
  let editingId: string | null = null;
  let editorContent: HTMLTextAreaElement | null = null;
  /** The Edit button of each listed memory, so focus can return to it. */
  const editButtons = new Map<string, HTMLButtonElement>();
  const memoryHeading = el('h3', { tabindex: -1 }, 'Saved memories');

  /** The pressed button is gone once the list redraws, so focus moves to what replaced it. */
  function focusMemory(id: string | undefined): void {
    (editButtons.get(id ?? '') ?? memoryHeading).focus();
  }

  function change(
    trigger: HTMLButtonElement,
    action: () => Promise<unknown>,
    focusAfterwards: () => void,
  ): void {
    void runOnce(trigger, memoryStatus, async () => {
      await action();
      editingId = null;
      await dependencies.onChanged();
      focusAfterwards();
    });
  }

  function editor(memory: AgentMemory): HTMLElement {
    const category = categorySelect(memory.category);
    const content = el('textarea', { rows: 2, maxlength: 500 });
    content.value = memory.content;
    editorContent = content;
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
          change(
            trigger,
            () => api.updateMemory(memory.id, update),
            () => focusMemory(memory.id),
          );
        }),
        button(
          'Cancel',
          () => {
            editingId = null;
            renderMemories();
            focusMemory(memory.id);
          },
          { class: 'button button-quiet' },
        ),
      ),
    );
  }

  function entry(memory: AgentMemory): HTMLElement {
    const edit = button(
      'Edit',
      () => {
        editingId = memory.id;
        renderMemories();
        editorContent?.focus();
      },
      { class: 'button button-row', 'aria-label': `Edit memory: ${memory.content}` },
    );
    editButtons.set(memory.id, edit);
    return el(
      'li',
      { class: 'entry' },
      el('span', { class: 'badge' }, MEMORY_CATEGORY_LABELS[memory.category]),
      el('p', {}, memory.content),
      el(
        'div',
        { class: 'actions' },
        edit,
        button(
          'Delete',
          (trigger) => {
            if (!window.confirm('Delete this memory?')) {
              return;
            }
            const index = memories.findIndex(({ id }) => id === memory.id);
            const neighbor = memories[index + 1] ?? memories[index - 1];
            change(
              trigger,
              () => api.deleteMemory(memory.id),
              () => focusMemory(neighbor?.id),
            );
          },
          {
            class: 'button button-row button-danger',
            'aria-label': `Delete memory: ${memory.content}`,
          },
        ),
      ),
    );
  }

  function renderMemories(): void {
    editButtons.clear();
    memoryList.replaceChildren(
      ...(memories.length > 0
        ? memories.map((memory) => {
            if (memory.id !== editingId) {
              return entry(memory);
            }
            return editor(memory);
          })
        : [el('li', { class: 'empty' }, 'No memories saved yet.')]),
    );
  }

  const newCategory = categorySelect('preference');
  const newContent = el('textarea', { rows: 2, maxlength: 500 });
  const newContentField = field('New memory', newContent);
  const addSubmit = el('button', { type: 'submit', class: 'button' }, 'Save memory');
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
    newContentField.setError(content ? null : 'Enter a note to save.');
    const category = newCategory.value;
    if (!content || !isMemoryCategory(category)) {
      return;
    }
    change(
      addSubmit,
      async () => {
        await api.createMemory({ category, content });
        addForm.reset();
      },
      () => memoryHeading.focus(),
    );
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
  const heading = el('h2', { id: 'privacy-heading' }, 'Privacy & Data');
  const closeButton = button('Close', () => element.close(), { class: 'button button-quiet' });
  closeButton.prepend(icon('close'));
  const element = el(
    'dialog',
    { class: 'privacy-dialog', 'aria-labelledby': heading.id },
    el('div', { class: 'dialog-header' }, heading, closeButton),
    el(
      'div',
      { class: 'dialog-body' },
      demoReassurance,
      el(
        'ul',
        { class: 'privacy-summary' },
        el(
          'li',
          {},
          'Your data is stored on this server’s SQLite database. Anyone who can open this app shares the same personal data.',
        ),
        el(
          'li',
          {},
          'Coach messages can send sleep context to OpenAI. Research sends Exa only general topic keywords and public source URLs.',
        ),
      ),
      el('details', {}, el('summary', {}, 'Data & connector details'), policies),
      memoryHeading,
      memoryList,
      memoryStatus.element,
      el('details', {}, el('summary', {}, 'Add a memory'), addForm),
      el(
        'section',
        { class: 'danger-zone' },
        resetHeading,
        resetExplanation,
        el('label', { class: 'checkbox' }, resetConfirmation, resetConfirmationLabel),
        el('div', { class: 'actions' }, resetButton),
        resetStatus.element,
      ),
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
    const { privacy, connectors, demoActive } = dashboard;
    // The demo never calls them, so "not connected" would read as broken.
    const unusedInDemo = 'Not used in the scripted tour.';
    const rows = [
      ['Stored', 'Settings, sleep check-ins, ideas, memories, and chat history.'],
      ['Where', privacy.storageLocation],
      ['Sent to Exa', privacy.outboundExaPolicy],
      ['Sent to OpenAI', privacy.outboundLlmPolicy],
      [
        'Coach model',
        'Auto mode chooses an OpenAI model for you. Choosing a specific model is planned for the future.',
      ],
      ['Fonts', 'This page requests its typefaces from Google Fonts.'],
      ['Exa connection', `${SOURCE_MODE_LABELS[connectors.exa.mode]}. ${connectors.exa.detail}`],
      ['OpenAI connection', demoActive ? unusedInDemo : languageModelStatus(connectors.llm)],
      ['Narration voice', demoActive ? unusedInDemo : narrationStatus(connectors.tts)],
    ];
    policies.replaceChildren(
      ...rows.flatMap(([term, description]) => [el('dt', {}, term), el('dd', {}, description)]),
    );
  }

  return {
    element,
    render(model) {
      dashboard = model.dashboard;
      demoReassurance.hidden = !dashboard.demoActive;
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
      // Consent given before must never leave the reset armed for the next visit.
      resetConfirmation.checked = false;
      resetButton.disabled = true;
      element.showModal();
    },
  };
}
