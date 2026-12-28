import { createAvatarArt } from '../avatars.ts';
import { button, el } from '../dom.ts';
import { formatScore } from '../format.ts';
import type { DisplayPreferences, View, ViewModel } from '../view.ts';
import { icon } from './icons.ts';
import { createSpectrum } from './spectrum.ts';
import { createThemeSwitch } from './theme-switch.ts';
import { urgentHelpButton } from './urgent-help-dialog.ts';

interface TopBarActions {
  toggleSidebar(): void;
  openAvatarSheet(trigger: HTMLElement): void;
  changePreferences(change: Partial<DisplayPreferences>): void;
  /** Starts the tour, or goes to it when it is already running. */
  openDemoTour(): void;
  openUrgentHelp(): void;
}

export interface TopBar extends View {
  sidebarToggle: HTMLButtonElement;
}

/** One slim row, plus a hairline on phones that keeps the avatar's progress in view. */
export function createTopBar(actions: TopBarActions): TopBar {
  const sidebarToggle = button('', () => actions.toggleSidebar(), {
    class: 'button button-quiet sidebar-toggle',
    'aria-controls': 'stable-sidebar',
    'aria-expanded': 'false',
  });
  sidebarToggle.append(icon('menu'), el('span', { class: 'toggle-label' }, 'Menu'));

  const portrait = createAvatarArt({ decorative: true });
  const pillStage = el('span', { class: 'pill-stage' });
  const pillScore = el('span', { class: 'pill-score' });
  const pill = button('', (trigger) => actions.openAvatarSheet(trigger), {
    class: 'avatar-pill',
    'aria-haspopup': 'dialog',
    'aria-expanded': 'false',
  });
  pill.append(
    el('span', { class: 'pill-portrait' }, portrait.element),
    el('span', { class: 'pill-text' }, pillStage, pillScore),
    el('span', { class: 'visually-hidden' }, 'View avatar details'),
  );

  const themeSwitch = createThemeSwitch((nightModeOverride) =>
    actions.changePreferences({ nightModeOverride }),
  );

  const demoLabel = el('span', {});
  const demoSuffix = el('span', { class: 'demo-suffix' });
  const demo = button('', () => actions.openDemoTour(), {
    class: 'button button-quiet demo-launch',
  });
  demo.append(icon('demo'), el('span', {}, demoLabel, demoSuffix));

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
        themeSwitch.element,
        urgentHelpButton(() => actions.openUrgentHelp(), 'button button-quiet urgent-help-button'),
        demo,
      ),
    ),
    hairline.element,
  );

  function renderAvatar({ dashboard, preferences, nightMode, distressed }: ViewModel): void {
    const { avatar } = dashboard;
    portrait.show(avatar.stage, {
      festiveSweater: preferences.festiveSweater && !distressed,
    });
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
      themeSwitch.render(model.preferences.nightModeOverride);
      const { demoActive, demoStep } = model.dashboard;
      demoLabel.textContent = 'Demo';
      demoSuffix.textContent = demoActive && demoStep ? ` ${demoStep}/8` : ' tour';
      demo.dataset.active = String(demoActive);
    },
  };
}
