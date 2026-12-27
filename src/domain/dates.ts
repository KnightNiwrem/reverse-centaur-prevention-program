import type { CoachMode, UserProfile } from './types';

export function isValidTimeZone(zone: string): boolean {
  if (!zone || /^[+-]/.test(zone)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export function localDate(now: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const date = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return [date.year.padStart(4, '0'), date.month, date.day].join('-');
}

export function localTime(now: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  }).format(now);
}

export function isValidLocalDate(value: string, today: string): boolean {
  if (!/^\d{4}-\d\d-\d\d$/.test(value) || value.startsWith('0000') || value > today) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
}

export function isValidTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function isInBedtimeWindow(
  now: Date,
  timezone: string,
  bedtimeStart: string,
  bedtimeEnd: string,
): boolean {
  const time = localTime(now, timezone);
  return bedtimeStart > bedtimeEnd
    ? time >= bedtimeStart || time < bedtimeEnd
    : time >= bedtimeStart && time < bedtimeEnd;
}

export function isInWindDownWindow(
  now: Date,
  timezone: string,
  bedtimeStart: string,
  bedtimeEnd: string,
  leadMinutes = 60,
): boolean {
  // Subtract on the wall clock so both occurrences of a repeated DST hour agree.
  const [hours, minutes] = bedtimeStart.split(':').map(Number);
  const start = (hours * 60 + minutes - leadMinutes + 1440) % 1440;
  const clockStart = [Math.floor(start / 60), start % 60]
    .map((part) => String(part).padStart(2, '0'))
    .join(':');
  return (
    isInBedtimeWindow(now, timezone, bedtimeStart, bedtimeEnd) ||
    isInBedtimeWindow(now, timezone, clockStart, bedtimeStart)
  );
}

export function resolveCoachTimeContext(
  profile: Pick<UserProfile, 'timezone' | 'bedtimeStart' | 'bedtimeEnd' | 'nightModeOverride'>,
  now: Date,
  requestedMode: CoachMode = 'auto',
  nightMode?: boolean,
) {
  const { timezone, bedtimeStart, bedtimeEnd, nightModeOverride } = profile;
  const inWindDownWindow = isInWindDownWindow(now, timezone, bedtimeStart, bedtimeEnd);
  const autoNight =
    nightMode ?? (nightModeOverride === 'auto' ? inWindDownWindow : nightModeOverride === 'night');
  const effectiveMode =
    requestedMode === 'auto' ? (autoNight ? 'wind_down' : 'morning') : requestedMode;
  const isNightContext = effectiveMode !== 'morning';
  return {
    localDate: localDate(now, timezone),
    localTime: localTime(now, timezone),
    inBedtimeWindow: isInBedtimeWindow(now, timezone, bedtimeStart, bedtimeEnd),
    inWindDownWindow,
    nightModeOverride,
    requestedMode,
    effectiveMode,
    isNightContext,
    allowBedtimeClosure: isNightContext,
  };
}
