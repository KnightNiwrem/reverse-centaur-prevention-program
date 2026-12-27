import { afterEach, beforeEach, expect, test } from 'bun:test';
import { selectMareCameo } from '../src/domain/cameos';
import type { CoachMessageResult } from '../src/domain/types';
import { ExaClient } from '../src/integrations/exa';
import { GeminiClient } from '../src/integrations/gemini';
import { createApp } from '../src/server';

const now = () => new Date('2026-12-27T02:14Z');
const offline = async () => Response.json({ connections: [] });
const exaClient = new ExaClient({ env: {}, fetchFn: offline });
function setup(geminiClient = new GeminiClient({ env: {}, fetchFn: offline })) {
  return createApp({ dbPath: ':memory:', exaClient, geminiClient, now });
}
let app: ReturnType<typeof setup>;
beforeEach(() => {
  app = setup();
});
afterEach(() => app.close());

async function api(path: string, body?: object, status = 200) {
  const response = await app.fetch(
    new Request(`http://localhost/api/${path}`, {
      method: body ? 'POST' : 'GET',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  expect(response.status).toBe(status);
  return response.json();
}

function coach(message: string, options: object = {}): Promise<CoachMessageResult> {
  return api('coach/message', { message, ...options });
}

test('agent checkpoint, opt-out, idea closure and cross-route retries never alter scores', async () => {
  const initial = app.db.getSleepHistory();
  const coding = await coach('My coding agent is still working.');
  expect(coding.turn.content).toContain('safe checkpoint');
  expect(coding.capturedIdea?.morningNextStep).toContain('diff');
  expect(
    (await coach("My coding agent is still working but don't save a note")).capturedIdea,
  ).toBeNull();
  app.db.resetAllData();
  const message = "I've just realized I could make an AI-powered game about sleep!";
  const clientRequestId = 'capture';
  const result = await coach(message, { clientRequestId });
  expect(result.capturedIdea).toMatchObject({
    title: 'AI-powered game about sleep',
    status: 'inbox',
    capturedLocalTime: '02:14',
  });
  expect(result.turn.capturedIdeaId).toBe(result.capturedIdea?.id ?? '');
  expect(result.suggestedAction).toBe('park_idea');
  expect(result.turn.content).toContain('No brainstorming');
  expect(result.turn.content).not.toContain('?');
  expect((await coach(message, { clientRequestId })).capturedIdea).toEqual(result.capturedIdea);
  const fallback = await api('ideas', { ...result.capturedIdea, clientRequestId });
  expect(fallback.idea).toEqual(result.capturedIdea);
  expect(app.db.listIdeas()).toHaveLength(1);
  expect(app.db.getSleepHistory()).toEqual(initial);
});

test('racing thoughts get quiet content, then late-night escalation with no disruptive cameo', async () => {
  const result = await coach("Can't switch my brain off", { forceCameo: true });
  expect(result.turn.cameo?.id).toBe('bedtime');
  expect(result.bedtimeContent?.body).toBeTruthy();
  expect(result.suggestedAction).toBe('bedtime_companion');
  const next = await coach('I am here');
  expect(next.turn.offerLullaby).toBeFalse();
  const late = await coach('Still here', { forceCameo: true });
  expect(late.turn).toMatchObject({
    offerLullaby: true,
    cameo: null,
    sourceMode: 'fallback_offline',
  });
  expect(late.suggestedAction).toBe('operation_lullaby');
  expect(late.turn.content).toContain('Authorize Operation Lullaby?');
  for (const { turn } of [result, next, late])
    expect(turn.content.match(/[.!?]/g)?.length).toBeLessThanOrEqual(3);
});

test('distress takes priority over humor, escalation and forced cameos with support on recurrence', async () => {
  for (const message of [
    'A family emergency kept me awake',
    'illness',
    'panic',
    'insomnia',
    "I haven't slept in days",
    'Repeated sleep difficulty',
  ]) {
    const result = await coach(message, { forceCameo: true });
    expect(result.turn).toMatchObject({ tone: 'compassionate', cameo: null, offerLullaby: false });
    expect(result.turn.content).not.toMatch(/hoof|robot|stable|hay|horse|agent/i);
    expect(result.turn.content).toContain('isn’t your fault');
    if (/days|Repeated/.test(message)) {
      expect(result.turn.recommendProfessionalSupport).toBeTrue();
      expect(result.turn.content).not.toContain('doctor');
      expect(result.research?.cameo).toBeNull();
    }
  }
  for (const localDate of ['2026-12-25', '2026-12-26'])
    app.db.upsertSleepReport({
      localDate,
      durationMinutes: 200,
      quality: 1,
      causeCategory: 'illness',
    });
  const history = app.db.getSleepHistory();
  const result = await coach('What now?');
  expect(result.turn).toMatchObject({ tone: 'compassionate', recommendProfessionalSupport: true });
  expect(app.db.getSleepHistory()).toEqual(history);
  expect((await api('coach/history')).history).toEqual(result.history);
  expect(result.history).toHaveLength(12);
  expect(result.history[0].role).toBe('user');
  expect(result.history.at(-1)).toEqual(result.turn);
  expect((await api('dashboard')).coachHistory).toEqual(result.history);
  expect((await api('privacy/reset', { confirm: true })).dashboard.coachHistory).toEqual([]);
});

test('daytime recovery follows edited and deleted memories, mute overrides forced humor', async () => {
  app.db.updateProfile({
    ...app.db.getOrCreateProfile(),
    playfulMode: false,
    nightModeOverride: 'day',
  });
  app.db.upsertSleepReport({
    durationMinutes: 500,
    quality: 5,
    causeCategory: 'rested',
    helpfulNote: 'Dim lights',
  });
  const memory = app.db.createMemory({ category: 'helpful_habit', content: 'Read outside' });
  const recovery = () => coach('I slept well', { forceCameo: true });
  const first = await recovery();
  expect(first.turn).toMatchObject({ tone: 'gentle', cameo: null });
  expect(first.turn.content).toMatch(/avatar is recovering.*Read outside/);
  app.db.updateMemory(memory.id, { content: 'Paper books' });
  expect((await recovery()).turn.content).toContain('Paper books');
  app.db.deleteMemory(memory.id);
  const last = await recovery();
  expect(last.turn.content).toContain('Dim lights');
  expect(last.turn.content).not.toContain('Paper books');
});

test('invalid coach inputs never write a partial exchange', async () => {
  for (const data of [
    { message: '' },
    { mode: 'fast' },
    { forceCameo: 1 },
    { nightMode: 'yes' },
    { clientRequestId: 'x'.repeat(129) },
  ])
    await api('coach/message', { message: 'new idea', ...data }, 422);
  expect(app.db.coachHistory()).toEqual([]);
  expect(app.db.listIdeas()).toEqual([]);
});

test('all four fictional cameos pair an overrule with hard suppression even when forced', () => {
  const context = {
    playfulMode: true,
    distressed: false,
    postClosureOrLullaby: false,
    forceCameo: true,
    sequence: 0,
  };
  const ids = new Set<string>();
  for (const trigger of ['regression', 'research', 'bedtime'] as const) {
    for (const sequence of [0, 4]) {
      const request = { ...context, trigger, sequence };
      const cameo = selectMareCameo(request);
      expect(cameo?.stablekeeperOverrule).toBeTruthy();
      if (cameo) ids.add(cameo.id);
      for (const override of [
        { distressed: true },
        { playfulMode: false },
        { postClosureOrLullaby: true },
      ])
        expect(selectMareCameo({ ...request, ...override })).toBeNull();
    }
  }
  expect(ids).toEqual(new Set(['alignment', 'research', 'bedtime', 'scaling']));
});

function candidate(text: string) {
  return Response.json({ candidates: [{ content: { parts: [{ text }] } }] });
}

for (const origin of ['http://sprite.internal', 'https://api.sprites.dev']) {
  test(`Gemini discovery on ${origin} minimizes context and keeps credentials and actions local`, async () => {
    const posts: string[] = [];
    const calls: string[] = [];
    const gemini = new GeminiClient({
      env: { GEMINI_API_KEY: 'key-only' },
      fetchFn: async (url, init) => {
        calls.push(url);
        expect(new Headers(init.headers).has('x-goog-api-key')).toBeFalse();
        if (url.endsWith('/list'))
          return Response.json({
            connections: url.startsWith(origin) ? [{ provider: 'gemini', id: 'grant' }] : [],
            restricted: [{ provider: 'gemini', id: 'other' }],
          });
        posts.push(String(init.body));
        return candidate(JSON.stringify({ acknowledgment: 'That sounds like a long night.' }));
      },
    });
    app.close();
    app = setup(gemini);
    const profile = app.db.updateProfile({
      ...app.db.getOrCreateProfile(),
      displayName: 'Nadia',
      routineNotes: 'Never shared',
    });
    app.db.upsertSleepReport({
      durationMinutes: 450,
      quality: 4,
      causeCategory: 'rested',
      interruptionNote: 'Sensitive notes',
    });
    app.db.createMemory({ category: 'preference', content: 'Nadia likes tea 555-555-5555' });
    app.db.createIdea({
      title: 'Project Nimbus',
      essence: 'Secret',
      morningNextStep: 'Check email',
    });
    const result = await coach('Nadia had a startup idea for otters! email@example.com');
    expect(result.turn.sourceMode).toBe('sprites_gateway');
    expect(result.turn.content).toStartWith('That sounds like a long night.');
    expect(result.capturedIdea?.id).toBeTruthy();
    expect(calls.at(-1)).toBe(
      `${origin}/v1/gateway/gemini/grant/v1beta/models/gemini-2.5-flash:generateContent`,
    );
    expect(posts).toHaveLength(1);
    expect(posts[0]).not.toMatch(
      /Nadia|Never shared|Sensitive notes|555|email@example|Nimbus|Secret|key-only|profileId|createdAt/,
    );
    const context = JSON.parse(JSON.parse(posts[0]).contents[0].parts[0].text);
    expect(context).toMatchObject({
      bedtimeStart: profile.bedtimeStart,
      openIdeas: 1,
      recentNights: 1,
    });
    expect(context.memories[0].content).toContain('tea');
    const dashboard = await api('dashboard');
    expect(dashboard.privacy.outboundLlmPolicy).toContain('Gemini');
    expect(dashboard.connectors.tts.configured).toBeTrue();
    expect(JSON.stringify(dashboard.connectors)).not.toMatch(/grant|key-only/);
  });
}

test('direct Gemini sends key only on generation, honors model override and handles all scenarios', async () => {
  const requests: { url: string; key: string | null }[] = [];
  const gemini = new GeminiClient({
    env: { GEMINI_API_KEY: 'test-only', GEMINI_CHAT_MODEL: 'other-model' },
    fetchFn: async (url, init) => {
      requests.push({ url, key: new Headers(init.headers).get('x-goog-api-key') });
      return url.endsWith('list') ? offline() : candidate('{"acknowledgment":"I hear you."}');
    },
  });
  app.close();
  app = setup(gemini);
  for (const [message, action] of [
    ['My coding agent is still working', 'park_idea'],
    ['A startup idea', 'park_idea'],
    ['racing mind', 'bedtime_companion'],
    ['family emergency', 'goodnight'],
    ["haven't slept in days", 'goodnight'],
    ['I slept well', 'goodnight'],
  ] as const) {
    app.db.resetAllData();
    const result = await coach(message);
    expect(result.turn.sourceMode).toBe('direct_api');
    expect(result.suggestedAction).toBe(action);
  }
  expect(requests.slice(0, 2).map((item) => item.key)).toEqual([null, null]);
  for (const request of requests.slice(2))
    expect(request).toEqual({
      key: 'test-only',
      url: 'https://generativelanguage.googleapis.com/v1beta/models/other-model:generateContent',
    });
});

test('invalid JSON, actions, long or unsafe responses, timeout and provider loss preserve local help', async () => {
  for (const text of [
    'broken',
    '{}',
    '{"acknowledgment":"Hi.","save":true}',
    '{"acknowledgment":"Take medication."}',
    '{"acknowledgment":"Hello. More!"}',
    'timeout',
    '429',
  ]) {
    app.close();
    app = setup(
      new GeminiClient({
        env: { GEMINI_GATEWAY_BASE_URL: 'https://example.org/gateway' },
        timeoutMs: 10,
        fetchFn: async (_, init) => {
          if (text === 'timeout')
            return new Promise<Response>((_, reject) =>
              init.signal?.addEventListener('abort', () => reject(new Error('timeout'))),
            );
          if (text === '429') return new Response(null, { status: 429 });
          return candidate(text);
        },
      }),
    );
    const result = await coach("I haven't slept in days");
    expect(result.turn.sourceMode).toBe('fallback_offline');
    expect(result.turn.recommendProfessionalSupport).toBeTrue();
    expect(result.fallbackNotice).toBeTruthy();
    expect(app.db.listIdeas()).toEqual([]);
  }
});

test('mute and distress reject generated jokes even with a valid response shape', async () => {
  app.close();
  app = setup(
    new GeminiClient({
      env: { GEMINI_GATEWAY_BASE_URL: 'https://example.org/gateway' },
      fetchFn: async () => candidate('{"acknowledgment":"The horse laughs."}'),
    }),
  );
  const distress = await coach('A family emergency kept me awake');
  expect(distress.turn.content).not.toContain('horse');
  expect(distress.turn.tone).toBe('compassionate');
  app.db.updateProfile({ ...app.db.getOrCreateProfile(), playfulMode: false });
  const muted = await coach('Racing thoughts', { forceCameo: true });
  expect(muted.turn.content).not.toContain('horse');
  expect(muted.turn).toMatchObject({ tone: 'gentle', cameo: null, sourceMode: 'fallback_offline' });
});

test('offline discovery ignores ungranted or foreign Gemini gateways and reports local privacy', async () => {
  app.close();
  app = setup(
    new GeminiClient({
      env: {},
      fetchFn: async () =>
        Response.json({
          connections: [{ provider: 'gemini', gateway_base_url: 'https://untrusted.example.org' }],
          restricted: [{ provider: 'gemini', id: 'secret' }],
        }),
    }),
  );
  const dashboard = await api('dashboard');
  expect(dashboard.connectors.llm.configured).toBeFalse();
  expect(dashboard.connectors.tts.configured).toBeFalse();
  expect(dashboard.privacy.outboundLlmPolicy).toContain('local');
});
