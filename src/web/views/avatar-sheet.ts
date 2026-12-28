import type { SleepReport } from '../../domain/types.ts';
import { button, el } from '../dom.ts';
import type { View } from '../view.ts';
import { createAvatarCard } from './avatar-card.ts';
import { icon } from './icons.ts';

export interface AvatarSheet extends View {
  element: HTMLDialogElement;
  open(opener: HTMLElement): void;
}

/** The full avatar on a phone, one tap from the top bar. */
export function createAvatarSheet(addNote: (report: SleepReport) => void): AvatarSheet {
  let opener: HTMLElement | null = null;
  const card = createAvatarCard({
    addNote(report) {
      element.close();
      addNote(report);
    },
  });
  const closeButton = button('Close', () => element.close(), {
    class: 'button button-quiet sheet-close',
  });
  closeButton.prepend(icon('close'));
  const element = el(
    'dialog',
    { class: 'avatar-sheet', 'aria-label': 'Your avatar' },
    el('div', { class: 'sheet-body' }, closeButton, card.element),
  );
  // Only the backdrop has the dialog itself as its target.
  element.addEventListener('click', (event) => {
    if (event.target === element) {
      element.close();
    }
  });
  // Escape closes without pressing any button, so focus is restored here for every way out.
  element.addEventListener('close', () => {
    opener?.setAttribute('aria-expanded', 'false');
    opener?.focus();
    opener = null;
  });

  return {
    element,
    render: card.render,
    open(trigger) {
      opener = trigger;
      trigger.setAttribute('aria-expanded', 'true');
      element.showModal();
    },
  };
}
