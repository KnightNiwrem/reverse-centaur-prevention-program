import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  isValidLocalDate,
  isValidScheduleDate,
  isValidTime,
  isValidTimeZone,
  localDate,
  localTime,
} from '../domain/dates';
import { replaySleepHistory, type SleepEntry } from '../domain/progression';
import {
  onboardingStatuses,
  type OnboardingStatus,
  type UserProfile,
  type CoachTurn,
  type DemoStepNumber,
  type CapturedIdea,
  type AgentMemory,
  type ProfileUpdateInput,
  type ScheduleOverride,
  type ScheduleOverrideInput,
  type SleepCheckInInput,
  type ExaCitation,
} from '../domain/types';

export class InputError extends Error {
  constructor(
    message: string,
    readonly status = 422,
    readonly field?: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

export function inputObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new InputError('Expected a JSON object.', 400);
  return Object.fromEntries(Object.entries(value));
}

function invalid(field: string): never {
  throw new InputError(`Invalid or missing ${field}.`, 422, field);
}

export function readText(value: unknown, field: string, limit = 2000, allowEmpty = false): string {
  if (typeof value !== 'string' || value.length > limit || (!allowEmpty && !value.trim()))
    invalid(field);
  return value.trim();
}

export function integer(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max)
    invalid(field);
  return value;
}

export function readBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') invalid(field);
  return value;
}

export function choice<const T extends string>(
  value: unknown,
  field: string,
  options: readonly T[],
): T {
  return options.find((option) => option === value) ?? invalid(field);
}

function time(value: unknown, field: string) {
  if (typeof value !== 'string' || !isValidTime(value)) invalid(field);
  return value;
}

function reminderLeadMinutes(value: unknown) {
  return [0, 30, 45, 60].find((minutes) => minutes === value);
}

function parseProfile(
  data: Record<string, unknown>,
): Omit<ProfileUpdateInput, 'reminderLeadMinutes'> {
  const timezone = readText(data.timezone, 'timezone', 100);
  if (!isValidTimeZone(timezone)) invalid('timezone');
  if (!Array.isArray(data.commonTriggers) || data.commonTriggers.length > 50)
    invalid('commonTriggers');
  return {
    displayName: readText(data.displayName, 'displayName', 100, true),
    timezone,
    goalMinutes: integer(data.goalMinutes, 'goalMinutes', 1, 1440),
    bedtimeStart: time(data.bedtimeStart, 'bedtimeStart'),
    bedtimeEnd: time(data.bedtimeEnd, 'bedtimeEnd'),
    routineNotes: readText(data.routineNotes, 'routineNotes', 2000, true),
    commonTriggers: data.commonTriggers.map((item) => readText(item, 'commonTriggers', 120)),
    playfulMode: readBoolean(data.playfulMode, 'playfulMode'),
    festiveSweater: readBoolean(data.festiveSweater, 'festiveSweater'),
    nightModeOverride: choice(data.nightModeOverride, 'nightModeOverride', [
      'auto',
      'day',
      'night',
    ]),
  };
}

function parseScheduleOverride(input: unknown, today: string): Required<ScheduleOverrideInput> {
  const data = inputObject(input);
  const date = data.localDate === undefined ? today : data.localDate;
  if (typeof date !== 'string' || !isValidScheduleDate(date, today)) invalid('localDate');
  return {
    localDate: date,
    bedtimeStart: time(data.bedtimeStart, 'bedtimeStart'),
    bedtimeEnd: time(data.bedtimeEnd, 'bedtimeEnd'),
    goalMinutes:
      data.goalMinutes == null ? null : integer(data.goalMinutes, 'goalMinutes', 60, 1440),
    reason: readText(data.reason, 'reason', 120),
    note: data.note === undefined ? '' : readText(data.note, 'note', 500, true),
  };
}

function parseCheckIn(
  input: unknown,
  today: string,
  previous?: Pick<SleepEntry, 'aiUsageNote' | 'interruptionNote' | 'helpfulNote'> | null,
): Required<SleepCheckInInput> {
  const data = inputObject(input);
  const date = data.localDate === undefined ? today : data.localDate;
  if (typeof date !== 'string' || !isValidLocalDate(date, today)) invalid('localDate');
  const note = (field: 'aiUsageNote' | 'interruptionNote' | 'helpfulNote') =>
    data[field] === undefined
      ? (previous?.[field] ?? '')
      : readText(data[field], field, 2000, true);
  return {
    localDate: date,
    durationMinutes: integer(data.durationMinutes, 'durationMinutes', 0, 1440),
    quality: integer(data.quality, 'quality', 1, 5),
    causeCategory: choice(data.causeCategory, 'causeCategory', [
      'ai_rabbit_hole',
      'racing_mind',
      'insomnia',
      'illness',
      'emergency',
      'schedule_disruption',
      'rested',
      'other',
    ]),
    aiUsageNote: note('aiUsageNote'),
    interruptionNote: note('interruptionNote'),
    helpfulNote: note('helpfulNote'),
  };
}

const schema = `
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS profiles(
 id TEXT PRIMARY KEY, onboarded INTEGER NOT NULL, settings TEXT NOT NULL CHECK(json_valid(settings)),
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS schedule_overrides(
 id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
 local_date TEXT NOT NULL, bedtime_start TEXT NOT NULL, bedtime_end TEXT NOT NULL,
 goal_minutes INTEGER, reason TEXT NOT NULL, note TEXT NOT NULL,
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(profile_id,local_date)
);
CREATE TABLE IF NOT EXISTS sleep_reports(
 id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
 local_date TEXT NOT NULL, timezone_snapshot TEXT NOT NULL, goal_minutes_snapshot INTEGER NOT NULL,
 duration_minutes INTEGER NOT NULL CHECK(duration_minutes BETWEEN 0 AND 1440),
 quality INTEGER NOT NULL CHECK(quality BETWEEN 1 AND 5), cause_category TEXT NOT NULL,
 ai_usage_note TEXT NOT NULL, interruption_note TEXT NOT NULL, helpful_note TEXT NOT NULL,
 is_simulated INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 UNIQUE(profile_id,local_date)
);
CREATE TABLE IF NOT EXISTS captured_ideas(
 id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
 title TEXT NOT NULL, essence TEXT NOT NULL, morning_next_step TEXT NOT NULL, status TEXT NOT NULL,
 captured_local_time TEXT NOT NULL, is_simulated INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS coach_turns(
 id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
 role TEXT NOT NULL CHECK(role IN ('user','assistant')), content TEXT NOT NULL,
 mode TEXT NOT NULL, source_mode TEXT NOT NULL, tone TEXT NOT NULL,
 captured_idea_id TEXT REFERENCES captured_ideas(id) ON DELETE SET NULL,
 offer_lullaby INTEGER NOT NULL, recommend_professional_support INTEGER NOT NULL,
 cameo_json TEXT CHECK(cameo_json IS NULL OR json_valid(cameo_json)), created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS coach_history ON coach_turns(profile_id, created_at);
CREATE TABLE IF NOT EXISTS agent_memories(
 id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
 category TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS exa_cache(
 query TEXT PRIMARY KEY, citations TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS app_meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS profile_revisions(
 profile_id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS demo_sessions(
 profile_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
 step INTEGER NOT NULL, label TEXT NOT NULL, updated_at TEXT NOT NULL
);
`;

const overrideColumns = `id, profile_id AS profileId, local_date AS localDate,
  bedtime_start AS bedtimeStart, bedtime_end AS bedtimeEnd, goal_minutes AS goalMinutes,
  reason, note, created_at AS createdAt, updated_at AS updatedAt`;

const defaults: Required<ProfileUpdateInput> & { onboardingStatus: OnboardingStatus } = {
  onboardingStatus: 'pending',
  reminderLeadMinutes: 0,
  displayName: '',
  timezone: 'UTC',
  goalMinutes: 480,
  bedtimeStart: '23:00',
  bedtimeEnd: '07:00',
  routineNotes: '',
  commonTriggers: [],
  playfulMode: true,
  festiveSweater: false,
  nightModeOverride: 'auto',
};

function captureTime(data: Record<string, unknown>, now: Date, profile: UserProfile) {
  if (data.capturedLocalTime !== undefined)
    return time(data.capturedLocalTime, 'capturedLocalTime');
  if (data.capturedAtHour !== undefined)
    return `${String(integer(data.capturedAtHour, 'capturedAtHour', 0, 23)).padStart(2, '0')}:00`;
  return localTime(now, profile.timezone);
}

function checkPatch(data: Record<string, unknown>, allowed: string[]) {
  const keys = Object.keys(data);
  if (!keys.length || keys.some((key) => !allowed.includes(key)))
    throw new InputError('Provide editable fields.');
}

export interface ProfileBinding {
  profileId: string;
  profileRevision: number;
  demoProfileId?: string;
}

export function profileChanged(): never {
  throw new InputError('The active profile changed. Refresh the page to continue.', 409);
}

export class SleepDatabase {
  private readonly sql: Database;
  constructor(
    path = process.env.RCPP_DB_PATH ?? './data/rcpp.sqlite',
    private readonly clock: () => Date = () => new Date(),
  ) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.sql = new Database(path, { create: true, strict: true });
    this.sql.exec(schema);
    this.atomic(() => {
      const columns = this.sql
        .query<{ name: string }, []>('PRAGMA table_info(captured_ideas)')
        .all();
      if (!columns.some((column) => column.name === 'client_request_id'))
        this.sql.exec('ALTER TABLE captured_ideas ADD COLUMN client_request_id TEXT');
      this.sql.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idea_request
        ON captured_ideas(profile_id,client_request_id) WHERE client_request_id IS NOT NULL`);
      const turns = this.sql.query<{ name: string }, []>('PRAGMA table_info(coach_turns)').all();
      const addingProviderModel = !turns.some((column) => column.name === 'provider_model');
      if (addingProviderModel)
        this.sql.exec('ALTER TABLE coach_turns ADD COLUMN provider_model TEXT');
      if (!turns.some((column) => column.name === 'distress_level'))
        this.sql.exec(
          "ALTER TABLE coach_turns ADD COLUMN distress_level TEXT NOT NULL DEFAULT 'none'",
        );
      // Preserve the private profile and retire the former shared demo on upgrade.
      this.sql.exec(`
        INSERT OR IGNORE INTO profile_revisions VALUES
          ('local', COALESCE((SELECT CAST(value AS INTEGER) FROM app_meta WHERE key='profile_revision'),0));
        DELETE FROM app_meta WHERE key IN
          ('active_profile_id','profile_revision','demo_active','demo_scenario_label','demo_step','demo_closed_at');
        DELETE FROM profiles WHERE id='demo';
        DELETE FROM exa_cache WHERE query LIKE 'demo:%' AND NOT EXISTS (
          SELECT 1 FROM demo_sessions WHERE query GLOB profile_id || ':*');
        UPDATE coach_turns SET source_mode='user_input' WHERE role='user' AND source_mode='fallback_offline';
        UPDATE coach_turns SET source_mode='legacy_unrecorded'
          WHERE role='assistant' AND provider_model IS NULL
          AND source_mode IN ('sprites_gateway','direct_api','fallback_offline');
      `);
    });
  }

  close() {
    this.sql.close();
  }

  private atomic<T>(action: () => T) {
    return this.sql.transaction(action).immediate();
  }

  private meta(key: string) {
    return this.sql
      .query<{ value: string }, [string]>('SELECT value FROM app_meta WHERE key=?')
      .get(key)?.value;
  }

  revision(profileId = 'local') {
    return (
      this.sql
        .query<{ revision: number }, [string]>(
          'SELECT revision FROM profile_revisions WHERE profile_id=?',
        )
        .get(profileId)?.revision ?? 0
    );
  }

  bindProfile(demoProfileId?: string): ProfileBinding {
    const profileId =
      demoProfileId && this.demoState(demoProfileId).demoActive ? demoProfileId : 'local';
    return { profileId, profileRevision: this.revision(profileId), demoProfileId };
  }

  assertCurrent(binding: ProfileBinding) {
    const current = this.bindProfile(binding.demoProfileId);
    if (
      binding.profileId !== current.profileId ||
      binding.profileRevision !== current.profileRevision
    )
      profileChanged();
  }

  // Keep revision checks and their synchronous reads or writes inside one SQLite transaction.
  snapshot<T>(binding: ProfileBinding, read: () => T) {
    return this.atomic(() => {
      this.assertCurrent(binding);
      return read();
    });
  }

  commit<T>(binding: ProfileBinding, write: () => T) {
    return this.snapshot(binding, () => {
      const result = write();
      if (binding.profileId !== 'local')
        this.sql.run('UPDATE demo_sessions SET updated_at=? WHERE profile_id=?', [
          this.clock().toISOString(),
          binding.profileId,
        ]);
      return result;
    });
  }

  private profile(now: Date, id: string): UserProfile {
    const row = this.sql
      .query<
        { settings: string; onboarded: number; createdAt: string; updatedAt: string },
        [string]
      >(
        'SELECT settings,onboarded,created_at AS createdAt,updated_at AS updatedAt FROM profiles WHERE id=?',
      )
      .get(id);
    if (row) {
      const settings = inputObject(JSON.parse(row.settings));
      const onboardingStatus =
        onboardingStatuses.find((status) => status === settings.onboardingStatus) ??
        (row.onboarded ? 'completed' : 'pending');
      return {
        ...parseProfile(settings),
        id,
        onboardingStatus,
        onboarded: onboardingStatus === 'completed',
        reminderLeadMinutes: reminderLeadMinutes(settings.reminderLeadMinutes) ?? 0,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      };
    }
    const stamp = now.toISOString();
    this.sql.run('INSERT INTO profiles VALUES (?,0,?,?,?)', [
      id,
      JSON.stringify(defaults),
      stamp,
      stamp,
    ]);
    return {
      ...defaults,
      commonTriggers: [],
      id,
      onboarded: false,
      createdAt: stamp,
      updatedAt: stamp,
    };
  }

  getOrCreateProfile(profileId = 'local') {
    return this.atomic(() => this.profile(this.clock(), profileId));
  }

  updateProfile(input: unknown, profileId = 'local') {
    const data = inputObject(input);
    const settings = parseProfile(data);
    return this.atomic(() => {
      const now = this.clock();
      const profile = this.profile(now, profileId);
      const lead =
        data.reminderLeadMinutes === undefined
          ? profile.reminderLeadMinutes
          : (reminderLeadMinutes(data.reminderLeadMinutes) ?? invalid('reminderLeadMinutes'));
      this.sql.run('UPDATE profiles SET settings=?,onboarded=1,updated_at=? WHERE id=?', [
        JSON.stringify({ ...settings, onboardingStatus: 'completed', reminderLeadMinutes: lead }),
        now.toISOString(),
        profile.id,
      ]);
      return this.profile(now, profileId);
    });
  }

  setOnboardingStatus(status: OnboardingStatus, profileId = 'local'): UserProfile {
    choice(status, 'status', onboardingStatuses);
    return this.atomic(() => {
      const now = this.clock();
      this.profile(now, profileId);
      this.sql.run(
        `UPDATE profiles SET settings=json_set(settings,'$.onboardingStatus',?),
        onboarded=?,updated_at=? WHERE id=?`,
        [status, Number(status === 'completed'), now.toISOString(), profileId],
      );
      this.bumpRevision(profileId);
      return this.profile(now, profileId);
    });
  }

  listScheduleOverrides(profileId = 'local'): ScheduleOverride[] {
    return this.sql
      .query<ScheduleOverride, [string]>(
        `SELECT ${overrideColumns} FROM schedule_overrides WHERE profile_id=? ORDER BY local_date`,
      )
      .all(profileId);
  }

  upsertScheduleOverride(input: unknown, now: Date, profileId = 'local'): ScheduleOverride {
    return this.atomic(() => {
      const profile = this.profile(now, profileId);
      const entry = parseScheduleOverride(input, localDate(now, profile.timezone));
      const stamp = now.toISOString();
      const values = { ...entry, id: crypto.randomUUID(), profileId, stamp };
      const saved = this.sql
        .query<ScheduleOverride, typeof values>(
          `INSERT INTO schedule_overrides (id,profile_id,local_date,bedtime_start,bedtime_end,
          goal_minutes,reason,note,created_at,updated_at)
        VALUES ($id,$profileId,$localDate,$bedtimeStart,$bedtimeEnd,$goalMinutes,$reason,$note,$stamp,$stamp)
        ON CONFLICT(profile_id,local_date) DO UPDATE SET bedtime_start=excluded.bedtime_start,
          bedtime_end=excluded.bedtime_end,goal_minutes=excluded.goal_minutes,
          reason=excluded.reason,note=excluded.note,updated_at=excluded.updated_at
        RETURNING ${overrideColumns}`,
        )
        .get(values);
      if (!saved) throw new Error('Saved schedule override missing');
      return saved;
    });
  }

  deleteScheduleOverride(date: string, profileId = 'local'): boolean {
    if (!isValidLocalDate(date, '9999-12-31')) invalid('localDate');
    return (
      this.sql.run('DELETE FROM schedule_overrides WHERE profile_id=? AND local_date=?', [
        profileId,
        date,
      ]).changes > 0
    );
  }

  // Persist only the inputs. Replay in the writer's transaction and on read so derived
  // scores and the avatar can never get out of sync with the saved history.
  getSleepHistory(profileId = 'local') {
    const rows = this.sql
      .query<Omit<SleepEntry, 'isSimulated'> & { isSimulated: number }, [string]>(`
      SELECT id,profile_id AS profileId,local_date AS localDate,timezone_snapshot AS timezoneSnapshot,
      goal_minutes_snapshot AS goalMinutesSnapshot,duration_minutes AS durationMinutes,quality,
      cause_category AS causeCategory,ai_usage_note AS aiUsageNote,interruption_note AS interruptionNote,
      helpful_note AS helpfulNote,is_simulated AS isSimulated,created_at AS createdAt,updated_at AS updatedAt
      FROM sleep_reports WHERE profile_id=?`)
      .all(profileId);
    const { reports, avatar } = replaySleepHistory(
      rows.map((row) => ({ ...row, isSimulated: Boolean(row.isSimulated) })),
    );
    return { reports: reports.reverse(), avatar };
  }

  upsertSleepReport(input: unknown, now = this.clock(), profileId = 'local') {
    return this.atomic(() => {
      const profile = this.profile(now, profileId);
      const today = localDate(now, profile.timezone);
      const date = inputObject(input).localDate ?? today;
      const previous =
        typeof date === 'string'
          ? this.sql
              .query<
                Pick<SleepEntry, 'aiUsageNote' | 'interruptionNote' | 'helpfulNote'>,
                [string, string]
              >(
                `SELECT ai_usage_note AS aiUsageNote,interruption_note AS interruptionNote,helpful_note AS helpfulNote
        FROM sleep_reports WHERE profile_id=? AND local_date=?`,
              )
              .get(profile.id, date)
          : null;
      const entry = parseCheckIn(input, today, previous);
      const stamp = now.toISOString();
      const { changes } = this.sql.run(
        `
        INSERT INTO sleep_reports (id,profile_id,local_date,timezone_snapshot,goal_minutes_snapshot,
          duration_minutes,quality,cause_category,ai_usage_note,interruption_note,helpful_note,is_simulated,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(profile_id,local_date) DO UPDATE SET duration_minutes=excluded.duration_minutes,
          quality=excluded.quality,cause_category=excluded.cause_category,ai_usage_note=excluded.ai_usage_note,
          interruption_note=excluded.interruption_note,helpful_note=excluded.helpful_note,updated_at=excluded.updated_at
        WHERE (duration_minutes,quality,cause_category,ai_usage_note,interruption_note,helpful_note) <>
          (excluded.duration_minutes,excluded.quality,excluded.cause_category,excluded.ai_usage_note,
          excluded.interruption_note,excluded.helpful_note)`,
        [
          crypto.randomUUID(),
          profile.id,
          entry.localDate,
          profile.timezone,
          profile.goalMinutes,
          entry.durationMinutes,
          entry.quality,
          entry.causeCategory,
          entry.aiUsageNote,
          entry.interruptionNote,
          entry.helpfulNote,
          Number(profile.id.startsWith('demo:')),
          stamp,
          stamp,
        ],
      );
      const { reports, avatar } = this.getSleepHistory(profileId);
      const report = reports.find((row) => row.localDate === entry.localDate);
      if (!report) throw new Error('Saved sleep report missing during replay');
      return { report, avatar, unchanged: changes === 0 };
    });
  }

  deleteSleepReport(date: string, profileId = 'local') {
    // A move across the date line must not prevent deletion of an existing report.
    if (!isValidLocalDate(date, '9999-12-31')) invalid('localDate');
    return this.atomic(() => {
      const result = this.sql.run('DELETE FROM sleep_reports WHERE profile_id=? AND local_date=?', [
        profileId,
        date,
      ]);
      return { deleted: result.changes > 0, ...this.getSleepHistory(profileId) };
    });
  }

  listIdeas(profileId = 'local'): CapturedIdea[] {
    return this.sql
      .query<Omit<CapturedIdea, 'isSimulated'> & { isSimulated: number }, [string]>(`
      SELECT id,profile_id AS profileId,title,essence,morning_next_step AS morningNextStep,status,
      captured_local_time AS capturedLocalTime,is_simulated AS isSimulated,created_at AS createdAt,updated_at AS updatedAt
      FROM captured_ideas WHERE profile_id=? ORDER BY created_at DESC,rowid DESC`)
      .all(profileId)
      .map((row) => ({ ...row, isSimulated: Boolean(row.isSimulated) }));
  }

  createIdea(input: unknown, profileId = 'local') {
    const data = inputObject(input);
    const requestId =
      data.clientRequestId === undefined
        ? null
        : readText(data.clientRequestId, 'clientRequestId', 128);
    return this.atomic(() => {
      const now = this.clock();
      const profile = this.profile(now, profileId);
      if (requestId) {
        const existing = this.sql
          .query<{ id: string }, [string, string]>(
            'SELECT id FROM captured_ideas WHERE profile_id=? AND client_request_id=?',
          )
          .get(profile.id, requestId);
        if (existing) {
          const saved = this.listIdeas(profileId).find((idea) => idea.id === existing.id);
          if (!saved) throw new Error('Missing saved idea');
          return saved;
        }
      }
      const stamp = now.toISOString();
      const idea: CapturedIdea = {
        id: crypto.randomUUID(),
        profileId: profile.id,
        title: readText(data.title, 'title', 200),
        essence: readText(data.essence, 'essence'),
        morningNextStep: readText(data.morningNextStep, 'morningNextStep'),
        status: 'inbox',
        capturedLocalTime: captureTime(data, now, profile),
        isSimulated: profile.id.startsWith('demo:'),
        createdAt: stamp,
        updatedAt: stamp,
      };
      this.sql.run(
        `INSERT INTO captured_ideas(id,profile_id,title,essence,morning_next_step,status,captured_local_time,created_at,updated_at,is_simulated,client_request_id)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        [
          idea.id,
          idea.profileId,
          idea.title,
          idea.essence,
          idea.morningNextStep,
          idea.status,
          idea.capturedLocalTime,
          stamp,
          stamp,
          Number(idea.isSimulated),
          requestId,
        ],
      );
      return idea;
    });
  }

  updateIdea(id: string, input: unknown, profileId = 'local') {
    const data = inputObject(input);
    checkPatch(data, ['title', 'essence', 'morningNextStep', 'status']);
    return this.atomic(() => {
      const idea = this.listIdeas(profileId).find((item) => item.id === id);
      if (!idea) throw new InputError('Idea not found.', 404);
      if ('title' in data) idea.title = readText(data.title, 'title', 200);
      if ('essence' in data) idea.essence = readText(data.essence, 'essence');
      if ('morningNextStep' in data)
        idea.morningNextStep = readText(data.morningNextStep, 'morningNextStep');
      if ('status' in data)
        idea.status = choice(data.status, 'status', ['inbox', 'reviewed', 'done']);
      idea.updatedAt = this.clock().toISOString();
      this.sql.run(
        'UPDATE captured_ideas SET title=?,essence=?,morning_next_step=?,status=?,updated_at=? WHERE id=?',
        [idea.title, idea.essence, idea.morningNextStep, idea.status, idea.updatedAt, id],
      );
      return idea;
    });
  }

  deleteIdea(id: string, profileId = 'local') {
    return (
      this.sql.run('DELETE FROM captured_ideas WHERE profile_id=? AND id=?', [profileId, id])
        .changes > 0
    );
  }

  listMemories(profileId = 'local') {
    return this.sql
      .query<
        AgentMemory,
        [string]
      >(`SELECT id,profile_id AS profileId,category,content,created_at AS createdAt,updated_at AS updatedAt
      FROM agent_memories WHERE profile_id=? ORDER BY created_at DESC,rowid DESC`)
      .all(profileId);
  }

  createMemory(input: unknown, profileId = 'local') {
    const data = inputObject(input);
    return this.atomic(() => {
      const now = this.clock();
      const stamp = now.toISOString();
      const memory: AgentMemory = {
        id: crypto.randomUUID(),
        profileId: this.profile(now, profileId).id,
        category: choice(data.category, 'category', ['preference', 'obstacle', 'helpful_habit']),
        content: readText(data.content, 'content'),
        createdAt: stamp,
        updatedAt: stamp,
      };
      this.sql.run(
        'INSERT INTO agent_memories(id,profile_id,category,content,created_at,updated_at) VALUES (?,?,?,?,?,?)',
        [memory.id, memory.profileId, memory.category, memory.content, stamp, stamp],
      );
      return memory;
    });
  }

  updateMemory(id: string, input: unknown, profileId = 'local') {
    const data = inputObject(input);
    checkPatch(data, ['category', 'content']);
    return this.atomic(() => {
      const memory = this.listMemories(profileId).find((item) => item.id === id);
      if (!memory) throw new InputError('Memory not found.', 404);
      if ('category' in data)
        memory.category = choice(data.category, 'category', [
          'preference',
          'obstacle',
          'helpful_habit',
        ]);
      if ('content' in data) memory.content = readText(data.content, 'content');
      memory.updatedAt = this.clock().toISOString();
      this.sql.run('UPDATE agent_memories SET category=?,content=?,updated_at=? WHERE id=?', [
        memory.category,
        memory.content,
        memory.updatedAt,
        id,
      ]);
      return memory;
    });
  }

  deleteMemory(id: string, profileId = 'local') {
    return (
      this.sql.run('DELETE FROM agent_memories WHERE profile_id=? AND id=?', [profileId, id])
        .changes > 0
    );
  }

  getCachedExa(query: string, profileId = 'local'): ExaCitation[] | null {
    const row = this.sql
      .query<{ citations: string }, [string, number]>(
        'SELECT citations FROM exa_cache WHERE query=? AND expires_at>?',
      )
      .get(`${profileId}:${query}`, this.clock().getTime());
    return row ? JSON.parse(row.citations) : null;
  }

  setCachedExa(query: string, citations: ExaCitation[], ttlMs: number, profileId = 'local') {
    this.atomic(() => {
      const now = this.clock().getTime();
      this.sql.run('DELETE FROM exa_cache WHERE query GLOB ? AND expires_at<=?', [
        `${profileId}:*`,
        now,
      ]);
      this.sql.run('INSERT OR REPLACE INTO exa_cache VALUES(?,?,?)', [
        `${profileId}:${query}`,
        JSON.stringify(citations),
        now + ttlMs,
      ]);
    });
  }

  // Tool results belong to the same transaction as the turn that requested them.
  stageExaCache(profileId = 'local') {
    const pending = new Map<string, { citations: ExaCitation[]; ttlMs: number }>();
    return {
      getCachedExa: (key: string) =>
        pending.get(key)?.citations ?? this.getCachedExa(key, profileId),
      setCachedExa: (key: string, citations: ExaCitation[], ttlMs: number) => {
        pending.set(key, { citations, ttlMs });
      },
      flush: () => {
        for (const [key, { citations, ttlMs }] of pending)
          this.setCachedExa(key, citations, ttlMs, profileId);
      },
    };
  }

  coachHistory(profileId = 'local'): CoachTurn[] {
    type StoredTurn = Omit<CoachTurn, 'cameo' | 'offerLullaby' | 'recommendProfessionalSupport'> & {
      cameoJson: string | null;
      offerLullaby: number;
      recommendProfessionalSupport: number;
    };
    return this.sql
      .query<StoredTurn, [string]>(`
      SELECT id,profile_id AS profileId,role,content,mode,source_mode AS sourceMode,tone,provider_model AS providerModel,distress_level AS distressLevel,
        captured_idea_id AS capturedIdeaId,offer_lullaby AS offerLullaby,
        recommend_professional_support AS recommendProfessionalSupport,cameo_json AS cameoJson,
        created_at AS createdAt
      FROM coach_turns WHERE profile_id=? ORDER BY created_at DESC,rowid DESC LIMIT 12`)
      .all(profileId)
      .reverse()
      .map(({ cameoJson, ...row }) => ({
        ...row,
        cameo: cameoJson ? JSON.parse(cameoJson) : null,
        offerLullaby: Boolean(row.offerLullaby),
        recommendProfessionalSupport: Boolean(row.recommendProfessionalSupport),
      }));
  }

  appendTurn(
    input: Omit<CoachTurn, 'id' | 'profileId' | 'createdAt'>,
    now = this.clock(),
    profileId = 'local',
  ): CoachTurn {
    const turn = {
      ...input,
      id: crypto.randomUUID(),
      profileId: this.getOrCreateProfile(profileId).id,
      createdAt: now.toISOString(),
    };
    this.sql.run(
      `INSERT INTO coach_turns(id,profile_id,role,content,mode,source_mode,tone,captured_idea_id,
      offer_lullaby,recommend_professional_support,cameo_json,created_at,provider_model,distress_level)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        turn.id,
        turn.profileId,
        turn.role,
        turn.content,
        turn.mode,
        turn.sourceMode,
        turn.tone,
        turn.capturedIdeaId,
        Number(turn.offerLullaby),
        Number(turn.recommendProfessionalSupport),
        turn.cameo ? JSON.stringify(turn.cameo) : null,
        turn.createdAt,
        turn.providerModel,
        turn.distressLevel,
      ],
    );
    return turn;
  }

  markClosure(profileId = 'local') {
    this.sql.run('INSERT OR REPLACE INTO app_meta VALUES (?,?)', [
      `${profileId}_closed_at`,
      this.clock().toISOString(),
    ]);
  }

  recentlyClosed(profileId = 'local') {
    const stamp = this.meta(`${profileId}_closed_at`);
    return !!stamp && this.clock().getTime() - Date.parse(stamp) < 60 * 60 * 1000;
  }

  demoState(profileId = 'local') {
    const session = this.sql
      .query<{ step: number; label: string }, [string]>(
        'SELECT step,label FROM demo_sessions WHERE profile_id=?',
      )
      .get(profileId);
    return {
      demoActive: !!session,
      demoScenarioLabel: session?.label ?? null,
      demoStep: session?.step ? parseDemoStep(session.step) : null,
    };
  }

  private clearProfile(profileId: string) {
    this.sql.run('DELETE FROM profiles WHERE id=?', [profileId]);
    this.sql.run('DELETE FROM exa_cache WHERE query GLOB ?', [`${profileId}:*`]);
    this.sql.run('DELETE FROM app_meta WHERE key=?', [`${profileId}_closed_at`]);
    // Keep the revision after deletion so reusing a cookie cannot revive stale writes.
    this.bumpRevision(profileId);
  }

  private bumpRevision(profileId: string) {
    this.sql.run(
      `INSERT INTO profile_revisions VALUES(?,1)
      ON CONFLICT(profile_id) DO UPDATE SET revision=revision+1`,
      [profileId],
    );
  }

  private startDemo(profileId: string, step: DemoStepNumber | 0, label: string) {
    this.profile(this.clock(), profileId);
    this.sql.run('INSERT INTO demo_sessions VALUES(?,?,?,?)', [
      profileId,
      step,
      label,
      this.clock().toISOString(),
    ]);
  }

  seedDemo<T>(profileId: string, step: DemoStepNumber, label: string, seed: () => T) {
    if (!/^demo:[0-9a-f-]{16,64}$/i.test(profileId)) invalid('profileId');
    return this.atomic(() => {
      const cutoff = new Date(this.clock().getTime() - 24 * 60 * 60 * 1000).toISOString();
      const expired = this.sql
        .query<{ id: string }, [string, string]>(
          'SELECT profile_id AS id FROM demo_sessions WHERE updated_at<? AND profile_id<>?',
        )
        .all(cutoff, profileId);
      for (const { id } of expired) this.clearProfile(id);
      this.clearProfile(profileId);
      this.startDemo(profileId, step, label);
      return seed();
    });
  }

  exitDemo(profileId: string) {
    if (!/^demo:[0-9a-f-]{16,64}$/i.test(profileId)) invalid('profileId');
    this.atomic(() => {
      if (this.demoState(profileId).demoActive) this.clearProfile(profileId);
    });
  }

  resetAllData(profileId = 'local') {
    return this.atomic(() => {
      const demo = this.demoState(profileId);
      if (profileId !== 'local' && !demo.demoActive) profileChanged();
      this.clearProfile(profileId);
      if (demo.demoActive) this.startDemo(profileId, 0, 'Empty demo session');
      return { profile: this.profile(this.clock(), profileId), ...this.getSleepHistory(profileId) };
    });
  }
}

export function parseDemoStep(value: unknown): DemoStepNumber {
  const step = ([1, 2, 3, 4, 5, 6, 7, 8] as const).find((step) => step === value);
  return step ?? invalid('step');
}
