import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { call, fakeClients, reply, scriptedOpenAi } from './support/fake-clients';
import { createApp } from '../src/server';

const now = () => new Date('2026-12-20T06:14:00Z');
const profile = {
  displayName: 'Ada',
  timezone: 'America/Los_Angeles',
  goalMinutes: 480,
  bedtimeStart: '22:00',
  bedtimeEnd: '07:00',
  routineNotes: 'Read',
  commonTriggers: ['coding'],
  playfulMode: true,
  festiveSweater: true,
  nightModeOverride: 'auto',
};
const excellent = { durationMinutes: 480, quality: 5, causeCategory: 'rested' };
const coding = { durationMinutes: 240, quality: 1, causeCategory: 'ai_rabbit_hole' };
const idea = { title: 'Starter CI', essence: 'Observe bubbles', morningNextStep: 'Take a photo' };
const memory = { category: 'helpful_habit', content: 'Read on paper' };
let app: ReturnType<typeof createApp>;
beforeEach(() => {
  app = createApp({ dbPath: ':memory:', now, ...fakeClients() });
});
afterEach(() => app.close());

async function api(method: string, path: string, data?: unknown, status = 200) {
  const result = await app.fetch(
    new Request(`http://localhost/api/${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  );
  expect(result.status).toBe(status);
  expect(result.headers.get('content-type')).toContain('application/json');
  const body = await result.json();
  if (status >= 400) {
    expect(typeof body.error?.code).toBe('string');
    expect(typeof body.error?.message).toBe('string');
  }
  return body;
}

test('health, dashboard, connector and static entry points', async () => {
  const health = await api('GET', 'health');
  expect(health.status).toBe('ok');
  expect(health.now).toBe(now().toISOString());
  expect(health.connectors).toEqual(await api('GET', 'integrations/status'));
  expect(JSON.stringify(health)).not.toContain('private-id');
  expect(await api('GET', 'dashboard')).toMatchObject({
    profile: { onboarded: false },
    avatar: { score: 50 },
    todayLocalDate: '2026-12-20',
    recentReports: [],
    latestFeedback: null,
    demoActive: false,
    privacy: { canResetAllData: true },
  });
  for (const [path, type] of [
    ['/', 'text/html'],
    ['/styles.css', 'text/css'],
    ['/assets/app.js', 'javascript'],
  ]) {
    const response = await app.fetch(new Request(`http://localhost${path}`));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain(type);
  }
  await api('GET', 'unknown', undefined, 404);
});

test('coach returns a reviewable edit using the profile date and only a sleep submission changes the score', async () => {
  const checkIn = {
    localDate: '2026-12-19',
    durationMinutes: '480',
    quality: '5',
    causeCategory: 'rested',
    note: '',
  };
  const { openaiClient, requests } = scriptedOpenAi(
    { output: [call('present_sleep_checkin', { ...checkIn, localDate: '2026-12-20' }, 'utc')] },
    { output: [call('present_sleep_checkin', checkIn, 'local')] },
    reply('Review your changes.'),
    reply('You’re welcome.'),
  );
  app.close();
  app = createApp({ dbPath: ':memory:', now, ...fakeClients(), openaiClient });
  await api('PUT', 'profile', profile);
  await api('POST', 'sleep', coding);
  const before = await api('GET', 'sleep');
  const result = await api('POST', 'coach/message', {
    message: 'Edit today’s log to 8 hours, 5/5 and rested.',
  });
  expect(JSON.parse(JSON.parse(requests[1]).input.at(-1).output).error).toContain('localDate');
  expect(result.uiAction).toEqual({
    kind: 'sleep_checkin',
    prefill: { ...excellent, localDate: checkIn.localDate },
  });
  expect(result.profileId).toBe(before.profileId);
  expect(result.profileRevision).toBe(before.profileRevision);
  expect(await api('GET', 'sleep')).toEqual(before);
  const saved = await api('POST', 'sleep', result.uiAction.prefill);
  expect(saved.report.id).toBe(before.reports[0].id);
  expect(saved.avatar.score).toBe(70);
  expect((await api('POST', 'coach/message', { message: 'Thanks.' })).uiAction).toBeNull();
});

test('onboarding defaults check-ins to local wake date, handles concurrent retries, edits, deletion', async () => {
  const saved = await api('PUT', 'profile', profile);
  expect(saved.profile).toMatchObject({ ...profile, onboarded: true });
  expect(saved.todayLocalDate).toBe('2026-12-19');
  expect((await api('GET', 'dashboard')).isBedtimeWindow).toBeTrue();
  await api('POST', 'sleep', { ...coding, localDate: '2026-12-20' }, 422);
  const submissions = await Promise.all(
    Array.from({ length: 8 }, () => api('POST', 'sleep', coding)),
  );
  expect(submissions.filter((item) => !item.unchanged)).toHaveLength(1);
  const initial = submissions[0];
  expect(initial.report.localDate).toBe(saved.todayLocalDate);
  expect(initial.feedback).toMatchObject({
    tone: 'playful',
    stageChanged: true,
    recommendProfessionalSupport: false,
  });
  expect(initial.feedback.factualSummary).toContain('4h 0m vs 8h 0m');
  expect(initial.feedback.factualSummary).toContain('-20.00');
  expect(initial.avatar.score).toBe(30);
  expect((await api('GET', 'sleep')).reports).toHaveLength(1);
  const correction = await api('POST', 'sleep', excellent);
  expect(correction.report.id).toBe(initial.report.id);
  expect(correction.avatar.score).toBe(70);
  expect((await api('GET', 'dashboard')).latestFeedback).toEqual(correction.feedback);
  const removed = await api('DELETE', 'sleep/2026-12-19');
  expect(removed).toMatchObject({ deleted: true, avatar: { score: 50 }, reports: [] });
});

test('involuntary check-ins keep the same score, suppress jokes and surface support on recurrence', async () => {
  for (const causeCategory of ['illness', 'emergency', 'insomnia']) {
    const first = await api('POST', 'sleep', { ...coding, causeCategory, localDate: '2026-12-17' });
    expect(first.avatar.score).toBe(30);
    expect(first.feedback).toMatchObject({
      tone: 'compassionate',
      recommendProfessionalSupport: false,
      clarificationPrompt: null,
    });
    expect(first.feedback.stablekeeperMessage).not.toMatch(/stable|horse|machine|agent|hay/i);
  }
  const result = await api('POST', 'sleep', { ...coding, causeCategory: 'insomnia' });
  expect(result.feedback.recommendProfessionalSupport).toBeTrue();
  expect(result.feedback.tonightNextStep).not.toMatch(/doctor|sleep specialist/i);
  expect(
    (await api('POST', 'research', { obstacle: 'coding', distressMode: false })).cameo,
  ).toBeNull();
  await api('PUT', 'profile', { ...profile, playfulMode: false });
  const other = await api('POST', 'sleep', { ...coding, causeCategory: 'other' });
  expect(other.feedback.tone).toBe('gentle');
  expect(other.feedback.clarificationPrompt).toBeTruthy();
  const noted = await api('POST', 'sleep', {
    ...coding,
    causeCategory: 'other',
    helpfulNote: 'Reading',
  });
  expect(noted.feedback.clarificationPrompt).toBeNull();
});

test('recurring insomnia with low quality gets support even after a good first report', async () => {
  await api('POST', 'sleep', { ...excellent, localDate: '2026-12-18', causeCategory: 'insomnia' });
  const result = await api('POST', 'sleep', {
    ...excellent,
    quality: 2,
    causeCategory: 'insomnia',
  });
  expect(result.avatar.recentPoorInvoluntaryCount).toBe(1);
  expect(result.feedback.recommendProfessionalSupport).toBeTrue();
  expect((await api('GET', 'dashboard')).latestFeedback).toEqual(result.feedback);
});

test('dashboard caps recent history and displays actual movement within a stage', async () => {
  for (let day = 1; day <= 15; day++) {
    await api('POST', 'sleep', {
      ...excellent,
      localDate: `2026-12-${String(day).padStart(2, '0')}`,
    });
  }
  const result = await api('GET', 'dashboard');
  expect(result.recentReports).toHaveLength(14);
  expect(result.recentReports[0].localDate).toBe('2026-12-15');
  expect(result.recentReports.at(-1).localDate).toBe('2026-12-02');
  expect(result.avatar.totalReports).toBe(15);
  expect(result.latestFeedback.factualSummary).toContain('0.00');
  expect(result.latestFeedback.stageChanged).toBeFalse();
});

test('night capture closes the loop and ideas and memories are editable and deletable', async () => {
  const saved = await api('POST', 'ideas', idea);
  expect(saved.idea).toMatchObject({ ...idea, capturedLocalTime: '06:14', status: 'inbox' });
  expect(saved.closureMessage).toContain('Goodnight');
  expect(saved.closureMessage).not.toContain('?');
  const updated = await api('PATCH', `ideas/${saved.idea.id}`, { title: 'New', status: 'done' });
  expect(updated.idea).toMatchObject({ title: 'New', status: 'done' });
  expect((await api('GET', 'ideas')).ideas).toEqual([updated.idea]);
  expect((await api('DELETE', `ideas/${saved.idea.id}`)).deleted).toBeTrue();
  expect((await api('GET', 'ideas')).ideas).toEqual([]);
  const recorded = (await api('POST', 'memories', memory)).memory;
  const change = await api('PATCH', `memories/${recorded.id}`, {
    category: 'preference',
    content: 'Book',
  });
  expect(change.memory).toMatchObject({ category: 'preference', content: 'Book' });
  expect((await api('GET', 'memories')).memories).toEqual([change.memory]);
  expect((await api('DELETE', `memories/${recorded.id}`)).deleted).toBeTrue();
  expect((await api('GET', 'memories')).memories).toEqual([]);
});

test('research and bedtime endpoints pass safe contexts and preserve source labels', async () => {
  await api('PUT', 'profile', { ...profile, nightModeOverride: 'day' });
  const result = await api('POST', 'research', { obstacle: 'coding' });
  expect(result.sourceMode).toBe('sprites_gateway');
  expect(result.citations).toHaveLength(1);
  expect(result.cameo).toBeTruthy();
  const calm = await api('POST', 'bedtime-content', { interest: 'birds', kind: 'fact' });
  expect(calm).toMatchObject({
    kind: 'fact',
    citation: { domain: 'www.cdc.gov' },
    sourceMode: 'sprites_gateway',
  });
  const offline = createApp({
    dbPath: ':memory:',
    now,
    ...fakeClients('unconfigured'),
  });
  try {
    const status = await offline.fetch(new Request('http://localhost/api/integrations/status'));
    expect((await status.json()).exa.mode).toBe('fallback_offline');
  } finally {
    offline.close();
  }
});

test('bad JSON, missing fields and invalid values give structured errors without partial writes', async () => {
  const malformed = await app.fetch(
    new Request('http://localhost/api/sleep', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    }),
  );
  expect(malformed.status).toBe(400);
  expect((await malformed.json()).error.code).toBe('bad_request');
  await api('POST', 'sleep', [], 400);
  await api('PUT', 'profile', { ...profile, timezone: 'invalid' }, 422);
  await api('POST', 'sleep', { durationMinutes: 0 }, 422);
  await api('POST', 'sleep', { ...coding, localDate: '2026-04-31' }, 422);
  await api('POST', 'ideas', { ...idea, capturedLocalTime: '25:00' }, 422);
  await api('POST', 'memories', { ...memory, category: 'unknown' }, 422);
  await api('PATCH', 'ideas/no-such-id', { status: 'reviewed' }, 404);
  await api('POST', 'research', { obstacle: 'coding', distressMode: 0 }, 422);
  await api('POST', 'bedtime-content', { kind: 'movie' }, 422);
  expect((await api('GET', 'dashboard')).profile.onboarded).toBeFalse();
});

test('privacy reset requires explicit confirmation and returns a fresh dashboard', async () => {
  await api('PUT', 'profile', profile);
  await api('POST', 'sleep', { ...coding, durationMinutes: 0 });
  await api('POST', 'ideas', idea);
  await api('POST', 'memories', memory);
  await api('POST', 'privacy/reset', { confirm: 'true' }, 422);
  expect((await api('GET', 'dashboard')).avatar.totalReports).toBe(1);
  await api('POST', 'privacy/reset', { confirm: true }, 422);
  await api('POST', 'privacy/reset', { confirm: true, profileId: 'local' }, 422);
  await api(
    'POST',
    'privacy/reset',
    { confirm: true, profileId: 'demo:other', profileRevision: 0 },
    409,
  );
  const result = await api('POST', 'privacy/reset', {
    confirm: true,
    profileId: 'local',
    profileRevision: 0,
  });
  expect(result.scope).toBe('local');
  expect(result.dashboard.profileRevision).toBe(1);
  expect(result.reset).toBeTrue();
  expect(result.dashboard).toMatchObject({
    profile: { onboarded: false, displayName: '' },
    recentReports: [],
    ideas: [],
    memories: [],
    avatar: { score: 50 },
    latestFeedback: null,
  });
  expect(await api('GET', 'dashboard')).toEqual(result.dashboard);
});

test('HEAD matches each GET status and headers including MP3, missing audio and missing routes', async () => {
  const { audioUrl } = await api('POST', 'lullaby', { includeAudio: true });
  for (const path of [
    '/',
    '/styles.css',
    '/assets/app.js',
    '/api/health',
    '/api/integrations/status',
    '/api/dashboard',
    '/api/sleep',
    '/api/ideas',
    '/api/memories',
    '/api/coach/history',
    audioUrl,
    '/demo-lullaby.mp3',
    '/art/true-centaur.webp',
    '/art/missing.webp',
    '/api/audio/missing',
    '/missing',
  ]) {
    const url = `http://localhost${path}`;
    const get = await app.fetch(new Request(url));
    const head = await app.fetch(new Request(url, { method: 'HEAD' }));
    expect(head.status).toBe(get.status);
    expect([...head.headers]).toEqual([...get.headers]);
    expect(await head.text()).toBe('');
  }
});

test('backfilled feedback uses only earlier nights and latest feedback follows edits and deletion', async () => {
  const insomnia = { ...coding, causeCategory: 'insomnia' };
  const first = await api('POST', 'sleep', insomnia);
  expect(first.editedEarlierNight).toBeFalse();
  expect(first.latestFeedback).toEqual(first.feedback);
  const localDate = '2026-12-17';
  const earlier = await api('POST', 'sleep', { ...insomnia, localDate });
  expect(earlier.editedEarlierNight).toBeTrue();
  expect(earlier.feedback.recommendProfessionalSupport).toBeFalse();
  expect(earlier.latestFeedback.recommendProfessionalSupport).toBeTrue();
  expect(earlier.latestFeedback).toEqual((await api('GET', 'dashboard')).latestFeedback);
  const corrected = await api('POST', 'sleep', { ...excellent, localDate });
  expect(corrected.feedback.factualSummary).toContain('70.00');
  expect(corrected.latestFeedback.factualSummary).toContain('46.00');
  expect(corrected.latestFeedback.recommendProfessionalSupport).toBeFalse();
  await api('DELETE', `sleep/${localDate}`);
  expect((await api('GET', 'dashboard')).latestFeedback).toEqual(first.feedback);
});

test('one intended idea survives lost response, parallel retries and edits', async () => {
  const capture = { ...idea, clientRequestId: 'retry-1' };
  await api('POST', 'ideas', capture);
  const retries = await Promise.all(Array.from({ length: 5 }, () => api('POST', 'ideas', capture)));
  const saved = retries[0].idea;
  expect(retries.every((row) => row.idea.id === saved.id)).toBeTrue();
  await api('PATCH', `ideas/${saved.id}`, { status: 'done' });
  expect((await api('POST', 'ideas', capture)).idea.status).toBe('done');
  expect((await api('GET', 'ideas')).ideas).toHaveLength(1);
  await api('POST', 'ideas', { ...capture, clientRequestId: 'retry-2' });
  expect((await api('GET', 'ideas')).ideas).toHaveLength(2);
  for (const clientRequestId of ['', 'x'.repeat(129), null, 1])
    await api('POST', 'ideas', { ...idea, clientRequestId }, 422);
});

test('the lead hour closes both coach and inbox, allows pre-closure research, and respects day override', async () => {
  const lead = { ...profile, bedtimeStart: '23:00' };
  await api('PUT', 'profile', lead);
  expect(await api('GET', 'dashboard')).toMatchObject({
    isWindDownWindow: true,
    isBedtimeWindow: false,
  });
  const research = { obstacle: 'coding', forceCameo: true };
  expect((await api('POST', 'research', research)).cameo.id).toBe('research');
  expect((await api('POST', 'coach/message', { message: 'Hi' })).suggestedAction).toBe('goodnight');
  expect((await api('POST', 'ideas', idea)).closureMessage).toContain('Goodnight');
  expect((await api('POST', 'research', research)).cameo).toBeNull();
  await api('PUT', 'profile', { ...lead, nightModeOverride: 'day' });
  expect((await api('POST', 'ideas', idea)).closureMessage).not.toContain('Goodnight');
  expect((await api('POST', 'coach/message', { message: 'Hi' })).suggestedAction).toBe('none');
});

test('playful check-in speaks to the actual stage and direction', async () => {
  async function line(day: number, good: boolean) {
    const result = await api('POST', 'sleep', {
      ...(good ? excellent : coding),
      localDate: `2026-12-${String(day).padStart(2, '0')}`,
    });
    return result.feedback.stablekeeperMessage;
  }
  expect(await line(1, false)).toContain('eighth agent');
  expect(await line(2, false)).toContain('Full horse head');
  expect(await line(3, false)).toContain('Your agents can survive');
  expect(await line(4, true)).toContain('Less horse. More you.');
  expect(await line(5, true)).toContain('Human again');
  expect(await line(6, true)).toContain('one in charge');
  expect(await line(7, true)).toContain('True Centaur unlocked');
});

test('non-AI playful regression does not blame agents and gentle good nights acknowledge rest', async () => {
  const racing = await api('POST', 'sleep', {
    ...coding,
    causeCategory: 'racing_mind',
    localDate: '2026-12-10',
  });
  expect(racing.feedback.stablekeeperMessage).toContain('horse ears');
  expect(racing.feedback.stablekeeperMessage).not.toMatch(/agent|prompt/i);

  await api('PUT', 'profile', { ...profile, playfulMode: false });
  const good = await api('POST', 'sleep', { ...excellent, localDate: '2026-12-11' });
  expect(good.feedback.tone).toBe('gentle');
  expect(good.feedback.stablekeeperMessage).toContain('better night');
  expect(good.feedback.tonightNextStep).toContain('that night');
});

test('every write rejects stale or incomplete headers before doing work and reset checks both binding sources', async () => {
  const headers = { 'X-RCPP-Profile-Id': 'local', 'X-RCPP-Profile-Revision': '0' };
  function send(method: string, path: string, body: unknown, extra: Record<string, string>) {
    return app.fetch(
      new Request(`http://localhost/api/${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...extra },
        body: JSON.stringify(body),
      }),
    );
  }
  const reset = (body: object, extra: Record<string, string>) =>
    send('POST', 'privacy/reset', { confirm: true, ...body }, extra);
  expect((await reset({ profileId: 'local', profileRevision: 4 }, headers)).status).toBe(409);
  expect((await reset({}, { 'X-RCPP-Profile-Id': 'local' })).status).toBe(422);
  expect((await reset({}, headers)).status).toBe(200);
  await api('PUT', 'profile', profile);
  await api('POST', 'sleep', excellent);
  const { idea: saved } = await api('POST', 'ideas', idea);
  const { memory: note } = await api('POST', 'memories', memory);
  const snapshot = await api('GET', 'dashboard');
  expect(snapshot.profileRevision).toBe(1);
  for (const [method, path, body] of [
    ['PUT', 'profile', profile],
    ['POST', 'profile/onboarding', { status: 'skipped' }],
    ['PUT', 'schedule/override', { bedtimeStart: '21:00', bedtimeEnd: '04:00', reason: 'Flight' }],
    ['DELETE', 'schedule/override/2026-12-19', undefined],
    ['POST', 'sleep', coding],
    ['DELETE', 'sleep/2026-12-19', undefined],
    ['POST', 'ideas', idea],
    ['PATCH', `ideas/${saved.id}`, { title: 'Other' }],
    ['DELETE', `ideas/${saved.id}`, undefined],
    ['POST', 'memories', memory],
    ['PATCH', `memories/${note.id}`, { content: 'Other' }],
    ['DELETE', `memories/${note.id}`, undefined],
    ['POST', 'coach/message', { message: 'hello' }],
    ['POST', 'lullaby', {}],
    ['POST', 'research', { obstacle: 'coding' }],
    ['POST', 'bedtime-content', {}],
    ['POST', 'privacy/reset', { confirm: true }],
  ] as const) {
    const response = await send(method, path, body, headers);
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('profile_changed');
  }
  expect((await send('POST', 'ideas', idea, { 'X-RCPP-Profile-Revision': '1' })).status).toBe(409);
  expect(await api('GET', 'dashboard')).toEqual(snapshot);
});

test('sleep history endpoint binds profileId and profileRevision across switches and resets', async () => {
  await api('PUT', 'profile', profile);
  await api('POST', 'sleep', { ...excellent, helpfulNote: 'Private local note' });
  const localDash = await api('GET', 'dashboard');
  const localSleep = await api('GET', 'sleep');
  expect(localSleep).toMatchObject({
    profileId: localDash.profile.id,
    profileRevision: localDash.profileRevision,
  });
  expect(localSleep.reports[0].helpfulNote).toBe('Private local note');

  const demoStepRes = await app.fetch(
    new Request('http://localhost/api/demo/step', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ step: 1 }),
    }),
  );
  const cookie = demoStepRes.headers.get('set-cookie')?.split(';')[0] ?? '';
  const demoStep = await demoStepRes.json();
  const demoSleep = await (
    await app.fetch(new Request('http://localhost/api/sleep', { headers: { Cookie: cookie } }))
  ).json();
  expect(demoSleep).toMatchObject({
    profileId: demoStep.dashboard.profile.id,
    profileRevision: demoStep.dashboard.profileRevision,
  });
  expect(demoSleep.profileId).not.toBe(localSleep.profileId);

  const resetRes = await api('POST', 'privacy/reset', {
    confirm: true,
    profileId: 'local',
    profileRevision: localDash.profileRevision,
  });
  const afterResetSleep = await api('GET', 'sleep');
  expect(afterResetSleep).toMatchObject({
    profileId: 'local',
    profileRevision: resetRes.dashboard.profileRevision,
    reports: [],
  });
  expect(afterResetSleep.profileRevision).toBeGreaterThan(localSleep.profileRevision);
});

test('unavailable or failed providers leave manual check-ins, progression and personal controls usable', async () => {
  for (const mode of ['unconfigured', 'failure'] as const) {
    app.close();
    app = createApp({ dbPath: ':memory:', now, ...fakeClients(mode) });
    const status = mode === 'unconfigured' ? 503 : 502;
    const error = (
      await api('POST', 'coach/message', { message: 'Please help me wind down.' }, status)
    ).error;
    expect(error.code).toBe(status === 503 ? 'coach_unavailable' : 'coach_provider_error');
    await api('POST', 'lullaby', { includeAudio: true }, status);
    await api('PUT', 'profile', profile);
    expect((await api('POST', 'sleep', excellent)).avatar.score).toBe(70);
    await api('POST', 'ideas', idea);
    await api('POST', 'memories', memory);
    const dashboard = await api('GET', 'dashboard');
    expect(dashboard.coachHistory).toEqual([]);
    expect(dashboard.ideas).toHaveLength(1);
    expect(dashboard.memories).toHaveLength(1);
    const connectors = (await api('GET', 'health')).connectors;
    expect(connectors).toEqual(await api('GET', 'integrations/status'));
    expect(connectors.llm).toMatchObject({
      configured: mode !== 'unconfigured',
      model: 'gpt-6.1-terra',
      reasoningEffort: 'low',
    });
    expect(connectors.tts.configured).toBe(mode !== 'unconfigured');
  }
});

test('onboarding is independent of reminder opt-in and rejects invalid updates atomically', async () => {
  const initial = await api('GET', 'dashboard');
  expect(initial.profile).toMatchObject({
    onboardingStatus: 'pending',
    onboarded: false,
    reminderLeadMinutes: 0,
  });
  for (const status of [undefined, null, 'complete', false, 1]) {
    const result = await api('POST', 'profile/onboarding', { status }, 422);
    expect(result.error.details.status).toBeTruthy();
  }
  for (const reminderLeadMinutes of [null, -1, 15, 30.5, 90, '45', false]) {
    const result = await api('PUT', 'profile', { ...profile, reminderLeadMinutes }, 422);
    expect(result.error.details.reminderLeadMinutes).toBeTruthy();
  }
  expect(await api('GET', 'dashboard')).toEqual(initial);
  const skipped = await api('POST', 'profile/onboarding', { status: 'skipped' });
  expect(skipped).toMatchObject({
    profile: { onboardingStatus: 'skipped', onboarded: false },
    todayLocalDate: '2026-12-20',
  });
  const stale = await app.fetch(
    new Request('http://localhost/api/profile/onboarding', {
      method: 'POST',
      body: JSON.stringify({ status: 'completed' }),
      headers: {
        'Content-Type': 'application/json',
        'X-RCPP-Profile-Id': 'local',
        'X-RCPP-Profile-Revision': String(initial.profileRevision),
      },
    }),
  );
  expect(stale.status).toBe(409);
  expect((await api('GET', 'dashboard')).profile).toEqual(skipped.profile);
  for (const reminderLeadMinutes of [30, 0, 60, 45]) {
    const saved = await api('PUT', 'profile', { ...profile, reminderLeadMinutes });
    expect(saved.profile).toMatchObject({
      onboardingStatus: 'completed',
      onboarded: true,
      reminderLeadMinutes,
    });
  }
  for (const status of ['pending', 'completed', 'skipped']) {
    expect(await api('POST', 'profile/onboarding', { status })).toMatchObject({
      profile: {
        ...profile,
        onboardingStatus: status,
        onboarded: status === 'completed',
        reminderLeadMinutes: 45,
      },
      todayLocalDate: '2026-12-19',
    });
  }
  expect((await api('PUT', 'profile', profile)).profile).toMatchObject({
    onboardingStatus: 'completed',
    onboarded: true,
    reminderLeadMinutes: 45,
  });
});

const event = { bedtimeStart: '01:30', bedtimeEnd: '08:30', reason: 'Wedding', goalMinutes: 420 };
const overridePath = 'schedule/override';

test('schedule saves, edits and deletes immediately update timing without changing regular goals', async () => {
  const regular = (await api('PUT', 'profile', profile)).profile;
  const baseline = {
    tonightOverride: null,
    effectiveBedtimeStart: '22:00',
    effectiveBedtimeEnd: '07:00',
    minutesUntilBedtime: 0,
  };
  expect(await api('GET', 'dashboard')).toMatchObject({ ...baseline, upcomingOverrides: [] });
  const future = await api('PUT', overridePath, { ...event, localDate: '2027-01-02' });
  expect(future).toEqual({
    ...baseline,
    override: future.override,
    upcomingOverrides: [future.override],
  });
  const saved = await api('PUT', overridePath, event);
  expect(saved.override).toMatchObject({ ...event, localDate: '2026-12-19', note: '' });
  const adjusted = {
    tonightOverride: saved.override,
    upcomingOverrides: [saved.override, future.override],
    effectiveBedtimeStart: '01:30',
    effectiveBedtimeEnd: '08:30',
    minutesUntilBedtime: 196,
  };
  expect(saved).toEqual({ override: saved.override, ...adjusted });
  expect(await api('GET', 'dashboard')).toMatchObject({
    ...adjusted,
    isBedtimeWindow: false,
    isWindDownWindow: false,
    profile: regular,
  });
  await api('POST', 'ideas', idea);
  expect(app.db.recentlyClosed()).toBeFalse();
  const edited = await api('PUT', overridePath, {
    ...event,
    bedtimeStart: '23:00',
    goalMinutes: null,
  });
  expect(edited).toMatchObject({
    override: { id: saved.override.id, goalMinutes: null },
    minutesUntilBedtime: 46,
  });
  expect(await api('GET', 'dashboard')).toMatchObject({
    tonightOverride: edited.override,
    isBedtimeWindow: false,
    isWindDownWindow: true,
  });
  expect(await api('DELETE', `${overridePath}/2026-12-19`)).toEqual({
    deleted: true,
    ...baseline,
    upcomingOverrides: [future.override],
  });
  await api('DELETE', `${overridePath}/2026-12-19`, undefined, 404);
  expect(await api('GET', 'dashboard')).toMatchObject({
    ...baseline,
    isBedtimeWindow: true,
    isWindDownWindow: true,
    profile: regular,
  });
});

test('invalid schedule requests return field errors without replacing the saved adjustment', async () => {
  await api('PUT', 'profile', profile);
  const saved = await api('PUT', overridePath, event);
  for (const invalid of [
    { localDate: null },
    { localDate: '' },
    { localDate: '2026-12-18' },
    { localDate: '2026-12-32' },
    { localDate: '2027-01-03' },
    { localDate: '2027-1-1' },
    { bedtimeStart: undefined },
    { bedtimeStart: '1:00' },
    { bedtimeEnd: '24:00' },
    { bedtimeEnd: 8 },
    { goalMinutes: 59 },
    { goalMinutes: 1441 },
    { goalMinutes: 420.5 },
    { goalMinutes: '420' },
    { reason: undefined },
    { reason: '   ' },
    { reason: 'x'.repeat(121) },
    { note: null },
    { note: 'x'.repeat(501) },
  ]) {
    const response = await api('PUT', overridePath, { ...event, ...invalid }, 422);
    expect(response.error.details[Object.keys(invalid)[0]]).toBeTruthy();
  }
  await api('DELETE', `${overridePath}/2026-02-30`, undefined, 422);
  expect(app.db.listScheduleOverrides()).toEqual([saved.override]);
});

test('dashboard rolls yesterday forward through early wind-down, then drops expired adjustments', async () => {
  let instant = now();
  app.close();
  app = createApp({ dbPath: ':memory:', now: () => instant, ...fakeClients() });
  await api('PUT', 'profile', profile);
  const previous = (await api('PUT', overridePath, event)).override;
  const current = (
    await api('PUT', overridePath, {
      ...event,
      localDate: '2026-12-20',
      bedtimeStart: '21:00',
      bedtimeEnd: '04:00',
      reason: 'Flight',
    })
  ).override;
  instant = new Date('2026-12-20T08:30Z');
  expect(await api('GET', 'dashboard')).toMatchObject({
    todayLocalDate: current.localDate,
    tonightOverride: previous,
    upcomingOverrides: [previous, current],
    minutesUntilBedtime: 60,
    isBedtimeWindow: false,
    isWindDownWindow: true,
  });
  instant = new Date('2026-12-20T09:30Z');
  expect(await api('GET', 'dashboard')).toMatchObject({
    tonightOverride: previous,
    minutesUntilBedtime: 0,
    isBedtimeWindow: true,
  });
  instant = new Date('2026-12-20T14:00Z');
  expect(await api('GET', 'dashboard')).toMatchObject({
    tonightOverride: current,
    upcomingOverrides: [current],
    minutesUntilBedtime: 900,
    isWindDownWindow: false,
    isBedtimeWindow: false,
  });
  instant = new Date('2026-12-21T15:00Z');
  expect(await api('GET', 'dashboard')).toMatchObject({
    tonightOverride: null,
    upcomingOverrides: [],
    effectiveBedtimeStart: profile.bedtimeStart,
  });
});

test('the illustrations are served as cacheable WebP, to GET and HEAD alike', async () => {
  const { size } = Bun.file(join(import.meta.dir, '../public/art/true-centaur.webp'));
  for (const method of ['GET', 'HEAD']) {
    const response = await app.fetch(
      new Request('http://localhost/art/true-centaur.webp', { method }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/webp');
    expect(response.headers.get('content-length')).toBe(String(size));
    expect(response.headers.get('cache-control')).toBe('public, max-age=86400');
    expect((await response.arrayBuffer()).byteLength).toBe(method === 'GET' ? size : 0);
  }
});

test('the art route serves only the known illustrations', async () => {
  const publicDir = await mkdtemp(join(tmpdir(), 'rcpp-art-'));
  await mkdir(join(publicDir, 'art'));
  await Bun.write(join(publicDir, 'art', 'unlisted.webp'), 'not an illustration');
  await Bun.write(join(publicDir, 'secret.webp'), 'outside the art folder');
  const isolated = createApp({ dbPath: ':memory:', now, publicDir, ...fakeClients() });
  try {
    for (const path of [
      '/art/unlisted.webp',
      '/art/true-centaur.webp',
      '/art/..%2Fsecret.webp',
      '/art/%2E%2E%2Fsecret.webp',
      '/art/TRUE-CENTAUR.webp',
      '/art/true-centaur.png',
      '/art/',
    ]) {
      const response = await isolated.fetch(new Request(`http://localhost${path}`));
      expect([path, response.status]).toEqual([path, 404]);
    }
  } finally {
    isolated.close();
    await rm(publicDir, { recursive: true, force: true });
  }
});

test('initial HTML boots in night theme so loading never flashes a bright screen at night', async () => {
  const response = await app.fetch(new Request('http://local/'));
  expect(response.status).toBe(200);
  const html = await response.text();
  expect(html).toContain('data-theme="night"');
  expect(html).toContain('name="color-scheme" content="dark light"');
  expect(html).toContain('name="theme-color" content="#0d1222"');
});
