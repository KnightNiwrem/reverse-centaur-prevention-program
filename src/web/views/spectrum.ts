import type { AvatarState } from '../../domain/types.ts';
import { el } from '../dom.ts';
import { formatScore, STAGE_LABELS } from '../format.ts';

export interface Spectrum {
  element: HTMLElement;
  render(avatar: Pick<AvatarState, 'stage' | 'scoreHundredths'>): void;
}

/** The five-zone scale from Reverse Centaur to True Centaur, with a marker at the current score. */
export function createSpectrum(className: string): Spectrum {
  const marker = el('div', { class: 'spectrum-marker' });
  const zones = Object.keys(STAGE_LABELS).map((stage) => el('span', { 'data-stage': stage }));
  const element = el(
    'div',
    { class: `spectrum ${className}` },
    el('div', { class: 'spectrum-zones' }, ...zones),
    marker,
  );

  return {
    element,
    render({ stage, scoreHundredths }) {
      marker.style.left = `${scoreHundredths / 100}%`;
      for (const zone of zones) {
        zone.classList.toggle('current', zone.dataset.stage === stage);
      }
    },
  };
}

/** Gives a spectrum the semantics of a progress bar. Omit for a purely decorative repeat. */
export function describeProgress(spectrum: Spectrum, avatar: AvatarState): void {
  spectrum.element.setAttribute('role', 'progressbar');
  spectrum.element.setAttribute('aria-label', 'Progress from Reverse Centaur to True Centaur');
  spectrum.element.setAttribute('aria-valuemin', '0');
  spectrum.element.setAttribute('aria-valuemax', '100');
  spectrum.element.setAttribute('aria-valuenow', formatScore(avatar.scoreHundredths));
  spectrum.element.setAttribute(
    'aria-valuetext',
    `${formatScore(avatar.scoreHundredths)} of 100, ${avatar.stageLabel}`,
  );
}
