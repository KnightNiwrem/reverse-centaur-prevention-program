import type { AvatarStage } from '../../domain/types.ts';
import { createAvatarArt } from '../avatars.ts';
import { el } from '../dom.ts';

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

/** The Reverse and True Centaur portraits side by side, which explain the whole joke. */
export function centaurComparisonFigures(): HTMLElement[] {
  return COMPARISON.map(({ stage, title, punchline }) => {
    const portrait = createAvatarArt();
    portrait.show(stage, { festiveSweater: false });
    return el(
      'figure',
      {},
      el('div', { class: 'comparison-portrait' }, portrait.element),
      el('figcaption', {}, el('strong', {}, title), el('span', {}, punchline)),
    );
  });
}
