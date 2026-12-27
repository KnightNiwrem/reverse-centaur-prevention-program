import { expect, test } from 'bun:test';
import {
  classifyNight,
  replaySleepHistory,
  stageForScore,
  type SleepEntry,
} from '../src/domain/progression';

function entry(day: number, excellent = true): SleepEntry {
  const localDate = `2026-10-${String(day).padStart(2, '0')}`;
  return {
    id: localDate,
    profileId: 'local',
    localDate,
    durationMinutes: excellent ? 480 : 240,
    quality: excellent ? 5 : 1,
    causeCategory: excellent ? 'rested' : 'ai_rabbit_hole',
    timezoneSnapshot: 'UTC',
    goalMinutesSnapshot: 480,
    aiUsageNote: '',
    interruptionNote: '',
    helpfulNote: '',
    isSimulated: false,
    createdAt: localDate,
    updatedAt: localDate,
  };
}

test('golden progression through regression and recovery, sorted by wake date', () => {
  const rows = [true, true, false, false, false, false, true, true, true, true]
    .map((excellent, i) => entry(i + 1, excellent))
    .reverse();
  const { reports, avatar } = replaySleepHistory(rows);
  const scores = [5000, 7000, 8600, 5880, 3704, 1963, 570, 3456, 5765, 7612, 9090];
  expect(reports.map((r) => r.scoreAfterHundredths)).toEqual(scores.slice(1));
  expect(reports.map((r) => r.scoreBeforeHundredths)).toEqual(scores.slice(0, -1));
  expect(reports.map((r) => r.stageAfter)).toEqual(scores.slice(1).map(stageForScore));
  expect(reports.map((r) => r.stageBefore)).toEqual(scores.slice(0, -1).map(stageForScore));
  expect(reports.map((r) => r.deltaPoints)).toEqual([20, 20, -20, -20, -20, -20, 20, 20, 20, 20]);
  expect(avatar).toMatchObject({
    score: 90.9,
    previousStage: 'centaur_in_training',
    stage: 'true_centaur',
    lastDeltaHundredths: 1478,
    lastReportDate: '2026-10-10',
    totalReports: 10,
  });
  expect(rows[0].localDate).toBe('2026-10-10');
});

test('stage thresholds include the exact lower bound', () => {
  expect([0, 1999, 2000, 3999, 4000, 5999, 6000, 7999, 8000, 10000].map(stageForScore)).toEqual([
    'reverse_centaur',
    'reverse_centaur',
    'horse_headed_apprentice',
    'horse_headed_apprentice',
    'human',
    'human',
    'centaur_in_training',
    'centaur_in_training',
    'true_centaur',
    'true_centaur',
  ]);
});

test('integer ratios and mutually exclusive quality overrides', () => {
  expect(
    [0, 599, 600, 849, 850, 899, 900, 999, 1000, 1001].map((m) => classifyNight(m, 1000, 4)),
  ).toEqual([
    'very_poor',
    'very_poor',
    'poor',
    'poor',
    'mixed',
    'mixed',
    'good',
    'good',
    'excellent',
    'excellent',
  ]);
  expect([1, 2, 3, 4, 5].map((q) => classifyNight(480, 480, q))).toEqual([
    'very_poor',
    'poor',
    'good',
    'excellent',
    'excellent',
  ]);
  expect(classifyNight(240, 480, 2)).toBe('very_poor');
  expect(classifyNight(432, 480, 3)).toBe('mixed');
  expect(classifyNight(432, 481, 4)).toBe('mixed');
});

test('gaps and mixed nights hold the score, causes do not influence it', () => {
  const coding = entry(1, false);
  const insomnia: SleepEntry = { ...coding, causeCategory: 'insomnia' };
  const mixed = { ...entry(9), durationMinutes: 420 };
  expect(replaySleepHistory([]).avatar).toMatchObject({
    score: 50,
    stage: 'human',
    previousStage: null,
    lastReportDate: null,
  });
  for (const first of [coding, insomnia]) {
    expect(replaySleepHistory([first]).avatar.score).toBe(30);
    expect(replaySleepHistory([first, mixed]).avatar).toMatchObject({
      score: 30,
      totalReports: 2,
      lastDeltaHundredths: 0,
    });
  }
  const recent = replaySleepHistory([
    insomnia,
    { ...entry(2, false), causeCategory: 'illness' },
    mixed,
  ]);
  expect(recent.avatar.recentPoorInvoluntaryCount).toBe(2);
  expect(
    replaySleepHistory([...recent.reports, ...Array.from({ length: 6 }, (_, i) => entry(i + 10))])
      .avatar.recentPoorInvoluntaryCount,
  ).toBe(0);
});

test('clamps both endpoints, zero is real and recovery is possible', () => {
  const high = Array.from({ length: 8 }, (_, i) => entry(i + 1));
  const low = high.map((row) => ({ ...row, durationMinutes: 0 }));
  expect(replaySleepHistory(high).avatar.score).toBe(100);
  expect(replaySleepHistory(low).avatar.score).toBe(0);
  expect(replaySleepHistory([...low, entry(10)]).avatar.score).toBe(30);
  expect(replaySleepHistory([{ ...entry(1), durationMinutes: 300 }]).avatar.score).toBe(35);
  expect(replaySleepHistory([{ ...entry(1), durationMinutes: 450 }]).avatar.score).toBe(65);
});
