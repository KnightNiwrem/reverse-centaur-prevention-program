import { dirname, join } from 'node:path';
import { ARTWORK_NAMES, artworkNameFromUrlPath } from './domain/artwork';
import {
  SleepDatabase,
  profileChanged,
  type ProfileBinding,
  choice,
  InputError,
  inputObject,
  readBoolean,
  parseDemoStep,
  readText,
} from './db/database';
import { buildCheckInFeedback, buildIdeaClosureMessage } from './domain/copy';
import { localDate, resolveCoachSchedule } from './domain/dates';
import { isInvoluntary, hasRecurringInsomnia, replaySleepHistory } from './domain/progression';
import { DemoController, demoConnectors } from './domain/demo';
import { ProviderError } from './integrations/coach-policy';
import { OpenAiClient } from './integrations/openai';
import { SpeechifyClient } from './integrations/speechify';
import { StablekeeperCoach } from './integrations/coach';
import { LullabyService } from './integrations/audio';
import {
  onboardingStatuses,
  type UserProfile,
  type SleepCheckInResponse,
  type ApiErrorResponse,
  type DashboardState,
  type ConnectorStatusSummary,
} from './domain/types';
import { ExaClient } from './integrations/exa';

interface AppOptions {
  dbPath?: string;
  now?: () => Date;
  exaClient?: Pick<ExaClient, 'status' | 'researchSleepObstacle' | 'fetchBedtimeContent'>;
  openaiClient?: Pick<OpenAiClient, 'status' | 'generate'>;
  speechifyClient?: Pick<SpeechifyClient, 'status' | 'synthesizeSpeech'>;
  publicDir?: string;
}

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

function errorResponse(status: number, message: string, field?: string, explicitCode?: string) {
  const codes: Record<number, string> = {
    400: 'bad_request',
    404: 'not_found',
    409: 'profile_changed',
    422: 'validation_error',
  };
  const code = explicitCode ?? codes[status] ?? 'internal_error';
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

const sessionCookie = 'rcpp_demo_session';
const cookieAttributes = 'HttpOnly; SameSite=Lax; Path=/';

function demoSessionId(request: Request) {
  const cookie = request.headers
    .get('cookie')
    ?.split(';')
    .map((entry) => entry.trim())
    .find((entry) => entry.startsWith(`${sessionCookie}=`));
  const value = cookie?.slice(sessionCookie.length + 1);
  return value && /^[0-9a-f-]{16,64}$/i.test(value) ? value : undefined;
}

function checkHeaders(headers: Headers, binding: ProfileBinding, reset: boolean) {
  const id = headers.get('X-RCPP-Profile-Id');
  const revision = headers.get('X-RCPP-Profile-Revision');
  if (id === null && revision === null) return false;
  if (reset && (!id || !revision)) throw new InputError('Provide profileId and profileRevision.');
  if (id !== binding.profileId || revision !== String(binding.profileRevision)) profileChanged();
  return true;
}

function confirmReset(data: Record<string, unknown>, binding: ProfileBinding, hasHeaders: boolean) {
  if (data.confirm !== true) throw new InputError('Confirm reset with true.', 422, 'confirm');
  if (hasHeaders && !('profileId' in data) && !('profileRevision' in data)) return;
  if (
    typeof data.profileId !== 'string' ||
    !data.profileId ||
    !Number.isSafeInteger(data.profileRevision)
  )
    throw new InputError('Provide profileId and profileRevision.');
  if (data.profileId !== binding.profileId || data.profileRevision !== binding.profileRevision)
    profileChanged();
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
  const exa = options.exaClient ?? new ExaClient({ now: () => clock().getTime() });
  const openai = options.openaiClient ?? new OpenAiClient({ now: () => clock().getTime() });
  const audioCacheDir =
    options.dbPath && options.dbPath !== ':memory:'
      ? join(dirname(options.dbPath), 'audio')
      : options.dbPath === ':memory:'
        ? undefined
        : join(dirname(process.env.RCPP_DB_PATH ?? './data/rcpp.sqlite'), 'audio');
  const speechify =
    options.speechifyClient ??
    new SpeechifyClient({ cacheDir: audioCacheDir, now: () => clock().getTime() });
  const coach = new StablekeeperCoach(db, openai, exa);
  const lullaby = new LullabyService(speechify);
  const demo = new DemoController(db, dashboard);
  const publicDir = options.publicDir ?? join(import.meta.dir, '../public');
  const script = browserScript().catch(() => null);

  async function connectorStatus(): Promise<ConnectorStatusSummary> {
    const [{ exa: source }, llm, tts] = await Promise.all([
      exa.status(),
      openai.status(),
      speechify.status(),
    ]);
    return { exa: source, llm, tts, suno: { configured: false, detail: 'Not enabled.' } };
  }

  function scheduleState(profile: UserProfile, now: Date) {
    const { time, tonightOverride, upcomingOverrides } = resolveCoachSchedule(
      profile,
      db.listScheduleOverrides(profile.id),
      now,
    );
    const { effectiveBedtimeStart, effectiveBedtimeEnd, minutesUntilBedtime } = time;
    return {
      time,
      schedule: {
        tonightOverride,
        upcomingOverrides,
        effectiveBedtimeStart,
        effectiveBedtimeEnd,
        minutesUntilBedtime,
      },
    };
  }

  function dashboard(
    now: Date,
    profileId: string,
    connectors: ConnectorStatusSummary,
  ): DashboardState {
    const profile = db.getOrCreateProfile(profileId);
    const { reports, avatar } = db.getSleepHistory(profileId);
    const latest = reports[0];
    const { time, schedule } = scheduleState(profile, now);
    return {
      profile,
      profileRevision: db.revision(profileId),
      avatar,
      recentReports: reports.slice(0, 14),
      ideas: db.listIdeas(profileId),
      memories: db.listMemories(profileId),
      coachHistory: db.coachHistory(profileId),
      connectors,
      ...db.demoState(profileId),
      ...schedule,
      todayLocalDate: time.localDate,
      isBedtimeWindow: time.inBedtimeWindow,
      isWindDownWindow: time.inWindDownWindow,
      latestFeedback: latest
        ? buildCheckInFeedback(latest, avatar, profile, hasRecurringInsomnia(reports, latest))
        : null,
      privacy: {
        storageLocation:
          'Stored on this server in SQLite. Anyone who can open this app shares the same personal data; each demo session has separate simulated data.',
        outboundExaPolicy:
          'Research and bedtime requests send only general topic keywords and public source URLs to Exa.',
        outboundLlmPolicy:
          'The demo tour uses scripted examples and pre-recorded audio. Interactive coach messages can send OpenAI your message, sleep settings, schedule adjustments and notes, local time, recent check-ins, avatar progress, saved memories, open idea titles, recent chat, and relevant research — please leave out personal identifying details. Speechify narration only ever sends fixed lullaby lyrics.',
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

  async function artworkFile(name: string) {
    const file = Bun.file(join(publicDir, 'art', `${name}.webp`));
    if (!ARTWORK_NAMES.has(name) || !(await file.exists()))
      return errorResponse(404, 'Artwork not found.');
    return new Response(file, {
      headers: {
        'Content-Type': 'image/webp',
        'Content-Length': String(file.size),
        'Cache-Control': 'public, max-age=86400',
      },
    });
  }

  function supportContext(now: Date, profileId: string) {
    const profile = db.getOrCreateProfile(profileId);
    const { avatar, reports } = db.getSleepHistory(profileId);
    const distress =
      avatar.recentPoorInvoluntaryCount >= 2 ||
      (!!reports[0] && isInvoluntary(reports[0].causeCategory));
    return { profile, distress, night: scheduleState(profile, now).time.isNightContext };
  }

  const reads: Record<string, (now: Date, profileId: string) => Response | Promise<Response>> = {
    'GET /': () => publicFile(true),
    'GET /styles.css': () => publicFile(false),
    'GET /assets/app.js': async () => {
      const bundle = await script;
      if (bundle === null) return errorResponse(500, 'Browser bundle unavailable.');
      return new Response(bundle, {
        headers: { 'Content-Type': 'text/javascript; charset=utf-8' },
      });
    },
    'GET /api/health': async (now) =>
      json({
        status: 'ok',
        version: '1.0.0',
        now: now.toISOString(),
        connectors: await connectorStatus(),
      }),
    'GET /api/integrations/status': async () => json(await connectorStatus()),

    'GET /demo-lullaby.mp3': async () => {
      const file = Bun.file(join(publicDir, 'demo-lullaby.mp3'));
      if (!(await file.exists())) return errorResponse(404, 'Demo audio not found.');
      return new Response(file, {
        headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': String(file.size) },
      });
    },
    'GET /api/sleep': (_, id) => {
      const binding = db.bindProfile(id === 'local' ? undefined : id);
      return json(
        db.snapshot(binding, () => ({
          ...db.getSleepHistory(binding.profileId),
          profileId: binding.profileId,
          profileRevision: binding.profileRevision,
        })),
      );
    },
    'GET /api/coach/history': (_, id) => json({ history: db.coachHistory(id) }),
    'GET /api/ideas': (_, id) => json({ ideas: db.listIdeas(id) }),
    'GET /api/memories': (_, id) => json({ memories: db.listMemories(id) }),
  };

  const writes: Record<
    string,
    (data: Record<string, unknown>, now: Date, profileId: string) => Response
  > = {
    'PUT /api/profile': (data, now, profileId) => {
      const profile = db.updateProfile(data, profileId);
      return json({ profile, todayLocalDate: localDate(now, profile.timezone) });
    },
    'POST /api/profile/onboarding': (data, now, profileId) => {
      const status = choice(data.status, 'status', onboardingStatuses);
      const profile = db.setOnboardingStatus(status, profileId);
      return json({ profile, todayLocalDate: localDate(now, profile.timezone) });
    },
    'PUT /api/schedule/override': (data, now, profileId) => {
      const override = db.upsertScheduleOverride(data, now, profileId);
      const { schedule } = scheduleState(db.getOrCreateProfile(profileId), now);
      return json({ override, ...schedule });
    },
    'POST /api/sleep': (data, now, profileId) => {
      const result = db.upsertSleepReport(data, now, profileId);
      const { report, avatar } = result;
      const profile = db.getOrCreateProfile(profileId);
      const { reports } = db.getSleepHistory(profileId);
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
    'POST /api/ideas': (data, now, profileId) => {
      const idea = db.createIdea(data, profileId);
      const { profile, distress, night } = supportContext(now, profileId);
      if (night) db.markClosure(profileId);
      const closureMessage = buildIdeaClosureMessage(
        idea,
        { ...profile, playfulMode: profile.playfulMode && !distress },
        night,
      );
      return json({ idea, closureMessage });
    },
    'POST /api/memories': (data, _, profileId) =>
      json({ memory: db.createMemory(data, profileId) }),
  };

  async function queryExa(
    path: string,
    data: Record<string, unknown>,
    now: Date,
    binding: ProfileBinding,
  ) {
    const { profileId } = binding;
    const cache = db.stageExaCache(profileId);
    async function research() {
      const obstacle = readText(data.obstacle, 'obstacle');
      const distressMode =
        data.distressMode === undefined ? false : readBoolean(data.distressMode, 'distressMode');
      const postClosureOrLullaby =
        data.postClosureOrLullaby !== undefined &&
        readBoolean(data.postClosureOrLullaby, 'postClosureOrLullaby');
      const { profile, distress } = db.snapshot(binding, () => supportContext(now, profileId));
      return json(
        await exa.researchSleepObstacle(obstacle, {
          cache,
          distressMode: distressMode || distress,
          playfulMode: profile.playfulMode,
          forceCameo:
            data.forceCameo === undefined ? undefined : readBoolean(data.forceCameo, 'forceCameo'),
          postClosureOrLullaby: db.recentlyClosed(profileId) || postClosureOrLullaby,
        }),
      );
    }
    async function bedtime() {
      const interest =
        data.interest === undefined ? '' : readText(data.interest, 'interest', 500, true);
      const kind =
        data.kind === undefined
          ? 'any'
          : choice(data.kind, 'kind', ['any', 'story', 'poem', 'fact']);
      return json(await exa.fetchBedtimeContent(interest, kind, cache));
    }
    const response = await (path === '/api/research' ? research() : bedtime());
    db.commit(binding, cache.flush);
    return response;
  }

  function editResource(
    method: string,
    path: string,
    data: Record<string, unknown>,
    profileId: string,
    now: Date,
  ) {
    const match = /^\/api\/(sleep|ideas|memories|schedule\/override)\/([^/]+)$/.exec(path);
    if (!match) return errorResponse(404, 'Route not found.');
    const [, resource, id] = match;
    switch (`${method} ${resource}`) {
      case 'DELETE schedule/override': {
        if (!db.deleteScheduleOverride(id, profileId))
          throw new InputError('Schedule override not found.', 404);
        const { schedule } = scheduleState(db.getOrCreateProfile(profileId), now);
        return json({ deleted: true, ...schedule });
      }
      case 'DELETE sleep':
        return json(db.deleteSleepReport(id, profileId));
      case 'DELETE ideas':
        return json({ deleted: db.deleteIdea(id, profileId) });
      case 'DELETE memories':
        return json({ deleted: db.deleteMemory(id, profileId) });
      case 'PATCH ideas':
        return json({ idea: db.updateIdea(id, data, profileId) });
      case 'PATCH memories':
        return json({ memory: db.updateMemory(id, data, profileId) });
      default:
        return errorResponse(404, 'Route not found.');
    }
  }

  async function read(path: string, now: Date, binding: ProfileBinding) {
    const { profileId } = binding;
    if (path === '/api/dashboard') {
      const connectors = profileId === 'local' ? await connectorStatus() : demoConnectors;
      return db.commit(binding, () => json(dashboard(now, profileId, connectors)));
    }
    const audioMatch = /^\/api\/audio\/([^/]+)$/.exec(path);
    if (audioMatch && profileId === 'local') {
      const audio = lullaby.audio(audioMatch[1]);
      if (!audio) return errorResponse(404, 'Audio not found.');
      return new Response(audio.bytes.slice(), {
        headers: {
          'Content-Type': audio.contentType,
          'Cache-Control': 'private, max-age=3600',
          'Content-Length': String(audio.bytes.byteLength),
        },
      });
    }

    const artworkName = artworkNameFromUrlPath(path);
    if (artworkName) return artworkFile(artworkName);

    const route = reads[`GET ${path}`];
    return route ? route(now, profileId) : errorResponse(404, 'Route not found.');
  }

  async function resetProfile(now: Date, binding: ProfileBinding) {
    const { profileId } = binding;
    const connectors = profileId === 'local' ? await connectorStatus() : demoConnectors;
    return db.commit(binding, () => {
      db.resetAllData(profileId);
      return json({
        reset: true,
        scope: profileId === 'local' ? 'local' : 'demo',
        dashboard: dashboard(now, profileId, connectors),
      });
    });
  }

  function assertNotInAcuteCrisis(profileId: string) {
    const latestAssistant = db
      .coachHistory(profileId)
      .findLast((turn) => turn.role === 'assistant');
    if (latestAssistant?.distressLevel === 'acute_crisis') {
      throw new InputError(
        'Operation Lullaby is unavailable while urgent safety guidance is active.',
        409,
        undefined,
        'crisis_active',
      );
    }
  }

  async function playLullaby(data: Record<string, unknown>, now: Date, binding: ProfileBinding) {
    const { profileId } = binding;
    db.snapshot(binding, () => assertNotInAcuteCrisis(profileId));
    const result = await lullaby
      .create(data, { isDemo: profileId !== 'local' })
      .catch((error: unknown) => {
        db.assertCurrent(binding);
        throw error;
      });
    return db.commit(binding, () => {
      assertNotInAcuteCrisis(profileId);
      if (supportContext(now, profileId).night) db.markClosure(profileId);
      return json(result);
    });
  }

  async function handle(request: Request) {
    const path = new URL(request.url).pathname;
    const { method } = request;
    const now = clock();
    const session = demoSessionId(request);
    const demoProfileId = session ? `demo:${session}` : undefined;
    const binding = db.bindProfile(demoProfileId);
    const { profileId } = binding;
    if (method === 'HEAD' || method === 'GET') return read(path, now, binding);
    const route = `${method} ${path}`;
    if (route === 'POST /api/demo/step') {
      const step = parseDemoStep((await readBody(request)).step);
      const id = session ?? crypto.randomUUID();
      const response = json(demo.step(`demo:${id}`, step, now));
      response.headers.set('Set-Cookie', `${sessionCookie}=${id}; ${cookieAttributes}`);
      return response;
    }
    if (route === 'POST /api/demo/exit') {
      const connectors = await connectorStatus();
      if (demoProfileId) db.exitDemo(demoProfileId);
      const response = json({ exited: true, dashboard: dashboard(now, 'local', connectors) });
      response.headers.set('Set-Cookie', `${sessionCookie}=; Max-Age=0; ${cookieAttributes}`);
      return response;
    }
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method))
      return errorResponse(404, 'Route not found.');
    const reset = route === 'POST /api/privacy/reset';
    const hasHeaders = checkHeaders(request.headers, binding, reset);
    const data = method === 'DELETE' ? {} : await readBody(request);
    db.assertCurrent(binding);
    if (reset) {
      confirmReset(data, binding, hasHeaders);
      return resetProfile(now, binding);
    }
    if (route === 'POST /api/coach/message') return json(await coach.message(data, now, binding));
    if (route === 'POST /api/lullaby') return playLullaby(data, now, binding);
    if (route === 'POST /api/research' || route === 'POST /api/bedtime-content')
      return queryExa(path, data, now, binding);
    const write = writes[route];
    return db.commit(binding, () =>
      write ? write(data, now, profileId) : editResource(method, path, data, profileId, now),
    );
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
          error instanceof ProviderError
            ? json({ error: { code: error.code, message: error.message } }, error.status)
            : error instanceof InputError
              ? errorResponse(error.status, error.message, error.field, error.code)
              : errorResponse(500, 'Unable to complete the request.');
      }
      return request.method === 'HEAD'
        ? new Response(null, { status: response.status, headers: response.headers })
        : response;
    },
  };
}
