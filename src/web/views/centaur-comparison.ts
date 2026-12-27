import type { AvatarStage } from '../../domain/types.ts';
import { renderAvatarSvg } from '../avatars.ts';
import { el, setTrustedSvg } from '../dom.ts';

const COMPARISON: ReadonlyArray<{ stage: AvatarStage; title: string; punchline: string }> = [
  {
    stage: 'reverse_centaur',
    title: '3 a.m. AI-Supervised Dev (Reverse Centaur)',
    punchline: 'Reports to the agents. Has not blinked since the second refactor.',
  },
  {
    stage: 'true_centaur',
    title: 'Well-Rested Dev (True Centaur)',
    punchline: 'Holds the reins. The little robot is the one napping.',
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
