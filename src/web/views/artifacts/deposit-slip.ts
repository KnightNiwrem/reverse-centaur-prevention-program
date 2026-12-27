import type { CapturedIdea } from '../../../domain/types.ts';
import { button, el } from '../../dom.ts';
import type { ViewModel } from '../../view.ts';

export interface DepositSlip {
  element: HTMLElement;
  /** `idea` is `undefined` once it has been deleted, which takes the slip off the page. */
  render(idea: CapturedIdea | undefined, model: ViewModel): void;
}

/** The claim ticket for a parked idea: it is safe, and it can wait for daylight. */
export function createDepositSlip(
  openInbox: (trigger: HTMLElement) => void,
  closureMessage?: string,
): DepositSlip {
  const eyebrow = el('p', { class: 'eyebrow' });
  const title = el('h3', {});
  const essence = el('p', {});
  const firstStep = el('span', {});
  const stamp = el('p', { class: 'stamp' });
  const inboxLink = button('Open Morning Inbox', (trigger) => openInbox(trigger), {
    class: 'link-button',
  });
  const nightClosure = el(
    'p',
    { class: 'slip-closure' },
    'Locked until daylight — close your eyes.',
  );
  const element = el(
    'article',
    { class: 'deposit-slip', tabindex: -1 },
    eyebrow,
    title,
    essence,
    el('p', { class: 'first-step' }, el('strong', {}, 'First step: '), firstStep),
    stamp,
    closureMessage ? el('p', { class: 'hint' }, closureMessage) : null,
    inboxLink,
    nightClosure,
  );

  return {
    element,
    render(idea, { nightMode, distressed, dashboard }) {
      element.hidden = idea === undefined;
      if (!idea) {
        return;
      }
      eyebrow.textContent =
        !distressed && dashboard.profile.playfulMode
          ? 'Ministry of Unnecessary Midnight Startups'
          : 'Parked for morning';
      title.textContent = idea.title;
      essence.textContent = idea.essence;
      firstStep.textContent = idea.morningNextStep;
      stamp.textContent = nightMode ? 'Not tonight' : 'Saved to Morning Inbox';
      inboxLink.hidden = nightMode;
      nightClosure.hidden = !nightMode;
    },
  };
}
