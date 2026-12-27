import type { NightModePreference } from '../../domain/types.ts';
import { button, el } from '../dom.ts';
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
  const moreSummary = el('summary', { class: 'button button-quiet', hidden: true }, 'More');
  /** Settings and dialogs return focus to the menu's summary once the menu has closed. */
  function closeMenu(): void {
    if (!moreSummary.hidden && moreMenu.open) {
      moreSummary.focus();
      moreMenu.open = false;
    }
  }
  const menuButton = (label: string, open: () => void) =>
    button(
      label,
      () => {
        closeMenu();
        open();
      },
      { class: 'button button-quiet' },
    );
  // On wide screens the menu stays open and its buttons simply sit in the bar.
  const moreMenu = el(
    'details',
    { class: 'more-menu', open: true },
    moreSummary,
    el(
      'div',
      { class: 'more-menu-panel' },
      sweaterToggle,
      menuButton('Settings', () => actions.openSettings()),
      menuButton('Privacy & data', () => actions.openPrivacy()),
    ),
  );
  moreMenu.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeMenu();
    }
  });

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
      button('Demo tour', () => actions.startDemoTour(), { class: 'button button-quiet' }),
      moreMenu,
    ),
  );
  let renderedCompact: boolean | null = null;

  return {
    element,
    render({ preferences, distressed, nightMode, compactLayout }) {
      for (const { input } of themeInputs) {
        input.checked = input.value === preferences.nightModeOverride;
      }
      if (renderedCompact !== compactLayout) {
        renderedCompact = compactLayout;
        moreSummary.hidden = !compactLayout;
        moreMenu.open = !compactLayout;
      }
      // The sweater trim is a daytime decoration.
      sweaterToggle.hidden = nightMode;
      sweaterToggle.setAttribute('aria-pressed', String(preferences.festiveSweater));
      // Without a cue, a pressed toggle with no visible sweater looks broken.
      const sweaterPaused = distressed && preferences.festiveSweater;
      sweaterToggle.textContent = sweaterPaused ? 'Sweater paused' : 'Festive sweater';
      sweaterToggle.title = sweaterPaused
        ? 'Festive flair pauses on tough nights. Your choice is saved.'
        : '';
      sweaterToggle.dataset.paused = String(sweaterPaused);
    },
  };
}
