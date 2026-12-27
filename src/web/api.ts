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
  ProfileUpdateInput,
  SleepCheckInInput,
  SleepCheckInResponse,
  SleepReport,
  UserProfile,
} from '../domain/types.ts';

const REQUEST_TIMEOUT_MS = 20_000;
/** Coach replies, demo beats and narration may wait on a model or a search before answering. */
const GENERATION_TIMEOUT_MS = 60_000;

export class ApiError extends Error {
  readonly fieldErrors: Record<string, string>;

  constructor(message: string, fieldErrors: Record<string, string> = {}, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ApiError';
    this.fieldErrors = fieldErrors;
  }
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

async function request<Response extends object>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  expectedFields: ReadonlyArray<keyof Response & string>,
  body?: unknown,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  let response: globalThis.Response;
  try {
    response = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (cause) {
    throw new ApiError(
      'The stable server did not answer. Check your connection and try again.',
      {},
      { cause },
    );
  }

  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    if (isErrorResponse(payload)) {
      throw new ApiError(payload.error.message, payload.error.details);
    }
    throw new ApiError(`The stable server returned an error (${response.status}).`);
  }
  if (!hasFields<Response>(payload, expectedFields)) {
    throw new ApiError('The stable server sent a reply this page does not understand.');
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
  getDashboard: () =>
    request<DashboardState>('GET', '/api/dashboard', [
      'profile',
      'avatar',
      'recentReports',
      'ideas',
      'memories',
      'connectors',
      'privacy',
      'coachHistory',
      'demoActive',
      'todayLocalDate',
    ]),

  getSleepReports: () => request<{ reports: SleepReport[] }>('GET', '/api/sleep', ['reports']),

  saveProfile: (input: ProfileUpdateInput) =>
    request<{ profile: UserProfile; todayLocalDate: string }>(
      'PUT',
      '/api/profile',
      ['profile', 'todayLocalDate'],
      input,
    ),

  saveCheckIn: (input: SleepCheckInInput) =>
    request<SleepCheckInResponse>(
      'POST',
      '/api/sleep',
      ['report', 'avatar', 'feedback', 'editedEarlierNight', 'unchanged'],
      input,
    ),

  deleteCheckIn: (localDate: string) =>
    request<{ deleted: boolean }>('DELETE', itemPath('/api/sleep', localDate), ['deleted']),

  createIdea: (input: IdeaCreateInput) =>
    request<{ idea: CapturedIdea; closureMessage: string }>(
      'POST',
      '/api/ideas',
      ['idea', 'closureMessage'],
      input,
    ),

  updateIdea: (id: string, input: IdeaUpdateInput) =>
    request<{ idea: CapturedIdea }>('PATCH', itemPath('/api/ideas', id), ['idea'], input),

  deleteIdea: (id: string) =>
    request<{ deleted: boolean }>('DELETE', itemPath('/api/ideas', id), ['deleted']),

  createMemory: (input: MemoryCreateInput) =>
    request<{ memory: AgentMemory }>('POST', '/api/memories', ['memory'], input),

  updateMemory: (id: string, input: MemoryUpdateInput) =>
    request<{ memory: AgentMemory }>('PATCH', itemPath('/api/memories', id), ['memory'], input),

  deleteMemory: (id: string) =>
    request<{ deleted: boolean }>('DELETE', itemPath('/api/memories', id), ['deleted']),

  resetAllData: () =>
    request<{ reset: boolean; dashboard: DashboardState }>(
      'POST',
      '/api/privacy/reset',
      ['reset', 'dashboard'],
      { confirm: true },
    ),

  research: (obstacle: string, distressMode: boolean) =>
    request<ExaResearchResult>(
      'POST',
      '/api/research',
      ['citations', 'evidenceSummary', 'uncertaintyNote', 'sourceMode'],
      { obstacle, distressMode },
    ),

  findBedtimeContent: (interest: string, kind: BedtimeContentResult['kind'] | 'any') =>
    request<BedtimeContentResult>(
      'POST',
      '/api/bedtime-content',
      ['kind', 'title', 'body', 'sourceMode', 'rightsNote'],
      { interest: interest || undefined, kind },
    ),

  sendCoachMessage: (input: CoachMessageInput) =>
    request<CoachMessageResult>(
      'POST',
      '/api/coach/message',
      ['turn', 'capturedIdea', 'suggestedAction', 'history'],
      input,
      GENERATION_TIMEOUT_MS,
    ),

  requestLullaby: (input: LullabyRequestInput) =>
    request<LullabyResult>(
      'POST',
      '/api/lullaby',
      ['verses', 'introLine', 'closingLine', 'audioUrl', 'timerSeconds'],
      input,
      GENERATION_TIMEOUT_MS,
    ),

  showDemoStep: (step: DemoStepNumber) =>
    request<DemoStepResponse>(
      'POST',
      '/api/demo/step',
      ['beat', 'dashboard', 'coachResult', 'researchResult', 'bedtimeResult'],
      { step },
      GENERATION_TIMEOUT_MS,
    ),

  exitDemo: () =>
    request<{ exited: boolean; dashboard: DashboardState }>('POST', '/api/demo/exit', [
      'exited',
      'dashboard',
    ]),
};
