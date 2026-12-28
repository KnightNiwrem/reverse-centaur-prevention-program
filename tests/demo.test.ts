import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DemoStepResponse } from '../src/domain/types';
import { fakeClients, fakeOpenAi, call, idea, reply } from './support/fake-clients';
import { createApp } from '../src/server';

const now = () => new Date('2026-12-27T14:00Z');
let directory: string;
let path: string;
let app: ReturnType<typeof createApp>;
function setup(openaiClient = fakeOpenAi()) {
  return createApp({ dbPath: path, now, ...fakeClients(), openaiClient });
}

let cookie = '';
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'rcpp-demo-'));
  path = join(directory, 'data.sqlite');
  app = setup();
  cookie = '';
});
afterEach(() => {
  app.close();
  rmSync(directory, { recursive: true, force: true });
});

async function api(
  endpoint: string,
  input?: object,
  status = 200,
  headers: Record<string, string> = {},
) {
  const response = await app.fetch(
    new Request(`http://localhost/api/${endpoint}`, {
      method: input ? 'POST' : 'GET',
      body: JSON.stringify(input),
      headers: { 'Content-Type': 'application/json', cookie, ...headers },
    }),
  );
  expect(response.status).toBe(status);
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) {
    if (endpoint === 'demo/step')
      expect(setCookie).toMatch(
        /^rcpp_demo_session=[a-f0-9-]{36}; HttpOnly; SameSite=Lax; Path=\/$/,
      );
    if (endpoint === 'demo/exit')
      expect(setCookie).toBe('rcpp_demo_session=; Max-Age=0; HttpOnly; SameSite=Lax; Path=/');
    cookie = setCookie.split(';')[0];
  }
  return response.json();
}
function step(step: number): Promise<DemoStepResponse> {
  return api('demo/step', { step });
}

async function seedPrivate() {
  app.db.updateProfile({
    ...app.db.getOrCreateProfile(),
    displayName: 'Private',
    timezone: 'Asia/Tokyo',
    playfulMode: false,
  });
  app.db.upsertSleepReport({
    durationMinutes: 480,
    quality: 4,
    causeCategory: 'rested',
    helpfulNote: 'Private habit',
  });
  app.db.createMemory({ category: 'preference', content: 'Private preference' });
  app.db.setCachedExa('topic', [], 50000);
  app.db.createIdea({ ...idea, clientRequestId: 'demo-idea' });
  await api('coach/message', {
    message: 'New idea for a Private app',
    clientRequestId: 'demo-idea',
  });
  return api('dashboard');
}

test('every beat is independently replayable, real scores and local rows survive full showcase and restart', async () => {
  const original = await seedPrivate();
  expect(original.ideas).toHaveLength(1);
  expect(original.coachHistory).toHaveLength(2);
  const stages: DemoStepResponse[] = [];
  for (let number = 1; number <= 8; number++) {
    const beat = await step(number);
    stages.push(beat);
    const profileId = `demo:${cookie.split('=')[1]}`;
    expect(beat.dashboard.profileRevision).toBe(2 * number - 1);
    for (const item of [beat.coachResult?.turn, beat.researchResult, beat.bedtimeResult]) {
      if (item) expect(item.sourceMode).toBe('demo_scripted');
    }
    expect(beat.dashboard).toMatchObject({
      demoActive: true,
      demoStep: number,
      profile: {
        id: profileId,
        onboarded: true,
        onboardingStatus: 'completed',
        reminderLeadMinutes: 0,
      },
    });
    expect(beat.beat).toMatchObject({
      step: number,
      totalSteps: 8,
      showComparison: [2, 5].includes(number),
    });
    expect(JSON.stringify(beat)).not.toContain('Private');
    for (const row of [...beat.dashboard.recentReports, ...beat.dashboard.ideas])
      expect(row).toMatchObject({ profileId, isSimulated: true });
    for (const turn of beat.dashboard.coachHistory) expect(turn.profileId).toBe(profileId);
    expect(app.db.getCachedExa('topic', profileId)).toBeNull();
    expect(app.db.deleteIdea(original.ideas[0].id, profileId)).toBeFalse();
    expect(app.db.deleteMemory(original.memories[0].id, profileId)).toBeFalse();
    app.db.createMemory({ category: 'preference', content: 'Only demo' }, profileId);
    const again = await step(number);
    expect(again.dashboard.memories).toEqual([]);
    expect(again.dashboard.avatar).toEqual(beat.dashboard.avatar);
    expect(again.dashboard.ideas).toHaveLength(beat.dashboard.ideas.length);
  }
  const [one, two, three, four, five, six, seven, eight] = stages;
  expect(one.dashboard.avatar).toMatchObject({ score: 86, stage: 'true_centaur' });
  expect(one.dashboard.recentReports.map((row) => row.localDate)).toEqual([
    '2026-12-21',
    '2026-12-20',
  ]);
  expect(two.dashboard.avatar.stage).toBe('reverse_centaur');
  expect(
    two.dashboard.recentReports
      .slice(0, 4)
      .reverse()
      .map((row) => row.scoreAfterHundredths),
  ).toEqual([5880, 3704, 1963, 570]);
  expect(three.dashboard.coachHistory[0]).toMatchObject({
    role: 'user',
    content: "I've just realized I could make an AI-powered game about sleep!",
  });
  expect(three.dashboard.ideas).toHaveLength(0);
  expect(four.coachResult?.turn.content).toContain('No brainstorming');
  expect(four.coachResult?.capturedIdea).toMatchObject({
    status: 'inbox',
    capturedLocalTime: '02:14',
  });
  expect(
    five.dashboard.recentReports
      .slice(0, 4)
      .reverse()
      .map((row) => row.scoreAfterHundredths),
  ).toEqual([3456, 5765, 7612, 9090]);
  expect(five.dashboard.ideas).toHaveLength(1);
  expect(five.dashboard.ideas[0].title).toBe(four.dashboard.ideas[0].title);
  expect(six.dashboard.recentReports.map((row) => row.scoreAfterHundredths)).toEqual([1400, 3000]);
  expect(six.dashboard.latestFeedback).toMatchObject({
    tone: 'compassionate',
    recommendProfessionalSupport: true,
  });
  expect(six.coachResult?.turn).toMatchObject({
    tone: 'compassionate',
    recommendProfessionalSupport: true,
    cameo: null,
  });
  expect(six.researchResult?.citations).toHaveLength(1);
  expect(six.researchResult?.cameo).toBeNull();
  // The finale keeps Pip's recovery instead of starting over with a blank stall.
  for (const finale of [seven, eight]) {
    expect(finale.dashboard.avatar).toEqual(five.dashboard.avatar);
    expect(finale.dashboard.avatar.stage).toBe('true_centaur');
  }
  // The sweater is chosen on steps 1 and 5, and stays chosen (but paused) on the insomnia beat.
  expect(stages.map((stage) => stage.dashboard.profile.festiveSweater)).toEqual([
    true,
    false,
    false,
    false,
    true,
    true,
    false,
    false,
  ]);
  expect(seven.researchResult?.cameo?.mareLine).toContain('six to eight hay bales');
  expect(seven.researchResult?.cameo?.stablekeeperOverrule).toBeTruthy();
  expect(seven.researchResult?.citations).toHaveLength(1);
  expect(eight.bedtimeResult?.body).toBeTruthy();
  expect(eight.beat.triggerLullabyOffer).toBeTrue();
  expect(eight.coachResult?.turn).toMatchObject({ offerLullaby: true, cameo: null });
  expect(eight.coachResult?.turn.content).toContain('Fine. You leave me no choice.');
  app.close();
  app = setup();
  expect(await api('dashboard')).toMatchObject({ demoActive: true, demoStep: 8 });
  expect(await api('demo/exit', {})).toEqual({ exited: true, dashboard: original });
  expect(app.db.getCachedExa('topic')).toEqual([]);
  const sql = new Database(path);
  try {
    for (const table of [
      'profiles',
      'schedule_overrides',
      'sleep_reports',
      'captured_ideas',
      'agent_memories',
      'coach_turns',
    ]) {
      const field = table === 'profiles' ? 'id' : 'profile_id';
      expect(sql.query(`SELECT * FROM ${table} WHERE ${field} LIKE 'demo:%'`).all()).toEqual([]);
    }
  } finally {
    sql.close();
  }
});

test('invalid steps cannot change profiles and resetting during a demo only wipes simulated data', async () => {
  const original = await seedPrivate();
  for (const step of [0, 9, 1.5, '1', null]) await api('demo/step', { step }, 422);
  expect(await api('dashboard')).toEqual(original);
  const { dashboard } = await step(4);
  const profileId = dashboard.profile.id;
  app.db.upsertScheduleOverride(
    { bedtimeStart: '20:00', bedtimeEnd: '04:00', reason: 'Flight' },
    now(),
    profileId,
  );
  await api('sleep', { durationMinutes: 1, quality: 1, causeCategory: 'other' });
  const reset = await api('privacy/reset', {
    confirm: true,
    profileId,
    profileRevision: dashboard.profileRevision,
  });
  expect(reset).toMatchObject({
    scope: 'demo',
    reset: true,
    dashboard: {
      profile: { id: profileId, onboarded: false, onboardingStatus: 'pending' },
      tonightOverride: null,
      upcomingOverrides: [],
      profileRevision: dashboard.profileRevision + 1,
      demoActive: true,
      recentReports: [],
      ideas: [],
      memories: [],
      coachHistory: [],
    },
  });
  expect(await api('dashboard')).toEqual(reset.dashboard);
  expect(app.db.listScheduleOverrides(profileId)).toEqual([]);
  expect((await api('demo/exit', {})).dashboard).toEqual(original);
});

test('exiting the tour restores pending onboarding and private adjustments even after demo edits', async () => {
  const input = { bedtimeStart: '22:30', bedtimeEnd: '05:00', reason: 'Private flight' };
  app.db.upsertScheduleOverride(input, now());
  const original = await api('dashboard');
  expect(original.profile.onboardingStatus).toBe('pending');
  const { dashboard } = await step(8);
  expect(dashboard.upcomingOverrides).toEqual([]);
  const response = await app.fetch(
    new Request('http://localhost/api/schedule/override', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', cookie, ...binding(dashboard) },
      body: JSON.stringify({ ...input, reason: 'Demo flight' }),
    }),
  );
  expect(response.status).toBe(200);
  expect((await response.json()).override.profileId).toBe(dashboard.profile.id);
  const { profile } = await api('profile/onboarding', { status: 'skipped' });
  expect(profile).toMatchObject({ id: dashboard.profile.id, onboardingStatus: 'skipped' });
  expect((await api('demo/exit', {})).dashboard).toEqual(original);
  expect(app.db.listScheduleOverrides(dashboard.profile.id)).toEqual([]);
});

function binding(dashboard: DemoStepResponse['dashboard']) {
  return {
    'X-RCPP-Profile-Id': dashboard.profile.id,
    'X-RCPP-Profile-Revision': String(dashboard.profileRevision),
  };
}

test('all eight beats, demo dashboards and pre-recorded audio make zero provider or discovery calls', async () => {
  app.close();
  let calls = 0;
  const unexpected = async (): Promise<never> => {
    calls++;
    throw new Error('unexpected connector use');
  };
  app = createApp({
    dbPath: path,
    now,
    openaiClient: { generate: unexpected, status: unexpected },
    speechifyClient: { synthesizeSpeech: unexpected, status: unexpected },
    exaClient: {
      status: unexpected,
      fetchBedtimeContent: unexpected,
      researchSleepObstacle: unexpected,
    },
  });
  for (let i = 1; i <= 8; i++) {
    const { dashboard } = await step(i);
    expect((await api('dashboard')).profile).toEqual(dashboard.profile);
  }
  expect(await api('lullaby', { includeAudio: true })).toMatchObject({
    audioSource: 'demo_audio',
    audioUrl: '/demo-lullaby.mp3',
    durationSeconds: 28,
    rightsNote: 'Pre-recorded Speechify demo narration of original lyrics.',
    fallbackNotice: null,
  });
  expect((await api('lullaby', { includeAudio: false })).audioSource).toBe('text_only');
  const audio = await app.fetch(new Request('http://localhost/demo-lullaby.mp3'));
  expect(audio.headers.get('content-type')).toBe('audio/mpeg');
  expect((await audio.arrayBuffer()).byteLength).toBeGreaterThan(1000);
  expect(calls).toBe(0);
});

test('two demo cookies cannot read or edit each other or local and exit retires only its own profile', async () => {
  const local = await seedPrivate();
  const first = (await step(4)).dashboard;
  const a = cookie;
  await api('memories', { category: 'obstacle', content: 'A only' }, 200, binding(first));
  cookie = '';
  const second = (await step(2)).dashboard;
  const b = cookie;
  expect(b).not.toBe(a);
  expect(second.profile.id).not.toBe(first.profile.id);
  expect((await api('memories')).memories).toEqual([]);
  expect((await api('ideas')).ideas).toEqual([]);
  expect((await api('coach/history')).history).toEqual([]);
  expect(await api('dashboard')).toEqual(second);
  expect(await api('dashboard', undefined, 200, { cookie: '' })).toEqual(local);
  for (const other of [local, first]) {
    await api('ideas', idea, 409, binding(other));
    await api(
      'privacy/reset',
      { confirm: true, profileId: other.profile.id, profileRevision: other.profileRevision },
      409,
    );
    const response = await app.fetch(
      new Request(`http://localhost/api/ideas/${other.ideas[0].id}`, {
        method: 'DELETE',
        headers: { cookie: b, ...binding(second) },
      }),
    );
    expect(await response.json()).toEqual({ deleted: false });
  }
  expect((await api('dashboard', undefined, 200, { cookie: a })).memories[0].content).toBe(
    'A only',
  );
  expect((await api('demo/exit', {})).dashboard).toEqual(local);
  expect(app.db.revision(second.profile.id)).toBe(second.profileRevision + 1);
  expect((await api('dashboard', undefined, 200, { cookie: b })).profile.id).toBe('local');
  cookie = a;
  expect((await api('dashboard')).ideas).toEqual(first.ideas);
  expect((await api('demo/exit', {})).dashboard).toEqual(local);
});

test('stale bindings after replay, exit and cookie reuse never mutate or reset another profile', async () => {
  const local = await seedPrivate();
  const first = (await step(4)).dashboard;
  const originalCookie = cookie;
  const headers = binding(first);
  async function rejectStale() {
    for (const [path, data] of [
      ['sleep', { durationMinutes: 123, quality: 2, causeCategory: 'other' }],
      ['ideas', idea],
      ['privacy/reset', { confirm: true }],
      ['coach/message', { message: 'please save' }],
    ] as const) {
      const result = await api(path, data, 409, headers);
      expect(result.error).toEqual({
        code: 'profile_changed',
        message: 'The active profile changed. Refresh the page to continue.',
      });
    }
  }
  const replay = (await step(4)).dashboard;
  await rejectStale();
  expect(await api('dashboard')).toEqual(replay);
  await api('demo/exit', {});
  await rejectStale();
  expect(await api('dashboard')).toEqual(local);
  cookie = originalCookie;
  const again = (await step(1)).dashboard;
  expect(again.profile.id).toBe(first.profile.id);
  expect(again.profileRevision).toBeGreaterThan(replay.profileRevision);
  await rejectStale();
  expect((await api('demo/exit', {})).dashboard).toEqual(local);
});

test('exiting another tab during a tool loop discards staged captures and Exa cache writes', async () => {
  const original = await seedPrivate();
  app.close();
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<Response>();
  let round = 0;
  app = setup(
    fakeOpenAi('success', async () => {
      if (++round === 1)
        return Response.json({
          output: [
            call('capture_idea', idea),
            call('research_sleep_obstacle', { obstacle: 'insomnia', reason: 'recurrence' }),
          ],
        });
      started.resolve();
      return finish.promise;
    }),
  );
  const demo = (await step(1)).dashboard;
  const pending = api('coach/message', { message: 'Save my sleep game idea.' }, 409, binding(demo));
  await started.promise;
  expect((await api('demo/exit', {})).dashboard).toEqual(original);
  finish.resolve(Response.json(reply('Saved.')));
  expect((await pending).error.code).toBe('profile_changed');
  expect(
    app.db.getCachedExa('sprites_gateway:sleep insomnia guidance', demo.profile.id),
  ).toBeNull();
  expect(await api('dashboard')).toEqual(original);
  expect(app.db.coachHistory(demo.profile.id)).toEqual([]);
});

test('invalid cookies never select a demo or become profile IDs', async () => {
  for (const id of ['local', 'bad', '%15', 'a'.repeat(65), 'demo:bad']) {
    cookie = `rcpp_demo_session=${id}`;
    expect((await api('dashboard')).profile.id).toBe('local');
    expect((await step(1)).dashboard.profile.id).not.toBe(`demo:${id}`);
  }
});
