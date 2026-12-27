import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DemoStepResponse } from '../src/domain/types';
import { ExaClient } from '../src/integrations/exa';
import { GeminiClient } from '../src/integrations/gemini';
import { createApp } from '../src/server';

const exaClient = new ExaClient({
  env: { EXA_GATEWAY_BASE_URL: 'https://example.org/gateway' },
  maxPerMinute: 100,
  fetchFn: async () =>
    Response.json({
      results: [{ url: 'https://www.nih.gov/rest', title: 'Rest', text: 'Quiet evenings.' }],
    }),
});
const offline = new GeminiClient({ env: {}, fetchFn: async () => Response.json([]) });
const now = () => new Date('2026-12-27T14:00Z');
let directory: string;
let path: string;
let app: ReturnType<typeof createApp>;
function setup(geminiClient = offline) {
  return createApp({ dbPath: path, now, geminiClient, exaClient });
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'rcpp-demo-'));
  path = join(directory, 'data.sqlite');
  app = setup();
});
afterEach(() => {
  app.close();
  rmSync(directory, { recursive: true, force: true });
});

async function api(endpoint: string, input?: object, status = 200) {
  const response = await app.fetch(
    new Request(`http://localhost/api/${endpoint}`, {
      method: input ? 'POST' : 'GET',
      body: JSON.stringify(input),
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  expect(response.status).toBe(status);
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
    expect(beat.dashboard).toMatchObject({
      demoActive: true,
      demoStep: number,
      profile: { id: 'demo', onboarded: true },
    });
    expect(beat.beat).toMatchObject({
      step: number,
      totalSteps: 8,
      showComparison: [2, 5].includes(number),
    });
    expect(JSON.stringify(beat)).not.toContain('Private');
    for (const row of [...beat.dashboard.recentReports, ...beat.dashboard.ideas])
      expect(row).toMatchObject({ profileId: 'demo', isSimulated: true });
    for (const turn of beat.dashboard.coachHistory) expect(turn.profileId).toBe('demo');
    expect(app.db.getCachedExa('topic')).toBeNull();
    expect(app.db.deleteIdea(original.ideas[0].id)).toBeFalse();
    expect(app.db.deleteMemory(original.memories[0].id)).toBeFalse();
    app.db.createMemory({ category: 'preference', content: 'Only demo' });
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
  expect(seven.dashboard.recentReports).toEqual([]);
  expect(seven.researchResult?.cameo?.mareLine).toContain('six to eight hay bales');
  expect(seven.researchResult?.cameo?.stablekeeperOverrule).toBeTruthy();
  expect(seven.researchResult?.citations).toHaveLength(1);
  expect(eight.bedtimeResult?.body).toBeTruthy();
  expect(eight.beat.triggerLullabyOffer).toBeTrue();
  expect(eight.coachResult?.turn).toMatchObject({ offerLullaby: true, cameo: null });
  expect(eight.coachResult?.turn.content).toContain('Authorize Operation Lullaby?');
  app.close();
  app = setup();
  expect(await api('dashboard')).toMatchObject({ demoActive: true, demoStep: 8 });
  expect(await api('demo/exit', {})).toEqual({ exited: true, dashboard: original });
  expect(app.db.getCachedExa('topic')).toEqual([]);
  const sql = new Database(path);
  try {
    for (const table of [
      'profiles',
      'sleep_reports',
      'captured_ideas',
      'agent_memories',
      'coach_turns',
    ]) {
      const field = table === 'profiles' ? 'id' : 'profile_id';
      expect(sql.query(`SELECT * FROM ${table} WHERE ${field}='demo'`).all()).toEqual([]);
    }
  } finally {
    sql.close();
  }
});

test('invalid steps cannot change profiles and resetting during a demo only wipes simulated data', async () => {
  const original = await seedPrivate();
  for (const step of [0, 9, 1.5, '1', null]) await api('demo/step', { step }, 422);
  expect(await api('dashboard')).toEqual(original);
  await step(4);
  await api('coach/message', { message: 'another startup' });
  await api('sleep', { durationMinutes: 0, quality: 1, causeCategory: 'other' });
  const reset = await api('privacy/reset', { confirm: true });
  expect(reset.dashboard).toEqual(original);
  expect((await api('demo/exit', {})).dashboard).toEqual(original);
});

test('late Gemini response after exit cannot persist a demo turn or idea on local', async () => {
  const original = await seedPrivate();
  app.close();
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<Response>();
  app = setup(
    new GeminiClient({
      env: { GEMINI_GATEWAY_BASE_URL: 'https://example.org/gemini' },
      fetchFn: async () => {
        started.resolve();
        return finish.promise;
      },
    }),
  );
  await step(1);
  const pending = api('coach/message', { message: 'A startup idea' }, 409);
  await started.promise;
  await api('demo/exit', {});
  finish.resolve(Response.json({}));
  expect((await pending).error.code).toBe('profile_changed');
  expect(app.db.coachHistory()).toEqual(original.coachHistory);
  expect(app.db.listIdeas()).toEqual(original.ideas);
});
