import type { MareCameo } from '../../../domain/types.ts';
import { renderMarePortraitSvg } from '../../avatars.ts';
import { button, el, setTrustedSvg } from '../../dom.ts';

/** The card opens every reply with the verdict, so a line that already states it must not repeat it. */
function withoutVerdict(overrule: string): string {
  return overrule.replace(/^Overruled\.\s*/, '');
}

/** A Chief Safety Mare memo, always paired with the stablekeeper overruling it. */
export function mareCameoCard(cameo: MareCameo, onDismiss: () => void): HTMLElement {
  const portrait = el('div', { class: 'mare-portrait' });
  setTrustedSvg(portrait, renderMarePortraitSvg());
  return el(
    'aside',
    { class: 'mare-cameo', 'aria-label': 'Chief Safety Mare interruption', tabindex: -1 },
    el(
      'div',
      { class: 'mare-memo' },
      portrait,
      el(
        'div',
        {},
        el('p', { class: 'eyebrow' }, 'Stable Safety Committee · Interim objection'),
        el('p', { class: 'mare-line' }, `“${cameo.mareLine}”`),
        el('p', { class: 'mare-signature' }, `Chief Safety Mare · ${cameo.dossierLabel}`),
      ),
    ),
    el(
      'p',
      { class: 'overrule' },
      el('strong', {}, 'Overruled. '),
      withoutVerdict(cameo.stablekeeperOverrule),
    ),
    button('Back to your pasture', onDismiss, { class: 'button button-quiet' }),
  );
}
