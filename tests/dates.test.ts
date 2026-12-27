import { expect, test } from 'bun:test';
import {
  isValidTimeZone,
  localDate,
  localTime,
  isValidLocalDate,
  isInBedtimeWindow,
  isInWindDownWindow,
  isValidTime,
} from '../src/domain/dates';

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
