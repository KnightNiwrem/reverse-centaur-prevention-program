import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  isValidLocalDate,
  isValidTime,
  isValidTimeZone,
  localDate,
  localTime,
} from '../domain/dates';
import { replaySleepHistory, type SleepEntry } from '../domain/progression';
import type {
  UserProfile,
  CoachTurn,
  DemoStepNumber,
  CapturedIdea,
  AgentMemory,
  ProfileUpdateInput,
  SleepCheckInInput,
  ExaCitation,
} from '../domain/types';

export class InputError extends Error {
  constructor(
    message: string,
    readonly status = 422,
    readonly field?: string,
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

function parseProfile(input: unknown): ProfileUpdateInput {
  const data = inputObject(input);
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
INSERT OR IGNORE INTO app_meta VALUES ('active_profile_id','local'), ('profile_revision','0');
`;

const defaults: ProfileUpdateInput = {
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

  private get profileId() {
    return this.meta('active_profile_id') === 'demo' ? 'demo' : 'local';
  }

  // A reset or a new demo beat invalidates even an in-flight request for the same profile.
  get revision() {
    return this.meta('profile_revision');
  }

  assertRevision(revision: string | undefined) {
    if (this.revision !== revision)
      throw new InputError('The active profile changed. Please reload.', 409);
  }

  private profile(now: Date): UserProfile {
    const id = this.profileId;
    const row = this.sql
      .query<
        { settings: string; onboarded: number; createdAt: string; updatedAt: string },
        [string]
      >(
        'SELECT settings,onboarded,created_at AS createdAt,updated_at AS updatedAt FROM profiles WHERE id=?',
      )
      .get(id);
    if (row)
      return {
        ...parseProfile(JSON.parse(row.settings)),
        id,
        onboarded: Boolean(row.onboarded),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      };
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

  getOrCreateProfile() {
    return this.atomic(() => this.profile(this.clock()));
  }

  updateProfile(input: unknown) {
    const settings = parseProfile(input);
    return this.atomic(() => {
      const now = this.clock();
      const profile = this.profile(now);
      this.sql.run('UPDATE profiles SET settings=?,onboarded=1,updated_at=? WHERE id=?', [
        JSON.stringify(settings),
        now.toISOString(),
        profile.id,
      ]);
      return this.profile(now);
    });
  }

  // Persist only the inputs. Replay in the writer's transaction and on read so derived
  // scores and the avatar can never get out of sync with the saved history.
  getSleepHistory() {
    const rows = this.sql
      .query<Omit<SleepEntry, 'isSimulated'> & { isSimulated: number }, [string]>(`
      SELECT id,profile_id AS profileId,local_date AS localDate,timezone_snapshot AS timezoneSnapshot,
      goal_minutes_snapshot AS goalMinutesSnapshot,duration_minutes AS durationMinutes,quality,
      cause_category AS causeCategory,ai_usage_note AS aiUsageNote,interruption_note AS interruptionNote,
      helpful_note AS helpfulNote,is_simulated AS isSimulated,created_at AS createdAt,updated_at AS updatedAt
      FROM sleep_reports WHERE profile_id=?`)
      .all(this.profileId);
    const { reports, avatar } = replaySleepHistory(
      rows.map((row) => ({ ...row, isSimulated: Boolean(row.isSimulated) })),
    );
    return { reports: reports.reverse(), avatar };
  }

  upsertSleepReport(input: unknown, now = this.clock()) {
    return this.atomic(() => {
      const profile = this.profile(now);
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
          Number(profile.id === 'demo'),
          stamp,
          stamp,
        ],
      );
      const { reports, avatar } = this.getSleepHistory();
      const report = reports.find((row) => row.localDate === entry.localDate);
      if (!report) throw new Error('Saved sleep report missing during replay');
      return { report, avatar, unchanged: changes === 0 };
    });
  }

  deleteSleepReport(date: string) {
    // A move across the date line must not prevent deletion of an existing report.
    if (!isValidLocalDate(date, '9999-12-31')) invalid('localDate');
    return this.atomic(() => {
      const result = this.sql.run('DELETE FROM sleep_reports WHERE profile_id=? AND local_date=?', [
        this.profileId,
        date,
      ]);
      return { deleted: result.changes > 0, ...this.getSleepHistory() };
    });
  }

  listIdeas(): CapturedIdea[] {
    return this.sql
      .query<Omit<CapturedIdea, 'isSimulated'> & { isSimulated: number }, [string]>(`
      SELECT id,profile_id AS profileId,title,essence,morning_next_step AS morningNextStep,status,
      captured_local_time AS capturedLocalTime,is_simulated AS isSimulated,created_at AS createdAt,updated_at AS updatedAt
      FROM captured_ideas WHERE profile_id=? ORDER BY created_at DESC,rowid DESC`)
      .all(this.profileId)
      .map((row) => ({ ...row, isSimulated: Boolean(row.isSimulated) }));
  }

  createIdea(input: unknown) {
    const data = inputObject(input);
    const requestId =
      data.clientRequestId === undefined
        ? null
        : readText(data.clientRequestId, 'clientRequestId', 128);
    return this.atomic(() => {
      const now = this.clock();
      const profile = this.profile(now);
      if (requestId) {
        const existing = this.sql
          .query<{ id: string }, [string, string]>(
            'SELECT id FROM captured_ideas WHERE profile_id=? AND client_request_id=?',
          )
          .get(profile.id, requestId);
        if (existing) {
          const saved = this.listIdeas().find((idea) => idea.id === existing.id);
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
        isSimulated: profile.id === 'demo',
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

  updateIdea(id: string, input: unknown) {
    const data = inputObject(input);
    checkPatch(data, ['title', 'essence', 'morningNextStep', 'status']);
    return this.atomic(() => {
      const idea = this.listIdeas().find((item) => item.id === id);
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

  deleteIdea(id: string) {
    return (
      this.sql.run('DELETE FROM captured_ideas WHERE profile_id=? AND id=?', [this.profileId, id])
        .changes > 0
    );
  }

  listMemories() {
    return this.sql
      .query<
        AgentMemory,
        [string]
      >(`SELECT id,profile_id AS profileId,category,content,created_at AS createdAt,updated_at AS updatedAt
      FROM agent_memories WHERE profile_id=? ORDER BY created_at DESC,rowid DESC`)
      .all(this.profileId);
  }

  createMemory(input: unknown) {
    const data = inputObject(input);
    return this.atomic(() => {
      const now = this.clock();
      const stamp = now.toISOString();
      const memory: AgentMemory = {
        id: crypto.randomUUID(),
        profileId: this.profile(now).id,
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

  updateMemory(id: string, input: unknown) {
    const data = inputObject(input);
    checkPatch(data, ['category', 'content']);
    return this.atomic(() => {
      const memory = this.listMemories().find((item) => item.id === id);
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

  deleteMemory(id: string) {
    return (
      this.sql.run('DELETE FROM agent_memories WHERE profile_id=? AND id=?', [this.profileId, id])
        .changes > 0
    );
  }

  getCachedExa(query: string): ExaCitation[] | null {
    const row = this.sql
      .query<{ citations: string }, [string, number]>(
        'SELECT citations FROM exa_cache WHERE query=? AND expires_at>?',
      )
      .get(`${this.profileId}:${query}`, this.clock().getTime());
    return row ? JSON.parse(row.citations) : null;
  }

  setCachedExa(query: string, citations: ExaCitation[], ttlMs: number) {
    this.atomic(() => {
      const now = this.clock().getTime();
      this.sql.run('DELETE FROM exa_cache WHERE query LIKE ? AND expires_at<=?', [
        `${this.profileId}:%`,
        now,
      ]);
      this.sql.run('INSERT OR REPLACE INTO exa_cache VALUES(?,?,?)', [
        `${this.profileId}:${query}`,
        JSON.stringify(citations),
        now + ttlMs,
      ]);
    });
  }

  coachHistory(): CoachTurn[] {
    type StoredTurn = Omit<CoachTurn, 'cameo' | 'offerLullaby' | 'recommendProfessionalSupport'> & {
      cameoJson: string | null;
      offerLullaby: number;
      recommendProfessionalSupport: number;
    };
    return this.sql
      .query<StoredTurn, [string]>(`
      SELECT id,profile_id AS profileId,role,content,mode,source_mode AS sourceMode,tone,
        captured_idea_id AS capturedIdeaId,offer_lullaby AS offerLullaby,
        recommend_professional_support AS recommendProfessionalSupport,cameo_json AS cameoJson,
        created_at AS createdAt
      FROM coach_turns WHERE profile_id=? ORDER BY created_at DESC,rowid DESC LIMIT 12`)
      .all(this.profileId)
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
  ): CoachTurn {
    const turn = {
      ...input,
      id: crypto.randomUUID(),
      profileId: this.getOrCreateProfile().id,
      createdAt: now.toISOString(),
    };
    this.sql.run('INSERT INTO coach_turns VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', [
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
    ]);
    return turn;
  }

  saveCoachExchange<T>(revision: string | undefined, save: () => T) {
    return this.atomic(() => {
      this.assertRevision(revision);
      return save();
    });
  }

  markClosure() {
    this.sql.run('INSERT OR REPLACE INTO app_meta VALUES (?,?)', [
      `${this.profileId}_closed_at`,
      this.clock().toISOString(),
    ]);
  }

  recentlyClosed() {
    const stamp = this.meta(`${this.profileId}_closed_at`);
    return !!stamp && this.clock().getTime() - Date.parse(stamp) < 60 * 60 * 1000;
  }

  demoState() {
    const demoActive = this.profileId === 'demo';
    const demoStep = demoActive ? parseDemoStep(Number(this.meta('demo_step'))) : null;
    return {
      demoActive,
      demoScenarioLabel: demoActive ? (this.meta('demo_scenario_label') ?? null) : null,
      demoStep,
    };
  }

  private clearDemo() {
    this.sql.exec(`
      DELETE FROM profiles WHERE id='demo';
      DELETE FROM exa_cache WHERE query LIKE 'demo:%';
      DELETE FROM app_meta WHERE key IN ('demo_active','demo_scenario_label','demo_step','demo_closed_at');
      UPDATE app_meta SET value='local' WHERE key='active_profile_id';
      UPDATE app_meta SET value=value+1 WHERE key='profile_revision';
    `);
  }

  seedDemo(step: DemoStepNumber, label: string, seed: () => void) {
    this.atomic(() => {
      this.clearDemo();
      this.sql.run("UPDATE app_meta SET value='demo' WHERE key='active_profile_id'");
      this.sql.run("INSERT INTO app_meta VALUES ('demo_scenario_label',?),('demo_step',?)", [
        label,
        String(step),
      ]);
      seed();
    });
  }

  exitDemo() {
    this.atomic(() => this.clearDemo());
  }

  resetAllData() {
    return this.atomic(() => {
      if (this.profileId === 'local')
        this.sql.exec(
          "DELETE FROM profiles WHERE id='local'; DELETE FROM exa_cache; DELETE FROM app_meta WHERE key='local_closed_at';",
        );
      this.clearDemo();
      return { profile: this.profile(this.clock()), ...this.getSleepHistory() };
    });
  }
}

export function parseDemoStep(value: unknown): DemoStepNumber {
  const step = ([1, 2, 3, 4, 5, 6, 7, 8] as const).find((step) => step === value);
  return step ?? invalid('step');
}
