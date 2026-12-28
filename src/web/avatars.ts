import type { AvatarStage } from '../domain/types.ts';

export interface AvatarRenderOptions {
  nightMode: boolean;
  festiveSweater: boolean;
  /**
   * Names one place on the page. Give each place that shows avatars its own, because an SVG whose
   * ids repeat those of a hidden one loses its gradients and clipping.
   */
  idScope?: string;
}

const INK = '#2b1b12';
const COAT = '#a35a32';
const COAT_SHADE = '#7d3f22';
const MANE = '#3d2417';
const CREAM = '#ecd3ac';
const OAT = '#f6e9d0';
const SKIN = '#e2ae86';
const SKIN_SHADE = '#c2855f';
const HAIR = '#5a3521';
const BRASS = '#d4a24c';
const BLUSH = '#d2735a';
const BLOODSHOT = '#b8533e';

const OUTLINE = `stroke="${INK}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"`;

interface SweaterPalette {
  pine: string;
  cranberry: string;
  gold: string;
  snow: string;
  opacity: number;
}

const DAY_SWEATER: SweaterPalette = {
  pine: '#274c3b',
  cranberry: '#8e2e35',
  gold: '#d4a24c',
  snow: '#f6e9d0',
  opacity: 1,
};

const LANTERN_SWEATER: SweaterPalette = {
  pine: '#2e433a',
  cranberry: '#65393c',
  gold: '#a68a58',
  snow: '#b9ad98',
  opacity: 0.82,
};

interface Scene {
  nightMode: boolean;
  /** `null` when the festive sweater is switched off. */
  sweater: SweaterPalette | null;
  /** Keeps gradient and clip ids unique across differently rendered avatars on one page. */
  idPrefix: string;
}

interface Point {
  x: number;
  y: number;
}

interface Torso {
  outline: string;
  garment: string;
  motifCenter: Point;
  motifPixelSize: number;
}

/** A rounded limb drawn as an ink silhouette with a narrower coloured core. */
function limb(path: string, color: string, width: number): string {
  return (
    `<path d="${path}" fill="none" stroke="${INK}" stroke-width="${width + 6}" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<path d="${path}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`
  );
}

function sparkle(x: number, y: number, size: number, color: string): string {
  return `<path d="M${x} ${y - size}Q${x} ${y} ${x + size} ${y}Q${x} ${y} ${x} ${y + size}Q${x} ${y} ${x - size} ${y}Q${x} ${y} ${x} ${y - size}Z" fill="${color}"/>`;
}

const PIXEL_HORSE = [
  '.......##...',
  '.......####.',
  '......###.##',
  '#.....###...',
  '.#########..',
  '#.########..',
  '..##....##..',
  '..#.#...#.#.',
  '..#.#...#.#.',
];

function pixelHorse(center: Point, pixelSize: number, color: string): string {
  const left = center.x - (PIXEL_HORSE[0].length * pixelSize) / 2;
  const top = center.y - (PIXEL_HORSE.length * pixelSize) / 2;
  const pixels = PIXEL_HORSE.flatMap((row, rowIndex) =>
    [...row].map((cell, columnIndex) =>
      cell === '#'
        ? `M${left + columnIndex * pixelSize} ${top + rowIndex * pixelSize}h${pixelSize}v${pixelSize}h-${pixelSize}z`
        : '',
    ),
  );
  return `<path data-motif="pixel-horse" d="${pixels.join('')}" fill="${color}"/>`;
}

function zigzag(y: number, color: string): string {
  let path = `M20 ${y}`;
  for (let x = 20; x < 300; x += 14) {
    path += `l7 -7l7 7`;
  }
  return `<path d="${path}" fill="none" stroke="${color}" stroke-width="3.5"/>`;
}

function festiveSweaterLayer(torso: Torso, palette: SweaterPalette, clipId: string): string {
  const { motifCenter, motifPixelSize } = torso;
  const bandHalfHeight = motifPixelSize * 6;
  const bandTop = motifCenter.y - bandHalfHeight;
  const bandBottom = motifCenter.y + bandHalfHeight;
  const snowflakes = Array.from({ length: 22 }, (_, index) =>
    sparkle(28 + index * 13, bandTop - 14 - (index % 2) * 5, 3, palette.snow),
  ).join('');
  const hemStripes = Array.from(
    { length: 30 },
    (_, index) => `M${26 + index * 9} ${bandBottom + 14}v60`,
  ).join('');

  return (
    `<g data-layer="festive-sweater" opacity="${palette.opacity}">` +
    `<clipPath id="${clipId}"><path d="${torso.outline}"/></clipPath>` +
    `<g clip-path="url(#${clipId})">` +
    `<rect width="320" height="320" fill="${palette.pine}"/>` +
    `<rect y="${bandTop}" width="320" height="${bandHalfHeight * 2}" fill="${palette.cranberry}"/>` +
    zigzag(bandTop, palette.gold) +
    zigzag(bandBottom + 7, palette.gold) +
    snowflakes +
    `<path d="${hemStripes}" stroke="${palette.cranberry}" stroke-width="3"/>` +
    pixelHorse(motifCenter, motifPixelSize, palette.snow) +
    `</g>` +
    `<path d="${torso.outline}" fill="none" ${OUTLINE}/>` +
    `</g>`
  );
}

function torsoLayer(scene: Scene, torso: Torso): string {
  const garment = `<path d="${torso.outline}" fill="${torso.garment}" ${OUTLINE}/>`;
  if (!scene.sweater) {
    return garment;
  }
  return garment + festiveSweaterLayer(torso, scene.sweater, `${scene.idPrefix}-sweater`);
}

/** Sleeves join the sweater, with a knitted cuff stripe; otherwise they match the garment. */
function sleeve(scene: Scene, path: string, garment: string, width: number): string {
  if (!scene.sweater) {
    return limb(path, garment, width);
  }
  const { pine, gold, opacity } = scene.sweater;
  return (
    limb(path, garment, width) +
    `<g opacity="${opacity}">` +
    `<path d="${path}" fill="none" stroke="${pine}" stroke-width="${width}" stroke-linecap="round"/>` +
    `<path d="${path}" fill="none" stroke="${gold}" stroke-width="${width}" stroke-dasharray="3 14"/>` +
    `</g>`
  );
}

/* ---------- Stable window frame and sky ---------- */

const WINDOW_ARCH = 'M22 300V144A138 138 0 0 1 298 144V300Z';

function meadowSky(scene: Scene): string {
  const skyId = `${scene.idPrefix}-sky`;
  return (
    `<g data-sky="meadow">` +
    `<linearGradient id="${skyId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b7d6cf"/><stop offset="0.65" stop-color="#f6ddb0"/><stop offset="1" stop-color="#f4cf98"/></linearGradient>` +
    `<rect width="320" height="320" fill="url(#${skyId})"/>` +
    `<circle cx="238" cy="76" r="30" fill="#fbe3a4" opacity="0.6"/>` +
    `<circle cx="238" cy="76" r="19" fill="#f2bd57"/>` +
    `<path d="M48 92q6-16 22-11q9-15 27-5q17-2 17 16z" fill="${OAT}" opacity="0.9"/>` +
    `<path d="M22 226q62-48 138-16q68-40 138-6v100H22z" fill="#8fae77"/>` +
    `<path d="M22 262q80-30 154-8q62-24 122-6v60H22z" fill="#66905f"/>` +
    `<path d="M34 244v-26M62 240v-26M262 238v-26M288 242v-26M30 226l36-6M258 220l34 4" stroke="#8a5a36" stroke-width="4" stroke-linecap="round" fill="none"/>` +
    `</g>`
  );
}

function midnightSky(scene: Scene): string {
  const skyId = `${scene.idPrefix}-sky`;
  const lanternId = `${scene.idPrefix}-lantern`;
  const stars = [
    [70, 74, 4],
    [104, 44, 3],
    [142, 24, 4],
    [206, 34, 3],
    [262, 96, 4],
    [48, 134, 3],
    [276, 152, 3],
    [188, 58, 2.5],
  ]
    .map(([x, y, size]) => sparkle(x, y, size, '#e6dcc8'))
    .join('');
  return (
    `<g data-sky="midnight">` +
    `<linearGradient id="${skyId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#171a2a"/><stop offset="0.7" stop-color="#2b2a40"/><stop offset="1" stop-color="#46364a"/></linearGradient>` +
    `<radialGradient id="${lanternId}"><stop offset="0" stop-color="#d99b52" stop-opacity="0.65"/><stop offset="1" stop-color="#d99b52" stop-opacity="0"/></radialGradient>` +
    `<rect width="320" height="320" fill="url(#${skyId})"/>` +
    stars +
    `<path d="M236 54a25 25 0 1 0 22 37a21 21 0 0 1-22-37z" fill="#e6dcc8"/>` +
    `<path d="M22 226q62-48 138-16q68-40 138-6v100H22z" fill="#2c3b39"/>` +
    `<path d="M22 262q80-30 154-8q62-24 122-6v60H22z" fill="#233130"/>` +
    `<circle cx="48" cy="184" r="62" fill="url(#${lanternId})"/>` +
    `<path d="M48 144v24M40 168h16l3 22H37z" fill="#e2ad62" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"/>` +
    `</g>`
  );
}

function stableWindow(scene: Scene, content: string): string {
  const clipId = `${scene.idPrefix}-window`;
  const wood = scene.nightMode ? '#5a3d2b' : '#8a5a36';
  return (
    `<clipPath id="${clipId}"><path d="${WINDOW_ARCH}"/></clipPath>` +
    `<g clip-path="url(#${clipId})">` +
    (scene.nightMode ? midnightSky(scene) : meadowSky(scene)) +
    content +
    `</g>` +
    `<path d="${WINDOW_ARCH}" fill="none" stroke="${INK}" stroke-width="16" stroke-linejoin="round"/>` +
    `<path d="${WINDOW_ARCH}" fill="none" stroke="${wood}" stroke-width="10" stroke-linejoin="round"/>` +
    `<rect x="8" y="296" width="304" height="18" rx="6" fill="${wood}" ${OUTLINE}/>` +
    `<path d="M147 4h26l-5 20h-16z" fill="${BRASS}" ${OUTLINE}/>`
  );
}

/* ---------- Stage 1: reverse centaur ---------- */

function terminalSpark(x: number, y: number, label: string): string {
  const width = label.length * 6.6 + 12;
  return (
    `<g data-part="terminal-spark">` +
    `<rect x="${x}" y="${y}" width="${width}" height="18" rx="5" fill="#1d2420" stroke="#7fbf95" stroke-width="1.5"/>` +
    `<text x="${x + 6}" y="${y + 13}" font-family="ui-monospace, 'JetBrains Mono', monospace" font-size="11" fill="#a9dcb8">${label}</text>` +
    `</g>`
  );
}

function tiredHorseEye(x: number): string {
  return (
    `<g transform="translate(${x} -20)">` +
    `<ellipse rx="14" ry="12" fill="${OAT}" ${OUTLINE}/>` +
    `<path d="M-12 3l6-2l3 3M12 2l-5-1l-3 4M-8 8l3-3" fill="none" stroke="${BLOODSHOT}" stroke-width="1.3"/>` +
    `<circle cy="3" r="5" fill="${INK}"/>` +
    `<circle cx="-1.8" cy="1.6" r="1.4" fill="${OAT}"/>` +
    `<path d="M-14 0C-12-17 12-17 14 0C6 -3-6-3-14 0Z" fill="${COAT_SHADE}" ${OUTLINE}/>` +
    `<path d="M-13 15q13 8 26 0" fill="none" stroke="#6b3552" stroke-width="2.5" stroke-linecap="round"/>` +
    `</g>`
  );
}

function reverseCentaurHead(): string {
  return (
    `<g data-part="horse-head" transform="translate(160 114) rotate(-5) scale(0.94)">` +
    // Ears flopped sideways with exhaustion.
    `<path d="M-30-48C-52-62-66-76-74-70C-72-50-58-34-40-28Z" fill="${COAT}" ${OUTLINE}/>` +
    `<path d="M-40-45C-52-53-60-62-66-62C-62-50-54-41-44-36Z" fill="${CREAM}"/>` +
    `<path d="M26-54C34-78 48-92 56-88C60-68 52-46 42-36Z" fill="${COAT}" ${OUTLINE}/>` +
    `<path d="M34-55C40-68 46-78 51-78C52-66 48-54 41-47Z" fill="${CREAM}"/>` +
    `<path d="M0-62C30-62 50-46 49-22C49-2 35 10 32 26C31 36 42 42 41 56C41 76 23 84 0 84C-23 84-41 76-41 56C-42 42-31 36-32 26C-35 10-49-2-49-22C-50-46-30-62 0-62Z" fill="${COAT}" ${OUTLINE}/>` +
    `<path d="M-8-52C6-30 4 6 12 46L-12 46C-6 6-12-30-8-52Z" fill="${OAT}"/>` +
    `<path d="M-38 54C-38 38-16 36 0 38C16 36 38 38 38 54C38 74 20 81 0 81C-20 81-38 74-38 54Z" fill="${CREAM}" ${OUTLINE}/>` +
    `<ellipse cx="-17" cy="55" rx="5.5" ry="7" fill="${INK}" transform="rotate(24 -17 55)"/>` +
    `<ellipse cx="17" cy="55" rx="5.5" ry="7" fill="${INK}" transform="rotate(-24 17 55)"/>` +
    `<path d="M-17 71q6-4 11 0t11 0t11-1" fill="none" ${OUTLINE}/>` +
    tiredHorseEye(-25) +
    tiredHorseEye(25) +
    // Round spectacles, slid down the snout and crooked.
    `<g data-part="crooked-glasses" transform="translate(1 25) rotate(-11)" fill="#dcefe2" fill-opacity="0.22" stroke="${INK}" stroke-width="5">` +
    `<circle cx="-19" r="15"/><circle cx="19" r="15"/>` +
    `<path d="M-4-3q4-6 8 0M-34-3l-10-9M34-3l12-6" fill="none"/>` +
    `<path d="M-27-6q3-5 9-6M11-6q3-5 9-6" fill="none" stroke="${OAT}" stroke-width="2.5"/>` +
    `</g>` +
    // Unbrushed forelock and mane.
    `<path d="M-34-48C-30-66-16-74-4-70L-12-84C4-80 8-74 10-68L24-82C24-70 26-66 24-64C36-60 40-50 38-42C28-52 18-52 14-50C16-40 12-32 6-28C6-40 0-48-6-50C-8-40-16-34-24-32C-20-42-22-46-24-48C-28-46-32-44-34-48Z" fill="${MANE}" ${OUTLINE}/>` +
    `</g>`
  );
}

function reverseCentaur(scene: Scene): string {
  const hoodie = '#5f586e';
  const torso: Torso = {
    outline: 'M92 302C90 242 100 190 132 174C150 166 176 166 192 174C224 192 232 244 228 302Z',
    garment: hoodie,
    motifCenter: { x: 162, y: 214 },
    motifPixelSize: 3.2,
  };
  return (
    // 3 a.m. wall clock.
    `<g data-part="small-hours-clock" transform="translate(70 112)"><circle r="19" fill="${OAT}" ${OUTLINE}/><path d="M0-12V0H11" fill="none" ${OUTLINE}/></g>` +
    terminalSpark(36, 164, 'agent_9…') +
    terminalSpark(214, 112, 'agent_9.1') +
    terminalSpark(228, 156, '$ spawn') +
    sparkle(62, 72, 6, '#a9dcb8') +
    sparkle(266, 204, 5, '#a9dcb8') +
    // Hood slumped behind the neck.
    `<path d="M108 198C104 160 132 150 162 150C194 150 218 164 214 198Z" fill="#494356" ${OUTLINE}/>` +
    `<path d="M134 128L188 126L196 190L130 192Z" fill="${COAT_SHADE}" ${OUTLINE}/>` +
    `<path d="M186 110C214 126 214 160 200 184C202 164 196 156 190 154C192 140 190 126 182 118Z" fill="${MANE}" ${OUTLINE}/>` +
    torsoLayer(scene, torso) +
    `<path d="M140 176q-2 18-6 26M184 176q2 18 8 26" fill="none" stroke="${OAT}" stroke-width="3" stroke-linecap="round"/>` +
    reverseCentaurHead() +
    `<ellipse cx="162" cy="244" rx="58" ry="18" fill="#a9dcb8" opacity="0.2"/>` +
    sleeve(scene, 'M112 204C82 230 80 268 108 268', hoodie, 22) +
    sleeve(scene, 'M212 204C242 230 244 268 216 268', hoodie, 22) +
    `<g data-part="glowing-laptop">` +
    `<path d="M108 244Q108 238 114 238H210Q216 238 216 244L210 292H114Z" fill="#3a3f4b" ${OUTLINE}/>` +
    `<path d="M112 238H212" stroke="#a9dcb8" stroke-width="4" stroke-linecap="round"/>` +
    `<path d="M154 272v-8a8 8 0 0 1 16 0v8" fill="none" stroke="#a9dcb8" stroke-width="4" stroke-linecap="round"/>` +
    `<path d="M96 292H228L220 302H104Z" fill="#555b69" ${OUTLINE}/>` +
    `</g>` +
    // Hands clamped onto the lid.
    `<g fill="${SKIN}" ${OUTLINE}>` +
    `<path d="M100 258q14-8 22 0q6 4 0 8q6 4 0 8q4 8-8 8q-16 0-14-24z"/>` +
    `<path d="M224 258q-14-8-22 0q-6 4 0 8q-6 4 0 8q-4 8 8 8q16 0 14-24z"/>` +
    `</g>` +
    `<g data-part="cold-mug" transform="translate(246 258)">` +
    `<path d="M26 8c14 0 14 20 0 20" fill="none" ${OUTLINE}/>` +
    `<path d="M0 0H28L25 36H3Z" fill="#8d97a5" ${OUTLINE}/>` +
    `<ellipse cx="14" rx="14" ry="4" fill="#57422f" ${OUTLINE}/>` +
    `<path d="M8 22q6-5 12 0" fill="none" stroke="${INK}" stroke-width="2"/>` +
    `</g>`
  );
}

/* ---------- Stage 2: horse-headed apprentice ---------- */

function horseEar(x: number, y: number, angle: number): string {
  return (
    `<g transform="translate(${x} ${y}) rotate(${angle})">` +
    `<path d="M-15 6C-18-18-8-40 0-50C10-40 20-18 14 6Z" fill="${COAT}" ${OUTLINE}/>` +
    `<path d="M-7 2C-9-14-4-28 0-35C5-28 10-14 7 2Z" fill="${CREAM}"/>` +
    `</g>`
  );
}

function sideEyeingEye(x: number, y: number): string {
  return (
    `<g transform="translate(${x} ${y})">` +
    `<ellipse rx="10" ry="8" fill="${OAT}" ${OUTLINE}/>` +
    `<circle cx="4.5" cy="1" r="4.5" fill="${INK}"/>` +
    `<circle cx="3" cy="-0.5" r="1.3" fill="${OAT}"/>` +
    `<path d="M-11-1C-7-11 7-11 11-1Z" fill="${SKIN_SHADE}" ${OUTLINE}/>` +
    `<path d="M-10 11q10 7 20 0" fill="none" stroke="#7a3f5c" stroke-width="3" stroke-linecap="round"/>` +
    `</g>`
  );
}

function horseHeadedApprentice(scene: Scene): string {
  const hoodie = '#b0604a';
  const torso: Torso = {
    outline: 'M86 280C86 216 102 178 132 170C148 166 166 166 180 170C212 180 226 216 226 280Z',
    garment: hoodie,
    motifCenter: { x: 156, y: 213 },
    motifPixelSize: 3.2,
  };
  return (
    `<path d="M104 186C102 162 126 154 156 154C188 154 210 164 208 188Z" fill="#8f4a39" ${OUTLINE}/>` +
    torsoLayer(scene, torso) +
    `<g transform="rotate(-4 156 120)">` +
    // Hair behind the face.
    `<path d="M100 130C88 70 126 56 158 56C196 56 224 76 210 134C216 138 220 144 222 150C208 150 200 146 196 138L116 138C112 146 102 150 92 148C98 144 100 138 100 130Z" fill="${HAIR}" ${OUTLINE}/>` +
    `<path d="M142 150h28v26q-14 10-28 0z" fill="${SKIN_SHADE}" ${OUTLINE}/>` +
    `<path d="M110 108C110 74 134 66 156 66C180 66 202 76 202 110C202 146 182 164 156 164C130 164 110 144 110 108Z" fill="${SKIN}" ${OUTLINE}/>` +
    sideEyeingEye(136, 111) +
    sideEyeingEye(177, 111) +
    `<path d="M124 95q10-3 22 1M167 92q12-9 24-2" fill="none" ${OUTLINE}/>` +
    // A small velvety muzzle pushing out where a nose and mouth used to be.
    `<g data-part="emerging-muzzle">` +
    `<path d="M132 142C132 126 144 126 156 127C170 126 182 128 182 143C182 158 170 164 156 164C142 164 132 157 132 142Z" fill="${CREAM}" ${OUTLINE}/>` +
    `<ellipse cx="146" cy="140" rx="3.5" ry="4.5" fill="${INK}" transform="rotate(25 146 140)"/>` +
    `<ellipse cx="168" cy="140" rx="3.5" ry="4.5" fill="${INK}" transform="rotate(-25 168 140)"/>` +
    `<path d="M147 154q9 4 19-2" fill="none" ${OUTLINE}/>` +
    `</g>` +
    `<g data-part="horse-ears">` +
    horseEar(124, 68, -26) +
    horseEar(190, 72, 40) +
    `</g>` +
    // Disheveled fringe the ears have just poked through.
    `<path d="M106 112C102 74 122 62 140 62L132 46C148 50 156 58 156 60L172 44C170 54 172 60 172 62C196 64 208 82 206 112C196 102 192 90 190 86C184 96 172 96 166 94C170 90 170 84 168 82C156 92 140 94 130 90C132 86 132 84 132 82C122 90 112 96 106 112Z" fill="${HAIR}" ${OUTLINE}/>` +
    `</g>` +
    // Desk, keyboard and the pillow that is being side-eyed.
    `<rect x="14" y="254" width="292" height="48" fill="#9b6a42" ${OUTLINE}/>` +
    `<path d="M22 280h276" stroke="#7c4d2b" stroke-width="3"/>` +
    `<g data-part="keyboard" transform="translate(52 248)">` +
    `<path d="M6 0H96L102 20H0Z" fill="#453f4d" ${OUTLINE}/>` +
    `<path d="M12 6h78M10 11h82M26 16h48" stroke="${OAT}" stroke-width="2.6" stroke-dasharray="5 4"/>` +
    `</g>` +
    `<g data-part="plush-pillow" transform="translate(214 214) rotate(7)">` +
    `<path d="M0 6C16 0 48 0 66 6C60 20 62 34 68 48C48 42 18 42-2 48C4 34 6 20 0 6Z" fill="${OAT}" ${OUTLINE}/>` +
    `<path d="M16 4q-3 20 0 40M50 4q3 20 0 40" fill="none" stroke="#8fae9c" stroke-width="5"/>` +
    `<path d="M26 24q4 4 8 0M38 24q4 4 8 0M32 33q4 3 8 0" fill="none" stroke="${INK}" stroke-width="2" stroke-linecap="round"/>` +
    `</g>` +
    // One hand still hovering over the keys.
    sleeve(scene, 'M108 196C78 200 66 214 82 224', hoodie, 22) +
    `<g data-part="hovering-hand">` +
    `<path d="M78 214C94 210 108 220 110 232q-6 4-8-4q0 14-7 12q-3 0-3-10q-2 12-8 10q-3-2-1-12q-5 9-9 6q-4-4 4-20z" fill="${SKIN}" ${OUTLINE}/>` +
    `<path d="M62 232l-10 4M66 242l-8 7M118 240l10 4" stroke="${INK}" stroke-width="2.5" stroke-linecap="round"/>` +
    `</g>` +
    sleeve(scene, 'M204 196C222 214 222 240 196 250', hoodie, 22) +
    `<ellipse cx="190" cy="252" rx="13" ry="9" fill="${SKIN}" ${OUTLINE}/>` +
    `<g transform="translate(236 130) rotate(8)"><rect width="50" height="42" fill="#f1d27a" ${OUTLINE}/><text x="25" y="18" text-anchor="middle" font-family="ui-monospace, monospace" font-size="9" fill="${INK}">one more</text><text x="25" y="31" text-anchor="middle" font-family="ui-monospace, monospace" font-size="9" fill="${INK}">prompt</text></g>`
  );
}

/* ---------- Shared human pieces (stages 3-5) ---------- */

/** Head centred on the origin, radius about 36, with a rumpled or tidy crop. */
function humanHead(expression: 'warm' | 'bright' | 'serene', fringe: 'rumpled' | 'tidy'): string {
  const eyes = {
    warm: `<circle cx="-13" cy="-1" r="4" fill="${INK}"/><circle cx="13" cy="-1" r="4" fill="${INK}"/><path d="M-20 -9q7-5 14-1M6-10q7-4 14 1" fill="none" ${OUTLINE}/>`,
    bright: `<g fill="${INK}"><ellipse cx="-13" cy="-2" rx="5.5" ry="7"/><ellipse cx="13" cy="-2" rx="5.5" ry="7"/></g><g fill="${OAT}"><circle cx="-11" cy="-5" r="2.4"/><circle cx="15" cy="-5" r="2.4"/></g><path d="M-21 -14q8-6 15-2M6-16q7-4 15 2" fill="none" ${OUTLINE}/>`,
    serene: `<path d="M-20 0q7-8 14 0M6 0q7-8 14 0M-20-11q7-3 13-1M7-12q7-2 13 1" fill="none" ${OUTLINE}/>`,
  };
  const mouths = {
    warm: `<path d="M-10 17q10 8 20 0" fill="none" ${OUTLINE}/>`,
    bright: `<path d="M-13 14q13 3 26 0q-3 15-13 15t-13-15z" fill="#8a3b2f" ${OUTLINE}/>`,
    serene: `<path d="M-12 15q12 10 24 0" fill="none" ${OUTLINE}/>`,
  };
  const hair = {
    rumpled: `M-38 6C-46-32-22-44-6-42L-10-54C4-50 8-46 8-42L22-50C20-44 22-40 22-38C40-32 44-14 38 6C32-6 30-16 28-20C16-14 2-18-4-26C-10-16-22-14-30-16C-32-8-34-2-38 6Z`,
    tidy: `M-37 4C-44-32-20-46 4-45C30-44 44-26 37 4C32-8 30-18 24-22C4-16-14-20-22-28C-28-20-32-10-37 4Z`,
  };
  return (
    `<circle cx="-35" cy="4" r="8" fill="${SKIN}" ${OUTLINE}/><circle cx="35" cy="4" r="8" fill="${SKIN}" ${OUTLINE}/>` +
    `<path d="M-35-8C-35-30-18-38 0-38C20-38 35-28 35-6C36 22 20 38 0 38C-20 38-35 22-35-8Z" fill="${SKIN}" ${OUTLINE}/>` +
    `<g fill="${BLUSH}" opacity="0.45"><ellipse cx="-22" cy="12" rx="7" ry="4.5"/><ellipse cx="22" cy="12" rx="7" ry="4.5"/></g>` +
    eyes[expression] +
    `<path d="M0 2q5 8-1 10" fill="none" stroke="${SKIN_SHADE}" stroke-width="2.5" stroke-linecap="round"/>` +
    mouths[expression] +
    `<path d="${hair[fringe]}" fill="${HAIR}" ${OUTLINE}/>`
  );
}

function horseshoePin(x: number, y: number): string {
  return (
    `<g data-part="horseshoe-pin" transform="translate(${x} ${y})">` +
    `<path d="M-5 7C-12-2-9-10 0-10C9-10 12-2 5 7" fill="none" stroke="${INK}" stroke-width="7" stroke-linecap="round"/>` +
    `<path d="M-5 7C-12-2-9-10 0-10C9-10 12-2 5 7" fill="none" stroke="${BRASS}" stroke-width="4" stroke-linecap="round"/>` +
    `</g>`
  );
}

/* ---------- Stage 3: human ---------- */

function human(scene: Scene): string {
  const cardigan = '#4d7c5d';
  const torso: Torso = {
    outline: 'M112 220C110 174 118 140 140 132C152 128 168 128 180 132C202 140 210 174 208 220Z',
    garment: cardigan,
    motifCenter: { x: 160, y: 180 },
    motifPixelSize: 3.2,
  };
  const cardiganDetails = scene.sweater
    ? ''
    : `<path d="M144 133L160 176L176 133Z" fill="${OAT}" ${OUTLINE}/>` +
      `<path d="M160 176V219M124 196h20v12M196 196h-20v12" fill="none" ${OUTLINE}/>` +
      `<g fill="${BRASS}"><circle cx="160" cy="188" r="3.5"/><circle cx="160" cy="204" r="3.5"/></g>`;
  return (
    `<ellipse cx="160" cy="288" rx="66" ry="9" fill="${INK}" opacity="0.22"/>` +
    limb('M140 214L137 274', '#4a5270', 26) +
    limb('M180 214L183 274', '#4a5270', 26) +
    `<g fill="#7c4d2b" ${OUTLINE}><path d="M150 272v16h-36c0-12 10-16 20-16z"/><path d="M170 272v16h36c0-12-10-16-20-16z"/></g>` +
    `<path d="M149 114h22v22q-11 8-22 0z" fill="${SKIN_SHADE}" ${OUTLINE}/>` +
    torsoLayer(scene, torso) +
    cardiganDetails +
    `<g data-part="human-head" transform="translate(160 86)">${humanHead('warm', 'rumpled')}</g>` +
    sleeve(scene, 'M122 150C102 172 100 196 108 216', cardigan, 19) +
    `<circle cx="109" cy="221" r="10" fill="${SKIN}" ${OUTLINE}/>` +
    sleeve(scene, 'M198 150C222 176 224 196 206 200', cardigan, 19) +
    `<g data-part="tea-mug" transform="translate(186 176)">` +
    `<path d="M9-8c-8-9 7-13-1-24M20-8c-8-9 7-13-1-24" fill="none" stroke="${OAT}" stroke-width="3" stroke-linecap="round" opacity="0.9"/>` +
    `<path d="M28 8c14 0 14 18 0 18" fill="none" ${OUTLINE}/>` +
    `<path d="M0 0H30V28Q30 36 22 36H8Q0 36 0 28Z" fill="#c87d28" ${OUTLINE}/>` +
    `<path d="M2 12h26" stroke="${OAT}" stroke-width="4"/>` +
    `</g>` +
    `<path d="M194 192q14-4 18 4q4 10-8 14q-14 2-14-8q0-8 4-10z" fill="${SKIN}" ${OUTLINE}/>` +
    horseshoePin(140, 154)
  );
}

/* ---------- Stage 4: centaur in training ---------- */

function hoof(x: number, y: number): string {
  return (
    `<g transform="translate(${x} ${y})">` +
    `<path d="M-11 0H11L16 17H-16Z" fill="${MANE}" ${OUTLINE}/>` +
    `<path d="M-6 4L-9 13" stroke="${CREAM}" stroke-width="2.5" stroke-linecap="round"/>` +
    `</g>`
  );
}

function centaurInTraining(scene: Scene): string {
  const henley = '#c87d28';
  const torso: Torso = {
    outline: 'M110 208C112 178 108 150 134 132C148 124 172 124 186 132C212 150 208 178 210 208Z',
    garment: henley,
    motifCenter: { x: 160, y: 171 },
    motifPixelSize: 3.2,
  };
  const glowId = `${scene.idPrefix}-glow`;
  return (
    `<radialGradient id="${glowId}"><stop offset="0" stop-color="#ffd98a" stop-opacity="${scene.nightMode ? 0.4 : 0.9}"/><stop offset="1" stop-color="#ffd98a" stop-opacity="0"/></radialGradient>` +
    `<circle data-part="sunlit-glow" cx="160" cy="150" r="128" fill="url(#${glowId})"/>` +
    `<ellipse cx="160" cy="288" rx="78" ry="9" fill="${INK}" opacity="0.22"/>` +
    `<path data-part="pony-tail" d="M196 204C236 188 268 204 264 234C262 254 272 264 282 262C270 284 240 278 238 254C236 236 232 224 200 228Z" fill="${MANE}" ${OUTLINE}/>` +
    `<path d="M210 210C236 206 250 222 252 246M208 220C226 220 236 232 240 250" fill="none" stroke="${COAT}" stroke-width="3" stroke-linecap="round"/>` +
    // Fur takes over from the knees down.
    limb('M142 206L130 240L144 268', COAT, 22) +
    limb('M178 206L190 240L178 268', COAT, 22) +
    `<path d="M124 236l8 6l5-6l6 7M178 238l6 6l5-6l7 6" fill="none" stroke="${COAT_SHADE}" stroke-width="3" stroke-linecap="round"/>` +
    hoof(144, 268) +
    hoof(178, 268) +
    // Outgrown sneakers: one split around a hoof, one kicked off.
    `<g data-part="outgrown-sneakers" fill="${OAT}" ${OUTLINE}>` +
    `<path d="M128 272l-18 6q-6 10 2 12h20l-5-6l7-4z"/>` +
    `<path d="M160 272l-4 6l6 4l-6 8h12l-3-8z"/>` +
    `<g transform="translate(228 264) rotate(18)"><path d="M0 0h16q2 8 14 10q10 2 8 10H-2Z"/><path d="M-2 14h40" fill="none" stroke="#b8533e"/><path d="M14 4l-5 5M19 7l-5 5" fill="none"/></g>` +
    `</g>` +
    `<path d="M126 198H194L196 224L172 228L160 214L148 228L124 224Z" fill="#4a5270" ${OUTLINE}/>` +
    `<path d="M149 112h22v20q-11 8-22 0z" fill="${SKIN_SHADE}" ${OUTLINE}/>` +
    torsoLayer(scene, torso) +
    (scene.sweater ? '' : `<path d="M160 128v30M146 128q14 14 28 0" fill="none" ${OUTLINE}/>`) +
    `<g data-part="human-head" transform="translate(160 84)">${humanHead('bright', 'tidy')}</g>` +
    // Hands on hips, ready for the morning.
    sleeve(scene, 'M122 148C92 166 90 180 122 196', henley, 18) +
    sleeve(scene, 'M198 148C228 166 230 180 198 196', henley, 18) +
    `<g fill="${SKIN}" ${OUTLINE}><circle cx="124" cy="197" r="9.5"/><circle cx="196" cy="197" r="9.5"/></g>` +
    sparkle(98, 236, 9, '#f2bd57') +
    sparkle(226, 190, 7, '#f2bd57') +
    sparkle(108, 96, 7, '#f2bd57') +
    sparkle(222, 124, 9, '#f2bd57')
  );
}

/* ---------- Stage 5: true centaur ---------- */

function steedLeg(path: string, color: string, hoofX: number, hoofY: number): string {
  return limb(path, color, 15) + hoof(hoofX, hoofY);
}

function trueCentaur(scene: Scene): string {
  const vest = '#7c4d2b';
  const shirt = OAT;
  const torso: Torso = {
    outline: 'M100 196C102 168 98 140 118 128C128 122 148 122 158 128C178 140 174 168 176 196Z',
    garment: shirt,
    motifCenter: { x: 138, y: 160 },
    motifPixelSize: 2.6,
  };
  const vestDetails = scene.sweater
    ? ''
    : `<path d="M102 194C104 166 102 140 120 128L138 172L156 128C174 140 172 166 174 194L138 188Z" fill="${vest}" ${OUTLINE}/>` +
      `<g fill="${BRASS}"><circle cx="138" cy="180" r="3"/><circle cx="138" cy="191" r="3"/></g>` +
      `<path d="M128 126l10 12l10-12" fill="none" ${OUTLINE}/>`;
  return (
    `<path d="M10 290Q92 246 180 268Q250 284 310 256V320H10Z" fill="${scene.nightMode ? '#3b4f43' : '#a3bd6f'}" ${OUTLINE}/>` +
    `<g transform="translate(160 284) scale(1.08) translate(-173 -284)">` +
    `<ellipse cx="180" cy="282" rx="100" ry="8" fill="${INK}" opacity="0.2"/>` +
    `<path data-part="steed-tail" d="M244 188C284 180 290 216 280 236C272 252 282 264 292 262C280 286 250 272 254 246C258 224 256 212 240 214Z" fill="${MANE}" ${OUTLINE}/>` +
    `<g data-part="horse-body">` +
    // Far-side legs sit behind the barrel in a darker coat.
    steedLeg('M144 222L150 248L144 262', COAT_SHADE, 144, 262) +
    steedLeg('M222 222L214 246L220 262', COAT_SHADE, 220, 262) +
    `<path d="M108 184C130 176 152 194 190 190C214 180 250 180 254 208C258 240 232 244 214 236C190 244 160 244 140 236C112 244 98 224 100 208C100 194 102 188 108 184Z" fill="${COAT}" ${OUTLINE}/>` +
    `<path d="M150 232q30 8 56-2" fill="none" stroke="${COAT_SHADE}" stroke-width="4" stroke-linecap="round"/>` +
    `<path d="M206 194q22-8 34 6" fill="none" stroke="#c4784a" stroke-width="5" stroke-linecap="round"/>` +
    steedLeg('M120 224L116 252L120 270', COAT, 120, 270) +
    steedLeg('M236 224L248 248L240 270', COAT, 240, 270) +
    `</g>` +
    `<path d="M128 108h20v22q-10 8-20 0z" fill="${SKIN_SHADE}" ${OUTLINE}/>` +
    torsoLayer(scene, torso) +
    vestDetails +
    `<g data-part="human-head" transform="translate(138 86) scale(0.86)">${humanHead('serene', 'tidy')}</g>` +
    sleeve(scene, 'M164 138C192 152 190 176 168 182', shirt, 14) +
    sleeve(scene, 'M112 138C90 156 92 178 118 184', shirt, 14) +
    `<path data-part="brass-reins" d="M121 184C114 214 90 208 96 188M121 184Q144 204 166 182C190 196 176 218 164 208" fill="none" stroke="${BRASS}" stroke-width="3.5" stroke-linecap="round"/>` +
    `<g fill="${SKIN}" ${OUTLINE}><circle cx="121" cy="184" r="7.5"/><circle cx="166" cy="182" r="7.5"/></g>` +
    // The agents, finally asleep.
    `<g data-part="napping-agent" transform="translate(58 248) rotate(-6)">` +
    `<path d="M20-12v10" ${OUTLINE}/><circle cx="20" cy="-14" r="3.5" fill="${BRASS}" stroke="${INK}" stroke-width="2"/>` +
    `<rect width="40" height="28" rx="9" fill="#b7c2c4" ${OUTLINE}/>` +
    `<path d="M8 12q5 5 10 0M24 12q5 5 10 0M17 21h6" fill="none" stroke="${INK}" stroke-width="2.5" stroke-linecap="round"/>` +
    `<rect x="5" y="28" width="30" height="14" rx="5" fill="#8d97a5" ${OUTLINE}/>` +
    `</g>` +
    `<g font-family="'Fraunces', Georgia, serif" font-weight="700" fill="${scene.nightMode ? '#e6dcc8' : INK}"><text x="68" y="232" font-size="12">z</text><text x="58" y="219" font-size="16">Z</text><text x="68" y="203" font-size="12">z</text></g>` +
    `</g>`
  );
}

interface StageIllustration {
  description: string;
  draw: (scene: Scene) => string;
}

const STAGE_ILLUSTRATIONS: Record<AvatarStage, StageIllustration> = {
  reverse_centaur: {
    description:
      'Reverse Centaur: a tired horse head in crooked glasses on a slumped human body, hunched over a glowing laptop at 3 a.m.',
    draw: reverseCentaur,
  },
  horse_headed_apprentice: {
    description:
      'Horse-Headed Apprentice: an exhausted developer with sprouting horse ears and a muzzle, hovering over a keyboard beside a pillow.',
    draw: horseHeadedApprentice,
  },
  human: {
    description: 'Human: a relaxed developer in a cozy cardigan holding a steaming mug.',
    draw: human,
  },
  centaur_in_training: {
    description:
      'Centaur in Training: a bright-eyed human growing a horse’s tail, with hooves stepping out of sneakers.',
    draw: centaurInTraining,
  },
  true_centaur: {
    description:
      'True Centaur: a calm, well-rested human torso on a chestnut horse body, holding brass reins with a small helper robot on standby.',
    draw: trueCentaur,
  },
};

export function renderAvatarSvg(stage: AvatarStage, options: AvatarRenderOptions): string {
  const { description, draw } = STAGE_ILLUSTRATIONS[stage];
  const sweaterPalette = options.nightMode ? LANTERN_SWEATER : DAY_SWEATER;
  const scene: Scene = {
    nightMode: options.nightMode,
    sweater: options.festiveSweater ? sweaterPalette : null,
    idPrefix: [
      options.idScope,
      'avatar',
      stage,
      options.nightMode ? 'night' : 'day',
      options.festiveSweater && 'festive',
    ]
      .filter(Boolean)
      .join('-'),
  };
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320" role="img" aria-label="${description}" data-stage="${stage}">` +
    stableWindow(scene, draw(scene)) +
    `</svg>`
  );
}

/** The Chief Safety Mare, a fictional and very solemn equine adviser. */
export function renderMarePortraitSvg(): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160" role="img" aria-label="Chief Safety Mare: a stern horse peering over glasses with ears pinned back, holding a folder titled Responsible Horsepower Scaling Policy.">` +
    `<clipPath id="mare-medallion"><circle cx="80" cy="80" r="75"/></clipPath>` +
    `<g clip-path="url(#mare-medallion)">` +
    `<rect width="160" height="160" fill="#cdbf9f"/>` +
    // Cypresses on a distant hillside.
    `<path d="M0 108q50-28 90-8q40-22 70-6v66H0z" fill="#93a077"/>` +
    `<path d="M20 106C10 82 16 56 22 44C28 56 34 82 24 106ZM140 98C133 80 137 64 142 54C147 64 151 80 144 98Z" fill="#46604a"/>` +
    `<path d="M36 160C38 118 52 92 68 82H104C116 104 126 128 130 160Z" fill="#5b4a48" ${OUTLINE}/>` +
    // Pinned-back ears.
    `<path data-part="pinned-ears" d="M84 36C100 30 122 30 134 24C128 42 110 52 92 52ZM72 34C82 22 100 14 112 8C110 26 96 40 80 46Z" fill="#6d5955" ${OUTLINE}/>` +
    `<path d="M62 36C86 30 104 46 102 68C100 84 88 90 80 98C74 114 58 122 46 116C32 110 32 96 40 84C46 74 44 50 62 36Z" fill="#6d5955" ${OUTLINE}/>` +
    `<path d="M40 90C52 86 70 96 70 108C66 120 50 120 42 114C34 108 34 96 40 90Z" fill="#b9a596" ${OUTLINE}/>` +
    `<ellipse cx="47" cy="101" rx="3.5" ry="5" fill="${INK}" transform="rotate(35 47 101)"/>` +
    `<path d="M46 114q10 1 18-6" fill="none" ${OUTLINE}/>` +
    `<path d="M92 36C116 48 118 78 108 98C108 82 102 74 98 72C102 60 98 46 92 36Z" fill="#2f2320" ${OUTLINE}/>` +
    `<circle cx="71" cy="63" r="4" fill="${INK}"/>` +
    `<path d="M56 48L82 57" stroke="${INK}" stroke-width="4.5" stroke-linecap="round"/>` +
    `<g data-part="stern-spectacles" fill="#dfe8dc" fill-opacity="0.3" stroke="${INK}" stroke-width="3">` +
    `<path d="M59 64h24v9q-12 8-24 0z"/><path d="M40 62h13v9q-6 6-13 1z"/><path d="M53 66h6M83 65l16-9" fill="none"/>` +
    `</g>` +
    `<g data-part="policy-dossier" transform="translate(55 98) rotate(-6) scale(0.9)">` +
    `<path d="M0 6V0H26l6 6H78V48H0Z" fill="#d9a85a" ${OUTLINE}/>` +
    `<rect x="5" y="11" width="68" height="33" fill="${OAT}"/>` +
    `<g font-family="'Fraunces', Georgia, serif" font-weight="700" font-size="9" fill="${INK}" text-anchor="middle"><text x="39" y="21">Responsible</text><text x="39" y="31">Horsepower</text><text x="39" y="41">Scaling Policy</text></g>` +
    `</g>` +
    `<path d="M55 141q12-6 16 2q2 10-10 12q-12-2-6-14z" fill="${MANE}" ${OUTLINE}/>` +
    `</g>` +
    `<circle cx="80" cy="80" r="75" fill="none" stroke="#7c4d2b" stroke-width="7"/>` +
    `</svg>`
  );
}
