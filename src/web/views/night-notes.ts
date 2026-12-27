import { el } from '../dom.ts';
import { formatLocalDate, formatScore } from '../format.ts';

/** Notes shown wherever one night's feedback appears. */
export const PROFESSIONAL_SUPPORT_NOTE =
  'Sleep has been hard lately, and that is not a personal failing. A doctor or sleep specialist can help; you do not have to sort it out alone. This app cannot diagnose anything.';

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
