import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import type {
  CheckInFeedback,
  CoachTurn,
  DashboardState,
  DemoBeatInfo,
  DemoStepNumber,
  LullabyResult,
  MareCameo,
  SleepReport,
} from '../src/domain/types.ts';
import { createClientRequestIds } from '../src/web/api.ts';
import { formatLocalDate } from '../src/web/format.ts';
import type { ViewModel } from '../src/web/view.ts';
import { createAvatarHero } from '../src/web/views/avatar-hero.ts';
import { createCheckInDrafts, createCheckInView } from '../src/web/views/check-in.ts';
import { COACH_SCENARIOS, createCoachView } from '../src/web/views/coach.ts';
import { createDemoBar } from '../src/web/views/demo-bar.ts';
import { createIdeaInbox } from '../src/web/views/idea-inbox.ts';
import { createLullabyOverlay, LULLABY_VOLUME } from '../src/web/views/lullaby-overlay.ts';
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
  FakeElement.playResult = () => Promise.resolve();
});

interface SentRequest {
  method: string;
  path: string;
  body: Record<string, unknown>;
}

/** Answers each request with `reply`; an `Error` reply imitates a lost connection. */
function serve(reply: (request: SentRequest) => unknown): SentRequest[] {
  const sent: SentRequest[] = [];
  globalThis.fetch = (async (path: string, init: RequestInit) => {
    const request = {
      method: init.method ?? 'GET',
      path,
      body: init.body ? JSON.parse(String(init.body)) : {},
    };
    sent.push(request);
    const payload = reply(request);
    if (payload instanceof Error) {
      throw payload;
    }
    return Response.json(payload);
  }) as typeof fetch;
  return sent;
}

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
      ideas: [],
      connectors: {
        exa: { mode: 'fallback_offline', detail: '' },
        llm: { configured: false, detail: '' },
      },
      demoActive: false,
      demoStep: null,
      demoScenarioLabel: null,
      todayLocalDate: TODAY,
      ...dashboard,
    } as DashboardState,
    reports: [],
    preferences: { nightModeOverride: 'auto', festiveSweater: false },
    nightMode: false,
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

function turn(id: string, change: Partial<CoachTurn> = {}): CoachTurn {
  return {
    id,
    profileId: 'local',
    role: 'assistant',
    content: `reply ${id}`,
    mode: 'auto',
    sourceMode: 'fallback_offline',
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
    const { view, opened } = coachWith([
      turn('1'),
      turn('2', { recommendProfessionalSupport: true }),
      turn('3', { role: 'user' }),
      turn('4', {
        capturedIdeaId: 'idea-1',
        recommendProfessionalSupport: true,
        offerLullaby: true,
      }),
    ]);
    expect(findByClass(view.element, 'coach-turn')).toHaveLength(3);
    expect(findByClass(view.element, 'support-note')).toHaveLength(1);
    expect(findByClass(view.element, 'badge-saved')[0].textContent).toContain(
      'Saved to Morning Inbox',
    );
    expect(findByClass(view.element, 'coach-source')[0].textContent).toBe('Local Stablekeeper');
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
    expect(findByClass(view.element, 'coach-source')[0].textContent).toBe('Live Gemini Coach');
    view.render(model({ quietClosure: true, dashboard: { coachHistory: history } }));
    expect(findByClass(view.element, 'mare-cameo')).toHaveLength(0);
  });

  test('a scenario chip sends once per tap and a retry keeps its request id', async () => {
    let online = false;
    const sent = serve(() =>
      online
        ? {
            turn: turn('9'),
            capturedIdea: null,
            research: null,
            bedtimeContent: null,
            suggestedAction: 'operation_lullaby',
            fallbackNotice: null,
            history: [turn('9')],
          }
        : new Error('offline'),
    );
    const { view } = coachWith([], { nightMode: true });
    const chip = findButton(view.element, COACH_SCENARIOS[1]);
    chip.click();
    chip.click();
    await settled();
    online = true;
    chip.click();
    await settled();
    expect(sent).toHaveLength(2);
    expect(sent[0].body).toMatchObject({
      message: COACH_SCENARIOS[1],
      mode: 'wind_down',
      nightMode: true,
    });
    expect(sent[1].body.clientRequestId).toBe(sent[0].body.clientRequestId);
    view.render(model({ dashboard: { coachHistory: [turn('9')] } }));
    expect(findButton(view.element, 'Authorize Operation Lullaby')).toBeDefined();
  });
});

const LULLABY: LullabyResult = {
  id: 'lullaby-1',
  title: 'Tuck In the Subagents',
  introLine: 'The laptop is warm.',
  closingLine: 'Sleep now.',
  verses: ['Hush, little linter.', 'Rest, small build.'],
  audioUrl: '/api/audio/lullaby-1',
  audioSource: 'gentle_chimes',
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
    const view = createLullabyOverlay({
      onActiveChange: (active) => activity.push(active),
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
