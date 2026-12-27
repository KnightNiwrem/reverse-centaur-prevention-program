import type { ConnectorSourceMode, NightModePreference } from '../../domain/types.ts';
import { button, el } from '../dom.ts';
import { SOURCE_MODE_LABELS } from '../format.ts';
import type { DisplayPreferences, View } from '../view.ts';

interface TopBarActions {
  changePreferences(change: Partial<DisplayPreferences>): void;
  openSettings(): void;
  openPrivacy(): void;
  startDemoTour(): void;
}

const THEME_OPTIONS: ReadonlyArray<{ value: NightModePreference; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'day', label: 'Day' },
  { value: 'night', label: 'Night' },
];

const CONNECTOR_BADGES: Record<ConnectorSourceMode, string> = {
  sprites_gateway: 'Exa gateway',
  direct_api: 'Exa direct',
  fallback_offline: 'Offline',
  demo_scripted: 'Scripted demo',
};

export function createTopBar(actions: TopBarActions): View {
  const themeInputs = THEME_OPTIONS.map(({ value, label }) => {
    const input = el('input', { type: 'radio', name: 'theme', value });
    input.addEventListener('change', () => actions.changePreferences({ nightModeOverride: value }));
    return { input, option: el('label', { class: 'segment' }, input, el('span', {}, label)) };
  });
  const sweaterToggle = button(
    'Festive sweater',
    (trigger) =>
      actions.changePreferences({
        festiveSweater: trigger.getAttribute('aria-pressed') !== 'true',
      }),
    { class: 'button button-quiet', 'aria-pressed': 'false' },
  );
  const connectorBadge = el('span', { class: 'badge secondary' });

  const element = el(
    'header',
    { class: 'top-bar' },
    el(
      'div',
      { class: 'brand' },
      el('h1', {}, 'Reverse Centaur Prevention Program'),
      el(
        'p',
        { class: 'brand-tagline secondary' },
        'An AI agent that wants you to stop using AI and go to sleep.',
      ),
    ),
    el(
      'div',
      { class: 'top-bar-controls' },
      el(
        'fieldset',
        { class: 'segmented' },
        el('legend', { class: 'visually-hidden' }, 'Day or night mode'),
        ...themeInputs.map(({ option }) => option),
      ),
      sweaterToggle,
      button('Demo tour', () => actions.startDemoTour(), { class: 'button button-quiet' }),
      button('Settings', () => actions.openSettings(), { class: 'button button-quiet' }),
      button('Privacy & data', () => actions.openPrivacy(), { class: 'button button-quiet' }),
      connectorBadge,
    ),
  );

  return {
    element,
    render({ dashboard, preferences, distressed }) {
      for (const { input } of themeInputs) {
        input.checked = input.value === preferences.nightModeOverride;
      }
      sweaterToggle.setAttribute('aria-pressed', String(preferences.festiveSweater));
      // Without a cue, a pressed toggle with no visible sweater looks broken.
      const sweaterPaused = distressed && preferences.festiveSweater;
      sweaterToggle.textContent = sweaterPaused ? 'Sweater paused' : 'Festive sweater';
      sweaterToggle.title = sweaterPaused
        ? 'Festive flair pauses on tough nights. Your choice is saved.'
        : '';
      sweaterToggle.dataset.paused = String(sweaterPaused);
      const { mode, detail } = dashboard.connectors.exa;
      connectorBadge.textContent = CONNECTOR_BADGES[mode];
      connectorBadge.dataset.mode = mode;
      connectorBadge.title = `${SOURCE_MODE_LABELS[mode]}: ${detail}`;
    },
  };
}
