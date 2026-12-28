import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ARTWORK_NAMES } from '../src/domain/artwork.ts';
import type { AvatarStage } from '../src/domain/types.ts';
import {
  avatarAssetUrl,
  avatarLabel,
  chiefSafetyMareAssetUrl,
  createAvatarArt,
  createMareArt,
} from '../src/web/avatars.ts';
import { fake, findAll, installFakeDom } from './support/fake-dom.ts';

const ART_DIRECTORY = join(import.meta.dir, '../public/art');

const STAGE_FILES: Record<AvatarStage, { plain: string; sweater: string; label: string }> = {
  reverse_centaur: {
    plain: '/art/reverse-centaur.webp',
    sweater: '/art/reverse-centaur-sweater.webp',
    label: 'Reverse Centaur',
  },
  horse_headed_apprentice: {
    plain: '/art/horse-headed-apprentice.webp',
    sweater: '/art/horse-headed-apprentice-sweater.webp',
    label: 'Horse-Headed Apprentice',
  },
  human: { plain: '/art/human.webp', sweater: '/art/human-sweater.webp', label: 'Human' },
  centaur_in_training: {
    plain: '/art/centaur-in-training.webp',
    sweater: '/art/centaur-in-training-sweater.webp',
    label: 'Centaur in Training',
  },
  true_centaur: {
    plain: '/art/true-centaur.webp',
    sweater: '/art/true-centaur-sweater.webp',
    label: 'True Centaur',
  },
};
const STAGES = Object.keys(STAGE_FILES) as AvatarStage[];
const EVERY_VARIANT = STAGES.flatMap((stage) =>
  [false, true].map((festiveSweater) => ({ stage, festiveSweater })),
);
const REAL_WORLD_NAMES = /anthropic|claude|openai|gpt|gemini|google|deepmind|askell/i;

let restoreDom: () => void;
beforeAll(() => {
  restoreDom = installFakeDom();
});
afterAll(() => restoreDom());

/** The `<img>` inside one art frame. */
function imageIn(frame: unknown) {
  const [image] = findAll(frame, 'img');
  return image;
}

/** Every element of an art frame, the frame included. */
function elementsOf(frame: unknown) {
  return [fake(frame), ...fake(frame).descendants()];
}

describe('artwork files', () => {
  test('public/art holds exactly the eleven illustrations, each a WebP picture', () => {
    const files = readdirSync(ART_DIRECTORY).sort();
    expect(ARTWORK_NAMES.size).toBe(11);
    expect(files).toEqual([...ARTWORK_NAMES].map((name) => `${name}.webp`).sort());
    for (const file of files) {
      const header = readFileSync(join(ART_DIRECTORY, file)).toString('latin1', 0, 12);
      expect(header.slice(0, 4)).toBe('RIFF');
      expect(header.slice(8, 12)).toBe('WEBP');
    }
  });

  test('every stage and sweater choice resolves to its own file', () => {
    for (const stage of STAGES) {
      expect(avatarAssetUrl(stage, { festiveSweater: false })).toBe(STAGE_FILES[stage].plain);
      expect(avatarAssetUrl(stage, { festiveSweater: true })).toBe(STAGE_FILES[stage].sweater);
    }
    expect(chiefSafetyMareAssetUrl()).toBe('/art/chief-safety-mare.webp');
  });
});

describe('avatar portraits', () => {
  test('labels name the stage and the sweater, and no real company, product or person', () => {
    for (const { stage, festiveSweater } of EVERY_VARIANT) {
      const label = avatarLabel(stage, { festiveSweater });
      expect(label.startsWith(STAGE_FILES[stage].label)).toBe(true);
      expect(label.includes('festive sweater')).toBe(festiveSweater);
      expect(label).not.toMatch(REAL_WORLD_NAMES);
    }
  });

  test('a portrait is one sized, eagerly loaded picture that follows the avatar', () => {
    const art = createAvatarArt();
    const image = imageIn(art.element);
    for (const { stage, festiveSweater } of EVERY_VARIANT) {
      art.show(stage, { festiveSweater });
      expect(imageIn(art.element)).toBe(image);
      expect(image.getAttribute('src')).toBe(avatarAssetUrl(stage, { festiveSweater }));
      expect(image.getAttribute('alt')).toBe(avatarLabel(stage, { festiveSweater }));
      expect(fake(art.element).getAttribute('data-stage')).toBe(stage);
    }
    expect(image.getAttribute('class')).toBe('avatar-art');
    expect(image.getAttribute('loading')).toBe('eager');
    expect(image.getAttribute('decoding')).toBe('async');
    expect(image.getAttribute('width')).toBe('640');
    expect(image.getAttribute('height')).toBe('640');
  });

  test('a decorative portrait is left to the text beside it', () => {
    const art = createAvatarArt({ decorative: true });
    art.show('human', { festiveSweater: false });
    expect(imageIn(art.element).getAttribute('alt')).toBe('');
  });

  test('the Chief Safety Mare has a labelled picture naming no one real', () => {
    const image = imageIn(createMareArt());
    expect(image.getAttribute('src')).toBe('/art/chief-safety-mare.webp');
    expect(image.getAttribute('alt')).toContain('Chief Safety Mare');
    expect(image.getAttribute('alt')).not.toMatch(REAL_WORLD_NAMES);
  });

  test('no portrait carries scripts, event handlers or style attributes', () => {
    const portraits = EVERY_VARIANT.map(({ stage, festiveSweater }) => {
      const art = createAvatarArt();
      art.show(stage, { festiveSweater });
      return art.element;
    });
    for (const frame of [...portraits, createMareArt()]) {
      for (const element of elementsOf(frame)) {
        expect(element.tagName).not.toBe('SCRIPT');
        // The page's Content-Security-Policy would block inline styles and handlers.
        for (const name of ['style', 'onload', 'onerror', 'onclick']) {
          expect(element.hasAttribute(name)).toBe(false);
        }
      }
    }
  });
});
