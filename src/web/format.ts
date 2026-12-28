import type {
  AgentMemory,
  AvatarStage,
  ConnectorSourceMode,
  SleepCauseCategory,
} from '../domain/types.ts';

export const STAGE_LABELS: Record<AvatarStage, string> = {
  reverse_centaur: 'Reverse Centaur',
  horse_headed_apprentice: 'Horse-Headed Apprentice',
  human: 'Human',
  centaur_in_training: 'Centaur in Training',
  true_centaur: 'True Centaur',
};

export const CAUSE_LABELS: Record<SleepCauseCategory, string> = {
  ai_rabbit_hole: 'Late-night AI rabbit hole',
  racing_mind: 'Racing mind',
  insomnia: "Insomnia / couldn't sleep",
  illness: 'Illness',
  emergency: 'Emergency / life disruption',
  schedule_disruption: 'Schedule disruption',
  rested: 'Well rested',
  other: 'Other',
};

export const QUALITY_LABELS: ReadonlyArray<{ quality: number; label: string }> = [
  { quality: 1, label: 'Terrible' },
  { quality: 2, label: 'Poor' },
  { quality: 3, label: 'Okay' },
  { quality: 4, label: 'Good' },
  { quality: 5, label: 'Great' },
];

export const MEMORY_CATEGORY_LABELS: Record<AgentMemory['category'], string> = {
  preference: 'Preference',
  obstacle: 'Obstacle',
  helpful_habit: 'Helpful habit',
};

export const SOURCE_MODE_LABELS: Record<ConnectorSourceMode, string> = {
  sprites_gateway: 'Exa via Sprites Connector',
  direct_api: 'Exa Direct',
  fallback_offline: 'Offline Fallback',
  demo_scripted: 'Simulated Demo Script',
};

export function formatDuration(totalMinutes: number): string {
  return `${Math.floor(totalMinutes / 60)}h ${totalMinutes % 60}m`;
}

export function formatBedtimeWindow(bedtimeStart: string, bedtimeEnd: string): string {
  return `${bedtimeStart}–${bedtimeEnd}`;
}

export function formatScore(scoreHundredths: number): string {
  return (scoreHundredths / 100).toFixed(2);
}

export function formatScoreChange(changeHundredths: number): string {
  if (changeHundredths === 0) {
    return 'held steady';
  }
  const sign = changeHundredths > 0 ? '+' : '−';
  return `${sign}${formatScore(Math.abs(changeHundredths))}`;
}

/** One night's effect on the score, such as `50.00 → 57.50 (+7.50)`. */
export function formatScoreDelta(beforeHundredths: number, afterHundredths: number): string {
  return `${formatScore(beforeHundredths)} → ${formatScore(afterHundredths)} (${formatScoreChange(afterHundredths - beforeHundredths)})`;
}

/** Formats a `YYYY-MM-DD` calendar date without shifting it into the browser's timezone. */
export function formatLocalDate(localDate: string): string {
  const date = new Date(`${localDate}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) {
    return localDate;
  }
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(date);
}

/**
 * Combines the hours and minutes fields into total minutes.
 * Returns `null` unless both are whole numbers describing 0 to 24 hours.
 */
export function parseDurationMinutes(hoursText: string, minutesText: string): number | null {
  if (hoursText.trim() === '' && minutesText.trim() === '') {
    return null;
  }
  const hours = Number(hoursText);
  const minutes = Number(minutesText);
  const isWholeAndInRange =
    Number.isInteger(hours) &&
    Number.isInteger(minutes) &&
    hours >= 0 &&
    minutes >= 0 &&
    minutes < 60;
  const totalMinutes = hours * 60 + minutes;
  return isWholeAndInRange && totalMinutes <= 1440 ? totalMinutes : null;
}

export function isSafeHttpUrl(candidate: string): boolean {
  if (!/^https?:\/\//i.test(candidate)) {
    return false;
  }
  try {
    const { protocol } = new URL(candidate);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone });
    return timeZone !== '';
  } catch {
    return false;
  }
}
