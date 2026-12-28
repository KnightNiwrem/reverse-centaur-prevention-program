import type { NightModePreference } from '../../domain/types.ts';
import { el } from '../dom.ts';

const THEME_OPTIONS: ReadonlyArray<{ value: NightModePreference; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'day', label: 'Day' },
  { value: 'night', label: 'Night' },
];

export interface ThemeSwitch {
  element: HTMLElement;
  render(preference: NightModePreference): void;
}

/** The `Auto | Day | Night` control. */
export function createThemeSwitch(
  onChoose: (preference: NightModePreference) => void,
): ThemeSwitch {
  const options = THEME_OPTIONS.map(({ value, label }) => {
    const input = el('input', { type: 'radio', name: 'theme', value });
    input.addEventListener('change', () => onChoose(value));
    return { input, option: el('label', { class: 'segment' }, input, el('span', {}, label)) };
  });
  const element = el(
    'fieldset',
    { class: 'segmented' },
    el('legend', { class: 'visually-hidden' }, 'Day or night mode'),
    ...options.map(({ option }) => option),
  );
  return {
    element,
    render(preference) {
      for (const { input } of options) {
        input.checked = input.value === preference;
      }
    },
  };
}
