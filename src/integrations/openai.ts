import type { ConnectorStatusSummary } from '../domain/types';

type Connection = { mode: 'sprites_gateway' | 'direct_api'; base: string };

interface OpenAiOptions {
  env?: {
    OPENAI_GATEWAY_BASE_URL?: string;
    OPENAI_API_KEY?: string;
    OPENAI_MODEL?: string;
    OPENAI_REASONING_EFFORT?: string;
  };
  fetchFn?: (url: string, init: RequestInit) => Promise<Response>;
  timeoutMs?: number;
  now?: () => number;
}

const spriteOrigins = ['http://sprite.internal', 'https://api.sprites.dev'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function gatewayBase(value: unknown) {
  if (typeof value !== 'string') return null;
  const url = URL.parse(value);
  if (!url || url.username || url.password || url.search || url.hash) return null;
  if (url.protocol !== 'https:' && url.origin !== 'http://sprite.internal') return null;
  return url.href.replace(/\/+$/, '');
}

function findGateway(body: unknown, origin: string) {
  const entries = isRecord(body) ? (body.connections ?? body.connectors) : body;
  if (!Array.isArray(entries)) return null;
  for (const entry of entries) {
    if (!isRecord(entry) || entry.provider !== 'openai') continue;
    const base = gatewayBase(entry.gateway_base_url ?? entry.gateway_url ?? entry.url);
    if (base?.startsWith(`${origin}/v1/gateway/openai/`)) return base;
    const id = entry.id ?? entry.connection_id;
    if (typeof id === 'string' && /^[\w-]+$/.test(id)) return `${origin}/v1/gateway/openai/${id}`;
  }
  return null;
}

const efforts = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
const maxToolRounds = 4;

export interface FunctionTool {
  type: 'function';
  name: string;
  description: string;
  strict: true;
  parameters: {
    type: 'object';
    properties: Record<string, { type: 'string'; enum?: string[] }>;
    required: string[];
    additionalProperties: false;
  };
}

export interface AgentRequest {
  instructions: string;
  context: object;
  tools: FunctionTool[];
  executeTool?: (
    name: string,
    args: unknown,
  ) => Promise<{ output: object; safetyInstructions?: string }>;
}

type FailureCode =
  | 'unconfigured'
  | 'invalid_config'
  | 'rate_limited'
  | 'upstream_error'
  | 'invalid_response';
type Failure = { ok: false; code: FailureCode; message: string; unreachable?: boolean };
export type AgentResult =
  | Failure
  | {
      ok: true;
      text: string;
      model: string;
      sourceMode: Connection['mode'];
      toolCallsExecuted: number;
    };

function failure(code: FailureCode, message: string): Failure {
  return { ok: false, code, message };
}

const invalidResponse = failure('invalid_response', 'OpenAI did not return a usable coach reply.');
interface FunctionCall {
  type: 'function_call';
  name: string;
  call_id: string;
  arguments: string;
}

function isCall(item: unknown): item is FunctionCall {
  return (
    isRecord(item) &&
    item.type === 'function_call' &&
    typeof item.name === 'string' &&
    !!item.name &&
    typeof item.call_id === 'string' &&
    !!item.call_id &&
    typeof item.arguments === 'string'
  );
}

function messageText(item: Record<string, unknown>) {
  if (
    !Array.isArray(item.content) ||
    (item.role !== undefined && item.role !== 'assistant') ||
    (item.status !== undefined && item.status !== 'completed')
  )
    return null;
  const text: string[] = [];
  for (const part of item.content) {
    if (!isRecord(part) || part.type !== 'output_text' || typeof part.text !== 'string')
      return null;
    text.push(part.text);
  }
  return text.join('\n');
}

function parseResponse(body: unknown) {
  if (
    !isRecord(body) ||
    body.error ||
    (body.status !== undefined && body.status !== 'completed') ||
    !Array.isArray(body.output)
  )
    return null;
  const calls: FunctionCall[] = [];
  const text: string[] = [];
  const items: object[] = [];
  for (const item of body.output) {
    if (!isRecord(item)) return null;
    if (isCall(item)) calls.push(item);
    else if (item.type === 'message') {
      const content = messageText(item);
      if (content === null) return null;
      text.push(content);
    } else if (item.type !== 'reasoning') return null;
    items.push(item);
  }
  const model = typeof body.model === 'string' && body.model.trim() ? body.model : null;
  return { calls, items, text: text.join('\n').trim(), model };
}

function parseArguments(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function validBatch(calls: FunctionCall[], seen: Set<string>) {
  if (calls.length > 8) return false;
  for (const call of calls) {
    if (seen.has(call.call_id)) return false;
    seen.add(call.call_id);
  }
  return true;
}

async function runTools(request: AgentRequest, calls: FunctionCall[], input: object[]) {
  let safetyInstructions: string | undefined;
  let executed = 0;
  // Handle a safety signal before any other action in the same batch.
  for (const call of calls.toSorted(
    (a, b) => Number(b.name === 'flag_acute_distress') - Number(a.name === 'flag_acute_distress'),
  )) {
    const args = parseArguments(call.arguments);
    let output: object = { error: 'Tool unavailable or invalid arguments.' };
    if (
      !safetyInstructions &&
      isRecord(args) &&
      request.executeTool &&
      request.tools.some((tool) => tool.name === call.name)
    ) {
      try {
        const result = await request.executeTool(call.name, args);
        output = result.output;
        safetyInstructions = result.safetyInstructions;
      } catch {
        output = { error: 'Tool could not complete the request.' };
      }
      executed++;
    }
    input.push({
      type: 'function_call_output',
      call_id: call.call_id,
      output: JSON.stringify(output),
    });
  }
  return { safetyInstructions, executed };
}

export class OpenAiClient {
  private readonly env;
  private readonly now;
  private discovery?: Promise<Connection | null>;
  private refreshAt = 0;
  private calls: number[] = [];

  constructor(private readonly options: OpenAiOptions = {}) {
    this.env = options.env ?? process.env;
    this.now = options.now ?? Date.now;
  }

  private get config() {
    const model = (this.env.OPENAI_MODEL ?? 'gpt-6.1-terra').trim();
    const reasoningEffort = (this.env.OPENAI_REASONING_EFFORT ?? 'low').trim();
    const valid =
      model.length > 0 &&
      efforts.includes(reasoningEffort) &&
      (!this.env.OPENAI_GATEWAY_BASE_URL || !!gatewayBase(this.env.OPENAI_GATEWAY_BASE_URL));
    return { model, reasoningEffort, valid };
  }

  private fetch(url: string, init: RequestInit, timeoutMs: number) {
    const fetchFn = this.options.fetchFn ?? fetch;
    return fetchFn(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(this.options.timeoutMs ?? timeoutMs),
    });
  }

  private async discover(): Promise<Connection | null> {
    const override = gatewayBase(this.env.OPENAI_GATEWAY_BASE_URL);
    if (override) return { mode: 'sprites_gateway', base: override };
    for (const origin of spriteOrigins) {
      try {
        const response = await this.fetch(`${origin}/v1/gateway/list`, { method: 'GET' }, 1500);
        if (!response.ok) continue;
        const base = findGateway(await response.json(), origin);
        if (base) return { mode: 'sprites_gateway', base };
      } catch {
        // Local dev or another Sprite generation may lack this gateway.
      }
    }
    return this.env.OPENAI_API_KEY?.trim()
      ? { mode: 'direct_api', base: 'https://api.openai.com' }
      : null;
  }

  private connection() {
    if (!this.discovery || this.now() >= this.refreshAt) {
      this.refreshAt = this.now() + 60_000;
      this.discovery = this.discover();
    }
    return this.discovery;
  }

  async status(): Promise<ConnectorStatusSummary['llm']> {
    const { model, reasoningEffort, valid } = this.config;
    const connection = valid ? await this.connection() : null;
    return {
      mode: connection?.mode ?? 'unavailable',
      configured: !!connection,
      model: model || null,
      reasoningEffort,
      detail: !valid
        ? 'Invalid OpenAI configuration.'
        : !connection
          ? 'OpenAI is not configured.'
          : connection.mode === 'sprites_gateway'
            ? `OpenAI via Sprites connector (${model})`
            : `OpenAI direct API (${model})`,
    };
  }

  private async respond(connection: Connection, payload: object) {
    const now = this.now();
    this.calls = this.calls.filter((time) => time > now - 60_000);
    if (this.calls.length >= 12)
      return failure('rate_limited', 'OpenAI request limit reached. Please try again shortly.');
    this.calls.push(now);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (connection.mode === 'direct_api' && this.env.OPENAI_API_KEY)
      headers.Authorization = `Bearer ${this.env.OPENAI_API_KEY.trim()}`;

    let response: Response;
    try {
      response = await this.fetch(
        `${connection.base}/v1/responses`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
        },
        15000,
      );
    } catch {
      return {
        ...failure('upstream_error', 'OpenAI could not be reached. Please try again.'),
        unreachable: true,
      };
    }
    if (response.status === 429)
      return failure('rate_limited', 'OpenAI is rate-limited. Please try again shortly.');
    if (!response.ok)
      return failure('upstream_error', 'OpenAI could not complete the coach request.');
    try {
      const result = parseResponse(await response.json());
      return result ? { ok: true as const, ...result } : invalidResponse;
    } catch {
      return invalidResponse;
    }
  }

  async generate(request: AgentRequest): Promise<AgentResult> {
    const { model, reasoningEffort, valid } = this.config;
    if (!valid)
      return failure(
        'invalid_config',
        'Invalid OpenAI model, reasoning effort or gateway configuration.',
      );
    const connection = await this.connection();
    if (!connection)
      return failure('unconfigured', 'OpenAI is not configured. The coach is unavailable.');
    return this.runConversation(connection, request, model, reasoningEffort);
  }

  private async runConversation(
    connection: Connection,
    request: AgentRequest,
    model: string,
    reasoningEffort: string,
  ): Promise<AgentResult> {
    const input: object[] = [{ role: 'user', content: JSON.stringify(request.context) }];
    let toolCallsExecuted = 0;
    let instructions = request.instructions;
    let tools = request.tools;
    const callIds = new Set<string>();
    for (let round = 0; round <= maxToolRounds; round++) {
      const finalOnly = !tools.length || round === maxToolRounds;
      const result = await this.respond(connection, {
        model,
        reasoning: { effort: reasoningEffort },
        instructions,
        input,
        tools,
        max_output_tokens: 800,
        store: false,
        include: ['reasoning.encrypted_content'],
        ...(finalOnly ? { tool_choice: 'none' } : {}),
      });
      if (!result.ok) return result;
      if (!result.calls.length) {
        if (!result.text || result.text.length > 4000) return invalidResponse;
        return {
          ok: true,
          text: result.text,
          sourceMode: connection.mode,
          model: result.model ?? model,
          toolCallsExecuted,
        };
      }
      if (finalOnly || !validBatch(result.calls, callIds)) return invalidResponse;
      // Responses reasoning items must travel with their matching calls on later rounds.
      input.push(...result.items);
      const executed = await runTools(request, result.calls, input);
      toolCallsExecuted += executed.executed;
      if (executed.safetyInstructions) {
        instructions = executed.safetyInstructions;
        tools = [];
      }
    }
    return invalidResponse;
  }
}
