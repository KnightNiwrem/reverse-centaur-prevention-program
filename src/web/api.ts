import type {
  AgentMemory,
  ApiErrorResponse,
  AvatarState,
  BedtimeContentResult,
  CapturedIdea,
  CheckInFeedback,
  DashboardState,
  ExaResearchResult,
  IdeaCreateInput,
  IdeaUpdateInput,
  MemoryCreateInput,
  MemoryUpdateInput,
  ProfileUpdateInput,
  SleepCheckInInput,
  SleepReport,
  UserProfile,
} from '../domain/types.ts';

const REQUEST_TIMEOUT_MS = 20_000;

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
): Promise<Response> {
  let response: globalThis.Response;
  try {
    response = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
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
    request<{
      report: SleepReport;
      avatar: AvatarState;
      feedback: CheckInFeedback;
      unchanged: boolean;
    }>('POST', '/api/sleep', ['report', 'avatar', 'feedback', 'unchanged'], input),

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
};
