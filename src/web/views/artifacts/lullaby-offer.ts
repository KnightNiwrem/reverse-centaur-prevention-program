import { button, el } from '../../dom.ts';

/** The stablekeeper's offer of last resort. Nothing plays until the overlay is consented to. */
export function lullabyOfferCard(playful: boolean, openLullaby: () => void): HTMLElement {
  return el(
    'div',
    { class: 'lullaby-offer' },
    el('p', { class: 'eyebrow' }, 'Operation Lullaby'),
    el(
      'p',
      {},
      playful
        ? 'Ordinary wind-down protocols have failed. I am not a licensed singer.'
        : 'Quiet verses in a dark room. Nothing plays until you say so.',
    ),
    button('Authorize Operation Lullaby', openLullaby, { class: 'button button-primary' }),
  );
}
