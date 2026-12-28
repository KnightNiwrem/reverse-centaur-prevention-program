/**
 * The illustrations in `public/art/`. The server serves exactly these files, and the page asks for
 * them by the same names.
 */
import type { AvatarStage } from './types.ts';

const STAGE_ARTWORK = {
  reverse_centaur: 'reverse-centaur',
  horse_headed_apprentice: 'horse-headed-apprentice',
  human: 'human',
  centaur_in_training: 'centaur-in-training',
  true_centaur: 'true-centaur',
} as const satisfies Record<AvatarStage, string>;

export const CHIEF_SAFETY_MARE_ARTWORK = 'chief-safety-mare';

export function avatarArtworkName(stage: AvatarStage, festiveSweater: boolean): string {
  return festiveSweater ? `${STAGE_ARTWORK[stage]}-sweater` : STAGE_ARTWORK[stage];
}

/** Every illustration there is, by file name without the extension. */
export const ARTWORK_NAMES: ReadonlySet<string> = new Set([
  ...Object.values(STAGE_ARTWORK).flatMap((name) => [name, `${name}-sweater`]),
  CHIEF_SAFETY_MARE_ARTWORK,
]);

export function artworkUrl(name: string): string {
  return `/art/${name}.webp`;
}

/** The name in a URL built by `artworkUrl`; other paths do not match. */
export function artworkNameFromUrlPath(path: string): string | undefined {
  return /^\/art\/([a-z0-9-]+)\.webp$/.exec(path)?.[1];
}
