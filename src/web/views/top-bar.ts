import type { NightModePreference } from '../../domain/types.ts';
import { renderAvatarSvg } from '../avatars.ts';
import { button, el, setTrustedSvg } from '../dom.ts';
import { formatScore } from '../format.ts';
import type { DisplayPreferences, View, ViewModel } from '../view.ts';
import { createSpectrum } from './spectrum.ts';

interface TopBarActions {
  toggleSidebar(): void;
  openAvatarSheet(trigger: HTMLElement): void;
  changePreferences(change: Partial<DisplayPreferences>): void;
  /** Starts the tour, or goes to it when it is already running. */
  openDemoTour(): void;
}

export interface TopBar extends View {
  sidebarToggle: HTMLButtonElement;
}

const THEME_OPTIONS: ReadonlyArray<{ value: NightModePreference; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'day', label: 'Day' },
  { value: 'night', label: 'Night' },
];

const MENU_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true">' +
  '<path d="M4 7h16M4 12h16M4 17h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
  '</svg>';

/** One slim row, plus a hairline on phones that keeps the avatar's progress in view. */
export function createTopBar(actions: TopBarActions): TopBar {
  const menuIcon = el('span', { class: 'menu-icon' });
  setTrustedSvg(menuIcon, MENU_ICON_SVG);
  const sidebarToggle = button('', () => actions.toggleSidebar(), {
    class: 'button button-quiet sidebar-toggle',
    'aria-controls': 'stable-sidebar',
    'aria-expanded': 'false',
  });
  sidebarToggle.append(menuIcon, el('span', { class: 'toggle-label' }, 'Menu'));

  const portrait = el('span', { class: 'pill-portrait' });
  const pillStage = el('span', { class: 'pill-stage' });
  const pillScore = el('span', { class: 'pill-score' });
  const pill = button('', (trigger) => actions.openAvatarSheet(trigger), {
    class: 'avatar-pill',
    'aria-haspopup': 'dialog',
    'aria-expanded': 'false',
  });
  pill.append(
    portrait,
    el('span', { class: 'pill-text' }, pillStage, pillScore),
    el('span', { class: 'visually-hidden' }, 'View avatar details'),
  );

  const themeInputs = THEME_OPTIONS.map(({ value, label }) => {
    const input = el('input', { type: 'radio', name: 'theme', value });
    input.addEventListener('change', () => actions.changePreferences({ nightModeOverride: value }));
    return { input, option: el('label', { class: 'segment' }, input, el('span', {}, label)) };
  });

  const demoLabel = el('span', {});
  const demoSuffix = el('span', { class: 'demo-suffix' });
  const demo = button('', () => actions.openDemoTour(), { class: 'button demo-launch' });
  demo.append(demoLabel, demoSuffix);

  const hairline = createSpectrum('progress-hairline');
  hairline.element.setAttribute('aria-hidden', 'true');

  const element = el(
    'div',
    { class: 'app-header' },
    el(
      'header',
      { class: 'top-bar' },
      sidebarToggle,
      el('h1', { class: 'brand-title' }, 'Reverse Centaur Prevention Program'),
      pill,
      el(
        'div',
        { class: 'top-bar-controls' },
        el(
          'fieldset',
          { class: 'segmented' },
          el('legend', { class: 'visually-hidden' }, 'Day or night mode'),
          ...themeInputs.map(({ option }) => option),
        ),
        demo,
      ),
    ),
    hairline.element,
  );

  function renderAvatar({ dashboard, preferences, nightMode, distressed }: ViewModel): void {
    const { avatar } = dashboard;
    setTrustedSvg(
      portrait,
      renderAvatarSvg(avatar.stage, {
        nightMode,
        festiveSweater: preferences.festiveSweater && !distressed,
        idScope: 'pill',
      }),
    );
    pillStage.textContent = avatar.stageLabel;
    // No numbers to compare at bedtime.
    pillScore.textContent = nightMode ? '' : formatScore(avatar.scoreHundredths);
    pillScore.hidden = nightMode;
    hairline.render(avatar);
  }

  return {
    element,
    sidebarToggle,
    render(model) {
      renderAvatar(model);
      pill.hidden = model.acuteCrisis;
      demo.hidden = model.acuteCrisis;
      hairline.element.hidden = model.acuteCrisis;
      sidebarToggle.setAttribute('aria-expanded', String(model.sidebarExpanded));
      for (const { input } of themeInputs) {
        input.checked = input.value === model.preferences.nightModeOverride;
      }
      const { demoActive, demoStep } = model.dashboard;
      demoLabel.textContent = 'Demo';
      demoSuffix.textContent = demoActive && demoStep ? ` ${demoStep}/8` : ' tour';
      demo.dataset.active = String(demoActive);
    },
  };
}
