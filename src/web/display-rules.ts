import { minutesUntilBedtime, resolveEffectiveSchedule } from '../domain/dates.ts';
import type {
  CheckInFeedback,
  CoachTurn,
  NightModePreference,
  ScheduleOverride,
  SleepCauseCategory,
  SleepReport,
  UserProfile,
} from '../domain/types.ts';
import { isValidTimeZone } from './format.ts';

/** Automatic night mode begins this long before the bedtime window, to wind the screen down. */
const WIND_DOWN_LEAD_MINUTES = 60;

const MINUTES_PER_DAY = 1440;

const INVOLUNTARY_CAUSES: ReadonlySet<SleepCauseCategory> = new Set([
  'insomnia',
  'illness',
  'emergency',
]);

function minutesAfterMidnight(clockTime: string): number {
  const [hours, minutes] = clockTime.split(':').map(Number);
  return hours * 60 + minutes;
}

/** Formats in the given timezone, or in the browser's timezone when that one is unusable. */
function formatIn(
  timeZone: string,
  now: Date,
  locale: string,
  options: Intl.DateTimeFormatOptions,
): string {
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone }).format(now);
  } catch (error) {
    if (!(error instanceof RangeError)) {
      throw error;
    }
    return new Intl.DateTimeFormat(locale, options).format(now);
  }
}

/** `HH:MM` in the given timezone. */
export function clockTimeIn(timeZone: string, now: Date): string {
  return formatIn(timeZone, now, 'en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
}

/** `YYYY-MM-DD` in the given timezone. */
export function calendarDateIn(timeZone: string, now: Date): string {
  return formatIn(timeZone, now, 'en-CA', {});
}

/** Tonight's bedtime window, after any one-night adjustment. */
export interface TonightSchedule {
  bedtimeStart: string;
  bedtimeEnd: string;
  /** The adjustment in force, or `null` on the regular schedule. */
  override: ScheduleOverride | null;
  /** Whole minutes to the next bedtime; 0 inside the bedtime window. */
  minutesUntilBedtime: number;
}

/**
 * Applies the server's own schedule rules to the browser's clock, so a page left open follows an
 * adjustment past midnight without waiting for a reload.
 */
export function resolveTonight(
  profile: UserProfile,
  overrides: readonly ScheduleOverride[],
  now: Date,
): TonightSchedule {
  // A browser may not know a zone the server accepted.
  const timezone = isValidTimeZone(profile.timezone)
    ? profile.timezone
    : Intl.DateTimeFormat().resolvedOptions().timeZone;
  const { bedtimeStart, bedtimeEnd, override } = resolveEffectiveSchedule(
    { ...profile, timezone },
    overrides,
    now,
  );
  return {
    bedtimeStart,
    bedtimeEnd,
    override,
    minutesUntilBedtime: minutesUntilBedtime(now, timezone, bedtimeStart, bedtimeEnd),
  };
}

export function resolveNightMode(
  preference: NightModePreference,
  clockTime: string,
  bedtimeStart: string,
  bedtimeEnd: string,
): boolean {
  if (preference !== 'auto') {
    return preference === 'night';
  }
  const windDownStart = minutesAfterMidnight(bedtimeStart) - WIND_DOWN_LEAD_MINUTES;
  const sinceWindDownStart =
    (minutesAfterMidnight(clockTime) - windDownStart + MINUTES_PER_DAY * 2) % MINUTES_PER_DAY;
  const windDownLength =
    (minutesAfterMidnight(bedtimeEnd) - windDownStart + MINUTES_PER_DAY * 2) % MINUTES_PER_DAY;
  return sinceWindDownStart < windDownLength;
}

/** Whether jokes, festive flair and cameos must give way to plain, warm support. */
export function isDistressed(
  latestReport: SleepReport | undefined,
  feedback: CheckInFeedback | null,
): boolean {
  if (feedback?.tone === 'compassionate') {
    return true;
  }
  return latestReport !== undefined && INVOLUNTARY_CAUSES.has(latestReport.causeCategory);
}

/** Whether the coach's latest reply answered immediate danger. An ordinary reply clears it. */
export function isAcuteCrisis(coachHistory: CoachTurn[]): boolean {
  return (
    coachHistory.findLast((turn) => turn.role === 'assistant')?.distressLevel === 'acute_crisis'
  );
}

export function allowsMareCameo(context: {
  distressed: boolean;
  playfulMode: boolean;
  /** A lullaby is running, or tonight has already been closed: nothing new may perk anyone up. */
  quietClosure: boolean;
}): boolean {
  return context.playfulMode && !context.distressed && !context.quietClosure;
}
