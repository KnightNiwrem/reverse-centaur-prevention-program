import type { MareCameo } from '../../../domain/types.ts';
import { createMareArt } from '../../avatars.ts';
import { button, el } from '../../dom.ts';

/** The card opens every reply with the verdict, so a line that already states it must not repeat it. */
function withoutVerdict(overrule: string): string {
  return overrule.replace(/^Overruled\.\s*/, '');
}

/** A Chief Safety Mare memo, always paired with the stablekeeper overruling it. */
export function mareCameoCard(cameo: MareCameo, onDismiss: () => void): HTMLElement {
  return el(
    'aside',
    { class: 'mare-cameo', 'aria-label': 'Chief Safety Mare interruption', tabindex: -1 },
    el(
      'div',
      { class: 'mare-memo' },
      el('div', { class: 'mare-portrait' }, createMareArt()),
      el(
        'div',
        {},
        el('p', { class: 'eyebrow' }, 'Stable Safety Committee · Objection'),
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
    button('Dismiss', onDismiss, { class: 'button button-quiet' }),
  );
}
