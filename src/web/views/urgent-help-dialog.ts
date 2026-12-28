/**
 * Real-world help that is always one tap away. Everything in it is fixed text, so it works with no
 * connection and no model, and it carries no jokes or avatar.
 */
import {
  CRISIS_LINE_GUIDANCE,
  SAFETY_NOTICE,
  TRUSTED_PERSON_GUIDANCE,
} from '../../domain/safety.ts';
import { button, el } from '../dom.ts';
import { icon } from './icons.ts';

export interface UrgentHelpDialog {
  element: HTMLDialogElement;
  open(): void;
}

export function urgentHelpButton(open: () => void, className: string): HTMLButtonElement {
  const trigger = button('Urgent help', open, { class: className, 'aria-haspopup': 'dialog' });
  trigger.prepend(icon('help'));
  return trigger;
}

export function createUrgentHelpDialog(): UrgentHelpDialog {
  const heading = el('h2', { id: 'urgent-help-heading' }, 'Urgent help');
  const element = el(
    'dialog',
    { class: 'urgent-help', 'aria-labelledby': heading.id },
    heading,
    el('p', { class: 'urgent-help-notice' }, SAFETY_NOTICE),
    el(
      'ul',
      {},
      el(
        'li',
        {},
        'If you or someone near you is in danger, or has chest pain or trouble breathing, call your local emergency services now.',
      ),
      el('li', {}, CRISIS_LINE_GUIDANCE),
      el('li', {}, TRUSTED_PERSON_GUIDANCE),
    ),
    el(
      'div',
      { class: 'actions' },
      button('Close', () => element.close(), { class: 'button button-primary' }),
    ),
  );

  return {
    element,
    // A modal dialog closes on Escape and hands focus back by itself.
    open() {
      if (!element.open) {
        element.showModal();
      }
    },
  };
}
