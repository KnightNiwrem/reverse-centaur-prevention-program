import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import type {
  CheckInFeedback,
  CoachMessageResult,
  CoachTurn,
  DashboardState,
  DemoBeatInfo,
  DemoStepNumber,
  LullabyResult,
  MareCameo,
  SleepReport,
} from '../src/domain/types.ts';
import { ApiError, api, createClientRequestIds } from '../src/web/api.ts';
import { formatLocalDate } from '../src/web/format.ts';
import type { ViewModel } from '../src/web/view.ts';
import { createAvatarHero } from '../src/web/views/avatar-hero.ts';
import { createCheckInDrafts, createCheckInView } from '../src/web/views/check-in.ts';
import { COACH_SCENARIOS, createCoachView } from '../src/web/views/coach.ts';
import { createDemoBar } from '../src/web/views/demo-bar.ts';
import { createCompanion } from '../src/web/views/companion.ts';
import { createIdeaInbox } from '../src/web/views/idea-inbox.ts';
import { createLullabyCard } from '../src/web/views/lullaby-card.ts';
import { createLullabyOverlay, LULLABY_VOLUME } from '../src/web/views/lullaby-overlay.ts';
import { createMemoryPrivacyView } from '../src/web/views/memory-privacy.ts';
import { createSettingsView } from '../src/web/views/onboarding.ts';
import { createSleepHistory } from '../src/web/views/sleep-history.ts';
import { createTopBar } from '../src/web/views/top-bar.ts';
import {
  FakeElement,
  fake,
  findAll,
  findButton,
  findByClass,
  installFakeDom,
  settled,
  type,
} from './support/fake-dom.ts';

let restoreDom: () => void;
const realFetch = globalThis.fetch;

beforeAll(() => {
  restoreDom = installFakeDom();
});
afterAll(() => restoreDom());
afterEach(() => {
  globalThis.fetch = realFetch;
  api.onProfileChanged(() => {});
  FakeElement.playResult = () => Promise.resolve();
});

interface SentRequest {
  method: string;
  path: string;
  body: Record<string, unknown>;
  headers: Record<string, string>;
}

/** Answers each request with `reply`; an `Error` reply imitates a lost connection. */
function serve(reply: (request: SentRequest) => unknown): SentRequest[] {
  const sent: SentRequest[] = [];
  globalThis.fetch = (async (path: string, init: RequestInit) => {
    const request = {
      method: init.method ?? 'GET',
      path,
      body: init.body ? JSON.parse(String(init.body)) : {},
      headers: init.headers as Record<string, string>,
    };
    sent.push(request);
    const payload = await reply(request);
    if (payload instanceof Error) {
      throw payload;
    }
    return payload instanceof Response ? payload : Response.json(payload);
  }) as typeof fetch;
  return sent;
}

const failure = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message } }, { status });

const TODAY = '2026-12-27';
const YESTERDAY = '2026-12-26';

function night(localDate: string, change: Partial<SleepReport> = {}): SleepReport {
  return {
    localDate,
    profileId: 'local',
    durationMinutes: 300,
    quality: 2,
    causeCategory: 'ai_rabbit_hole',
    aiUsageNote: 'one more prompt',
    interruptionNote: 'agent pinged at 2',
    helpfulNote: 'rain sounds',
    scoreBeforeHundredths: 5000,
    scoreAfterHundredths: 3000,
    ...change,
  } as SleepReport;
}

const FEEDBACK: CheckInFeedback = {
  tone: 'gentle',
  factualSummary: 'Latest night summary.',
  stablekeeperMessage: 'Steady.',
  tonightNextStep: 'Dim the lamp.',
  clarificationPrompt: null,
  recommendProfessionalSupport: false,
  stageChanged: false,
};

interface ModelChange extends Partial<Omit<ViewModel, 'dashboard'>> {
  dashboard?: Partial<DashboardState>;
}

function model(change: ModelChange = {}): ViewModel {
  const { dashboard, ...rest } = change;
  return {
    dashboard: {
      profile: { id: 'local', playfulMode: true, onboarded: true, displayName: '' },
      avatar: {
        stage: 'human',
        stageLabel: 'Human',
        stageTagline: '',
        scoreHundredths: 4600,
        lastReportDate: TODAY,
        totalReports: 2,
      },
      coachHistory: [],
      recentReports: [],
      ideas: [],
      profileRevision: 1,
      memories: [],
      connectors: {
        exa: { mode: 'fallback_offline', detail: '' },
        llm: {
          mode: 'unavailable',
          configured: false,
          model: null,
          reasoningEffort: null,
          detail: '',
        },
        tts: { mode: 'unavailable', configured: false, detail: '' },
      },
      privacy: { storageLocation: '', outboundExaPolicy: '', outboundLlmPolicy: '' },
      demoActive: false,
      demoStep: null,
      demoScenarioLabel: null,
      todayLocalDate: TODAY,
      ...dashboard,
    } as DashboardState,
    reports: [],
    preferences: { nightModeOverride: 'auto', festiveSweater: false },
    nightMode: false,
    compactLayout: false,
    distressed: false,
    quietClosure: false,
    nightFeedback: null,
    updatedEarlierDate: null,
    ...rest,
  };
}

describe('check-in drafts', () => {
  const stored = new Map([
    [TODAY, night(TODAY)],
    [YESTERDAY, night(YESTERDAY, { interruptionNote: 'neighbour' })],
  ]);
  const draftsFor = (reports = stored) => {
    const drafts = createCheckInDrafts((date) => reports.get(date));
    drafts.followToday(TODAY);
    return drafts;
  };

  test('a duration-only edit keeps all three notes, and clearing one is explicit', () => {
    const drafts = draftsFor();
    drafts.edit('hours', '7');
    expect(drafts.values()).toMatchObject({
      hours: '7',
      aiUsageNote: 'one more prompt',
      interruptionNote: 'agent pinged at 2',
      helpfulNote: 'rain sounds',
    });
    drafts.edit('interruptionNote', '');
    expect(drafts.values().interruptionNote).toBe('');
    expect(drafts.values().helpfulNote).toBe('rain sounds');
  });

  test('switching dates loads that night and keeps unsaved edits with their own date', () => {
    const drafts = draftsFor();
    drafts.edit('helpfulNote', 'window open');
    expect(drafts.select(YESTERDAY)).toBe(TODAY);
    expect(drafts.values()).toMatchObject({
      interruptionNote: 'neighbour',
      helpfulNote: 'rain sounds',
    });
    drafts.select(TODAY);
    expect(drafts.values().helpfulNote).toBe('window open');
  });

  test('typing for an unlogged night follows a corrected date', () => {
    const drafts = draftsFor(new Map());
    drafts.edit('hours', '6');
    expect(drafts.select('2026-12-25')).toBeNull();
    expect(drafts.values().hours).toBe('6');
  });

  test('follows today across midnight unless there are unsaved edits', () => {
    const clean = draftsFor();
    clean.followToday('2026-12-28');
    expect(clean.selectedDate).toBe('2026-12-28');
    const editing = draftsFor();
    editing.edit('hours', '7');
    editing.followToday('2026-12-28');
    expect(editing.selectedDate).toBe(TODAY);
  });

  test('saving drops saved edits but keeps what was typed while the save was in flight', () => {
    const drafts = draftsFor();
    drafts.edit('hours', '7');
    const submitted = drafts.values();
    drafts.edit('helpfulNote', 'typed afterwards');
    drafts.markSaved(TODAY, submitted);
    expect(drafts.values()).toMatchObject({ hours: '5', helpfulNote: 'typed afterwards' });
  });
});

describe('check-in form', () => {
  test('prefills a logged night and sends its notes on every save, including after saving', async () => {
    let reports = [night(TODAY)];
    const sent = serve(({ body }) => ({
      report: night(TODAY, body),
      avatar: {},
      feedback: FEEDBACK,
      editedEarlierNight: false,
      unchanged: false,
    }));
    const view = createCheckInView({
      async onSaved({ report }) {
        reports = [report];
        view.render(model({ reports }));
      },
    });
    view.render(model({ reports }));
    const [aiUsage, interruption, helpful] = findAll(view.element, 'textarea');
    expect([aiUsage.value, interruption.value, helpful.value]).toEqual([
      'one more prompt',
      'agent pinged at 2',
      'rain sounds',
    ]);

    const hours = findAll(view.element, 'input').find(
      (input) => input.getAttribute('max') === '24',
    );
    const form = findAll(view.element, 'form')[0];
    for (const value of ['7', '8']) {
      type(hours as FakeElement, value);
      form.dispatch('submit');
      await settled();
    }

    expect(sent.map(({ body }) => [body.durationMinutes, body.interruptionNote])).toEqual([
      [420, 'agent pinged at 2'],
      [480, 'agent pinged at 2'],
    ]);
    expect(interruption.value).toBe('agent pinged at 2');
    expect(findButton(view.element, 'Update this night').disabled).toBe(false);
  });

  test('keeps saved notes folded and counted, and opens them to add one', () => {
    const view = createCheckInView({ onSaved: async () => {} });
    const saved = night(TODAY, { interruptionNote: '' });
    view.render(model({ reports: [saved] }));
    const [notes] = findByClass(view.element, 'notes');
    expect(notes.open).toBe(false);
    expect(findAll(notes, 'summary')[0].textContent).toBe('Add notes (2 saved)');

    view.edit(saved);
    expect(notes.open).toBe(false);
    view.edit(saved, { openNotes: true });
    expect(notes.open).toBe(true);
  });

  test('folds away behind a summary at night', () => {
    const view = createCheckInView({ onSaved: async () => {} });
    const fold = findByClass(view.element, 'check-in-fold')[0];
    view.render(model({ nightMode: true }));
    expect(fold.open).toBe(false);
    expect(findAll(fold, 'summary')[0].hidden).toBe(false);
    view.render(model({ nightMode: false }));
    expect(fold.open).toBe(true);
  });
});

describe('avatar hero', () => {
  test('keeps the latest feedback and acknowledges a backfilled night separately', () => {
    const hero = createAvatarHero({ editReport: () => {} });
    hero.render(
      model({
        reports: [night(TODAY)],
        nightFeedback: {
          feedback: { ...FEEDBACK, recommendProfessionalSupport: true },
          localDate: TODAY,
        },
        updatedEarlierDate: YESTERDAY,
      }),
    );
    const notice = findByClass(hero.element, 'earlier-night-notice')[0].textContent;
    expect(notice).toBe(
      `Updated earlier night (${formatLocalDate(YESTERDAY)}) — current avatar reflects ${formatLocalDate(TODAY)}: 46.00`,
    );
    expect(fake(hero.element).textContent).toContain('Latest night summary.');
    expect(findByClass(hero.element, 'support-note')).toHaveLength(1);
  });
});

describe('top bar', () => {
  test('says why a chosen sweater is not showing on a tough night', () => {
    const topBar = createTopBar({
      changePreferences: () => {},
      openSettings: () => {},
      openPrivacy: () => {},
      startDemoTour: () => {},
    });
    const preferences = { nightModeOverride: 'auto', festiveSweater: true } as const;
    topBar.render(model({ preferences, distressed: true }));
    const toggle = findButton(topBar.element, 'Sweater paused');
    expect(toggle.title).toContain('pauses on tough nights');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    topBar.render(model({ preferences }));
    expect(toggle.textContent).toBe('Festive sweater');
    topBar.render(model({ preferences, nightMode: true }));
    expect(toggle.hidden).toBe(true);
  });

  test('on a phone, settings and privacy wait in a menu that closes once used', () => {
    const opened: string[] = [];
    const topBar = createTopBar({
      changePreferences: () => {},
      openSettings: () => opened.push('settings'),
      openPrivacy: () => opened.push('privacy'),
      startDemoTour: () => {},
    });
    const [menu] = findByClass(topBar.element, 'more-menu');
    const [summary] = findAll(menu, 'summary');
    topBar.render(model());
    expect([menu.open, summary.hidden]).toEqual([true, true]);

    topBar.render(model({ compactLayout: true }));
    expect([menu.open, summary.hidden]).toEqual([false, false]);
    menu.open = true;
    findButton(menu, 'Settings').click();
    expect(menu.open).toBe(false);
    expect(opened).toEqual(['settings']);
  });
});

describe('first visit', () => {
  const newcomer = {
    id: 'local',
    onboarded: false,
    displayName: '',
    timezone: 'UTC',
    goalMinutes: 480,
    bedtimeStart: '23:00',
    bedtimeEnd: '07:00',
    routineNotes: '',
    playfulMode: true,
    commonTriggers: [],
  };

  test('welcomes with both centaurs, the tour, and a way into the settings form', () => {
    let tours = 0;
    const view = createSettingsView({
      currentPreferences: () => ({ nightModeOverride: 'auto', festiveSweater: false }),
      onSaved: async () => {},
      startDemoTour: () => (tours += 1),
    });
    view.render(model({ dashboard: { profile: newcomer as never } }));
    const [welcome] = findByClass(view.element, 'welcome-card');
    const [settings] = findByClass(view.element, 'settings-card');
    expect([welcome.hidden, settings.hidden]).toEqual([false, true]);
    expect(welcome.textContent).toContain(
      'Sleep well and become a centaur. Let AI run your nights and become a reverse centaur.',
    );
    expect(findByClass(welcome, 'comparison-portrait')).toHaveLength(2);

    findButton(welcome, 'Watch the 90-second tour').click();
    expect(tours).toBe(1);
    findButton(welcome, 'Set up my stable').click();
    expect([welcome.hidden, settings.hidden]).toEqual([true, false]);
    // Removed, not hidden: their SVG ids would clash with the avatar's.
    expect(findByClass(welcome, 'comparison-portrait')).toHaveLength(0);
  });

  test('shows neither welcome nor form once onboarded', () => {
    const view = createSettingsView({
      currentPreferences: () => ({ nightModeOverride: 'auto', festiveSweater: false }),
      onSaved: async () => {},
      startDemoTour: () => {},
    });
    view.render(model({ dashboard: { profile: { ...newcomer, onboarded: true } as never } }));
    expect(findByClass(view.element, 'welcome-card')[0].hidden).toBe(true);
    expect(findByClass(view.element, 'settings-card')[0].hidden).toBe(true);
  });
});

describe('bedtime front door', () => {
  test('offers Operation Lullaby only at night, and never during an emergency', () => {
    const chosen: string[] = [];
    const card = createLullabyCard({
      openLullaby: () => chosen.push('lullaby'),
      readSomething: () => chosen.push('reading'),
    });
    card.render(model());
    expect(fake(card.element).hidden).toBe(true);
    card.render(model({ nightMode: true }));
    expect(fake(card.element).hidden).toBe(false);
    findButton(card.element, 'Tuck me in').click();
    findButton(card.element, 'Read me something').click();
    expect(chosen).toEqual(['lullaby', 'reading']);

    const crisis = turn('9', { distressLevel: 'acute_crisis' });
    card.render(model({ nightMode: true, dashboard: { coachHistory: [crisis] } }));
    expect(fake(card.element).hidden).toBe(true);
  });

  test('folds research and reading until they are asked for', () => {
    const companion = createCompanion({ openLullaby: () => {} });
    companion.render(model({ nightMode: true }));
    const [fold] = findByClass(companion.element, 'companion-fold');
    expect(fold.open).toBe(false);
    companion.openReading();
    expect(fold.open).toBe(true);
  });

  test('keeps a half-typed idea in sight as night falls', () => {
    const inbox = createIdeaInbox({ onCaptured: () => {}, onChanged: async () => {} });
    const [manual] = findByClass(inbox.element, 'manual-capture');
    inbox.render(model({ nightMode: true }));
    expect(manual.open).toBe(false);

    const typed = createIdeaInbox({ onCaptured: () => {}, onChanged: async () => {} });
    typed.render(model());
    type(findAll(typed.element, 'input')[0], 'Lantern app');
    typed.render(model({ nightMode: true }));
    expect(findByClass(typed.element, 'manual-capture')[0].open).toBe(true);
  });

  test('lists the latest three nights and folds the earlier ones', () => {
    const history = createSleepHistory({ editReport: () => {}, onDeleted: async () => {} });
    const recentReports = ['27', '26', '25', '24', '23'].map((day) => night(`2026-12-${day}`));
    history.render(model({ dashboard: { recentReports } }));
    const [latest, earlier] = findAll(history.element, 'ol');
    expect([latest.children.length, earlier.children.length]).toEqual([3, 2]);
    expect(fake(history.element).textContent).toContain('Earlier nights (2)');
  });
});

describe('idempotent idea capture', () => {
  test('ids are reused for the same intent and rotate on demand', () => {
    const ids = createClientRequestIds();
    const first = ids.idFor('a');
    expect(ids.idFor('a')).toBe(first);
    expect(ids.idFor('b')).not.toBe(first);
    const second = ids.idFor('b');
    ids.rotate();
    expect(ids.idFor('b')).not.toBe(second);
  });

  function inbox() {
    const view = createIdeaInbox({ onCaptured: () => {}, onChanged: async () => {} });
    const form = findAll(view.element, 'form')[0];
    const [title, nextStep] = findAll(form, 'input');
    const [essence] = findAll(form, 'textarea');
    return {
      async park(name: string) {
        type(title, name);
        type(essence, 'gist');
        type(nextStep, 'sketch it');
        form.dispatch('submit');
        await settled();
      },
      clear() {
        for (const control of [title, essence, nextStep]) {
          type(control, '');
        }
      },
    };
  }

  const saved = (body: Record<string, unknown>) => ({
    idea: { id: 'idea-1', ...body },
    closureMessage: 'Parked.',
  });

  test('a failed save is retried with the same id, and the next note gets a new one', async () => {
    let online = false;
    const sent = serve(({ body }) => (online ? saved(body) : new Error('offline')));
    const { park } = inbox();
    await park('Sleep game');
    online = true;
    await park('Sleep game');
    await park('Moss atlas');
    const ids = sent.map(({ body }) => body.clientRequestId);
    expect(ids[0]).toBeString();
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
  });

  test('emptying the form starts a new note', async () => {
    const sent = serve(() => new Error('offline'));
    const { park, clear } = inbox();
    await park('Sleep game');
    clear();
    await park('Moss atlas');
    expect(sent[1].body.clientRequestId).not.toBe(sent[0].body.clientRequestId);
  });

  test('a retry answered with an earlier save brings it up to the latest wording', async () => {
    const sent = serve(({ method, body }) =>
      method === 'PATCH'
        ? { idea: body }
        : saved({ title: 'Sleep game', essence: 'gist', morningNextStep: 'sketch it' }),
    );
    await inbox().park('Sleep game, but with horses');
    expect(sent[1]).toMatchObject({
      method: 'PATCH',
      path: '/api/ideas/idea-1',
      body: { title: 'Sleep game, but with horses' },
    });
  });
});

const CAMEO: MareCameo = {
  id: 'bedtime',
  dossierLabel: 'Office of Pillow Safety',
  mareLine: 'This raises grave safety concerns.',
  stablekeeperOverrule: 'Overruled.',
};

function reply(change: Partial<CoachMessageResult> = {}): CoachMessageResult {
  return {
    turn: turn('9'),
    uiAction: null,
    capturedIdea: null,
    research: null,
    bedtimeContent: null,
    suggestedAction: 'none',
    fallbackNotice: null,
    safetyNotice: null,
    providerError: null,
    history: [turn('9')],
    profileId: 'local',
    profileRevision: 1,
    ...change,
  };
}

function turn(id: string, change: Partial<CoachTurn> = {}): CoachTurn {
  return {
    id,
    profileId: 'local',
    role: 'assistant',
    content: `reply ${id}`,
    mode: 'auto',
    sourceMode: 'sprites_gateway',
    providerModel: 'gpt-6.1-terra',
    distressLevel: 'none',
    tone: 'playful',
    capturedIdeaId: null,
    offerLullaby: false,
    recommendProfessionalSupport: false,
    cameo: null,
    createdAt: '2026-12-27T23:00:00Z',
    ...change,
  };
}

describe('coach card', () => {
  const coachWith = (history: CoachTurn[], change: ModelChange = {}) => {
    let opened = 0;
    const view = createCoachView({ onReply: async () => {}, openLullaby: () => (opened += 1) });
    view.render(model({ ...change, dashboard: { coachHistory: history, ...change.dashboard } }));
    return { view, opened: () => opened };
  };

  test('shows three turns, with one referral, saved badge and lullaby consent', () => {
    const { view, opened } = coachWith(
      [
        turn('1'),
        turn('2', { recommendProfessionalSupport: true }),
        turn('3', { role: 'user' }),
        turn('4', {
          capturedIdeaId: 'idea-1',
          recommendProfessionalSupport: true,
          offerLullaby: true,
        }),
      ],
      { nightMode: true },
    );
    expect(findByClass(view.element, 'coach-turn')).toHaveLength(3);
    expect(findByClass(view.element, 'support-note')).toHaveLength(1);
    expect(findByClass(view.element, 'badge-saved')[0].textContent).toContain(
      'Saved to Morning Inbox',
    );
    expect(findByClass(view.element, 'coach-source')[0].textContent).toBe('OpenAI · gpt-6.1-terra');
    findButton(view.element, 'Authorize Operation Lullaby').click();
    expect(opened()).toBe(1);
  });

  test('a bedtime cameo appears when playful and calm, and never on a hard night', () => {
    const history = [turn('1', { cameo: CAMEO, sourceMode: 'direct_api' })];
    const cameos = (change: ModelChange) =>
      findByClass(coachWith(history, change).view.element, 'mare-cameo').length;
    expect(cameos({ nightMode: true })).toBe(1);
    expect(cameos({ distressed: true })).toBe(0);
    expect(cameos({ quietClosure: true })).toBe(0);
    expect(cameos({ dashboard: { profile: { playfulMode: false } as never } })).toBe(0);
    const { view } = coachWith(history);
    view.render(model({ quietClosure: true, dashboard: { coachHistory: history } }));
    expect(findByClass(view.element, 'mare-cameo')).toHaveLength(0);
  });

  test('a scenario chip sends once per tap and a retry keeps its request id', async () => {
    let online = false;
    const sent = serve(() =>
      online ? reply({ suggestedAction: 'operation_lullaby' }) : new Error('offline'),
    );
    const { view } = coachWith([], { nightMode: true });
    const chip = findButton(view.element, COACH_SCENARIOS.night[1]);
    chip.click();
    chip.click();
    await settled();
    online = true;
    chip.click();
    await settled();
    expect(sent).toHaveLength(2);
    expect(sent[0].body).toMatchObject({
      message: COACH_SCENARIOS.night[1],
      mode: 'wind_down',
      nightMode: true,
    });
    expect(sent[1].body.clientRequestId).toBe(sent[0].body.clientRequestId);
    view.render(model({ nightMode: true, dashboard: { coachHistory: [turn('9')] } }));
    expect(findButton(view.element, 'Authorize Operation Lullaby')).toBeDefined();
  });

  const badge = (history: CoachTurn[], dashboard: Partial<DashboardState> = {}) =>
    findByClass(coachWith(history, { dashboard }).view.element, 'coach-source')[0].textContent;

  const openAiReady = {
    connectors: {
      llm: { mode: 'sprites_gateway', configured: true, model: 'gpt-6.1-terra' },
    },
  } as unknown as Partial<DashboardState>;

  test('the badge names who wrote the latest reply, not merely what is configured', () => {
    expect(badge([turn('1', { sourceMode: 'direct_api', providerModel: 'gpt-next' })])).toBe(
      'OpenAI · gpt-next',
    );
    expect(badge([turn('1', { providerModel: null })])).toBe('Earlier reply (provider unrecorded)');
    expect(badge([turn('1', { sourceMode: 'demo_scripted' })], openAiReady)).toBe('Scripted Demo');
    expect(badge([turn('1', { sourceMode: 'deterministic_safety' })], openAiReady)).toBe(
      'Safety Guidance (Offline)',
    );
    expect(badge([], openAiReady)).toBe('OpenAI Ready · gpt-6.1-terra');
    expect(badge([], { ...openAiReady, demoActive: true })).toBe('Scripted Demo');
    expect(badge([])).toBe('OpenAI Unavailable');
    expect(badge([turn('1', { role: 'user', sourceMode: 'user_input' })])).toBe(
      'OpenAI Unavailable',
    );
  });

  test('a failed reply shows the server error, adds no turn and keeps the controls usable', async () => {
    serve(() => failure(502, 'coach_provider_error', 'OpenAI could not complete that reply.'));
    const { view } = coachWith([turn('1')]);
    const [input] = findAll(view.element, 'input');
    type(input, 'Still awake');
    findAll(view.element, 'form')[0].dispatch('submit');
    await settled();
    const status = findByClass(view.element, 'status-line')[0];
    expect(status.textContent).toBe('OpenAI could not complete that reply.');
    expect(status.dataset.tone).toBe('error');
    expect(findByClass(view.element, 'coach-turn')).toHaveLength(1);
    expect(input.value).toBe('Still awake');
    expect(findButton(view.element, 'Send').disabled).toBe(false);
  });

  test('immediate danger shows safety guidance, with no Mare, lullaby or sleep referral', () => {
    const crisis = turn('9', {
      sourceMode: 'deterministic_safety',
      providerModel: null,
      distressLevel: 'acute_crisis',
      cameo: CAMEO,
      offerLullaby: true,
      recommendProfessionalSupport: true,
    });
    const { view } = coachWith([]);
    view.showReply(
      reply({
        turn: crisis,
        suggestedAction: 'urgent_support',
        safetyNotice: 'Call your local emergency number now.',
        providerError: 'OpenAI is unavailable.',
      }),
    );
    view.render(model({ dashboard: { coachHistory: [crisis] } }));
    const [alert] = findByClass(view.element, 'safety-notice');
    expect(alert.getAttribute('role')).toBe('alert');
    // Operator detail stays out of the emergency alert; the status says what failed in plain words.
    expect(alert.textContent).toBe('Call your local emergency number now.');
    expect(findByClass(view.element, 'status-line')[0].textContent).toBe(
      'The AI coach could not answer just now, so this is built-in safety guidance.',
    );
    expect(findByClass(view.element, 'mare-cameo')).toHaveLength(0);
    expect(findByClass(view.element, 'support-note')).toHaveLength(0);
    expect(() => findButton(view.element, 'Authorize Operation Lullaby')).toThrow();

    const companion = createCompanion({ openLullaby: () => {} });
    companion.render(model({ dashboard: { coachHistory: [crisis] } }));
    expect(findButton(companion.element, 'Operation Lullaby').hidden).toBe(true);
    companion.render(model({ dashboard: { coachHistory: [crisis, turn('10')] } }));
    expect(findButton(companion.element, 'Operation Lullaby').hidden).toBe(false);
  });

  test('in immediate danger the alert stands above a short exchange without casual prompts', () => {
    const message = turn('8', { role: 'user', distressLevel: 'acute_crisis' });
    const crisis = turn('9', { distressLevel: 'acute_crisis', sourceMode: 'deterministic_safety' });
    const history = [turn('7'), message, crisis];
    const { view } = coachWith([]);
    view.showReply(reply({ turn: crisis, safetyNotice: 'Call now.' }));
    view.render(model({ dashboard: { coachHistory: history } }));

    const elements = fake(view.element).descendants();
    const [alert] = findByClass(view.element, 'safety-notice');
    const [turns] = findByClass(view.element, 'coach-turns');
    expect(elements.indexOf(alert)).toBeLessThan(elements.indexOf(turns));
    expect(turns.descendants()).not.toContain(alert);
    expect(findByClass(turns, 'eyebrow').map((eyebrow) => eyebrow.textContent)).toEqual([
      'You',
      'Urgent support',
    ]);
    const [chips] = findByClass(view.element, 'chip-group');
    expect(chips.hidden).toBe(true);

    view.render(model({ dashboard: { coachHistory: [...history, turn('10')] } }));
    expect(chips.hidden).toBe(false);
    expect(findByClass(view.element, 'safety-notice')).toHaveLength(0);
  });

  test('says what still works only when the coach itself is unavailable', async () => {
    const answers = [
      failure(400, 'invalid_request', 'Message is too long.'),
      failure(503, 'openai_unavailable', 'OpenAI is not configured.'),
    ];
    serve(() => answers.shift());
    const { view } = coachWith([]);
    const hint = () =>
      findByClass(view.element, 'hint').find((line) =>
        line.textContent.startsWith('Check-ins and your Morning Inbox'),
      );
    findButton(view.element, 'Review my Morning Inbox').click();
    await settled();
    expect(hint()?.hidden).toBe(true);
    findButton(view.element, 'Review my Morning Inbox').click();
    await settled();
    expect(hint()?.hidden).toBe(false);
  });

  test('offers daytime scenarios by day and wind-down scenarios at night', async () => {
    const sent = serve(() => reply());
    const { view } = coachWith([]);
    const chips = () => findByClass(view.element, 'chip-button').map((chip) => chip.textContent);
    const placeholder = () => findAll(view.element, 'input')[0].getAttribute('placeholder');
    expect(chips()).toEqual(COACH_SCENARIOS.day);
    expect(placeholder()).toBe('Ask about sleep, habits, or your Morning Inbox');
    findButton(view.element, 'Review my Morning Inbox').click();
    await settled();
    expect(sent[0].body).toMatchObject({ mode: 'auto', nightMode: false });

    view.render(model({ nightMode: true }));
    expect(chips()).toEqual(COACH_SCENARIOS.night);
    expect(placeholder()).toBe('What is keeping you up?');
  });
});

const LULLABY: LullabyResult = {
  id: 'lullaby-1',
  title: 'Tuck In the Subagents',
  introLine: 'The laptop is warm.',
  closingLine: 'Sleep now.',
  verses: ['Hush, little linter.', 'Rest, small build.'],
  audioUrl: '/api/audio/lullaby-1',
  audioSource: 'speechify_tts',
  durationSeconds: 24,
  defaultVolume: 0.35,
  timerSeconds: 90,
  rightsNote: 'Original.',
  fallbackNotice: null,
};

describe('Operation Lullaby overlay', () => {
  function overlay() {
    let now = 0;
    let tick: (() => void) | null = null;
    const activity: boolean[] = [];
    let refreshes = 0;
    const view = createLullabyOverlay({
      onActiveChange: (active) => activity.push(active),
      onRefreshView: () => (refreshes += 1),
      clock: {
        now: () => now,
        every(_, run) {
          tick = run;
          return () => {
            tick = null;
          };
        },
      },
    });
    return {
      view,
      activity,
      refreshes: () => refreshes,
      ticking: () => tick !== null,
      advance(seconds: number) {
        now += seconds * 1000;
        tick?.();
      },
      async begin(choice: 'Begin with soft audio' | 'Quiet text only') {
        view.open();
        findButton(view.element, choice).click();
        await settled();
      },
      audio: () => findAll(view.element, 'audio')[0],
      text: () => fake(view.element).textContent,
    };
  }

  test('nothing is requested until the user chooses, and cancelling requests nothing', () => {
    const sent = serve(() => LULLABY);
    const { view, activity, text } = overlay();
    view.open();
    expect(text()).toContain('Play soft lullaby audio (35% volume) or quiet text only?');
    findButton(view.element, 'Cancel').click();
    expect(sent).toHaveLength(0);
    expect(activity).toEqual([true, false]);
    expect(view.active).toBe(false);
  });

  test('soft audio plays once at 35%, fades out and settles with nothing to replay', async () => {
    const sent = serve(() => LULLABY);
    const lullaby = overlay();
    await lullaby.begin('Begin with soft audio');
    expect(sent[0]).toMatchObject({ path: '/api/lullaby', body: { includeAudio: true } });
    const audio = lullaby.audio();
    expect(audio.getAttribute('src')).toBe('/api/audio/lullaby-1');
    expect(audio.hasAttribute('loop')).toBe(false);
    expect(audio.volume).toBe(LULLABY_VOLUME.initial);
    const slider = findAll(lullaby.view.element, 'input')[0];
    expect(slider.getAttribute('max')).toBe('60');
    expect(findButton(lullaby.view.element, 'Stop & close')).toBeDefined();

    audio.duration = 24;
    audio.currentTime = 22;
    lullaby.advance(1);
    expect(audio.volume).toBeCloseTo(LULLABY_VOLUME.initial / 2);
    audio.currentTime = 24;
    lullaby.advance(1);
    expect(audio.paused).toBe(true);
    expect(lullaby.ticking()).toBe(false);
    expect(lullaby.text()).toContain('The stable is dark. Goodnight.');
    expect(findAll(lullaby.view.element, 'button').map((button) => button.textContent)).toEqual([
      'Return to stable',
    ]);
  });

  test('the sleep timer ends a text-only session without any audio', async () => {
    const sent = serve(() => LULLABY);
    const lullaby = overlay();
    await lullaby.begin('Quiet text only');
    expect(sent[0].body.includeAudio).toBe(false);
    expect(lullaby.audio()).toBeUndefined();
    expect(lullaby.text()).toContain('Hush, little linter.');
    lullaby.advance(30);
    expect(lullaby.text()).toContain('Sleep timer 1:00');
    lullaby.advance(60);
    expect(lullaby.text()).toContain('The stable is dark. Goodnight.');
  });

  test('a blocked autoplay falls back to the words', async () => {
    serve(() => LULLABY);
    FakeElement.playResult = () => Promise.reject(new Error('NotAllowedError'));
    const lullaby = overlay();
    await lullaby.begin('Begin with soft audio');
    expect(lullaby.audio()).toBeUndefined();
    expect(lullaby.text()).toContain('Your browser kept the audio off.');
    expect(lullaby.text()).toContain('Rest, small build.');
    expect(lullaby.ticking()).toBe(true);
  });

  const speechFailure = () =>
    failure(503, 'speechify_unavailable', 'Speechify narration is not available.');

  test('a narration failure is reported, and quiet text is one click away', async () => {
    const sent = serve(({ body }) =>
      body.includeAudio ? speechFailure() : { ...LULLABY, audioUrl: null },
    );
    const lullaby = overlay();
    await lullaby.begin('Begin with soft audio');
    const alert = findAll(lullaby.view.element, 'p').find(
      (paragraph) => paragraph.getAttribute('role') === 'alert',
    );
    expect(alert?.textContent).toBe(
      'Voice narration isn’t available right now — you can still unwind in quiet text mode.',
    );
    // The provider's own words stay one disclosure away.
    expect(findAll(lullaby.view.element, 'details')[0].textContent).toContain(
      'Speechify narration is not available.',
    );
    expect(lullaby.audio()).toBeUndefined();
    expect(lullaby.text()).not.toContain('Hush, little linter.');
    findButton(lullaby.view.element, 'Continue in quiet text mode').click();
    await settled();
    expect(sent.map(({ body }) => body.includeAudio)).toEqual([true, false]);
    expect(lullaby.text()).toContain('Hush, little linter.');
  });

  test('a narration failure can be dismissed, and a text failure offers nothing to retry', async () => {
    serve(speechFailure);
    const lullaby = overlay();
    await lullaby.begin('Begin with soft audio');
    findButton(lullaby.view.element, 'Dismiss').click();
    expect(lullaby.view.active).toBe(false);

    await lullaby.begin('Quiet text only');
    expect(findAll(lullaby.view.element, 'button').map((button) => button.textContent)).toEqual([
      'Dismiss',
    ]);
  });

  test('an out-of-date profile offers a refresh instead of another attempt', async () => {
    serve(() =>
      failure(409, 'profile_changed', 'The active profile changed. Refresh the page to continue.'),
    );
    const lullaby = overlay();
    await lullaby.begin('Begin with soft audio');
    expect(lullaby.text()).toContain('Refresh the page to continue.');
    findButton(lullaby.view.element, 'Refresh view').click();
    expect(lullaby.refreshes()).toBe(1);
    expect(lullaby.view.active).toBe(false);
  });

  test('plays the demo recording, and nothing from an untrusted address', async () => {
    let audioUrl = '/demo-lullaby.mp3';
    serve(() => ({ ...LULLABY, audioUrl, audioSource: 'demo_audio' }));
    const lullaby = overlay();
    await lullaby.begin('Begin with soft audio');
    expect(lullaby.audio().getAttribute('src')).toBe('/demo-lullaby.mp3');
    lullaby.view.close();

    audioUrl = 'https://example.org/demo-lullaby.mp3';
    await lullaby.begin('Begin with soft audio');
    expect(lullaby.audio()).toBeUndefined();
    expect(lullaby.text()).toContain('No audio is available tonight.');
  });

  test('stop releases the audio, and a late reply cannot reopen a closed session', async () => {
    serve(() => LULLABY);
    const lullaby = overlay();
    await lullaby.begin('Begin with soft audio');
    const audio = lullaby.audio();
    findButton(lullaby.view.element, 'Stop & close').click();
    expect(audio.paused).toBe(true);
    expect(audio.hasAttribute('src')).toBe(false);
    expect(lullaby.view.active).toBe(false);

    lullaby.view.open();
    findButton(lullaby.view.element, 'Begin with soft audio').click();
    lullaby.view.close();
    await settled();
    expect(lullaby.text()).toBe('');
    expect(lullaby.ticking()).toBe(false);
  });
});

describe('demo showcase bar', () => {
  const beat = (step: DemoStepNumber, showComparison: boolean): DemoBeatInfo => ({
    step,
    totalSteps: 8,
    title: `Beat ${step}`,
    caption: `Caption ${step}`,
    highlightFeature: 'avatar',
    showComparison,
    suggestedResearchObstacle: null,
    suggestedBedtimeInterest: null,
    triggerLullabyOffer: step === 8,
  });

  test('labels simulated data, tracks the step and compares the two developers', async () => {
    let current = model();
    const sent = serve(({ path, body }) => {
      const step = body.step as DemoStepNumber;
      return path === '/api/demo/exit'
        ? { exited: true, dashboard: model().dashboard }
        : {
            beat: beat(step, step === 2 || step === 5),
            dashboard: model({ dashboard: { demoActive: true, demoStep: step } }).dashboard,
            coachResult: null,
            researchResult: null,
            bedtimeResult: null,
          };
    });
    const bar = createDemoBar({
      async onStep({ dashboard }) {
        current = model({ dashboard });
        bar.render(current);
      },
      async onExit(dashboard) {
        current = model({ dashboard });
        bar.render(current);
      },
      openLullaby: () => {},
      showHighlight: () => {},
    });
    bar.render(current);
    expect(fake(bar.element).hidden).toBe(true);

    bar.goToStep(2);
    await settled();
    const text = () => fake(bar.element).textContent;
    expect(fake(bar.element).hidden).toBe(false);
    expect(text()).toContain('Simulated Demo Data');
    expect(text()).toContain('Step 2 / 8 · Beat 2');
    expect(text()).toContain('3 a.m. AI-Supervised Dev (Reverse Centaur)');
    expect(text()).toContain('Well-Rested Dev (True Centaur)');
    expect(
      findByClass(bar.element, 'comparison-portrait').map(
        (portrait) => portrait.getAttribute('data-svg')?.match(/data-stage="(\w+)"/)?.[1],
      ),
    ).toEqual(['reverse_centaur', 'true_centaur']);
    const pills = findByClass(bar.element, 'step-pill');
    expect(pills).toHaveLength(8);
    expect(pills.map((pill) => pill.getAttribute('aria-current'))[1]).toBe('step');

    findButton(bar.element, 'Next').click();
    await settled();
    expect(sent.at(-1)?.body.step).toBe(3);
    expect(findByClass(bar.element, 'comparison-portrait')).toHaveLength(0);

    pills[7].click();
    await settled();
    expect(findButton(bar.element, 'Next').disabled).toBe(true);
    expect(findButton(bar.element, 'Authorize Operation Lullaby')).toBeDefined();

    findButton(bar.element, 'Exit demo').click();
    await settled();
    expect(sent.at(-1)).toMatchObject({ method: 'POST', path: '/api/demo/exit' });
    expect(fake(bar.element).hidden).toBe(true);
  });
});

describe('profile-bound writes', () => {
  const dashboardAt = (id: string, profileRevision: number) =>
    model({ dashboard: { profile: { id } as never, profileRevision } }).dashboard;
  const bound = (profileId: string, revision: number) => ({
    'X-RCPP-Profile-Id': profileId,
    'X-RCPP-Profile-Revision': String(revision),
  });
  const changed = () => failure(409, 'profile_changed', 'The active profile changed.');

  test('every write names the profile on screen, but entering and leaving the demo do not', async () => {
    const sent = serve(({ path }) =>
      path === '/api/dashboard'
        ? dashboardAt('local', 3)
        : path === '/api/demo/step'
          ? {
              beat: {},
              dashboard: dashboardAt('demo:a', 4),
              coachResult: null,
              researchResult: null,
              bedtimeResult: null,
            }
          : path === '/api/demo/exit'
            ? { exited: true, dashboard: dashboardAt('local', 5) }
            : { deleted: true },
    );
    await api.getDashboard();
    await api.deleteIdea('one');
    await api.showDemoStep(1);
    await api.deleteMemory('two');
    await api.exitDemo();
    await api.deleteCheckIn(TODAY);

    expect(sent[1].headers).toMatchObject(bound('local', 3));
    expect(sent[2].headers).not.toHaveProperty('X-RCPP-Profile-Id');
    expect(sent[3].headers).toMatchObject(bound('demo:a', 4));
    expect(sent[4].headers).not.toHaveProperty('X-RCPP-Profile-Id');
    expect(sent[5].headers).toMatchObject(bound('local', 5));
  });

  test('a late coach reply does not point writes back at the profile or older revision it came from', async () => {
    const sent = serve(({ path }) =>
      path === '/api/coach/message'
        ? reply({ profileId: 'demo:a', profileRevision: 4 })
        : { deleted: true },
    );
    api.setProfileContext('local', 5);
    await api.sendCoachMessage({ message: 'hello' });
    await api.deleteIdea('one');
    expect(sent[1].headers).toMatchObject(bound('local', 5));

    const sameProfileSent = serve(({ path }) =>
      path === '/api/coach/message'
        ? reply({ profileId: 'local', profileRevision: 1 })
        : { deleted: true },
    );
    api.setProfileContext('local', 2);
    await api.sendCoachMessage({ message: 'hello again' });
    await api.deleteIdea('two');
    expect(sameProfileSent[1].headers).toMatchObject(bound('local', 2));
  });

  test('reset confirms the profile in the body and headers, then follows the new revision', async () => {
    const sent = serve(({ path }) =>
      path === '/api/privacy/reset'
        ? { reset: true, scope: 'demo', dashboard: dashboardAt('demo:a', 8) }
        : { deleted: true },
    );
    api.setProfileContext('local', 2);
    await api.resetAllData('demo:a', 7);
    await api.deleteIdea('one');
    expect(sent[0].body).toEqual({ confirm: true, profileId: 'demo:a', profileRevision: 7 });
    expect(sent[0].headers).toMatchObject(bound('demo:a', 7));
    expect(sent[1].headers).toMatchObject(bound('demo:a', 8));
  });

  test('a refused write reports the profile change once, with its code and status', async () => {
    serve(changed);
    let warnings = 0;
    api.onProfileChanged(() => (warnings += 1));
    api.setProfileContext('local', 1);
    const error = await api.deleteIdea('one').catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ code: 'profile_changed', status: 409 });
    expect(warnings).toBe(1);
  });

  test('a refused write leaves the explaining to the page-wide banner', async () => {
    serve(() => failure(409, 'profile_changed', 'Your active profile changed.'));
    const view = createCheckInView({ onSaved: async () => {} });
    view.render(model({ reports: [night(TODAY)] }));
    findAll(view.element, 'form')[0].dispatch('submit');
    await settled();
    expect(findByClass(view.element, 'status-line')[0].textContent).toBe('');
  });

  test('no warning for a refused write once the page has already moved on', async () => {
    serve(changed);
    let warnings = 0;
    api.onProfileChanged(() => (warnings += 1));
    api.setProfileContext('demo:a', 4);
    const late = api.sendCoachMessage({ message: 'hello' }).catch(() => {});
    api.setProfileContext('local', 5);
    await late;
    expect(warnings).toBe(0);
  });

  test('errors without a server explanation still carry a code and status', async () => {
    serve(() => new Response('bad gateway', { status: 502 }));
    expect(await api.getDashboard().catch((caught: unknown) => caught)).toMatchObject({
      code: 'unknown_error',
      status: 502,
    });
    serve(() => new Error('offline'));
    expect(await api.getDashboard().catch((caught: unknown) => caught)).toMatchObject({
      code: 'network_error',
      status: 0,
    });
  });
});

describe('memory and privacy dialog', () => {
  function privacyDialog(dashboard: Partial<DashboardState>) {
    const resets: string[] = [];
    const view = createMemoryPrivacyView({
      onChanged: async () => {},
      async onReset({ scope }) {
        resets.push(scope);
      },
    });
    view.render(model({ dashboard }));
    return { view, resets, text: () => fake(view.element).textContent };
  }

  test('in the demo, the reset is labelled and sent as demo-only', async () => {
    const dashboard = {
      demoActive: true,
      profile: { id: 'demo:a' } as never,
      profileRevision: 6,
    };
    const sent = serve(() => ({
      reset: true,
      scope: 'demo',
      dashboard: model({ dashboard }).dashboard,
    }));
    const { view, resets, text } = privacyDialog(dashboard);
    expect(text()).toContain('Reset simulated demo data');
    expect(text()).toContain(
      'Clears only this simulated demo session. Your personal sleep data is never touched.',
    );
    expect(text()).toContain('I understand, reset this demo session');
    expect(text()).not.toContain('erase all of my data');

    const reset = findButton(view.element, 'Reset Demo Data');
    expect(reset.disabled).toBe(true);
    const confirmation = findAll(view.element, 'input').find(
      (input) => input.getAttribute('type') === 'checkbox',
    ) as FakeElement;
    confirmation.checked = true;
    confirmation.dispatch('change');
    reset.click();
    await settled();
    expect(sent[0].body).toEqual({ confirm: true, profileId: 'demo:a', profileRevision: 6 });
    expect(resets).toEqual(['demo']);
  });

  test('never leaves the reset armed once the dialog is closed', () => {
    const { view } = privacyDialog({});
    const confirmation = findAll(view.element, 'input').find(
      (input) => input.getAttribute('type') === 'checkbox',
    ) as FakeElement;
    const reset = findButton(view.element, 'Reset All Personal Data');
    const closings = [
      () => findButton(view.element, 'Close').click(),
      // Escape closes a modal dialog without pressing any button.
      () => fake(view.element).close(),
    ];
    for (const close of closings) {
      view.open();
      confirmation.checked = true;
      confirmation.dispatch('change');
      expect(reset.disabled).toBe(false);
      close();
      view.open();
      expect([confirmation.checked, reset.disabled]).toEqual([false, true]);
    }
  });

  test('in the demo, unused connectors are not reported as broken', () => {
    const { text } = privacyDialog({ demoActive: true });
    expect(text()).toContain('Nothing here touches your personal data.');
    expect(text()).toContain('OpenAI connectionNot used in the scripted tour.');
    expect(text()).toContain('Narration voiceNot used in the scripted tour.');
    expect(text()).not.toContain('Not connected');
  });

  test('outside the demo, it warns that personal data goes, and reports connectors truthfully', () => {
    const offline = privacyDialog({});
    expect(offline.text()).toContain('Erase personal data');
    expect(findButton(offline.view.element, 'Reset All Personal Data')).toBeDefined();
    expect(offline.text()).toContain('OpenAI connectionNot connected.');
    expect(offline.text()).toContain('Narration voiceNot connected.');

    const connected = privacyDialog({
      connectors: {
        exa: { mode: 'sprites_gateway', detail: '' },
        llm: { configured: true, model: 'gpt-6.1-terra', reasoningEffort: 'low', detail: '' },
        tts: { configured: true, detail: '' },
      } as never,
    });
    expect(connected.text()).toContain(
      'OpenAI Responses API (gpt-6.1-terra, low reasoning effort).',
    );
    expect(connected.text()).toContain('Narration voiceConnected.');
  });
});

describe('M3 steward regression guards', () => {
  test('legacy unrecorded turns never display as OpenAI, and night lullaby offers hide in day mode', () => {
    const legacyTurn: CoachTurn = {
      id: 'legacy-1',
      profileId: 'local',
      role: 'assistant',
      content: 'Earlier advice.',
      mode: 'wind_down',
      sourceMode: 'legacy_unrecorded',
      providerModel: null,
      tone: 'playful',
      distressLevel: 'none',
      capturedIdeaId: null,
      offerLullaby: true,
      recommendProfessionalSupport: false,
      cameo: null,
      createdAt: '2026-12-20T01:00:00Z',
    };
    const coach = createCoachView({ onReply: async () => {}, openLullaby: () => {} });
    coach.render(model({ nightMode: true, dashboard: { coachHistory: [legacyTurn] } }));
    const badge = findByClass(coach.element, 'coach-source')[0];
    expect(badge?.textContent).toBe('Earlier reply (provider unrecorded)');
    expect(findAll(coach.element, 'button').map((b) => b.textContent)).toContain(
      'Authorize Operation Lullaby',
    );

    // Switching to Day mode hides the stored night lullaby offer without needing a new message.
    coach.render(model({ nightMode: false, dashboard: { coachHistory: [legacyTurn] } }));
    expect(findAll(coach.element, 'button').map((b) => b.textContent)).not.toContain(
      'Authorize Operation Lullaby',
    );

    // Empty coach list uses daytime copy in day mode.
    coach.render(model({ nightMode: false, dashboard: { coachHistory: [] } }));
    expect(fake(coach.element).textContent).toContain('Morning Inbox');
  });

  test('acute crisis hides demo lullaby offers and avatar commentary while preserving score and recovery', async () => {
    const crisisTurn: CoachTurn = {
      id: 'crisis-1',
      profileId: 'demo:a',
      role: 'assistant',
      content: 'Please call local emergency services now.',
      mode: 'wind_down',
      sourceMode: 'deterministic_safety',
      providerModel: null,
      tone: 'compassionate',
      distressLevel: 'acute_crisis',
      capturedIdeaId: null,
      offerLullaby: false,
      recommendProfessionalSupport: true,
      cameo: null,
      createdAt: '2026-12-26T23:00:00Z',
    };
    const ordinaryTurn: CoachTurn = {
      ...crisisTurn,
      id: 'ok-2',
      content: 'Glad you are feeling steadier today.',
      sourceMode: 'sprites_gateway',
      providerModel: 'gpt-6.1-terra',
      tone: 'playful',
      distressLevel: 'none',
      recommendProfessionalSupport: false,
    };

    const step8Dashboard = model({
      dashboard: { demoActive: true, demoStep: 8, coachHistory: [] },
    }).dashboard;
    serve(() => ({
      beat: {
        step: 8,
        totalSteps: 8,
        title: 'Operation Lullaby',
        caption: 'Time to tuck in.',
        highlightFeature: 'Bedtime Companion',
        showComparison: false,
        suggestedResearchObstacle: null,
        suggestedBedtimeInterest: 'otters',
        triggerLullabyOffer: true,
      },
      dashboard: step8Dashboard,
      coachResult: null,
      researchResult: null,
      bedtimeResult: null,
    }));
    const bar = createDemoBar({
      onStep: async () => {},
      onExit: async () => {},
      openLullaby: () => {},
      showHighlight: () => {},
    });
    bar.goToStep(8);
    await settled();
    bar.render(model({ dashboard: { ...step8Dashboard, coachHistory: [crisisTurn] } }));
    expect(findAll(bar.element, 'button').map((b) => b.textContent)).not.toContain(
      'Authorize Operation Lullaby',
    );

    const feedback: CheckInFeedback = {
      tone: 'playful',
      factualSummary: '4h 0m vs 8h 0m goal · score 30.00 (-20.00).',
      stablekeeperMessage: 'Full horse head achieved. Time to close the lid.',
      tonightNextStep: 'Save one next step and shut the lid.',
      clarificationPrompt: null,
      recommendProfessionalSupport: false,
      stageChanged: true,
    };
    const hero = createAvatarHero({ editReport: () => {} });
    hero.render(
      model({
        distressed: true,
        nightFeedback: { feedback, localDate: '2026-12-26' },
        dashboard: { coachHistory: [crisisTurn] },
      }),
    );
    expect(fake(hero.element).textContent).toContain('4h 0m vs 8h 0m goal');
    expect(fake(hero.element).textContent).not.toContain('Full horse head achieved');
    expect(fake(hero.element).textContent).not.toContain('Save one next step');

    // Recovery on the next ordinary turn restores normal commentary without changing score.
    hero.render(
      model({
        distressed: false,
        nightFeedback: { feedback, localDate: '2026-12-26' },
        dashboard: { coachHistory: [crisisTurn, ordinaryTurn] },
      }),
    );
    expect(fake(hero.element).textContent).toContain('Full horse head achieved');
  });

  test('loadConsistentSnapshot discards mismatched history across demo switch and reset', async () => {
    const personalNote = {
      id: 'rep-local',
      profileId: 'local',
      localDate: '2026-12-26',
      helpfulNote: 'Private personal note',
    } as SleepReport;
    const demoReport = {
      id: 'rep-demo',
      profileId: 'demo:a',
      localDate: '2026-12-21',
      helpfulNote: 'Simulated demo note',
    } as SleepReport;
    let dashCalls = 0;
    let sleepCalls = 0;
    serve(({ path }) => {
      if (path === '/api/dashboard') {
        dashCalls += 1;
        return dashCalls === 1
          ? model({ dashboard: { profile: { id: 'local' } as never, profileRevision: 0 } })
              .dashboard
          : model({
              dashboard: {
                demoActive: true,
                profile: { id: 'demo:a' } as never,
                profileRevision: 1,
                recentReports: [demoReport],
              },
            }).dashboard;
      }
      sleepCalls += 1;
      return sleepCalls === 1
        ? { profileId: 'demo:a', profileRevision: 1, reports: [demoReport] }
        : { profileId: 'demo:a', profileRevision: 1, reports: [demoReport] };
    });
    const switched = await api.loadConsistentSnapshot();
    expect(switched.dashboard.profile.id).toBe('demo:a');
    expect(switched.reports).toEqual([demoReport]);

    // Same-profile reset mismatch falls back to the consistent dashboard snapshot, never mixing stale reports.
    let resetDash = 0;
    serve(({ path }) => {
      if (path === '/api/dashboard') {
        resetDash += 1;
        return model({
          dashboard: {
            profile: { id: 'local' } as never,
            profileRevision: resetDash,
            recentReports: [],
          },
        }).dashboard;
      }
      return { profileId: 'local', profileRevision: 0, reports: [personalNote] };
    });
    const afterReset = await api.loadConsistentSnapshot();
    expect(afterReset.dashboard.profileRevision).toBe(4);
    expect(afterReset.reports).toEqual([]);
  });

  test('loadConsistentSnapshot never rebinds outgoing writes while pending or after failure', async () => {
    api.setProfileContext('local', 0);
    const pendingHistory = Promise.withResolvers<Response>();
    const sent = serve(({ path }) => {
      if (path === '/api/dashboard') {
        return model({
          dashboard: { demoActive: true, profile: { id: 'demo:a' } as never, profileRevision: 1 },
        }).dashboard;
      }
      if (path === '/api/sleep') {
        return pendingHistory.promise;
      }
      return { deleted: true };
    });

    // While background refresh has received the new dashboard but history is still pending:
    const refreshPromise = api.loadConsistentSnapshot().catch(() => null);
    await settled();
    await api.deleteIdea('stale-while-pending');
    expect(sent.at(-1)?.headers).toMatchObject({
      'X-RCPP-Profile-Id': 'local',
      'X-RCPP-Profile-Revision': '0',
    });

    // Even after the history request fails, outgoing writes stay bound to the still-displayed profile:
    pendingHistory.reject(new Error('network down'));
    await refreshPromise;
    await api.deleteIdea('stale-after-failure');
    expect(sent.at(-1)?.headers).toMatchObject({
      'X-RCPP-Profile-Id': 'local',
      'X-RCPP-Profile-Revision': '0',
    });
  });
});
