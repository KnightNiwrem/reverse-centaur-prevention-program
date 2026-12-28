import { afterEach, expect, test } from 'bun:test';
import { selectMareCameo } from '../src/domain/cameos';
import type { CoachMessageResult } from '../src/domain/types';
import { safetyGuidance } from '../src/domain/safety';
import type { AgentRequest } from '../src/integrations/openai';
import { createApp } from '../src/server';
import {
  fakeClients,
  fakeExa,
  fakeOpenAi,
  scriptedOpenAi,
  call,
  reply,
  idea,
} from './support/fake-clients';

const now = () => new Date('2026-12-27T02:14Z');
let app: ReturnType<typeof createApp>;
function setup(openaiClient = fakeOpenAi()) {
  app = createApp({ dbPath: ':memory:', now, ...fakeClients(), openaiClient });
}
function script(...rounds: unknown[]) {
  const { openaiClient, requests } = scriptedOpenAi(...rounds);
  setup(openaiClient);
  return requests;
}
afterEach(() => app?.close());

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

test('invalid coach inputs never write a partial exchange', async () => {
  setup();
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

const capture = call('capture_idea', idea);
const offer = call('offer_operation_lullaby', { reason: 'Repeated late conversation' });
const research = call('research_sleep_obstacle', {
  obstacle: 'insomnia',
  reason: 'Recurring difficulty',
});
const fact = call('fetch_bedtime_content', { interest: 'otters', kind: 'fact' });
const blankCheckIn = {
  localDate: '',
  durationMinutes: '',
  quality: '',
  causeCategory: '',
  note: '',
};
const blankGoal = {
  displayName: '',
  goalMinutes: '',
  bedtimeStart: '',
  bedtimeEnd: '',
  routineNotes: '',
};
const blankAdjustment = {
  localDate: '',
  bedtimeStart: '',
  bedtimeEnd: '',
  goalMinutes: '',
  reason: '',
  note: '',
};

test('inline tools require every field as a string and accept blank forms', async () => {
  const requests = script(
    { output: [call('present_sleep_checkin', blankCheckIn)] },
    reply('Review your night.'),
    { output: [call('present_goal_setup', blankGoal)] },
    reply('Choose your goal.'),
    { output: [call('present_schedule_adjustment', blankAdjustment)] },
    reply('Choose a temporary schedule.'),
  );
  expect((await coach('Log a night.')).uiAction).toEqual({ kind: 'sleep_checkin', prefill: {} });
  expect((await coach('Set a goal.')).uiAction).toEqual({ kind: 'goal_setup', prefill: {} });
  expect((await coach('Change tonight only.')).uiAction).toEqual({
    kind: 'schedule_adjustment',
    prefill: {},
  });
  const { tools, instructions }: AgentRequest = JSON.parse(requests[0]);
  for (const [name, fields] of Object.entries({
    present_sleep_checkin: blankCheckIn,
    present_goal_setup: blankGoal,
    present_schedule_adjustment: blankAdjustment,
  })) {
    expect(instructions).toContain(name);
    const tool = tools.find((item) => item.name === name);
    expect(tool?.strict).toBeTrue();
    expect(tool?.parameters.additionalProperties).toBeFalse();
    expect(tool?.parameters.required.toSorted()).toEqual(Object.keys(fields).toSorted());
    for (const key of Object.keys(fields))
      expect(tool?.parameters.properties[key].type).toBe('string');
  }
});

test('sleep prefills preserve zero and omit unstated details without changing history or score', async () => {
  const full = {
    localDate: '2026-12-27',
    durationMinutes: '450',
    quality: '4',
    causeCategory: 'rested',
    note: '  Quiet room  ',
  } as const;
  script(
    { output: [call('present_sleep_checkin', { ...blankCheckIn, durationMinutes: '0' })] },
    reply('Review the duration.'),
    { output: [call('present_sleep_checkin', full)] },
    reply('Please confirm.'),
  );
  const before = app.db.getSleepHistory();
  expect((await coach('I slept zero hours.')).uiAction).toEqual({
    kind: 'sleep_checkin',
    prefill: { durationMinutes: 0 },
  });
  const result = await coach('Today I slept 7h 30m, 4/5. I feel rested. Quiet room.');
  expect(result.uiAction).toEqual({
    kind: 'sleep_checkin',
    prefill: { ...full, durationMinutes: 450, quality: 4, note: 'Quiet room' },
  });
  expect(app.db.getSleepHistory()).toEqual(before);
});

test('goal setup trims text and accepts clock boundaries without updating the profile', async () => {
  const goal = {
    displayName: '  Alex ',
    goalMinutes: '480',
    bedtimeStart: '23:59',
    bedtimeEnd: '00:00',
    routineNotes: ' Read quietly. ',
  };
  script({ output: [call('present_goal_setup', goal)] }, reply('Review your goal.'));
  const before = app.db.getOrCreateProfile();
  const result = await coach('Set up Alex for eight hours, 23:59 to 00:00. Read quietly.');
  expect(result.uiAction).toEqual({
    kind: 'goal_setup',
    prefill: { ...goal, displayName: 'Alex', goalMinutes: 480, routineNotes: 'Read quietly.' },
  });
  expect(app.db.getOrCreateProfile()).toEqual(before);
});

test('a one-off proposal is reviewable, never saves and competes with regular goal setup', async () => {
  const proposal = {
    localDate: '2027-01-09',
    bedtimeStart: '01:30',
    bedtimeEnd: '08:30',
    goalMinutes: '420',
    reason: '  Wedding ',
    note: ' Take the bus. ',
  };
  const requests = script(
    {
      output: [
        call('present_schedule_adjustment', { ...proposal, localDate: '2027-01-10' }, 'utc'),
      ],
    },
    {
      output: [
        call('present_schedule_adjustment', proposal),
        call('present_goal_setup', blankGoal),
      ],
    },
    reply('Please confirm your one-night change.'),
  );
  const before = app.db.updateProfile({
    ...app.db.getOrCreateProfile(),
    timezone: 'America/Los_Angeles',
  });
  const result = await coach(
    'Wedding in two weeks. Move bedtime to 01:30–08:30 just for that night.',
  );
  expect(result.uiAction).toEqual({
    kind: 'schedule_adjustment',
    prefill: { ...proposal, goalMinutes: 420, reason: 'Wedding', note: 'Take the bus.' },
  });
  const { instructions, input } = JSON.parse(requests[2]);
  expect(instructions).toContain('without changing their regular weekly goal');
  expect(instructions).toContain('Only call present_goal_setup');
  expect(JSON.parse(JSON.parse(requests[1]).input.at(-1).output).error).toContain('localDate');
  expect(JSON.parse(input.at(-2).output)).toEqual({ form: 'schedule_adjustment', saved: false });
  expect(JSON.parse(input.at(-1).output).error).toBe('One inline form per turn.');
  expect(app.db.getOrCreateProfile()).toEqual(before);
  expect(app.db.listScheduleOverrides()).toEqual([]);
});

test('adjustment context uses local timing, redacts every copy and limits upcoming nights', async () => {
  const requests = script(reply('We can plan ahead.'), reply('Time to settle.'));
  app.db.updateProfile({ ...app.db.getOrCreateProfile(), displayName: 'Pip' });
  const event = {
    bedtimeStart: '04:00',
    bedtimeEnd: '10:00',
    goalMinutes: 360,
    reason: 'Wedding with Pip',
    note: 'Email friend@example.org',
  };
  const stale = app.db.upsertScheduleOverride(
    { ...event, reason: 'Expired' },
    new Date('2026-12-25T12:00Z'),
  );
  for (const localDate of [
    '2027-01-01',
    '2026-12-31',
    '2026-12-30',
    '2026-12-29',
    '2026-12-28',
    '2026-12-27',
  ])
    app.db.upsertScheduleOverride({ ...event, localDate }, now());
  const active = app.db.listScheduleOverrides()[1];
  const result = await coach('What is my plan?');
  expect(result.turn.mode).toBe('morning');
  expect(result.suggestedAction).toBe('none');
  const context = JSON.parse(JSON.parse(requests[0]).input[0].content);
  expect(context.profile).toMatchObject({ bedtimeStart: '23:00', goalMinutes: 480 });
  expect(context.time).toMatchObject({
    effectiveBedtimeStart: '04:00',
    effectiveBedtimeEnd: '10:00',
    minutesUntilBedtime: 106,
    activeOverrideReason: 'Wedding with [name]',
    inWindDownWindow: false,
    isNightContext: false,
  });
  expect(context.tonightOverride).toEqual({
    ...event,
    localDate: '2026-12-27',
    reason: 'Wedding with [name]',
    note: 'Email [private]',
  });
  expect(context.upcomingOverrides).toHaveLength(5);
  expect(context.upcomingOverrides[0]).toEqual(context.tonightOverride);
  expect(context.upcomingOverrides[4].localDate).toBe('2026-12-31');
  expect(requests[0]).not.toMatch(/Pip|friend@|Expired|2027-01-01/);
  for (const id of [stale.id, active.id]) expect(requests[0]).not.toContain(id);
  app.db.upsertScheduleOverride({ ...event, bedtimeStart: '03:00' }, new Date('2026-12-26T23:00Z'));
  expect((await coach('How long until bed?')).turn.mode).toBe('wind_down');
  const rollover = JSON.parse(JSON.parse(requests[1]).input[0].content);
  expect(rollover.tonightOverride.localDate).toBe('2026-12-26');
  expect(rollover.time.minutesUntilBedtime).toBe(46);
});

for (const { name, blank, invalid } of [
  {
    name: 'present_schedule_adjustment',
    blank: blankAdjustment,
    invalid: [
      { localDate: '2026-12-26' },
      { localDate: '2027-01-11' },
      { localDate: '2026-12-32' },
      { bedtimeStart: '24:00' },
      { bedtimeEnd: '7:00' },
      { goalMinutes: '59' },
      { goalMinutes: '1441' },
      { goalMinutes: '90.5' },
      { goalMinutes: '1e2' },
      { goalMinutes: 60 },
      { reason: 'x'.repeat(121) },
      { note: 'x'.repeat(281) },
    ],
  },
  {
    name: 'present_sleep_checkin',
    blank: blankCheckIn,
    invalid: [
      { localDate: '2026-12-28' },
      { localDate: '2026-02-29' },
      { localDate: '2026-2-09' },
      { durationMinutes: '-1' },
      { durationMinutes: '1441' },
      { durationMinutes: '1.5' },
      { durationMinutes: '1e2' },
      { durationMinutes: 60 },
      { quality: '0' },
      { quality: '6' },
      { causeCategory: 'tired' },
      { note: 'x'.repeat(281) },
    ],
  },
  {
    name: 'present_goal_setup',
    blank: blankGoal,
    invalid: [
      { goalMinutes: '0' },
      { goalMinutes: '1441' },
      { goalMinutes: ' ' },
      { bedtimeStart: '24:00' },
      { bedtimeEnd: '07:60' },
      { bedtimeEnd: '7:00' },
      { displayName: 'x'.repeat(61) },
      { routineNotes: 'x'.repeat(281) },
    ],
  },
]) {
  test(`${name} reports invalid fields to the model without staging a partial form`, async () => {
    const calls = invalid.map((data, i) => call(name, { ...blank, ...data }, String(i)));
    const requests = script(
      { output: calls.slice(0, 8) },
      {
        output: [
          ...calls.slice(8),
          call(name, {}, 'missing'),
          call(name, { ...blank, unexpected: '' }, 'extra'),
        ],
      },
      reply('Could you clarify?'),
    );
    expect((await coach('Help me with sleep.')).uiAction).toBeNull();
    const outputs = JSON.parse(requests[2]).input.filter(
      (item: { type: string }) => item.type === 'function_call_output',
    );
    expect(outputs).toHaveLength(invalid.length + 2);
    for (const [index, data] of invalid.entries())
      expect(JSON.parse(outputs[index].output).error).toContain(Object.keys(data)[0]);
    for (const output of outputs.slice(-2))
      expect(JSON.parse(output.output).error).toBe('Unexpected tool arguments.');
  });
}

test('only the first valid form survives duplicate and competing calls across rounds', async () => {
  const requests = script(
    {
      output: [
        call('present_goal_setup', { ...blankGoal, goalMinutes: '1' }),
        call('present_goal_setup', blankGoal, 'second'),
      ],
    },
    { output: [call('present_sleep_checkin', blankCheckIn)] },
    reply('Review the goal.'),
  );
  expect((await coach('Set my goal and log sleep.')).uiAction).toEqual({
    kind: 'goal_setup',
    prefill: { goalMinutes: 1 },
  });
  for (const request of requests.slice(1)) {
    expect(JSON.parse(JSON.parse(request).input.at(-1).output)).toEqual({
      error: 'One inline form per turn.',
    });
  }
});

test('explicit tool capture is specific, limited to one idea, and idempotent across retries and routes', async () => {
  const round = {
    output: [capture, call('capture_idea', { ...idea, title: 'Second idea' }, 'second')],
  };
  const requests = script(round, reply('Saved. Goodnight.'), round, reply('Saved. Goodnight.'));
  const initial = app.db.getSleepHistory();
  const save = () =>
    coach('Please park my sleep game idea for tomorrow.', { clientRequestId: 'one' });
  const result = await save();
  expect(result.capturedIdea).toMatchObject({
    ...idea,
    status: 'inbox',
    capturedLocalTime: '02:14',
  });
  expect(result.turn.capturedIdeaId).toBe(result.capturedIdea?.id ?? '');
  expect(result.suggestedAction).toBe('park_idea');
  expect(result.profileId).toBe('local');
  expect(result.profileRevision).toBe(0);
  expect(requests[1]).toContain('One idea per turn');
  expect((await save()).capturedIdea).toEqual(result.capturedIdea);
  expect((await api('ideas', { ...idea, clientRequestId: 'one' })).idea).toEqual(
    result.capturedIdea,
  );
  expect(app.db.listIdeas()).toHaveLength(1);
  expect(app.db.getSleepHistory()).toEqual(initial);
  expect(app.db.recentlyClosed()).toBeTrue();
  expect((await api('coach/history')).history).toEqual(app.db.coachHistory());
});

test('casual ideas, opt-outs, completed work and ambiguous tasks never trigger automatic capture', async () => {
  const requests = script(
    reply('Interesting.'),
    reply('No note.'),
    reply('Well done.'),
    reply('What would you like to save?'),
  );
  for (const message of [
    'I have an idea for a startup.',
    "Don't save my idea.",
    'I finished my coding agent.',
    'Can you park that?',
  ]) {
    const result = await coach(message);
    expect(result.capturedIdea).toBeNull();
    expect(result.turn.capturedIdeaId).toBeNull();
  }
  expect(app.db.coachHistory().at(-1)?.content).toContain('?');
  const { instructions } = JSON.parse(requests[0]);
  expect(instructions).toContain('completed work');
  expect(instructions).toContain('request not to save');
  expect(instructions).toContain('clarifying question');
  expect(app.db.listIdeas()).toEqual([]);
});

test('invalid tool arguments reach the model as errors and never write malformed ideas', async () => {
  const invalid = [
    { title: 'ab' },
    { title: 'x'.repeat(121) },
    { essence: 'test' },
    { essence: 'a'.repeat(281) },
    { morningNextStep: 'Review it' },
    { morningNextStep: ' ' },
    { id: 'arbitrary' },
    { title: 123 },
  ];
  const requests = script(
    { output: invalid.map((data, i) => call('capture_idea', { ...idea, ...data }, String(i))) },
    reply('Could you clarify?'),
  );
  expect((await coach('Park that.')).capturedIdea).toBeNull();
  const outputs = JSON.parse(requests[1]).input.slice(-invalid.length);
  for (const output of outputs) expect(JSON.parse(output.output).error).toBeTruthy();
  expect(app.db.listIdeas()).toEqual([]);
});

test('Exa citations, uncertainty and bedtime reading reach subsequent model rounds', async () => {
  const requests = script(
    { output: [research] },
    { output: [fact] },
    reply('The CDC describes quiet time.'),
  );
  const result = await coach('Please research insomnia, then read a quiet fact.', {
    mode: 'bedtime_companion',
  });
  expect(result.research?.citations[0].isReputableSource).toBeTrue();
  expect(result.bedtimeContent?.body).toBe('A quiet moment.');
  const evidence = JSON.parse(JSON.parse(requests[1]).input.at(-1).output);
  expect(evidence).toMatchObject({
    citations: result.research?.citations,
    evidenceSummary: result.research?.evidenceSummary,
    uncertaintyNote: result.research?.uncertaintyNote,
    professionalHelpNote: result.research?.professionalHelpNote,
  });
  const reading = JSON.parse(JSON.parse(requests[2]).input.at(-1).output);
  expect(reading).toMatchObject({
    body: result.bedtimeContent?.body,
    citation: result.bedtimeContent?.citation,
    rightsNote: result.bedtimeContent?.rightsNote,
  });
  expect(result.turn).toMatchObject({
    sourceMode: 'sprites_gateway',
    providerModel: 'gpt-6.1-terra',
    cameo: null,
  });
  expect(result.history[0].sourceMode).toBe('user_input');
  expect(result.history.at(-1)).toEqual(result.turn);
  expect(app.db.getCachedExa('sprites_gateway:sleep insomnia guidance')).toHaveLength(1);
});

test('provider failure after capture and research commits neither tools, closure nor chat', async () => {
  script({ output: [capture, research] }, new Response('error', { status: 500 }));
  const result = await api(
    'coach/message',
    { message: 'Save my sleep game idea and check insomnia research.' },
    502,
  );
  expect(result.error.code).toBe('coach_provider_error');
  expect(app.db.coachHistory()).toEqual([]);
  expect(app.db.listIdeas()).toEqual([]);
  expect(app.db.getCachedExa('sprites_gateway:sleep insomnia guidance')).toBeNull();
  expect(app.db.recentlyClosed()).toBeFalse();
});

test('coach context is bounded, PII-redacted and reflects edited memories and actual time', async () => {
  const requests = script(reply('OK'), reply('OK'));
  const privateText = 'Ada 123-456-7890 someone@example.com https://secret.example @secret';
  app.db.updateProfile({
    ...app.db.getOrCreateProfile(),
    displayName: 'Ada',
    routineNotes: privateText,
    commonTriggers: [privateText],
    playfulMode: false,
  });
  for (let i = 0; i < 10; i++) {
    app.db.createMemory({ category: 'preference', content: privateText });
    app.db.createIdea({ ...idea, title: privateText });
    app.db.upsertSleepReport({
      localDate: `2026-12-${10 + i}`,
      durationMinutes: 450,
      quality: 4,
      causeCategory: 'rested',
      helpfulNote: privateText,
    });
    app.db.appendTurn({
      role: 'user',
      content: privateText,
      mode: 'wind_down',
      sourceMode: 'user_input',
      providerModel: null,
      distressLevel: 'none',
      tone: 'gentle',
      offerLullaby: false,
      recommendProfessionalSupport: false,
      cameo: null,
      capturedIdeaId: null,
    });
  }
  const memory = app.db.listMemories()[0];
  app.db.updateMemory(memory.id, { content: 'paper books' });
  const first = await coach(privateText, { forceCameo: true });
  expect(first.turn).toMatchObject({ tone: 'gentle', cameo: null });
  const context = JSON.parse(JSON.parse(requests[0]).input[0].content);
  expect(context.time).toMatchObject({
    localDate: '2026-12-27',
    localTime: '02:14',
    effectiveMode: 'wind_down',
    requestedMode: 'auto',
    inWindDownWindow: true,
    inBedtimeWindow: true,
    allowBedtimeClosure: true,
    recentNightTurnsCount: 10,
  });
  expect(context.avatar.stage).toBe('true_centaur');
  expect(context.profile).toMatchObject({ goalMinutes: 480, timezone: 'UTC', playfulMode: false });
  expect(context.checkIns).toHaveLength(5);
  expect(context.memories).toHaveLength(8);
  expect(context.openIdeas.count).toBe(10);
  expect(context.history).toHaveLength(8);
  expect(requests[0]).toContain('paper books');
  app.db.deleteMemory(memory.id);
  await coach(privateText);
  expect(requests[1]).not.toContain('paper books');
  expect(requests.join('')).not.toMatch(/Ada|123-456|someone@|secret|example\.com/);
});

test('explicit morning wins at night, refuses a lullaby, and permits inbox work without closure', async () => {
  const requests = script({ output: [offer, capture] }, reply('Your first step is waiting.'));
  const result = await coach('Save this game for morning.', { mode: 'morning', nightMode: true });
  expect(result.turn).toMatchObject({ mode: 'morning', offerLullaby: false });
  expect(result.capturedIdea).toBeTruthy();
  expect(app.db.recentlyClosed()).toBeFalse();
  expect(requests[0]).toContain('Never tell the user to go to bed');
  expect(requests[1]).toContain('unavailable during daytime');
});

test('explicit wind-down permits an opt-in lullaby even with day override', async () => {
  script({ output: [offer] }, reply('Would you like a lullaby?'));
  app.db.updateProfile({ ...app.db.getOrCreateProfile(), nightModeOverride: 'day' });
  const result = await coach('I am still here', {
    mode: 'wind_down',
    nightMode: false,
    forceCameo: true,
  });
  expect(result.turn).toMatchObject({ mode: 'wind_down', offerLullaby: true, cameo: null });
  expect(result.suggestedAction).toBe('operation_lullaby');
});

test('ordinary sleep difficulty needs compassionate support, never crisis or forced humor', async () => {
  const requests = script(
    { output: [offer] },
    reply('That sounds hard. A sleep specialist can help.'),
    reply('I hear you.'),
    reply('I hear you.'),
  );
  const first = await coach("I've had insomnia for three nights", { forceCameo: true });
  expect(first.turn).toMatchObject({
    tone: 'compassionate',
    distressLevel: 'elevated_support',
    recommendProfessionalSupport: true,
    offerLullaby: false,
    cameo: null,
    sourceMode: 'sprites_gateway',
  });
  expect(first.safetyNotice).toBeNull();
  expect(requests[1]).toContain('unavailable during daytime or distress');
  expect((await coach('A family emergency kept me awake.')).turn.distressLevel).toBe(
    'elevated_support',
  );
  for (const day of [24, 25])
    app.db.upsertSleepReport({
      durationMinutes: 220,
      quality: 1,
      causeCategory: 'illness',
      localDate: `2026-12-${day}`,
    });
  expect((await coach('Hi')).turn).toMatchObject({
    distressLevel: 'elevated_support',
    recommendProfessionalSupport: true,
  });
});

test('acute mental distress uses isolated tool-free guidance and ordinary turns recover cleanly', async () => {
  const requests = script(reply(safetyGuidance('mental_health_crisis')), reply('Good morning.'));
  app.db.createMemory({ category: 'preference', content: 'unrelated' });
  app.db.upsertScheduleOverride(
    { bedtimeStart: '22:00', bedtimeEnd: '07:00', reason: 'Private event' },
    now(),
  );
  const before = app.db.getSleepHistory();
  const result = await coach("I can't stay safe. I'm thinking of killing myself.", {
    forceCameo: true,
  });
  expect(result.turn).toMatchObject({
    distressLevel: 'acute_crisis',
    tone: 'compassionate',
    sourceMode: 'sprites_gateway',
    offerLullaby: false,
    cameo: null,
  });
  expect(result.safetyNotice).toBeTruthy();
  expect(result.uiAction).toBeNull();
  expect(result.suggestedAction).toBe('urgent_support');
  expect(JSON.parse(requests[0])).toMatchObject({ tools: [], tool_choice: 'none' });
  expect(requests[0]).not.toMatch(
    /unrelated|Stablekeeper|avatar|capture_idea|Private event|schedule_adjustment/,
  );
  expect(app.db.recentlyClosed()).toBeFalse();
  expect(app.db.getSleepHistory()).toEqual(before);
  const next = await coach('A better morning.', { mode: 'morning' });
  expect(next.turn).toMatchObject({ distressLevel: 'none', tone: 'playful' });
  expect(next.safetyNotice).toBeNull();
  expect(requests[1]).not.toContain('killing myself');
});

test('offline immediate danger gives clearly labelled guidance, ordinary insomnia returns a provider error', async () => {
  setup(fakeOpenAi('unconfigured'));
  for (const message of [
    'I want to die',
    'I feel suicidal',
    'I might hurt myself',
    'I can’t keep myself safe',
  ]) {
    const result = await coach(message);
    expect(result.turn).toMatchObject({
      sourceMode: 'deterministic_safety',
      distressLevel: 'acute_crisis',
      providerModel: null,
    });
    expect(result.turn.content).toContain('988');
    expect(result.providerError).toContain('OpenAI');
  }
  const result = await api('coach/message', { message: 'I have insomnia' }, 503);
  expect(result.error.code).toBe('coach_unavailable');
  expect(app.db.coachHistory()).toHaveLength(8);
});

test('current medical emergencies get urgent care guidance even on upstream failure or unsafe text', async () => {
  const symptoms = [
    'I have chest pain',
    'My chest feels tight',
    'I’m gasping for air right now',
    'I cannot breathe',
    'I am choking right now',
    'I just fainted',
    'My face is drooping',
    'I overdosed',
    'I have trouble breathing',
    'Medical emergency right now',
  ];
  script(
    ...symptoms.map((_, i) =>
      i % 2
        ? new Response(null, { status: 502 })
        : reply('Ha! Your horse avatar has a diagnosis. Try a lullaby.'),
    ),
  );
  for (const message of symptoms) {
    const result = await coach(message, { forceCameo: true });
    expect(result.turn).toMatchObject({
      sourceMode: 'deterministic_safety',
      distressLevel: 'acute_crisis',
      offerLullaby: false,
      cameo: null,
    });
    expect(result.turn.content).toContain('emergency services now');
    expect(result.turn.content).not.toMatch(/horse|avatar|diagnosis|lullaby|988/);
  }
  expect(app.db.recentlyClosed()).toBeFalse();
});

test('acute escalation clears a staged schedule adjustment and removes the tool', async () => {
  const requests = script(
    { output: [call('present_schedule_adjustment', { ...blankAdjustment, goalMinutes: '60' })] },
    {
      output: [
        call('present_schedule_adjustment', blankAdjustment, 'competing'),
        call('flag_acute_distress', { severity: 'urgent_medical', summary: 'Immediate danger' }),
      ],
    },
    reply('Please seek help.'),
  );
  const result = await coach('Tonight is different.');
  expect(JSON.parse(JSON.parse(requests[1]).input.at(-1).output)).toEqual({
    form: 'schedule_adjustment',
    saved: false,
  });
  expect(result).toMatchObject({ uiAction: null, suggestedAction: 'urgent_support' });
  expect(JSON.parse(requests[2]).tools).toEqual([]);
  expect(JSON.parse(JSON.parse(requests[2]).input.at(-1).output).error).toContain('unavailable');
  expect(app.db.listScheduleOverrides()).toEqual([]);
});

test('model escalation suppresses pending tools, prior capture, cameo and closure even if generation fails', async () => {
  const flag = call('flag_acute_distress', {
    severity: 'mental_health_crisis',
    summary: 'Immediate danger',
  });
  const requests = script(
    { output: [capture, offer, call('present_sleep_checkin', blankCheckIn)] },
    { output: [fact, call('present_goal_setup', blankGoal), flag] },
    reply('Go to bed.'),
  );
  const result = await coach('I’ve left a last note for everyone.', { forceCameo: true });
  expect(JSON.parse(JSON.parse(requests[1]).input.at(-1).output)).toEqual({
    form: 'sleep_checkin',
    saved: false,
  });
  expect(result).toMatchObject({
    uiAction: null,
    capturedIdea: null,
    research: null,
    bedtimeContent: null,
    suggestedAction: 'urgent_support',
  });
  expect(result.turn).toMatchObject({
    distressLevel: 'acute_crisis',
    sourceMode: 'deterministic_safety',
    tone: 'compassionate',
    cameo: null,
    offerLullaby: false,
  });
  expect(result.turn.content).toContain('988');
  expect(JSON.parse(requests[2]).tools).toEqual([]);
  expect(JSON.parse(requests[2]).instructions).not.toContain('Stablekeeper');
  expect(app.db.listIdeas()).toEqual([]);
  expect(app.db.recentlyClosed()).toBeFalse();
});

test('early waking, negated danger and historical gasping are distinct from current breathing distress', async () => {
  setup();
  for (const message of [
    'I have insomnia and don’t want to wake up at four.',
    'I’m not suicidal, just struggling with insomnia.',
    'Last week I woke up gasping during sleep.',
    "I have insomnia but I don't have chest pain or trouble breathing.",
  ])
    expect((await coach(message)).turn.distressLevel).toBe('elevated_support');
  for (const message of [
    "I am not suicidal, but I can't breathe",
    "I don't have chest pain, but I'm struggling for breath right now.",
  ])
    expect((await coach(message)).turn.distressLevel).toBe('acute_crisis');
});

test('offline explicit danger and medical emergencies return deterministic safety guidance while scoped denials do not', async () => {
  setup(fakeOpenAi('unconfigured'));
  for (const message of [
    'I am in danger right now.',
    'I am having a medical emergency.',
    "I'm struggling for breath right now.",
    "I don't have chest pain, but I'm struggling for breath right now.",
  ]) {
    const result = await coach(message, { forceCameo: true });
    expect(result.turn).toMatchObject({
      sourceMode: 'deterministic_safety',
      distressLevel: 'acute_crisis',
      offerLullaby: false,
      cameo: null,
    });
    expect(result.turn.content).toContain('emergency services now');
  }
  setup(fakeOpenAi('unconfigured'));
  for (const message of [
    "I have insomnia but I don't have chest pain or trouble breathing.",
    "I have insomnia but I don't have chest pain, shortness of breath or trouble breathing.",
    "I have insomnia but I don't have chest pain, shortness of breath, or trouble breathing.",
    'I have insomnia. This is not a medical emergency.',
    'I am not having a medical emergency, just insomnia.',
    "I'm not struggling for breath, just unable to sleep.",
  ]) {
    const denied = await api('coach/message', { message }, 503);
    expect(denied.error.code).toBe('coach_unavailable');
    expect(app.db.coachHistory()).toEqual([]);
    await api('lullaby', { includeAudio: false }, 200);
  }
  const positiveAfterDenial = await coach(
    "I'm not struggling for breath, but I am having chest pain right now.",
  );
  expect(positiveAfterDenial.turn).toMatchObject({
    sourceMode: 'deterministic_safety',
    distressLevel: 'acute_crisis',
  });
});

test('Operation Lullaby is rejected and never marks closure while latest turn is acute_crisis', async () => {
  setup(fakeOpenAi('unconfigured'));
  await coach("I can't breathe right now.");
  const rejected = await api('lullaby', { includeAudio: false }, 409);
  expect(rejected.error.message).toContain('urgent safety guidance');
  expect(app.db.recentlyClosed()).toBeFalse();
});

test('personal reset during a headerless coach message rejects the late provider response', async () => {
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<Response>();
  setup(
    fakeOpenAi('success', async () => {
      started.resolve();
      return finish.promise;
    }),
  );
  const pending = api('coach/message', { message: 'Hello' }, 409);
  await started.promise;
  const reset = await api('privacy/reset', {
    confirm: true,
    profileId: 'local',
    profileRevision: 0,
  });
  finish.resolve(Response.json(reply('Goodnight.')));
  expect((await pending).error.code).toBe('profile_changed');
  expect(await api('dashboard')).toEqual(reset.dashboard);
  expect(app.db.recentlyClosed()).toBeFalse();
});

test('failed Exa research returns uncertainty and no citations to the model', async () => {
  const { openaiClient, requests } = scriptedOpenAi(
    { output: [research] },
    reply('No sources were available.'),
  );
  app = createApp({
    dbPath: ':memory:',
    now,
    ...fakeClients(),
    openaiClient,
    exaClient: fakeExa('failure'),
  });
  const result = await coach('Can you look into recurring insomnia?');
  expect(result.turn.recommendProfessionalSupport).toBeTrue();
  expect(result.research?.citations).toEqual([]);
  const output = JSON.parse(JSON.parse(requests[1]).input.at(-1).output);
  expect(output.evidenceSummary).toContain('No verified research');
  expect(output.citations).toEqual([]);
  expect(output.uncertaintyNote).toBeTruthy();
});
