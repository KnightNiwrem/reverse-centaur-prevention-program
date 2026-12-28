import { el } from '../dom.ts';

const COMMON_TRIGGERS = [
  'Coding agents still running',
  'Brilliant project ideas',
  'Racing thoughts',
  'Doomscrolling',
  'Work deadlines',
  'Late caffeine',
  'Stress or worry',
];

export interface TriggerPicker {
  element: HTMLElement;
  /** Shows the saved choices, unless the user has changed them here. */
  show(saved: string[]): void;
  selected(): string[];
  discardEdits(): void;
}

/** Tappable chips for what usually keeps someone up. */
export function createTriggerPicker(): TriggerPicker {
  const element = el('div', { class: 'chip-group' });
  let inputs: HTMLInputElement[] = [];
  let edited = false;
  element.addEventListener('input', () => {
    edited = true;
  });

  return {
    element,
    show(saved) {
      if (edited) {
        return;
      }
      // Keep triggers saved elsewhere, so saving a form never drops them.
      const triggers = [...new Set([...COMMON_TRIGGERS, ...saved])];
      if (triggers.join('\n') !== inputs.map((input) => input.value).join('\n')) {
        inputs = triggers.map((trigger) => el('input', { type: 'checkbox', value: trigger }));
        element.replaceChildren(
          ...inputs.map((input) =>
            el('label', { class: 'chip' }, input, el('span', {}, input.value)),
          ),
        );
      }
      for (const input of inputs) {
        input.checked = saved.includes(input.value);
      }
    },
    selected: () => inputs.filter((input) => input.checked).map((input) => input.value),
    discardEdits() {
      edited = false;
    },
  };
}
