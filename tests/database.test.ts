import { afterEach, beforeEach, test, expect } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SleepDatabase, InputError } from '../src/db/database';

const now = new Date('2026-12-20T01:10:00Z');
const excellent = { durationMinutes: 480, quality: 5, causeCategory: 'rested' };
const poor = { durationMinutes: 240, quality: 1, causeCategory: 'insomnia' };
const idea = { title: 'Sourdough CI', essence: 'Test starter', morningNextStep: 'Feed starter' };
const memory = { category: 'preference', content: 'Quiet evenings' };
let directory: string;
let path: string;
let db: SleepDatabase;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'rcpp-backend-'));
  path = join(directory, 'nested', 'rcpp.sqlite');
  db = new SleepDatabase(path, () => now);
});
afterEach(() => {
  db.close();
  rmSync(directory, { recursive: true, force: true });
});

test('profile, history and inbox survive a full close and reopen', () => {
  const profile = db.updateProfile({
    ...db.getOrCreateProfile(),
    displayName: 'Ada',
    timezone: 'America/New_York',
    commonTriggers: ['coding'],
  });
  const result = db.upsertSleepReport(poor);
  expect(result.report.localDate).toBe('2026-12-19');
  const captured = db.createIdea(idea);
  expect(captured.capturedLocalTime).toBe('20:10');
  const saved = db.createMemory(memory);
  db.close();
  db = new SleepDatabase(path, () => now);
  expect(db.getOrCreateProfile()).toEqual(profile);
  expect(db.getSleepHistory()).toEqual({ reports: [result.report], avatar: result.avatar });
  expect(db.listIdeas()).toEqual([captured]);
  expect(db.listMemories()).toEqual([saved]);
});

test('independent writers share one wake date, retry does not touch updatedAt', () => {
  const other = new SleepDatabase(path, () => new Date('2026-12-20T12:00:00Z'));
  try {
    const initial = db.upsertSleepReport(poor);
    expect(initial.avatar.score).toBe(30);
    const retry = other.upsertSleepReport({ ...poor, localDate: '2026-12-20', helpfulNote: '' });
    expect(retry).toEqual({ ...initial, unchanged: true });
    const correction = other.upsertSleepReport(excellent);
    expect(correction.report.id).toBe(initial.report.id);
    expect(correction.unchanged).toBeFalse();
    expect(db.getSleepHistory().avatar).toMatchObject({ score: 70, totalReports: 1 });
  } finally {
    other.close();
  }
});

test('profile revisions preserve snapshots for edits while new dates use new settings', () => {
  const first = db.upsertSleepReport({ ...poor, localDate: '2026-12-18' });
  db.updateProfile({
    ...db.getOrCreateProfile(),
    goalMinutes: 600,
    timezone: 'America/Los_Angeles',
  });
  expect(db.getSleepHistory().reports).toEqual([first.report]);
  const edit = db.upsertSleepReport({ ...excellent, localDate: '2026-12-18' });
  expect(edit.report).toMatchObject({
    id: first.report.id,
    timezoneSnapshot: 'UTC',
    goalMinutesSnapshot: 480,
    scoreAfterHundredths: 7000,
  });
  const next = db.upsertSleepReport(excellent);
  expect(next.report).toMatchObject({
    localDate: '2026-12-19',
    timezoneSnapshot: 'America/Los_Angeles',
    goalMinutesSnapshot: 600,
    classification: 'poor',
    scoreAfterHundredths: 5100,
  });
  expect(() => db.upsertSleepReport({ ...poor, localDate: '2026-12-20' })).toThrow(InputError);
});

test('backfill, edit and delete replay all subsequent dates and restore baseline', () => {
  const date = '2026-12-01';
  db.upsertSleepReport(excellent);
  const backfill = db.upsertSleepReport({ ...poor, localDate: date });
  expect(backfill.report.scoreAfterHundredths).toBe(3000);
  expect(backfill.avatar.score).toBe(54);
  expect(db.getSleepHistory().reports[0].scoreBeforeHundredths).toBe(3000);
  expect(db.upsertSleepReport({ ...excellent, localDate: date }).avatar.score).toBe(86);
  expect(db.deleteSleepReport(date).avatar.score).toBe(70);
  expect(db.deleteSleepReport(date).deleted).toBeFalse();
  expect(db.deleteSleepReport('2026-12-20')).toMatchObject({
    deleted: true,
    avatar: { score: 50, totalReports: 0 },
    reports: [],
  });
});

test('validation is atomic across profile, check-in, idea and memory edits', () => {
  const profile = db.getOrCreateProfile();
  for (const change of [
    { timezone: 'Nowhere/Zero' },
    { goalMinutes: 0 },
    { goalMinutes: 1441 },
    { bedtimeEnd: '25:00' },
    { commonTriggers: [null] },
    { playfulMode: 'yes' },
    { nightModeOverride: 'maybe' },
  ]) {
    expect(() => db.updateProfile({ ...profile, displayName: 'Changed', ...change })).toThrow(
      InputError,
    );
  }
  expect(db.getOrCreateProfile()).toEqual(profile);
  const initial = db.upsertSleepReport(poor);
  for (const change of [
    { quality: 0 },
    { quality: 6 },
    { durationMinutes: -1 },
    { durationMinutes: 1441 },
    { durationMinutes: 0.2 },
    { localDate: '2026-02-30' },
    { causeCategory: 'unknown' },
    { aiUsageNote: 42 },
  ]) {
    expect(() => db.upsertSleepReport({ ...excellent, ...change })).toThrow(InputError);
  }
  expect(db.getSleepHistory().reports).toEqual([initial.report]);
  const captured = db.createIdea(idea);
  expect(() => db.updateIdea(captured.id, { title: 'New', status: 'lost' })).toThrow(InputError);
  expect(db.listIdeas()).toEqual([captured]);
  const saved = db.createMemory(memory);
  expect(() => db.updateMemory(saved.id, { content: 'New', category: 'private' })).toThrow(
    InputError,
  );
  expect(db.listMemories()).toEqual([saved]);
});

test('cache TTL expires at the deadline and reset clears all user state, cache and demo flags', () => {
  let time = 0;
  const timed = new SleepDatabase(path, () => new Date(time));
  try {
    timed.setCachedExa('sleep', [], 100);
    time = 99;
    expect(timed.getCachedExa('sleep')).toEqual([]);
    time = 100;
    expect(timed.getCachedExa('sleep')).toBeNull();
  } finally {
    timed.close();
  }
  db.updateProfile({ ...db.getOrCreateProfile(), displayName: 'Test' });
  db.createIdea(idea);
  db.createMemory(memory);
  db.upsertSleepReport(excellent);
  db.setCachedExa('public', [], 60000);
  const sql = new Database(path);
  sql.exec("INSERT INTO app_meta VALUES ('demo_active','true'),('demo_scenario_label','trial')");
  sql.close();
  expect(db.demoState()).toEqual({ demoActive: false, demoScenarioLabel: null, demoStep: null });
  expect(db.resetAllData()).toMatchObject({
    profile: { displayName: '', onboarded: false },
    reports: [],
    avatar: { score: 50 },
  });
  expect(db.listIdeas()).toEqual([]);
  expect(db.listMemories()).toEqual([]);
  expect(db.getCachedExa('public')).toBeNull();
  expect(db.demoState()).toEqual({ demoActive: false, demoScenarioLabel: null, demoStep: null });
});

test('inclusive minute limits and both idea capture time formats are accepted', () => {
  const profile = db.getOrCreateProfile();
  db.updateProfile({ ...profile, goalMinutes: 1 });
  expect(db.upsertSleepReport({ ...poor, durationMinutes: 0 }).report.goalMinutesSnapshot).toBe(1);
  db.updateProfile({ ...profile, goalMinutes: 1440 });
  const fullDay = db.upsertSleepReport({
    ...excellent,
    localDate: '2026-12-19',
    durationMinutes: 1440,
  });
  expect(fullDay.report.classification).toBe('excellent');
  expect(db.createIdea({ ...idea, capturedAtHour: 2 }).capturedLocalTime).toBe('02:00');
  expect(db.createIdea({ ...idea, capturedLocalTime: '02:14' }).capturedLocalTime).toBe('02:14');
});

test('legacy inbox rows survive request ID migration and unique keys persist across writers', () => {
  const original = db.createIdea(idea);
  db.close();
  const legacy = new Database(path);
  legacy.exec('DROP INDEX idea_request; ALTER TABLE captured_ideas DROP COLUMN client_request_id;');
  legacy.close();
  db = new SleepDatabase(path, () => now);
  expect(db.listIdeas()).toEqual([original]);
  const request = { ...idea, clientRequestId: 'unique' };
  const saved = db.createIdea(request);
  const other = new SleepDatabase(path, () => now);
  try {
    expect(other.createIdea(request)).toEqual(saved);
    expect(other.listIdeas()).toEqual([saved, original]);
  } finally {
    other.close();
  }
});

test('duration-only corrections retain omitted notes and accept explicit clears', () => {
  const notes = { interruptionNote: 'Alarm', helpfulNote: 'Book', aiUsageNote: 'Build' };
  db.upsertSleepReport({ ...excellent, ...notes });
  expect(db.upsertSleepReport({ ...excellent, durationMinutes: 450 }).report).toMatchObject(notes);
  const empty = { interruptionNote: '', helpfulNote: '', aiUsageNote: '' };
  expect(db.upsertSleepReport({ ...excellent, ...empty }).report).toMatchObject(empty);
});

test('migration preserves personal data and legacy turns while retiring shared demo state', () => {
  const profile = db.getOrCreateProfile();
  const saved = db.createIdea(idea);
  db.close();
  const legacy = new Database(path);
  legacy.exec(`
    DROP TABLE profile_revisions;
    DROP TABLE demo_sessions;
    ALTER TABLE coach_turns DROP COLUMN provider_model;
    ALTER TABLE coach_turns DROP COLUMN distress_level;
    INSERT INTO app_meta VALUES ('active_profile_id','demo'),('profile_revision','9'),('demo_step','2');
    INSERT INTO profiles SELECT 'demo',onboarded,settings,created_at,updated_at FROM profiles WHERE id='local';
    INSERT INTO coach_turns VALUES ('turn','local','user','Hello','morning','fallback_offline','gentle',NULL,0,0,NULL,'2026-12-20T01:00:00Z');
    INSERT INTO coach_turns VALUES ('turn-a1','local','assistant','Old live reply','wind_down','direct_api','playful',NULL,0,0,NULL,'2026-12-20T01:01:00Z');
    INSERT INTO coach_turns VALUES ('turn-a2','local','assistant','Old gateway reply','wind_down','sprites_gateway','playful',NULL,0,0,NULL,'2026-12-20T01:02:00Z');
    INSERT INTO coach_turns VALUES ('turn-a3','local','assistant','Old local reply','wind_down','fallback_offline','gentle',NULL,0,0,NULL,'2026-12-20T01:03:00Z');
  `);
  legacy.close();
  db = new SleepDatabase(path, () => now);
  expect(db.getOrCreateProfile()).toEqual(profile);
  expect(db.revision()).toBe(9);
  expect(db.listIdeas()).toEqual([saved]);
  expect(db.coachHistory()).toMatchObject([
    {
      sourceMode: 'user_input',
      distressLevel: 'none',
      providerModel: null,
      content: 'Hello',
    },
    {
      sourceMode: 'legacy_unrecorded',
      distressLevel: 'none',
      providerModel: null,
      content: 'Old live reply',
    },
    {
      sourceMode: 'legacy_unrecorded',
      distressLevel: 'none',
      providerModel: null,
      content: 'Old gateway reply',
    },
    {
      sourceMode: 'legacy_unrecorded',
      distressLevel: 'none',
      providerModel: null,
      content: 'Old local reply',
    },
  ]);
  const sql = new Database(path);
  try {
    expect(sql.query("SELECT * FROM app_meta WHERE key='active_profile_id'").get()).toBeNull();
    expect(sql.query("SELECT * FROM profiles WHERE id='demo'").get()).toBeNull();
  } finally {
    sql.close();
  }
});

test('inactive demo profiles expire after 24h while recent activity, local data and revisions survive', () => {
  let stamp = now.getTime();
  const timed = new SleepDatabase(path, () => new Date(stamp));
  try {
    const stale = 'demo:aaaaaaaaaaaaaaaa';
    const active = 'demo:bbbbbbbbbbbbbbbb';
    const seed = (id: string) =>
      timed.seedDemo(id, 1, 'Start', () => {
        timed.createIdea(idea, id);
        timed.markClosure(id);
        timed.setCachedExa('sample', [], 172800000, id);
      });
    const local = timed.createIdea(idea);
    seed(stale);
    seed(active);
    const early = timed.bindProfile(stale);
    stamp += 24 * 60 * 60 * 1000;
    timed.commit(timed.bindProfile(active), () => timed.createMemory(memory, active));
    seed('demo:cccccccccccccccc');
    expect(timed.demoState(stale).demoActive).toBeTrue();
    stamp++;
    seed('demo:dddddddddddddddd');
    expect(timed.demoState(stale).demoActive).toBeFalse();
    expect(timed.revision(stale)).toBe(2);
    expect(timed.listIdeas(stale)).toEqual([]);
    expect(timed.getCachedExa('sample', stale)).toBeNull();
    expect(timed.getCachedExa('sample', active)).toEqual([]);
    expect(timed.listMemories(active)).toHaveLength(1);
    expect(timed.listIdeas()).toEqual([local]);
    seed(stale);
    expect(() => timed.commit(early, () => timed.createMemory(memory, stale))).toThrow(InputError);
    expect(timed.listMemories(stale)).toEqual([]);
    timed.resetAllData();
    expect(timed.listIdeas(active)).toHaveLength(1);
    expect(timed.getCachedExa('sample', active)).toEqual([]);
  } finally {
    timed.close();
  }
});

test('an independent reset invalidates a captured revision and a failed commit rolls back every write', () => {
  const previous = db.bindProfile();
  const other = new SleepDatabase(path, () => now);
  try {
    other.resetAllData();
  } finally {
    other.close();
  }
  expect(() => db.commit(previous, () => db.createIdea(idea))).toThrow(InputError);
  expect(() =>
    db.commit(db.bindProfile(), () => {
      db.createIdea(idea);
      db.markClosure();
      db.createMemory({});
    }),
  ).toThrow(InputError);
  expect(db.recentlyClosed()).toBeFalse();
  expect(db.listIdeas()).toEqual([]);
});

test('legacy and invalid optional settings fall back safely while valid JSON status takes precedence', () => {
  db.getOrCreateProfile();
  db.close();
  const sql = new Database(path);
  sql.exec(`
    DROP TABLE schedule_overrides;
    UPDATE profiles SET onboarded=1, settings=json_remove(settings,'$.onboardingStatus','$.reminderLeadMinutes');
    INSERT INTO profiles SELECT 'invalid',0,json_set(settings,'$.onboardingStatus','done','$.reminderLeadMinutes','45'),
      created_at, updated_at FROM profiles WHERE id='local';
    INSERT INTO profiles SELECT 'skipped',1,json_set(settings,'$.onboardingStatus','skipped','$.reminderLeadMinutes',45),
      created_at, updated_at FROM profiles WHERE id='local';
  `);
  sql.close();
  db = new SleepDatabase(path, () => now);
  expect(db.listScheduleOverrides()).toEqual([]);
  expect(db.getOrCreateProfile()).toMatchObject({
    onboarded: true,
    onboardingStatus: 'completed',
    reminderLeadMinutes: 0,
  });
  expect(db.getOrCreateProfile('invalid')).toMatchObject({
    onboarded: false,
    onboardingStatus: 'pending',
    reminderLeadMinutes: 0,
  });
  expect(db.getOrCreateProfile('skipped')).toMatchObject({
    onboarded: false,
    onboardingStatus: 'skipped',
    reminderLeadMinutes: 45,
  });
});

test('onboarding changes invalidate stale bindings, persist the flag and preserve settings', () => {
  const profile = db.updateProfile({
    ...db.getOrCreateProfile(),
    reminderLeadMinutes: 45,
    displayName: 'Pip',
  });
  const binding = db.bindProfile();
  expect(db.setOnboardingStatus('skipped')).toMatchObject({
    ...profile,
    onboardingStatus: 'skipped',
    onboarded: false,
  });
  expect(db.revision()).toBe(binding.profileRevision + 1);
  expect(() => db.assertCurrent(binding)).toThrow(InputError);
  db.close();
  db = new SleepDatabase(path, () => now);
  const sql = new Database(path);
  try {
    for (const status of ['skipped', 'completed', 'pending'] as const) {
      if (status !== 'skipped') db.setOnboardingStatus(status);
      expect(db.getOrCreateProfile()).toMatchObject({
        onboardingStatus: status,
        onboarded: status === 'completed',
        reminderLeadMinutes: 45,
      });
      expect(sql.query("SELECT onboarded FROM profiles WHERE id='local'").get()).toEqual({
        onboarded: Number(status === 'completed'),
      });
    }
  } finally {
    sql.close();
  }
});

test('override upserts keep identity, sort by evening and isolate profile resets and deletes', () => {
  const profile = db.updateProfile({
    ...db.getOrCreateProfile(),
    timezone: 'America/New_York',
    reminderLeadMinutes: 60,
  });
  const input = { bedtimeStart: '23:30', bedtimeEnd: '06:00', reason: ' Event ' };
  const last = db.upsertScheduleOverride(
    {
      ...input,
      localDate: '2027-01-02',
      goalMinutes: 1440,
      note: 'x'.repeat(500),
      reason: 'x'.repeat(120),
    },
    now,
  );
  const first = db.upsertScheduleOverride(input, now);
  expect(first).toMatchObject({
    localDate: '2026-12-19',
    profileId: 'local',
    goalMinutes: null,
    note: '',
    reason: 'Event',
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });
  const later = new Date('2026-12-20T02:00:00Z');
  const changed = db.upsertScheduleOverride(
    {
      ...input,
      bedtimeEnd: '07:00',
      goalMinutes: 60,
      note: ' Quiet ',
    },
    later,
  );
  expect(changed).toEqual({
    ...first,
    bedtimeEnd: '07:00',
    goalMinutes: 60,
    note: 'Quiet',
    updatedAt: later.toISOString(),
  });
  const other = db.upsertScheduleOverride({ ...input, localDate: last.localDate }, now, 'other');
  db.close();
  db = new SleepDatabase(path, () => now);
  expect(db.getOrCreateProfile()).toEqual(profile);
  expect(db.listScheduleOverrides()).toEqual([changed, last]);
  expect(db.deleteScheduleOverride(first.localDate, 'other')).toBeFalse();
  expect(db.deleteScheduleOverride(last.localDate)).toBeTrue();
  expect(db.deleteScheduleOverride(last.localDate)).toBeFalse();
  expect(db.listScheduleOverrides()).toEqual([changed]);
  expect(db.resetAllData().profile).toMatchObject({
    onboardingStatus: 'pending',
    onboarded: false,
    reminderLeadMinutes: 0,
  });
  expect(db.listScheduleOverrides()).toEqual([]);
  expect(db.listScheduleOverrides('other')).toEqual([other]);
});
