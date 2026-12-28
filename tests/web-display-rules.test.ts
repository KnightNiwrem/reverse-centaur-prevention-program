import { describe, expect, test } from 'bun:test';
import type {
  CheckInFeedback,
  CoachTurn,
  ScheduleOverride,
  SleepReport,
  UserProfile,
} from '../src/domain/types.ts';
import {
  allowsMareCameo,
  calendarDateIn,
  clockTimeIn,
  isAcuteCrisis,
  isDistressed,
  resolveNightMode,
  resolveTonight,
} from '../src/web/display-rules.ts';

const automaticNightAt = (clockTime: string, start = '23:00', end = '07:00') =>
  resolveNightMode('auto', clockTime, start, end);

describe('resolveNightMode', () => {
  test('an explicit choice wins over the clock', () => {
    expect(resolveNightMode('night', '12:00', '23:00', '07:00')).toBe(true);
    expect(resolveNightMode('day', '02:00', '23:00', '07:00')).toBe(false);
  });

  test('auto starts an hour before an overnight bedtime and ends at wake time', () => {
    expect(automaticNightAt('21:59')).toBe(false);
    expect(automaticNightAt('22:00')).toBe(true);
    expect(automaticNightAt('02:00')).toBe(true);
    expect(automaticNightAt('06:59')).toBe(true);
    expect(automaticNightAt('07:00')).toBe(false);
  });

  test('auto handles a bedtime just after midnight', () => {
    expect(automaticNightAt('23:15', '00:30', '08:00')).toBe(false);
    expect(automaticNightAt('23:30', '00:30', '08:00')).toBe(true);
    expect(automaticNightAt('08:00', '00:30', '08:00')).toBe(false);
  });
});

describe('resolveTonight', () => {
  const profile = {
    timezone: 'UTC',
    bedtimeStart: '23:00',
    bedtimeEnd: '07:00',
    goalMinutes: 480,
  } as UserProfile;
  const wedding = {
    localDate: '2026-12-27',
    bedtimeStart: '01:00',
    bedtimeEnd: '09:00',
    goalMinutes: null,
  } as ScheduleOverride;
  const at = (instant: string) => resolveTonight(profile, [wedding], new Date(instant));

  test('follows an adjustment past midnight, then returns to the regular schedule', () => {
    expect(at('2026-12-27T12:00:00Z')).toMatchObject({ bedtimeStart: '01:00', override: wedding });
    expect(at('2026-12-28T00:30:00Z')).toMatchObject({
      override: wedding,
      minutesUntilBedtime: 30,
    });
    expect(at('2026-12-28T06:00:00Z')).toMatchObject({ bedtimeStart: '23:00', override: null });
  });

  test('uses the browser timezone when the saved one is unknown here', () => {
    const resolved = resolveTonight({ ...profile, timezone: 'Not/AZone' }, [], new Date());
    expect(resolved.bedtimeStart).toBe('23:00');
  });
});

describe('clockTimeIn', () => {
  const now = new Date('2026-12-27T18:05:00Z');

  test('reads the clock in the requested timezone', () => {
    expect(clockTimeIn('Asia/Singapore', now)).toBe('02:05');
    expect(clockTimeIn('Europe/London', now)).toBe('18:05');
  });

  test('the calendar date follows the requested timezone across midnight', () => {
    expect(calendarDateIn('Asia/Singapore', now)).toBe('2026-12-28');
    expect(calendarDateIn('Europe/London', now)).toBe('2026-12-27');
  });

  test('falls back to the browser timezone when the saved one is unusable', () => {
    expect(clockTimeIn('Not/AZone', now)).toMatch(/^\d{2}:\d{2}$/);
  });
});

describe('empathy rules', () => {
  const report = (causeCategory: SleepReport['causeCategory']) =>
    ({ causeCategory }) as SleepReport;
  const feedback = (tone: CheckInFeedback['tone']) => ({ tone }) as CheckInFeedback;

  test('involuntary causes and compassionate feedback count as distress', () => {
    for (const cause of ['insomnia', 'illness', 'emergency'] as const) {
      expect(isDistressed(report(cause), null)).toBe(true);
    }
    expect(isDistressed(report('ai_rabbit_hole'), feedback('compassionate'))).toBe(true);
    expect(isDistressed(report('ai_rabbit_hole'), feedback('playful'))).toBe(false);
    expect(isDistressed(undefined, null)).toBe(false);
  });

  test('a crisis lasts only until the next ordinary reply', () => {
    const turn = (role: CoachTurn['role'], distressLevel: CoachTurn['distressLevel']) =>
      ({ role, distressLevel }) as CoachTurn;
    const crisis = turn('assistant', 'acute_crisis');
    expect(isAcuteCrisis([])).toBe(false);
    expect(isAcuteCrisis([crisis, turn('user', 'none')])).toBe(true);
    expect(isAcuteCrisis([crisis, turn('assistant', 'elevated_support')])).toBe(false);
  });

  test('the Mare is suppressed by distress, a quiet closure or playful mode being off', () => {
    const calm = { distressed: false, playfulMode: true, quietClosure: false };
    expect(allowsMareCameo(calm)).toBe(true);
    expect(allowsMareCameo({ ...calm, distressed: true })).toBe(false);
    expect(allowsMareCameo({ ...calm, quietClosure: true })).toBe(false);
    expect(allowsMareCameo({ ...calm, playfulMode: false })).toBe(false);
  });
});
