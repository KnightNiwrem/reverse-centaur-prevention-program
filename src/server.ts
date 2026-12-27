import { dirname, join } from 'node:path';
import {
  SleepDatabase,
  choice,
  InputError,
  inputObject,
  readBoolean,
  parseDemoStep,
  readText,
} from './db/database';
import { buildCheckInFeedback, buildIdeaClosureMessage } from './domain/copy';
import { localDate, isInBedtimeWindow, isInWindDownWindow } from './domain/dates';
import { isInvoluntary, hasRecurringInsomnia, replaySleepHistory } from './domain/progression';
import { DemoController } from './domain/demo';
import { GeminiClient } from './integrations/gemini';
import { OpenAiClient } from './integrations/openai';
import { SpeechifyClient } from './integrations/speechify';
import { StablekeeperCoach } from './integrations/coach';
import { LullabyService } from './integrations/audio';
import type {
  SleepCheckInResponse,
  ApiErrorResponse,
  DashboardState,
  UserProfile,
} from './domain/types';
import { ExaClient } from './integrations/exa';

interface AppOptions {
  dbPath?: string;
  now?: () => Date;
  exaClient?: Pick<ExaClient, 'status' | 'researchSleepObstacle' | 'fetchBedtimeContent'>;
  openaiClient?: Pick<OpenAiClient, 'status' | 'generateCoachJson'>;
  geminiClient?: Pick<GeminiClient, 'status' | 'generateCoachJson' | 'synthesizeTtsWav'>;
  speechifyClient?: Pick<SpeechifyClient, 'status' | 'synthesizeSpeech'>;
  publicDir?: string;
}

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

function errorResponse(status: number, message: string, field?: string) {
  const codes: Record<number, string> = {
    400: 'bad_request',
    404: 'not_found',
    409: 'profile_changed',
    422: 'validation_error',
  };
  const code = codes[status] ?? 'internal_error';
  const body: ApiErrorResponse = {
    error: { code, message, ...(field ? { details: { [field]: message } } : {}) },
  };
  return json(body, status);
}

async function readBody(request: Request) {
  const contentType = request.headers.get('content-type');
  if (contentType && contentType.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new InputError('Expected application/json.', 400);
  }
  let value: unknown;
  try {
    value = await request.json();
  } catch {
    throw new InputError('Invalid JSON.', 400);
  }
  return inputObject(value);
}

function atNight(profile: UserProfile, now: Date) {
  if (profile.nightModeOverride !== 'auto') return profile.nightModeOverride === 'night';
  return isInWindDownWindow(now, profile.timezone, profile.bedtimeStart, profile.bedtimeEnd);
}

async function browserScript() {
  const entry = join(import.meta.dir, 'web/app.ts');
  if (!(await Bun.file(entry).exists())) return '/* The Stablekeeper API is ready. */';
  const result = await Bun.build({ entrypoints: [entry], target: 'browser', format: 'esm' });
  if (!result.success || !result.outputs[0]) throw new Error('Could not build the browser app');
  return result.outputs[0].text();
}

export function createApp(options: AppOptions = {}) {
  const clock = options.now ?? (() => new Date());
  const db = new SleepDatabase(options.dbPath, clock);
  const exa = options.exaClient ?? new ExaClient({ db, now: () => clock().getTime() });
  const openai = options.openaiClient ?? new OpenAiClient({ now: () => clock().getTime() });
  const gemini = options.geminiClient ?? new GeminiClient({ now: () => clock().getTime() });
  const audioCacheDir =
    options.dbPath && options.dbPath !== ':memory:'
      ? join(dirname(options.dbPath), 'audio')
      : options.dbPath === ':memory:'
        ? undefined
        : join(dirname(process.env.RCPP_DB_PATH ?? './data/rcpp.sqlite'), 'audio');
  const speechify =
    options.speechifyClient ??
    new SpeechifyClient({ cacheDir: audioCacheDir, now: () => clock().getTime() });
  const coachBrain: Pick<GeminiClient, 'generateCoachJson'> = {
    async generateCoachJson(context) {
      const fromOpenAi = await openai.generateCoachJson(context);
      if (fromOpenAi) return fromOpenAi;
      return gemini.generateCoachJson(context);
    },
  };
  const coach = new StablekeeperCoach(db, coachBrain, exa);
  const lullaby = new LullabyService(gemini, speechify);
  const demo = new DemoController(db, coach, exa, dashboard);
  const publicDir = options.publicDir ?? join(import.meta.dir, '../public');
  const script = browserScript().catch(() => null);

  async function connectorStatus() {
    const [sources, llmPrimary, models, ttsPrimary] = await Promise.all([
      exa.status(),
      openai.status(),
      gemini.status(),
      speechify.status(),
    ]);
    return {
      ...sources,
      ...models,
      llm: llmPrimary.configured ? llmPrimary : models.llm,
      tts: ttsPrimary.configured ? ttsPrimary : models.tts,
    };
  }

  async function dashboard(now: Date): Promise<DashboardState> {
    const revision = db.revision;
    const connectors = await connectorStatus();
    db.assertRevision(revision);
    const profile = db.getOrCreateProfile();
    const { reports, avatar } = db.getSleepHistory();
    const latest = reports[0];
    const bedtimeWindow = isInBedtimeWindow(
      now,
      profile.timezone,
      profile.bedtimeStart,
      profile.bedtimeEnd,
    );
    return {
      profile,
      avatar,
      recentReports: reports.slice(0, 14),
      ideas: db.listIdeas(),
      memories: db.listMemories(),
      coachHistory: db.coachHistory(),
      connectors,
      ...db.demoState(),
      todayLocalDate: localDate(now, profile.timezone),
      isBedtimeWindow: bedtimeWindow,
      isWindDownWindow: isInWindDownWindow(
        now,
        profile.timezone,
        profile.bedtimeStart,
        profile.bedtimeEnd,
      ),
      latestFeedback: latest
        ? buildCheckInFeedback(latest, avatar, profile, hasRecurringInsomnia(reports, latest))
        : null,
      privacy: {
        storageLocation: 'SQLite on this server, shared by everyone with access to this app.',
        outboundExaPolicy:
          'Research and bedtime requests send only general topic keywords and public source URLs to Exa.',
        outboundLlmPolicy: connectors.llm.configured
          ? `${connectors.llm.detail.startsWith('OpenAI') ? 'OpenAI (gpt-6.1-terra)' : connectors.llm.detail.startsWith('Gemini') ? 'Gemini' : 'The configured AI model'} receives your current coach message, recent editable memories, avatar stage, bedtime window, tone and summary counts. Leave identifying details out of messages and memories.${connectors.tts.configured ? ' Optional Operation Lullaby speech sends only fixed fictional verses.' : ''}`
          : connectors.tts.configured
            ? 'Coach replies stay local. No profile, sleep notes or memories are sent to a model. Optional Operation Lullaby speech sends only fixed fictional verses.'
            : 'Coach replies stay local. No profile, sleep notes or memories are sent to a model.',
        canResetAllData: true,
      },
    };
  }

  async function publicFile(html: boolean) {
    const file = Bun.file(join(publicDir, html ? 'index.html' : 'styles.css'));
    const fallback = html
      ? '<!doctype html><title>Reverse Centaur Prevention Program</title><p>The Stablekeeper API is ready.</p>'
      : '';
    return new Response((await file.exists()) ? file : fallback, {
      headers: { 'Content-Type': html ? 'text/html; charset=utf-8' : 'text/css; charset=utf-8' },
    });
  }

  function supportContext(now: Date) {
    const profile = db.getOrCreateProfile();
    const { avatar, reports } = db.getSleepHistory();
    const distress =
      avatar.recentPoorInvoluntaryCount >= 2 ||
      (!!reports[0] && isInvoluntary(reports[0].causeCategory));
    return { profile, distress, night: atNight(profile, now) };
  }

  const routes: Record<
    string,
    (data: Record<string, unknown>, now: Date) => Response | Promise<Response>
  > = {
    'GET /': () => publicFile(true),
    'GET /styles.css': () => publicFile(false),
    'GET /assets/app.js': async () => {
      const bundle = await script;
      if (bundle === null) return errorResponse(500, 'Browser bundle unavailable.');
      return new Response(bundle, {
        headers: { 'Content-Type': 'text/javascript; charset=utf-8' },
      });
    },
    'GET /api/health': async (_, now) =>
      json({
        status: 'ok',
        version: '1.0.0',
        now: now.toISOString(),
        connectors: await connectorStatus(),
      }),
    'GET /api/integrations/status': async () => json(await connectorStatus()),
    'GET /api/dashboard': async (_, now) => json(await dashboard(now)),
    'PUT /api/profile': (data, now) => {
      const profile = db.updateProfile(data);
      return json({ profile, todayLocalDate: localDate(now, profile.timezone) });
    },
    'GET /api/sleep': () => json(db.getSleepHistory()),
    'POST /api/sleep': (data, now) => {
      const result = db.upsertSleepReport(data, now);
      const { report, avatar } = result;
      const profile = db.getOrCreateProfile();
      const { reports } = db.getSleepHistory();
      const editedEarlierNight = report.localDate !== avatar.lastReportDate;
      const historical = editedEarlierNight
        ? reports.filter((row) => row.localDate <= report.localDate)
        : reports;
      const historicalAvatar = editedEarlierNight ? replaySleepHistory(historical).avatar : avatar;
      const feedback = buildCheckInFeedback(
        report,
        historicalAvatar,
        profile,
        hasRecurringInsomnia(historical, report),
      );
      const latestFeedback = editedEarlierNight
        ? buildCheckInFeedback(
            reports[0],
            avatar,
            profile,
            hasRecurringInsomnia(reports, reports[0]),
          )
        : feedback;
      return json({
        ...result,
        feedback,
        latestFeedback,
        editedEarlierNight,
      } satisfies SleepCheckInResponse);
    },
    'GET /api/coach/history': () => json({ history: db.coachHistory() }),
    'POST /api/coach/message': async (data, now) => {
      return json(await coach.message(data, now, atNight(db.getOrCreateProfile(), now)));
    },
    'POST /api/lullaby': async (data) => {
      const revision = db.revision;
      const result = await lullaby.create(data);
      db.assertRevision(revision);
      db.markClosure();
      return json(result);
    },
    'POST /api/demo/step': async (data, now) =>
      json(await demo.step(parseDemoStep(data.step), now)),
    'POST /api/demo/exit': async (_, now) => json(await demo.exit(now)),
    'GET /api/ideas': () => json({ ideas: db.listIdeas() }),
    'POST /api/ideas': (data, now) => {
      const idea = db.createIdea(data);
      const { profile, distress, night } = supportContext(now);
      if (night) db.markClosure();
      const closureMessage = buildIdeaClosureMessage(
        idea,
        { ...profile, playfulMode: profile.playfulMode && !distress },
        night,
      );
      return json({ idea, closureMessage });
    },
    'GET /api/memories': () => json({ memories: db.listMemories() }),
    'POST /api/memories': (data) => json({ memory: db.createMemory(data) }),
    'POST /api/privacy/reset': async (data, now) => {
      if (data.confirm !== true) throw new InputError('Confirm reset with true.', 422, 'confirm');
      db.resetAllData();
      return json({ reset: true, dashboard: await dashboard(now) });
    },
    'POST /api/research': async (data, now) => {
      const obstacle = readText(data.obstacle, 'obstacle');
      const distressMode =
        data.distressMode === undefined ? false : readBoolean(data.distressMode, 'distressMode');
      const postClosureOrLullaby =
        data.postClosureOrLullaby !== undefined &&
        readBoolean(data.postClosureOrLullaby, 'postClosureOrLullaby');
      const { profile, distress } = supportContext(now);
      return json(
        await exa.researchSleepObstacle(obstacle, {
          distressMode: distressMode || distress,
          playfulMode: profile.playfulMode,
          forceCameo:
            data.forceCameo === undefined ? undefined : readBoolean(data.forceCameo, 'forceCameo'),
          postClosureOrLullaby: db.recentlyClosed() || postClosureOrLullaby,
        }),
      );
    },
    'POST /api/bedtime-content': async (data) => {
      const interest =
        data.interest === undefined ? '' : readText(data.interest, 'interest', 500, true);
      const kind =
        data.kind === undefined
          ? 'any'
          : choice(data.kind, 'kind', ['any', 'story', 'poem', 'fact']);
      return json(await exa.fetchBedtimeContent(interest, kind));
    },
  };

  async function handle(request: Request) {
    const path = new URL(request.url).pathname;
    const method = request.method === 'HEAD' ? 'GET' : request.method;
    const audioMatch = /^\/api\/audio\/([^/]+)$/.exec(path);
    if (method === 'GET' && audioMatch) {
      const audio = lullaby.audio(audioMatch[1]);
      if (!audio) return errorResponse(404, 'Audio not found.');
      return new Response(audio.bytes.slice(), {
        headers: {
          'Content-Type': audio.contentType,
          'Cache-Control': 'public, max-age=3600',
          'Content-Length': String(audio.bytes.byteLength),
        },
      });
    }
    const route = routes[`${method} ${path}`];
    const revision = db.revision;
    if (route) {
      const needsBody = method === 'PUT' || (method === 'POST' && path !== '/api/demo/exit');
      const data = needsBody ? await readBody(request) : {};
      db.assertRevision(revision);
      return route(data, clock());
    }
    const match = /^\/api\/(sleep|ideas|memories)\/([^/]+)$/.exec(path);
    if (!match) return errorResponse(404, 'Route not found.');
    const [, resource, id] = match;
    if (request.method === 'DELETE') {
      if (resource === 'sleep') return json(db.deleteSleepReport(id));
      return json({ deleted: resource === 'ideas' ? db.deleteIdea(id) : db.deleteMemory(id) });
    }
    if (request.method === 'PATCH' && resource !== 'sleep') {
      const data = await readBody(request);
      db.assertRevision(revision);
      return json(
        resource === 'ideas'
          ? { idea: db.updateIdea(id, data) }
          : { memory: db.updateMemory(id, data) },
      );
    }
    return errorResponse(404, 'Route not found.');
  }

  return {
    db,
    connectorStatus,
    close: () => db.close(),
    async fetch(request: Request) {
      let response: Response;
      try {
        response = await handle(request);
      } catch (error) {
        response =
          error instanceof InputError
            ? errorResponse(error.status, error.message, error.field)
            : errorResponse(500, 'Unable to complete the request.');
      }
      return request.method === 'HEAD'
        ? new Response(null, { status: response.status, headers: response.headers })
        : response;
    },
  };
}
