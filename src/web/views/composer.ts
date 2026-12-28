import type {
  CoachMessageResult,
  CoachSourceMode,
  CoachTurn,
  DashboardState,
  ProviderConnectionMode,
} from '../../domain/types.ts';
import { ApiError, api, createClientRequestIds } from '../api.ts';
import { button, el, reconcileChildren, runOnce, statusLine } from '../dom.ts';
import type { View, ViewModel } from '../view.ts';
import { icon, type IconName } from './icons.ts';
import type { WidgetKind } from './widgets/widget-frame.ts';

interface ComposerDependencies {
  onReply(result: CoachMessageResult): Promise<void>;
  openWidget(kind: WidgetKind): void;
  openLullaby(): void;
}

export interface Composer extends View {
  /** Puts words in the message field for the user to edit and send, or not. */
  prefill(message: string): void;
  /** Closes the tools menu unless `target` is inside it. */
  closeToolsMenu(target?: Node): void;
  /** Takes focus when an editor is dismissed, without opening a phone's keyboard. */
  focusTools(): void;
}

interface Tool {
  icon: IconName;
  label: string;
  /** A fuller name for the menu, where there is room for it. */
  menuLabel?: string;
  run(): void;
}

/** Says who wrote the latest reply, or, before there is one, who would write the next. */
function provenance(
  latest: CoachTurn | undefined,
  { demoActive, connectors }: DashboardState,
): { label: string; mode: CoachSourceMode | ProviderConnectionMode } {
  if (!latest) {
    if (demoActive) {
      return { label: 'Scripted Demo', mode: 'demo_scripted' };
    }
    const { configured, mode } = connectors.llm;
    return configured
      ? { label: 'OpenAI Ready', mode }
      : { label: 'OpenAI Unavailable', mode: 'unavailable' };
  }
  switch (latest.sourceMode) {
    case 'sprites_gateway':
    case 'direct_api':
      return latest.providerModel
        ? { label: 'OpenAI', mode: latest.sourceMode }
        : { label: 'Earlier reply (provider unrecorded)', mode: 'unavailable' };
    case 'demo_scripted':
      return { label: 'Scripted Demo', mode: 'demo_scripted' };
    case 'deterministic_safety':
      return { label: 'Safety Guidance (Offline)', mode: 'deterministic_safety' };
    default:
      return { label: 'Earlier reply (provider unrecorded)', mode: 'unavailable' };
  }
}

/** The dock under the conversation: shortcuts that need no model, and the message field. */
export function createComposer(dependencies: ComposerDependencies): Composer {
  const input = el('input', {
    type: 'text',
    maxlength: 500,
    autocomplete: 'off',
    enterkeyhint: 'send',
    'aria-label': 'Message Stablekeeper',
  });
  const send = el(
    'button',
    { type: 'submit', class: 'button button-primary send-button' },
    icon('send'),
    'Send',
  );
  const status = statusLine();
  const sourceBadge = el('span', { class: 'badge coach-source' });
  const offlineHint = el(
    'span',
    { class: 'offline-hint', hidden: true },
    'Check-ins, Inbox, and Lullaby still work.',
  );
  const modelTrigger = el(
    'summary',
    {
      class: 'model-picker-trigger',
      'aria-label': 'Coach model: Auto (locked)',
      title:
        'Auto mode chooses an OpenAI model for you. Choosing a specific model is planned for the future.',
    },
    icon('lock'),
    'Model: Auto',
  );
  const modelPanel = el(
    'div',
    { class: 'model-picker-panel' },
    el(
      'p',
      { class: 'model-picker-option' },
      el('strong', {}, 'Auto'),
      el('span', { class: 'model-picker-tag' }, 'Locked'),
    ),
    el(
      'p',
      { class: 'model-picker-note' },
      'Auto mode chooses an OpenAI model for you. Choosing a specific model is planned for the future.',
    ),
  );
  const modelPicker = el('details', { class: 'model-picker' }, modelTrigger, modelPanel);
  modelPicker.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && modelPicker.open) {
      event.preventDefault();
      event.stopPropagation();
      modelPicker.open = false;
      modelTrigger.focus();
    }
  });
  const requestIds = createClientRequestIds();
  let model: ViewModel | null = null;
  /** The last send failed because the provider, not the message, was at fault. */
  let providerDown = false;

  const logNight: Tool = {
    icon: 'log',
    label: 'Log last night',
    run: () => dependencies.openWidget('sleep_checkin'),
  };
  const adjustTonight: Tool = {
    icon: 'schedule',
    label: 'Adjust tonight',
    menuLabel: 'Adjust tonight’s plan',
    run: () => dependencies.openWidget('schedule_adjustment'),
  };
  const sleepGoals: Tool = {
    icon: 'goals',
    label: 'Sleep goals',
    run: () => dependencies.openWidget('goal_setup'),
  };
  const parkIdea: Tool = {
    icon: 'park',
    label: 'Park an idea',
    run: () => dependencies.openWidget('park_idea'),
  };
  const research: Tool = {
    icon: 'research',
    label: 'Sleep research',
    run: () => dependencies.openWidget('research'),
  };
  const reading: Tool = {
    icon: 'reading',
    label: 'Bedtime reading',
    run: () => dependencies.openWidget('bedtime_reading'),
  };
  const lullaby: Tool = {
    icon: 'lullaby',
    label: 'Operation Lullaby',
    run: () => dependencies.openLullaby(),
  };

  /** At most three shortcuts, and fewer things to do as the night goes on. */
  function shortcuts({ nightMode, reports, dashboard }: ViewModel): Tool[] {
    if (nightMode) {
      return [parkIdea, reading, lullaby];
    }
    // Once last night is in, tonight is the next thing to think about.
    const logged = reports.some((report) => report.localDate === dashboard.todayLocalDate);
    return [logged ? adjustTonight : logNight, parkIdea, research];
  }

  const chips = el('div', { class: 'composer-chips' });
  const chipButtons = new Map<Tool, HTMLButtonElement>();
  const menuSummary = el('summary', { class: 'button', 'aria-label': 'Tools' }, icon('plus'));
  const menuPanel = el('div', { class: 'tools-menu-panel' });
  const menu = el('details', { class: 'tools-menu' }, menuSummary, menuPanel);
  const menuButtons = new Map<Tool, HTMLButtonElement>();
  for (const tool of [logNight, adjustTonight, sleepGoals, parkIdea, research, reading, lullaby]) {
    const chip = button(tool.label, tool.run, { class: 'chip-button' });
    chip.prepend(icon(tool.icon));
    chipButtons.set(tool, chip);
    const menuItem = button(
      tool.menuLabel ?? tool.label,
      () => {
        // Dialogs opened by a tool return focus to the summary once the menu has closed.
        menuSummary.focus();
        menu.open = false;
        tool.run();
      },
      { class: 'button button-quiet' },
    );
    menuItem.prepend(icon(tool.icon));
    menuButtons.set(tool, menuItem);
  }
  menuPanel.append(...menuButtons.values());
  menu.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menu.open) {
      event.preventDefault();
      event.stopPropagation();
      menu.open = false;
      menuSummary.focus();
    }
  });
  menu.addEventListener('toggle', () => {
    if (menu.open) {
      modelPicker.open = false;
    }
  });
  modelPicker.addEventListener('toggle', () => {
    if (modelPicker.open) {
      menu.open = false;
    }
  });

  const form = el('form', { novalidate: true, class: 'composer-form' }, menu, input, send);

  function renderSource(): void {
    if (!model) {
      return;
    }
    const latest = model.dashboard.coachHistory.findLast((turn) => turn.role === 'assistant');
    const { label, mode } = providerDown
      ? { label: 'OpenAI Unavailable', mode: 'unavailable' }
      : provenance(latest, model.dashboard);
    sourceBadge.textContent = label;
    sourceBadge.dataset.mode = mode;
    const showOfflineHint = providerDown && !model.acuteCrisis;
    offlineHint.hidden = !showOfflineHint;
    const hideModelPicker = model.acuteCrisis || model.dashboard.demoActive || showOfflineHint;
    modelPicker.hidden = hideModelPicker;
    if (hideModelPicker) {
      modelPicker.open = false;
    }
  }

  function sendMessage(message: string): void {
    void runOnce(send, status, async () => {
      providerDown = false;
      renderSource();
      status.show('Thinking…');
      const nightMode = model?.nightMode ?? false;
      const result = await api
        .sendCoachMessage({
          message,
          mode: nightMode ? 'wind_down' : 'auto',
          nightMode,
          clientRequestId: requestIds.idFor(message),
        })
        .catch((error: unknown) => {
          // A rejected message or a stale page says nothing about the coach being away.
          providerDown = error instanceof ApiError && error.status >= 500;
          renderSource();
          throw error;
        });
      requestIds.rotate();
      if (input.value.trim() === message) {
        input.value = '';
      }
      if (result.safetyNotice && result.providerError) {
        // Plain words: the failure matters less than the guidance above it.
        status.show('The AI coach could not answer just now, so this is built-in safety guidance.');
      } else if (result.fallbackNotice) {
        status.show(result.fallbackNotice);
      } else {
        status.clear();
      }
      await dependencies.onReply(result);
    });
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const message = input.value.trim();
    if (!message) {
      status.show('Type a message first.', 'error');
      return;
    }
    sendMessage(message);
  });

  const element = el(
    'div',
    { class: 'chat-dock' },
    chips,
    form,
    el('div', { class: 'composer-meta' }, sourceBadge, offlineHint, modelPicker),
    status.element,
  );

  return {
    element,
    render(next) {
      model = next;
      const { nightMode, acuteCrisis } = next;
      // Casual shortcuts have no place beside an emergency; writing still works.
      chips.hidden = acuteCrisis;
      menu.hidden = acuteCrisis;
      if (acuteCrisis) {
        menu.open = false;
      }
      reconcileChildren(
        chips,
        shortcuts(next).flatMap((tool) => chipButtons.get(tool) ?? []),
      );
      const lullabyItem = menuButtons.get(lullaby);
      if (lullabyItem) {
        lullabyItem.hidden = !nightMode;
      }
      input.setAttribute(
        'placeholder',
        acuteCrisis
          ? 'Type a message'
          : nightMode
            ? 'A few words, then bed…'
            : 'How did you sleep?',
      );
      renderSource();
    },
    prefill(message) {
      input.value = message.slice(0, 500);
      input.focus();
    },
    closeToolsMenu(target) {
      if (!target || !menu.contains(target)) {
        menu.open = false;
      }
      if (!target || !modelPicker.contains(target)) {
        modelPicker.open = false;
      }
    },
    focusTools() {
      menuSummary.focus();
    },
  };
}
