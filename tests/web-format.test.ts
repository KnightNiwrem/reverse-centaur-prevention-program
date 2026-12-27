import { describe, expect, test } from 'bun:test';
import {
  formatDuration,
  formatScore,
  formatScoreChange,
  isSafeHttpUrl,
  isValidTimeZone,
  parseDurationMinutes,
  SOURCE_MODE_LABELS,
} from '../src/web/format.ts';

describe('sleep and score formatting', () => {
  test('keeps zero sleep and exact hundredths visible', () => {
    expect(formatDuration(0)).toBe('0h 0m');
    expect(formatDuration(465)).toBe('7h 45m');
    expect(formatScore(5880)).toBe('58.80');
    expect(formatScoreChange(-2000)).toBe('−20.00');
    expect(formatScoreChange(1643)).toBe('+16.43');
    expect(formatScoreChange(0)).toBe('held steady');
  });
});

describe('connector source labels', () => {
  test('a scripted demo result is never presented as a live source', () => {
    expect(SOURCE_MODE_LABELS.demo_scripted).toBe('Simulated Demo Script');
  });
});

describe('parseDurationMinutes', () => {
  test('accepts whole hours and minutes up to a full day, including zero', () => {
    expect(parseDurationMinutes('0', '0')).toBe(0);
    expect(parseDurationMinutes('7', '')).toBe(420);
    expect(parseDurationMinutes('', '45')).toBe(45);
    expect(parseDurationMinutes('24', '0')).toBe(1440);
  });

  test('rejects missing, fractional, negative and over-long input', () => {
    for (const [hours, minutes] of [
      ['', ''],
      ['7.5', '0'],
      ['-1', '0'],
      ['7', '60'],
      ['24', '1'],
      ['seven', '0'],
    ]) {
      expect(parseDurationMinutes(hours, minutes)).toBeNull();
    }
  });
});

describe('external input checks', () => {
  test('only absolute http and https URLs become links', () => {
    expect(isSafeHttpUrl('https://www.nhlbi.nih.gov/health/sleep')).toBe(true);
    expect(isSafeHttpUrl('http://example.org/poem')).toBe(true);
    for (const url of [
      'javascript:alert(1)',
      'data:text/html,hi',
      'file:///etc/passwd',
      '//example.org',
      '/relative',
      'https://',
      '',
    ]) {
      expect(isSafeHttpUrl(url)).toBe(false);
    }
  });

  test('recognises IANA timezones', () => {
    expect(isValidTimeZone('Asia/Singapore')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus_Mons')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
  });
});
