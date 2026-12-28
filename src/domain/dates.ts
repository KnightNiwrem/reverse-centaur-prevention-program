import type { CoachMode, ScheduleOverride, UserProfile } from './types';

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

export function addDaysToLocalDate(date: string, deltaDays: number): string {
  const midnight = new Date(`${date}T00:00:00Z`);
  midnight.setUTCDate(midnight.getUTCDate() + deltaDays);
  return midnight.toISOString().slice(0, 10);
}

export function isValidScheduleDate(value: string, today: string, maxDaysAhead = 14): boolean {
  return value >= today && isValidLocalDate(value, addDaysToLocalDate(today, maxDaysAhead));
}

export function isValidTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function inWindow(time: string, start: string, end: string): boolean {
  return start > end ? time >= start || time < end : time >= start && time < end;
}

export function isInBedtimeWindow(
  now: Date,
  timezone: string,
  bedtimeStart: string,
  bedtimeEnd: string,
): boolean {
  return inWindow(localTime(now, timezone), bedtimeStart, bedtimeEnd);
}

function clockMinutes(time: string) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

function bedtimeTiming(time: string, start: string, end: string, leadMinutes = 60) {
  // Use wall-clock minutes so both occurrences of a repeated DST hour agree.
  const minutes = (clockMinutes(start) - clockMinutes(time) + 1440) % 1440;
  const inBedtimeWindow = inWindow(time, start, end);
  return {
    inBedtimeWindow,
    inWindDownWindow: inBedtimeWindow || (minutes > 0 && minutes <= leadMinutes),
    minutesUntilBedtime: inBedtimeWindow ? 0 : minutes,
  };
}

export function minutesUntilBedtime(
  now: Date,
  timezone: string,
  bedtimeStart: string,
  bedtimeEnd: string,
): number {
  return bedtimeTiming(localTime(now, timezone), bedtimeStart, bedtimeEnd).minutesUntilBedtime;
}

export function isInWindDownWindow(
  now: Date,
  timezone: string,
  bedtimeStart: string,
  bedtimeEnd: string,
  leadMinutes?: number,
): boolean {
  return bedtimeTiming(localTime(now, timezone), bedtimeStart, bedtimeEnd, leadMinutes)
    .inWindDownWindow;
}

export function resolveEffectiveSchedule(
  profile: Pick<UserProfile, 'timezone' | 'bedtimeStart' | 'bedtimeEnd' | 'goalMinutes'>,
  overrides: readonly ScheduleOverride[],
  now: Date,
) {
  const { timezone } = profile;
  const today = localDate(now, timezone);
  const time = localTime(now, timezone);
  let override = overrides.find((entry) => entry.localDate === today) ?? null;
  if (time < '06:00') {
    const yesterday = addDaysToLocalDate(today, -1);
    const previous = overrides.find((entry) => entry.localDate === yesterday);
    if (previous) {
      const { bedtimeStart, bedtimeEnd } = previous;
      const timing = bedtimeTiming(time, bedtimeStart, bedtimeEnd);
      if (timing.inBedtimeWindow || (bedtimeStart < '06:00' && timing.inWindDownWindow))
        override = previous;
    }
  }
  return {
    bedtimeStart: override?.bedtimeStart ?? profile.bedtimeStart,
    bedtimeEnd: override?.bedtimeEnd ?? profile.bedtimeEnd,
    goalMinutes: override?.goalMinutes ?? profile.goalMinutes,
    override,
  };
}

export function resolveCoachTimeContext(
  profile: Pick<UserProfile, 'timezone' | 'bedtimeStart' | 'bedtimeEnd' | 'nightModeOverride'>,
  now: Date,
  requestedMode: CoachMode = 'auto',
  nightMode?: boolean,
  activeOverride?: ScheduleOverride | null,
) {
  const { timezone, nightModeOverride } = profile;
  const bedtimeStart = activeOverride?.bedtimeStart ?? profile.bedtimeStart;
  const bedtimeEnd = activeOverride?.bedtimeEnd ?? profile.bedtimeEnd;
  const time = localTime(now, timezone);
  const timing = bedtimeTiming(time, bedtimeStart, bedtimeEnd);
  const autoNight =
    nightMode ??
    (nightModeOverride === 'auto' ? timing.inWindDownWindow : nightModeOverride === 'night');
  const effectiveMode =
    requestedMode === 'auto' ? (autoNight ? 'wind_down' : 'morning') : requestedMode;
  const isNightContext = effectiveMode !== 'morning';
  return {
    localDate: localDate(now, timezone),
    localTime: time,
    effectiveBedtimeStart: bedtimeStart,
    effectiveBedtimeEnd: bedtimeEnd,
    activeOverrideReason: activeOverride?.reason ?? null,
    ...timing,
    nightModeOverride,
    requestedMode,
    effectiveMode,
    isNightContext,
    allowBedtimeClosure: isNightContext,
  };
}

export function resolveCoachSchedule(
  profile: UserProfile,
  overrides: readonly ScheduleOverride[],
  now: Date,
  requestedMode?: CoachMode,
  nightMode?: boolean,
) {
  const { override } = resolveEffectiveSchedule(profile, overrides, now);
  const time = resolveCoachTimeContext(profile, now, requestedMode, nightMode, override);
  const upcomingOverrides = overrides.filter(
    (entry) => entry.localDate >= time.localDate || entry.localDate === override?.localDate,
  );
  return { time, tonightOverride: override, upcomingOverrides };
}
