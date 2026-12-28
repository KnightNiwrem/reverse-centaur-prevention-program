/**
 * The illustrated portraits: every avatar stage, its festive-sweater variant and the Chief Safety
 * Mare. Each sits in an `art-frame`, which the stylesheet rounds, crops and dims at night.
 */
import { artworkUrl, avatarArtworkName, CHIEF_SAFETY_MARE_ARTWORK } from '../domain/artwork.ts';
import type { AvatarStage } from '../domain/types.ts';
import { el } from './dom.ts';
import { STAGE_LABELS } from './format.ts';

/** The illustrations are square. */
const ARTWORK_SIDE_PIXELS = 640;

/** What each stage's picture shows, for people who cannot see it. */
const STAGE_SCENES: Record<AvatarStage, string> = {
  reverse_centaur: 'horse-headed and awake at a glowing laptop late at night',
  horse_headed_apprentice: 'yawning over a warm mug, horse ears and muzzle still showing',
  human: 'smiling over a warm mug as the sun goes down',
  centaur_in_training: 'stretching happily on four hooves in a sunny bedroom',
  true_centaur: 'sound asleep on a soft bed while the agent works at the desk',
};

const MARE_LABEL = 'Chief Safety Mare, a stern horse in gold spectacles clutching a policy dossier';

export interface AvatarArtworkOptions {
  festiveSweater: boolean;
}

export function avatarAssetUrl(
  stage: AvatarStage,
  { festiveSweater }: AvatarArtworkOptions,
): string {
  return artworkUrl(avatarArtworkName(stage, festiveSweater));
}

export function chiefSafetyMareAssetUrl(): string {
  return artworkUrl(CHIEF_SAFETY_MARE_ARTWORK);
}

export function avatarLabel(stage: AvatarStage, { festiveSweater }: AvatarArtworkOptions): string {
  const sweater = festiveSweater ? ' in a festive sweater' : '';
  return `${STAGE_LABELS[stage]}${sweater}, ${STAGE_SCENES[stage]}`;
}

function artworkImage(): HTMLImageElement {
  return el('img', {
    class: 'avatar-art',
    width: ARTWORK_SIDE_PIXELS,
    height: ARTWORK_SIDE_PIXELS,
    loading: 'eager',
    decoding: 'async',
  });
}

export interface AvatarArt {
  element: HTMLElement;
  show(stage: AvatarStage, options: AvatarArtworkOptions): void;
}

/**
 * A portrait that follows the avatar. A `decorative` one sits beside text that already names the
 * stage, so screen readers skip it.
 */
export function createAvatarArt({ decorative = false } = {}): AvatarArt {
  const image = artworkImage();
  const element = el('span', { class: 'art-frame' }, image);
  return {
    element,
    show(stage, options) {
      const url = avatarAssetUrl(stage, options);
      // Setting an unchanged source again could make the picture blink.
      if (image.getAttribute('src') !== url) {
        image.setAttribute('src', url);
      }
      image.setAttribute('alt', decorative ? '' : avatarLabel(stage, options));
      element.dataset.stage = stage;
    },
  };
}

export function createMareArt(): HTMLElement {
  const image = artworkImage();
  image.setAttribute('src', chiefSafetyMareAssetUrl());
  image.setAttribute('alt', MARE_LABEL);
  return el('span', { class: 'art-frame' }, image);
}
