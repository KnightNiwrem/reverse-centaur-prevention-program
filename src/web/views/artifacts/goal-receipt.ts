import type { UserProfile } from '../../../domain/types.ts';
import { button, el } from '../../dom.ts';
import { formatDuration } from '../../format.ts';

/** One line confirming the saved sleep goal. */
export function createGoalReceipt(profile: UserProfile, openAllSettings: () => void): HTMLElement {
  const { bedtimeStart, bedtimeEnd, goalMinutes, timezone } = profile;
  return el(
    'p',
    { class: 'goal-receipt', tabindex: -1 },
    el(
      'span',
      {},
      `Sleep goal saved · ${bedtimeStart} → ${bedtimeEnd} · ${formatDuration(goalMinutes)} · ${timezone}`,
    ),
    button('Adjust', openAllSettings, { class: 'link-button' }),
  );
}
