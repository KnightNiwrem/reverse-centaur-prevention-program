import { el } from '../dom.ts';
import { formatLocalDate, formatScore } from '../format.ts';

/** Notes shown wherever one night's feedback appears. */
export const PROFESSIONAL_SUPPORT_NOTE =
  'Sleep has been tough lately, and that’s not a personal failing. A doctor or sleep specialist can help — you don’t have to figure it out alone. This app can’t diagnose or treat sleep conditions.';

/** Explains why editing an older night leaves the avatar showing a later one. */
export function earlierNightNotice(
  editedDate: string,
  latestDate: string,
  scoreHundredths: number,
): HTMLElement {
  return el(
    'p',
    { class: 'earlier-night-notice' },
    `Updated earlier night (${formatLocalDate(editedDate)}) — current avatar reflects ${formatLocalDate(latestDate)}: ${formatScore(scoreHundredths)}`,
  );
}
