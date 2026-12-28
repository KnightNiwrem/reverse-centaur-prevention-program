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
        ? 'Ordinary wind-down protocols have failed. I am not a licensed lullaby provider.'
        : 'A short, quiet lullaby on a dark screen. Nothing plays until you choose audio.',
    ),
    button('Start Operation Lullaby', openLullaby, { class: 'button button-primary' }),
  );
}
