import type { AvatarStage } from '../../domain/types.ts';
import { renderAvatarSvg } from '../avatars.ts';
import { el, setTrustedSvg } from '../dom.ts';

const COMPARISON: ReadonlyArray<{ stage: AvatarStage; title: string; punchline: string }> = [
  {
    stage: 'reverse_centaur',
    title: 'Reverse Centaur · 3 a.m.',
    punchline: 'Works the night shift for the agents.',
  },
  {
    stage: 'true_centaur',
    title: 'True Centaur · Well rested',
    punchline: 'Slept. The agents report to them.',
  },
];

/**
 * The Reverse and True Centaur portraits side by side, which explain the whole joke. Remove them
 * rather than hiding them: hidden SVG definitions would break avatars that share their ids.
 */
export function centaurComparisonFigures(nightMode: boolean): HTMLElement[] {
  return COMPARISON.map(({ stage, title, punchline }) => {
    const portrait = el('div', { class: 'comparison-portrait' });
    setTrustedSvg(portrait, renderAvatarSvg(stage, { nightMode, festiveSweater: false }));
    return el(
      'figure',
      {},
      portrait,
      el('figcaption', {}, el('strong', {}, title), el('span', {}, punchline)),
    );
  });
}
