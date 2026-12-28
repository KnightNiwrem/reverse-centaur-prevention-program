import { expect, test } from 'bun:test';
import {
  addDaysToLocalDate,
  isValidScheduleDate,
  minutesUntilBedtime,
  resolveEffectiveSchedule,
  isValidTimeZone,
  localDate,
  localTime,
  resolveCoachTimeContext,
  isValidLocalDate,
  isInBedtimeWindow,
  isInWindDownWindow,
  isValidTime,
} from '../src/domain/dates';
import type { ScheduleOverride } from '../src/domain/types';

test('IANA zones and strict wall clock values', () => {
  for (const zone of ['UTC', 'Asia/Kathmandu', 'America/New_York'])
    expect(isValidTimeZone(zone)).toBeTrue();
  for (const zone of ['', 'Mars/Olympus', '+05:00']) expect(isValidTimeZone(zone)).toBeFalse();
  for (const time of ['0:00', '24:01', '09:60', 'bad']) expect(isValidTime(time)).toBeFalse();
  expect(isValidTime('23:59')).toBeTrue();
});

test('local midnight follows profile zone independently of the server', () => {
  const midnight = new Date('2026-01-01T08:00:00Z');
  const before = new Date(midnight.getTime() - 1);
  expect(localTime(midnight, 'America/Los_Angeles')).toBe('00:00');
  expect(localDate(midnight, 'America/Los_Angeles')).toBe('2026-01-01');
  expect(localDate(before, 'America/Los_Angeles')).toBe('2025-12-31');
  expect(localDate(before, 'Asia/Tokyo')).toBe('2026-01-01');
  expect(localTime(midnight, 'Asia/Kathmandu')).toBe('13:45');
});

test('rejects impossible, noncanonical and future dates including non-leap days', () => {
  const today = '2026-12-31';
  for (const value of [
    '2026-02-30',
    '2026-02-29',
    '1900-02-29',
    '2026-13-01',
    '2026-01-00',
    '2026-1-2',
    '2027-01-01',
    '0000-01-01',
    '2026-12-31T00:00Z',
  ])
    expect(isValidLocalDate(value, today)).toBeFalse();
  for (const value of [today, '2024-02-29', '2000-02-29'])
    expect(isValidLocalDate(value, today)).toBeTrue();
});

test('window includes start and excludes end for overnight and same-day ranges', () => {
  const times = ['22:59', '23:00', '00:00', '06:59', '07:00', '16:00'].map(
    (time) => new Date(`2026-01-01T${time}Z`),
  );
  expect(times.map((now) => isInBedtimeWindow(now, 'UTC', '23:00', '07:00'))).toEqual([
    false,
    true,
    true,
    true,
    false,
    false,
  ]);
  expect(times.map((now) => isInBedtimeWindow(now, 'UTC', '07:00', '16:00'))).toEqual([
    false,
    false,
    false,
    false,
    true,
    false,
  ]);
  expect(isInBedtimeWindow(times[0], 'UTC', '23:00', '23:00')).toBeFalse();
});

test('spring gap and both fall folds use local wall time', () => {
  const zone = 'America/New_York';
  const times = [
    '2026-03-08T06:59Z',
    '2026-03-08T07:00Z',
    '2026-11-01T05:30Z',
    '2026-11-01T06:30Z',
  ].map((instant) => new Date(instant));
  expect(times.map((time) => localTime(time, zone))).toEqual(['01:59', '03:00', '01:30', '01:30']);
  expect(times.map((time) => isInBedtimeWindow(time, zone, '23:00', '02:30'))).toEqual([
    true,
    false,
    true,
    true,
  ]);
});

test('wind-down starts one wall-clock hour before bed, including midnight wrap and DST folds', () => {
  const times = ['23:29', '23:30', '00:00', '00:30', '07:29', '07:30'].map(
    (time) => new Date(`2026-12-20T${time}Z`),
  );
  expect(times.map((now) => isInWindDownWindow(now, 'UTC', '00:30', '07:30'))).toEqual([
    false,
    true,
    true,
    true,
    true,
    false,
  ]);
  expect(times.map((now) => isInWindDownWindow(now, 'UTC', '00:30', '07:30', 0))).toEqual(
    times.map((now) => isInBedtimeWindow(now, 'UTC', '00:30', '07:30')),
  );
  for (const instant of [
    '2026-03-08T06:59Z',
    '2026-03-08T07:00Z',
    '2026-11-01T05:30Z',
    '2026-11-01T06:30Z',
  ])
    expect(isInWindDownWindow(new Date(instant), 'America/New_York', '02:30', '04:00')).toBeTrue();
});

test('explicit coach modes outrank request flags, preferences and overnight or daytime windows', () => {
  const profile = {
    timezone: 'UTC',
    bedtimeStart: '23:00',
    bedtimeEnd: '07:00',
    nightModeOverride: 'auto' as const,
  };
  const day = new Date('2026-12-27T14:00Z');
  const night = new Date('2026-12-27T01:00Z');
  const lead = new Date('2026-12-27T22:00Z');
  expect(resolveCoachTimeContext(profile, lead)).toMatchObject({
    inBedtimeWindow: false,
    inWindDownWindow: true,
    isNightContext: true,
  });
  expect(resolveCoachTimeContext(profile, day).isNightContext).toBeFalse();
  expect(resolveCoachTimeContext(profile, night).isNightContext).toBeTrue();
  for (const mode of ['wind_down', 'bedtime_companion'] as const)
    expect(resolveCoachTimeContext(profile, day, mode, false)).toMatchObject({
      effectiveMode: mode,
      isNightContext: true,
      allowBedtimeClosure: true,
    });
  expect(resolveCoachTimeContext(profile, night, 'morning', true)).toMatchObject({
    isNightContext: false,
    allowBedtimeClosure: false,
  });
  const forceDay = { ...profile, nightModeOverride: 'day' as const };
  const forceNight = { ...profile, nightModeOverride: 'night' as const };
  expect(resolveCoachTimeContext(forceDay, night).isNightContext).toBeFalse();
  expect(resolveCoachTimeContext(forceNight, day).isNightContext).toBeTrue();
  expect(resolveCoachTimeContext(forceDay, day, 'auto', true).isNightContext).toBeTrue();
  expect(resolveCoachTimeContext(forceNight, night, 'auto', false).isNightContext).toBeFalse();
  const shift = { ...profile, bedtimeStart: '08:00', bedtimeEnd: '16:00' };
  expect(resolveCoachTimeContext(shift, day).isNightContext).toBeTrue();
  expect(resolveCoachTimeContext(shift, night).isNightContext).toBeFalse();
});

test('schedule dates use inclusive calendar days across leap days and year boundaries', () => {
  expect(addDaysToLocalDate('2024-03-01', -1)).toBe('2024-02-29');
  expect(addDaysToLocalDate('2026-12-31', 1)).toBe('2027-01-01');
  expect(addDaysToLocalDate('2026-03-08', 0)).toBe('2026-03-08');
  const today = '2026-12-27';
  for (const date of [today, '2026-12-31', '2027-01-10'])
    expect(isValidScheduleDate(date, today)).toBeTrue();
  for (const date of ['2026-12-26', '2027-01-11', '2027-01-00', '2026-12-32', '2027-01-1'])
    expect(isValidScheduleDate(date, today)).toBeFalse();
  expect(isValidScheduleDate('2026-02-29', '2026-02-25')).toBeFalse();
  expect(isValidScheduleDate('2024-02-29', '2024-02-25', 4)).toBeTrue();
  expect(isValidScheduleDate('2024-02-29', '2024-02-25', 3)).toBeFalse();
});

test('bedtime countdown uses whole wall minutes inside, outside and across DST and midnight', () => {
  const times = ['22:59:59', '23:00:00', '03:15:30', '07:00:00'];
  expect(
    times.map((time) =>
      minutesUntilBedtime(new Date(`2026-01-01T${time}Z`), 'UTC', '23:00', '07:00'),
    ),
  ).toEqual([1, 0, 0, 960]);
  const now = new Date('2026-12-27T23:45Z');
  expect(minutesUntilBedtime(now, 'UTC', '00:30', '08:00')).toBe(45);
  expect(minutesUntilBedtime(now, 'UTC', '23:44', '23:45')).toBe(1439);
  for (const instant of ['2026-11-01T05:30Z', '2026-11-01T06:30Z', '2026-03-08T06:30Z'])
    expect(minutesUntilBedtime(new Date(instant), 'America/New_York', '03:00', '08:00')).toBe(90);
});

const baseline = {
  timezone: 'America/Los_Angeles',
  bedtimeStart: '23:00',
  bedtimeEnd: '07:00',
  goalMinutes: 480,
  nightModeOverride: 'auto' as const,
};
const wedding: ScheduleOverride = {
  id: 'wedding',
  profileId: 'local',
  localDate: '2026-12-31',
  bedtimeStart: '01:30',
  bedtimeEnd: '08:30',
  goalMinutes: 420,
  reason: 'Wedding',
  note: '',
  createdAt: '2026-12-31T13:00Z',
  updatedAt: '2026-12-31T13:00Z',
};

test('yesterday wins during early wind-down or bedtime only until 06:00 local', () => {
  const flight = {
    ...wedding,
    id: 'flight',
    reason: 'Early flight',
    localDate: '2027-01-01',
    bedtimeStart: '20:00',
    bedtimeEnd: '04:00',
    goalMinutes: null,
  };
  const at = (utc: string, yesterday = wedding) =>
    resolveEffectiveSchedule(baseline, [flight, yesterday], new Date(`2027-01-01T${utc}Z`));
  expect(at('07:59')).toEqual({
    override: wedding,
    bedtimeStart: '01:30',
    bedtimeEnd: '08:30',
    goalMinutes: 420,
  });
  expect(at('08:29').override).toBe(flight);
  for (const utc of ['08:30', '09:30', '13:59']) expect(at(utc).override).toBe(wedding);
  expect(at('14:00')).toEqual({
    override: flight,
    bedtimeStart: '20:00',
    bedtimeEnd: '04:00',
    goalMinutes: 480,
  });
  const overnight = { ...wedding, bedtimeStart: '22:30', bedtimeEnd: '03:00' };
  expect(at('08:00', overnight).override).toBe(overnight);
  expect(at('11:00', overnight).override).toBe(flight);
  expect(at('13:30', { ...wedding, bedtimeStart: '06:00' }).override).toBe(flight);
  expect(resolveEffectiveSchedule(baseline, [wedding], new Date('2027-01-01T14:00Z'))).toEqual({
    override: null,
    bedtimeStart: '23:00',
    bedtimeEnd: '07:00',
    goalMinutes: 480,
  });
});

test('adjusted bedtime drives auto coaching and respects explicit preferences and mode', () => {
  const now = new Date('2027-01-01T07:45Z');
  expect(resolveCoachTimeContext(baseline, now)).toMatchObject({
    isNightContext: true,
    activeOverrideReason: null,
    minutesUntilBedtime: 0,
  });
  expect(resolveCoachTimeContext(baseline, now, 'auto', undefined, wedding)).toMatchObject({
    isNightContext: false,
    inWindDownWindow: false,
    inBedtimeWindow: false,
    effectiveBedtimeStart: '01:30',
    effectiveBedtimeEnd: '08:30',
    activeOverrideReason: 'Wedding',
    minutesUntilBedtime: 105,
  });
  expect(resolveCoachTimeContext(baseline, now, 'auto', true, wedding).isNightContext).toBeTrue();
  expect(
    resolveCoachTimeContext(baseline, now, 'morning', true, wedding).isNightContext,
  ).toBeFalse();
});
