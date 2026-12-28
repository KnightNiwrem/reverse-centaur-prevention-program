import type {
  AgentMemory,
  ApiErrorResponse,
  BedtimeContentResult,
  CapturedIdea,
  CoachMessageInput,
  CoachMessageResult,
  DashboardState,
  DemoStepNumber,
  DemoStepResponse,
  ExaResearchResult,
  IdeaCreateInput,
  IdeaUpdateInput,
  LullabyRequestInput,
  LullabyResult,
  MemoryCreateInput,
  MemoryUpdateInput,
  OnboardingStatus,
  ProfileUpdateInput,
  ScheduleOverride,
  ScheduleOverrideInput,
  SleepCheckInInput,
  SleepCheckInResponse,
  SleepReport,
  UserProfile,
} from '../domain/types.ts';

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

const REQUEST_TIMEOUT_MS = 20_000;
/** Coach replies, demo beats and narration may wait on a model or a search before answering. */
const GENERATION_TIMEOUT_MS = 60_000;

interface ApiErrorInfo {
  /** The server's error code, or a client-side code when there was no usable server reply. */
  code?: string;
  /** HTTP status; 0 when no response arrived. */
  status?: number;
  fieldErrors?: Record<string, string>;
}

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly fieldErrors: Record<string, string>;

  constructor(
    message: string,
    { code = 'unknown_error', status = 0, fieldErrors = {} }: ApiErrorInfo = {},
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.fieldErrors = fieldErrors;
  }
}

/** The profile a write is meant for, as the page last showed it. */
interface ProfileContext {
  profileId: string;
  profileRevision: number;
}

/** When bed is and which nights are adjusted, as the server last worked it out. */
export type ScheduleState = Pick<
  DashboardState,
  | 'tonightOverride'
  | 'upcomingOverrides'
  | 'effectiveBedtimeStart'
  | 'effectiveBedtimeEnd'
  | 'minutesUntilBedtime'
>;

const SCHEDULE_FIELDS = [
  'tonightOverride',
  'upcomingOverrides',
  'effectiveBedtimeStart',
  'effectiveBedtimeEnd',
  'minutesUntilBedtime',
] as const;

export interface ResetResult {
  reset: boolean;
  scope: 'local' | 'demo';
  dashboard: DashboardState;
}

/** Entering, stepping and leaving the demo switch profiles on purpose, so they are never bound. */
const PROFILE_SWITCHING_PATHS: ReadonlySet<string> = new Set(['/api/demo/step', '/api/demo/exit']);

let displayedProfile: ProfileContext | null = null;
let profileChangedListener: (() => void) | null = null;

function setProfileContext(profileId: string, profileRevision: number): void {
  displayedProfile = { profileId, profileRevision };
}

function trackDashboard(dashboard: DashboardState): void {
  setProfileContext(dashboard.profile.id, dashboard.profileRevision);
}

function sameProfileContext(one: ProfileContext | null, other: ProfileContext | null): boolean {
  return one?.profileId === other?.profileId && one?.profileRevision === other?.profileRevision;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isErrorResponse(value: unknown): value is ApiErrorResponse {
  return isRecord(value) && isRecord(value.error) && typeof value.error.message === 'string';
}

/** Checks the top-level fields; deeper shapes are the shared contract with our own server. */
function hasFields<Response extends object>(
  value: unknown,
  fields: ReadonlyArray<keyof Response & string>,
): value is Response {
  return isRecord(value) && fields.every((field) => field in value);
}

interface RequestOptions {
  body?: unknown;
  timeoutMs?: number;
  /** Binds a write to this profile instead of the one last shown. */
  profile?: ProfileContext;
}

async function request<Response extends object>(
  method: HttpMethod,
  path: string,
  expectedFields: ReadonlyArray<keyof Response & string>,
  { body, timeoutMs = REQUEST_TIMEOUT_MS, profile }: RequestOptions = {},
): Promise<Response> {
  const bound =
    method === 'GET' || PROFILE_SWITCHING_PATHS.has(path) ? null : (profile ?? displayedProfile);
  const headers: Record<string, string> = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (bound) {
    headers['X-RCPP-Profile-Id'] = bound.profileId;
    headers['X-RCPP-Profile-Revision'] = String(bound.profileRevision);
  }

  let response: globalThis.Response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (cause) {
    throw new ApiError(
      'Couldn’t reach the server. Check your connection and try again.',
      { code: 'network_error' },
      { cause },
    );
  }

  const { status } = response;
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    if (!isErrorResponse(payload)) {
      throw new ApiError(`The server returned an error (${status}).`, { status });
    }
    const { code, message, details } = payload.error;
    // A rejection for a profile the page has since left is expected, and needs no warning.
    if (code === 'profile_changed' && bound && sameProfileContext(bound, displayedProfile)) {
      profileChangedListener?.();
    }
    throw new ApiError(message, { code, status, fieldErrors: details });
  }
  if (!hasFields<Response>(payload, expectedFields)) {
    throw new ApiError('The server returned an unexpected response. Try refreshing the page.', {
      code: 'invalid_reply',
      status,
    });
  }
  return payload;
}

/** A random id. `crypto.randomUUID` is missing on pages served over plain HTTP. */
function newClientRequestId(): string {
  if (typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Holds one `clientRequestId` per intended write, so that retrying a failed or unanswered request
 * cannot save it twice. A different `intent` gets a different id, as does anything after `rotate`.
 */
export function createClientRequestIds() {
  let pending: { intent: string; id: string } | null = null;
  return {
    idFor(intent: string): string {
      if (pending?.intent !== intent) {
        pending = { intent, id: newClientRequestId() };
      }
      return pending.id;
    },
    /** Call once the write is confirmed, or when the user abandons it. */
    rotate(): void {
      pending = null;
    },
  };
}

const itemPath = (collection: string, id: string) => `${collection}/${encodeURIComponent(id)}`;

export const api = {
  setProfileContext,

  /** Called when the server refuses a write because the profile on screen is out of date. */
  onProfileChanged(listener: () => void): void {
    profileChangedListener = listener;
  },

  async getDashboard(options: { bind?: boolean } = {}): Promise<DashboardState> {
    const dashboard = await request<DashboardState>('GET', '/api/dashboard', [
      'profile',
      'profileRevision',
      'avatar',
      'recentReports',
      'ideas',
      'memories',
      'connectors',
      'privacy',
      'coachHistory',
      'demoActive',
      'todayLocalDate',
      ...SCHEDULE_FIELDS,
    ]);
    if (options.bind !== false) {
      trackDashboard(dashboard);
    }
    return dashboard;
  },

  getSleepReports: () =>
    request<{ reports: SleepReport[]; profileId: string; profileRevision: number }>(
      'GET',
      '/api/sleep',
      ['reports', 'profileId', 'profileRevision'],
    ),

  async loadConsistentSnapshot(): Promise<{ dashboard: DashboardState; reports: SleepReport[] }> {
    // Candidate reads must never rebind outgoing writes before the page adopts the snapshot.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const dashboard = await api.getDashboard({ bind: false });
      const history = await api.getSleepReports();
      if (
        history.profileId === dashboard.profile.id &&
        history.profileRevision === dashboard.profileRevision
      ) {
        return { dashboard, reports: history.reports };
      }
    }
    const dashboard = await api.getDashboard({ bind: false });
    return { dashboard, reports: dashboard.recentReports };
  },

  saveProfile: (input: ProfileUpdateInput) =>
    request<{ profile: UserProfile; todayLocalDate: string }>(
      'PUT',
      '/api/profile',
      ['profile', 'todayLocalDate'],
      { body: input },
    ),

  /** Starts a new profile revision, so reload the dashboard before the next write. */
  setOnboardingStatus: (status: OnboardingStatus) =>
    request<{ profile: UserProfile; todayLocalDate: string }>(
      'POST',
      '/api/profile/onboarding',
      ['profile', 'todayLocalDate'],
      { body: { status } },
    ),

  saveScheduleOverride: (input: ScheduleOverrideInput) =>
    request<ScheduleState & { override: ScheduleOverride }>(
      'PUT',
      '/api/schedule/override',
      ['override', ...SCHEDULE_FIELDS],
      { body: input },
    ),

  deleteScheduleOverride: (localDate: string) =>
    request<ScheduleState & { deleted: boolean }>(
      'DELETE',
      itemPath('/api/schedule/override', localDate),
      ['deleted', ...SCHEDULE_FIELDS],
    ),

  saveCheckIn: (input: SleepCheckInInput) =>
    request<SleepCheckInResponse>(
      'POST',
      '/api/sleep',
      ['report', 'avatar', 'feedback', 'editedEarlierNight', 'unchanged'],
      { body: input },
    ),

  deleteCheckIn: (localDate: string) =>
    request<{ deleted: boolean }>('DELETE', itemPath('/api/sleep', localDate), ['deleted']),

  createIdea: (input: IdeaCreateInput) =>
    request<{ idea: CapturedIdea; closureMessage: string }>(
      'POST',
      '/api/ideas',
      ['idea', 'closureMessage'],
      { body: input },
    ),

  updateIdea: (id: string, input: IdeaUpdateInput) =>
    request<{ idea: CapturedIdea }>('PATCH', itemPath('/api/ideas', id), ['idea'], {
      body: input,
    }),

  deleteIdea: (id: string) =>
    request<{ deleted: boolean }>('DELETE', itemPath('/api/ideas', id), ['deleted']),

  createMemory: (input: MemoryCreateInput) =>
    request<{ memory: AgentMemory }>('POST', '/api/memories', ['memory'], { body: input }),

  updateMemory: (id: string, input: MemoryUpdateInput) =>
    request<{ memory: AgentMemory }>('PATCH', itemPath('/api/memories', id), ['memory'], {
      body: input,
    }),

  deleteMemory: (id: string) =>
    request<{ deleted: boolean }>('DELETE', itemPath('/api/memories', id), ['deleted']),

  async resetAllData(profileId: string, profileRevision: number): Promise<ResetResult> {
    const result = await request<ResetResult>(
      'POST',
      '/api/privacy/reset',
      ['reset', 'scope', 'dashboard'],
      {
        body: { confirm: true, profileId, profileRevision },
        profile: { profileId, profileRevision },
      },
    );
    trackDashboard(result.dashboard);
    return result;
  },

  research: (obstacle: string, distressMode: boolean) =>
    request<ExaResearchResult>(
      'POST',
      '/api/research',
      ['citations', 'evidenceSummary', 'uncertaintyNote', 'sourceMode'],
      { body: { obstacle, distressMode } },
    ),

  findBedtimeContent: (interest: string, kind: BedtimeContentResult['kind'] | 'any') =>
    request<BedtimeContentResult>(
      'POST',
      '/api/bedtime-content',
      ['kind', 'title', 'body', 'sourceMode', 'rightsNote'],
      { body: { interest: interest || undefined, kind } },
    ),

  async sendCoachMessage(input: CoachMessageInput): Promise<CoachMessageResult> {
    const result = await request<CoachMessageResult>(
      'POST',
      '/api/coach/message',
      [
        'turn',
        'capturedIdea',
        'suggestedAction',
        'history',
        'safetyNotice',
        'providerError',
        'profileId',
        'profileRevision',
      ],
      { body: input, timeoutMs: GENERATION_TIMEOUT_MS },
    );
    // A late reply must not regress the bound revision or point writes at another profile.
    if (
      displayedProfile &&
      result.profileId === displayedProfile.profileId &&
      result.profileRevision >= displayedProfile.profileRevision
    ) {
      setProfileContext(result.profileId, result.profileRevision);
    }
    return result;
  },

  requestLullaby: (input: LullabyRequestInput) =>
    request<LullabyResult>(
      'POST',
      '/api/lullaby',
      ['verses', 'introLine', 'closingLine', 'audioUrl', 'timerSeconds'],
      { body: input, timeoutMs: GENERATION_TIMEOUT_MS },
    ),

  async showDemoStep(step: DemoStepNumber): Promise<DemoStepResponse> {
    const response = await request<DemoStepResponse>(
      'POST',
      '/api/demo/step',
      ['beat', 'dashboard', 'coachResult', 'researchResult', 'bedtimeResult'],
      { body: { step }, timeoutMs: GENERATION_TIMEOUT_MS },
    );
    trackDashboard(response.dashboard);
    return response;
  },

  async exitDemo(): Promise<{ exited: boolean; dashboard: DashboardState }> {
    const response = await request<{ exited: boolean; dashboard: DashboardState }>(
      'POST',
      '/api/demo/exit',
      ['exited', 'dashboard'],
    );
    trackDashboard(response.dashboard);
    return response;
  },
};
