import { describe, expect, test } from 'bun:test';
import type { AvatarStage } from '../src/domain/types.ts';
import { renderAvatarSvg, renderMarePortraitSvg } from '../src/web/avatars.ts';

/** Parts that identify each stage's illustration and appear in no other stage. */
const SIGNATURE_PARTS: Record<AvatarStage, string[]> = {
  reverse_centaur: ['horse-head', 'crooked-glasses', 'glowing-laptop', 'cold-mug'],
  horse_headed_apprentice: ['horse-ears', 'emerging-muzzle', 'keyboard', 'plush-pillow'],
  human: ['tea-mug', 'horseshoe-pin'],
  centaur_in_training: ['pony-tail', 'outgrown-sneakers', 'sunlit-glow'],
  true_centaur: ['horse-body', 'brass-reins', 'napping-agent'],
};

const STAGES = Object.keys(SIGNATURE_PARTS) as AvatarStage[];

const VARIANTS = [
  { nightMode: false, festiveSweater: false },
  { nightMode: false, festiveSweater: true },
  { nightMode: true, festiveSweater: false },
  { nightMode: true, festiveSweater: true },
];

const EVERY_AVATAR = STAGES.flatMap((stage) =>
  VARIANTS.map((options) => ({ stage, options, svg: renderAvatarSvg(stage, options) })),
);

const EVERY_ILLUSTRATION = [...EVERY_AVATAR.map(({ svg }) => svg), renderMarePortraitSvg()];

/** Returns the names of tags left open or closed out of order. */
function unbalancedTags(svg: string): string[] {
  const open: string[] = [];
  const mismatched: string[] = [];
  for (const [, closing, name, selfClosing] of svg.matchAll(/<(\/?)([a-zA-Z]+)[^<>]*?(\/?)>/g)) {
    if (closing) {
      if (open.pop() !== name) {
        mismatched.push(name);
      }
    } else if (!selfClosing) {
      open.push(name);
    }
  }
  return [...mismatched, ...open];
}

function idsIn(svg: string): string[] {
  return [...svg.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
}

describe('avatar illustrations', () => {
  test('every stage and variant is a well-formed, labelled 320 by 320 SVG', () => {
    for (const { svg } of EVERY_AVATAR) {
      expect(svg.startsWith('<svg ')).toBe(true);
      expect(svg).toContain('viewBox="0 0 320 320"');
      expect(svg).toContain('aria-label="');
      expect(svg).not.toMatch(/undefined|NaN|\[object/);
      expect(unbalancedTags(svg)).toEqual([]);
    }
  });

  test('each stage shows its own signature parts and none from other stages', () => {
    for (const stage of STAGES) {
      const svg = renderAvatarSvg(stage, { nightMode: false, festiveSweater: false });
      for (const otherStage of STAGES) {
        for (const part of SIGNATURE_PARTS[otherStage]) {
          expect(svg.includes(`data-part="${part}"`)).toBe(stage === otherStage);
        }
      }
    }
  });

  test('the festive sweater appears only when switched on', () => {
    for (const { options, svg } of EVERY_AVATAR) {
      expect(svg.includes('data-layer="festive-sweater"')).toBe(options.festiveSweater);
      expect(svg.includes('data-motif="pixel-horse"')).toBe(options.festiveSweater);
    }
  });

  test('night mode swaps the meadow for a midnight sky', () => {
    for (const { options, svg } of EVERY_AVATAR) {
      expect(svg.includes('data-sky="midnight"')).toBe(options.nightMode);
      expect(svg.includes('data-sky="meadow"')).toBe(!options.nightMode);
    }
  });

  test('night mode softens the sweater', () => {
    const sweaterOpacity = (nightMode: boolean) => {
      const svg = renderAvatarSvg('human', { nightMode, festiveSweater: true });
      return Number(svg.match(/data-layer="festive-sweater" opacity="([^"]+)"/)?.[1]);
    };
    expect(sweaterOpacity(true)).toBeLessThan(sweaterOpacity(false));
  });

  test('differently rendered avatars can share a page without colliding ids', () => {
    const ids = EVERY_AVATAR.flatMap(({ svg }) => idsIn(svg));
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('every gradient and clip reference resolves inside its own SVG', () => {
    for (const svg of EVERY_ILLUSTRATION) {
      const ids = new Set(idsIn(svg));
      for (const [, reference] of svg.matchAll(/url\(#([^)]+)\)/g)) {
        expect(ids.has(reference)).toBe(true);
      }
    }
  });

  test('no illustration carries scripts, event handlers or style attributes', () => {
    for (const svg of EVERY_ILLUSTRATION) {
      expect(svg).not.toMatch(/<script/i);
      expect(svg).not.toMatch(/\son[a-z]+\s*=/i);
      // The page's Content-Security-Policy would block inline styles.
      expect(svg).not.toMatch(/\sstyle\s*=/i);
    }
  });
});

describe('Chief Safety Mare portrait', () => {
  const portrait = renderMarePortraitSvg();

  test('is a well-formed SVG showing spectacles, pinned ears and the policy dossier', () => {
    expect(portrait.startsWith('<svg ')).toBe(true);
    expect(unbalancedTags(portrait)).toEqual([]);
    for (const part of ['stern-spectacles', 'pinned-ears', 'policy-dossier']) {
      expect(portrait).toContain(`data-part="${part}"`);
    }
    for (const word of ['Responsible', 'Horsepower', 'Scaling Policy']) {
      expect(portrait).toContain(`>${word}</text>`);
    }
  });

  test('names no real company, product or person', () => {
    expect(portrait).not.toMatch(/anthropic|claude|openai|gpt|gemini|google|deepmind|askell/i);
  });
});
