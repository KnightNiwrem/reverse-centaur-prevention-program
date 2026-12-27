import { join } from 'node:path';
import {
  SleepDatabase,
  choice,
  InputError,
  inputObject,
  readBoolean,
  readText,
} from './db/database';
import { buildCheckInFeedback, buildIdeaClosureMessage } from './domain/copy';
import { localDate, isInBedtimeWindow } from './domain/dates';
import { isInvoluntary, hasRecurringInsomnia } from './domain/progression';
import type { ApiErrorResponse, DashboardState, UserProfile } from './domain/types';
import { ExaClient } from './integrations/exa';

interface AppOptions {
  dbPath?: string;
  now?: () => Date;
  exaClient?: Pick<ExaClient, 'status' | 'researchSleepObstacle' | 'fetchBedtimeContent'>;
  publicDir?: string;
}

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

function errorResponse(status: number, message: string, field?: string) {
  const codes: Record<number, string> = {
    400: 'bad_request',
    404: 'not_found',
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
  return isInBedtimeWindow(now, profile.timezone, profile.bedtimeStart, profile.bedtimeEnd);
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
  const publicDir = options.publicDir ?? join(import.meta.dir, '../public');
  const script = browserScript().catch(() => null);

  async function dashboard(now: Date): Promise<DashboardState> {
    const connectors = await exa.status();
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
      coachHistory: [],
      connectors,
      ...db.demoState(),
      demoStep: null,
      todayLocalDate: localDate(now, profile.timezone),
      isBedtimeWindow: bedtimeWindow,
      isWindDownWindow: bedtimeWindow,
      latestFeedback: latest
        ? buildCheckInFeedback(latest, avatar, profile, hasRecurringInsomnia(reports, latest))
        : null,
      privacy: {
        storageLocation: 'SQLite on this server, shared by everyone with access to this app.',
        outboundExaPolicy:
          'Research and bedtime requests send only general topic keywords and public source URLs to Exa.',
        outboundLlmPolicy: 'No profile, sleep notes or memories are sent to a model.',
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
    const latest = db.getSleepHistory().reports[0];
    const distress = latest ? isInvoluntary(latest.causeCategory) : false;
    return { profile, distress, night: atNight(profile, now) };
  }

  const routes: Record<string, (request: Request, now: Date) => Response | Promise<Response>> = {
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
        connectors: await exa.status(),
      }),
    'GET /api/integrations/status': async () => json(await exa.status()),
    'GET /api/dashboard': async (_, now) => json(await dashboard(now)),
    'PUT /api/profile': async (request, now) => {
      const profile = db.updateProfile(await readBody(request));
      return json({ profile, todayLocalDate: localDate(now, profile.timezone) });
    },
    'GET /api/sleep': () => json(db.getSleepHistory()),
    'POST /api/sleep': async (request, now) => {
      const result = db.upsertSleepReport(await readBody(request), now);
      const { report, avatar } = result;
      const recurring =
        report.causeCategory === 'insomnia' &&
        hasRecurringInsomnia(db.getSleepHistory().reports, report);
      const feedback = buildCheckInFeedback(report, avatar, db.getOrCreateProfile(), recurring);
      return json({ ...result, feedback });
    },
    'GET /api/ideas': () => json({ ideas: db.listIdeas() }),
    'POST /api/ideas': async (request, now) => {
      const idea = db.createIdea(await readBody(request));
      const { profile, distress, night } = supportContext(now);
      const closureMessage = buildIdeaClosureMessage(
        idea,
        { ...profile, playfulMode: profile.playfulMode && !distress },
        night,
      );
      return json({ idea, closureMessage });
    },
    'GET /api/memories': () => json({ memories: db.listMemories() }),
    'POST /api/memories': async (request) =>
      json({ memory: db.createMemory(await readBody(request)) }),
    'POST /api/privacy/reset': async (request, now) => {
      if ((await readBody(request)).confirm !== true)
        throw new InputError('Confirm reset with true.', 422, 'confirm');
      db.resetAllData();
      return json({ reset: true, dashboard: await dashboard(now) });
    },
    'POST /api/research': async (request, now) => {
      const data = await readBody(request);
      const obstacle = readText(data.obstacle, 'obstacle');
      const distressMode =
        data.distressMode === undefined ? false : readBoolean(data.distressMode, 'distressMode');
      const { profile, distress, night } = supportContext(now);
      return json(
        await exa.researchSleepObstacle(obstacle, {
          distressMode: distressMode || distress,
          playfulMode: profile.playfulMode && !night,
        }),
      );
    },
    'POST /api/bedtime-content': async (request) => {
      const data = await readBody(request);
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
    const route = routes[`${request.method} ${path}`];
    if (route) return route(request, clock());
    const match = /^\/api\/(sleep|ideas|memories)\/([^/]+)$/.exec(path);
    if (!match) return errorResponse(404, 'Route not found.');
    const [, resource, id] = match;
    if (request.method === 'DELETE') {
      if (resource === 'sleep') return json(db.deleteSleepReport(id));
      return json({ deleted: resource === 'ideas' ? db.deleteIdea(id) : db.deleteMemory(id) });
    }
    if (request.method === 'PATCH' && resource !== 'sleep') {
      const data = await readBody(request);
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
    connectorStatus: () => exa.status(),
    close: () => db.close(),
    async fetch(request: Request) {
      try {
        return await handle(request);
      } catch (error) {
        if (error instanceof InputError)
          return errorResponse(error.status, error.message, error.field);
        return errorResponse(500, 'Unable to complete the request.');
      }
    },
  };
}
