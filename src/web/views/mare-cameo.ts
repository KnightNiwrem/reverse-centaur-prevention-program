import type { MareCameo } from '../../domain/types.ts';
import { renderMarePortraitSvg } from '../avatars.ts';
import { button, el, setTrustedSvg } from '../dom.ts';

/** A Chief Safety Mare interruption, always paired with the stablekeeper overruling her. */
export function mareCameoCard(cameo: MareCameo, onDismiss: () => void): HTMLElement {
  const portrait = el('div', { class: 'mare-portrait' });
  setTrustedSvg(portrait, renderMarePortraitSvg());
  return el(
    'aside',
    { class: 'mare-cameo', 'aria-label': 'Chief Safety Mare interruption', tabindex: -1 },
    portrait,
    el(
      'div',
      {},
      el('p', { class: 'eyebrow' }, `Chief Safety Mare · ${cameo.dossierLabel}`),
      el('p', { class: 'mare-line' }, `“${cameo.mareLine}”`),
      el(
        'p',
        { class: 'stablekeeper' },
        el('strong', {}, 'Stablekeeper: '),
        cameo.stablekeeperOverrule,
      ),
      button('Back to your pasture', onDismiss, { class: 'button button-quiet' }),
    ),
  );
}
