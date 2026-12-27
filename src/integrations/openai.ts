import type { ConnectorStatusSummary } from '../domain/types';
import {
  type CoachContext,
  type CoachGeneration,
  coachInstructions,
  plainOpenings,
  validateCoachAcknowledgment,
} from './coach-policy';

export const ALLOWED_OPENAI_MODELS = ['gpt-6.1-terra'] as const;
export type AllowedOpenAiModel = (typeof ALLOWED_OPENAI_MODELS)[number];

type Connection = { mode: 'sprites_gateway' | 'direct_api'; base: string };

interface OpenAiOptions {
  env?: {
    OPENAI_GATEWAY_BASE_URL?: string;
    OPENAI_API_KEY?: string;
    OPENAI_CHAT_MODEL?: string;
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

export function resolveAllowedOpenAiModel(requested?: string): AllowedOpenAiModel | null {
  const candidate = requested?.trim();
  if (!candidate) return ALLOWED_OPENAI_MODELS[0];
  return (ALLOWED_OPENAI_MODELS as readonly string[]).includes(candidate)
    ? (candidate as AllowedOpenAiModel)
    : null;
}

function extractMessageContent(body: unknown): string | null {
  if (!isRecord(body) || !Array.isArray(body.choices) || body.choices.length === 0) return null;
  const first: unknown = body.choices[0];
  if (!isRecord(first) || (first.finish_reason && first.finish_reason !== 'stop')) return null;
  const message = first.message;
  if (!isRecord(message) || typeof message.content !== 'string' || message.refusal) return null;
  return message.content;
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

  private get allowedModel(): AllowedOpenAiModel | null {
    return resolveAllowedOpenAiModel(this.env.OPENAI_CHAT_MODEL);
  }

  private async request(url: string, init: RequestInit, timeoutMs: number): Promise<unknown> {
    const fetchFn = this.options.fetchFn ?? fetch;
    const response = await fetchFn(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(this.options.timeoutMs ?? timeoutMs),
    });
    if (!response.ok) throw new Error('OpenAI unavailable');
    return await response.json();
  }

  private async discover(): Promise<Connection | null> {
    if (!this.allowedModel) return null;
    const override = gatewayBase(this.env.OPENAI_GATEWAY_BASE_URL);
    if (override) return { mode: 'sprites_gateway', base: override };
    for (const origin of spriteOrigins) {
      try {
        const body = await this.request(`${origin}/v1/gateway/list`, { method: 'GET' }, 1500);
        const base = findGateway(body, origin);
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
    const model = this.allowedModel;
    if (!model) {
      return {
        mode: 'fallback_offline',
        configured: false,
        detail: 'OpenAI disabled: model restricted to gpt-6.1-terra.',
      };
    }
    const connection = await this.connection();
    if (!connection) {
      return {
        mode: 'fallback_offline',
        configured: false,
        detail: 'Local Stablekeeper responses.',
      };
    }
    return {
      mode: connection.mode,
      configured: true,
      detail:
        connection.mode === 'sprites_gateway'
          ? `OpenAI via Sprites connector (${model})`
          : `OpenAI direct API (${model})`,
    };
  }

  async generateCoachJson(context: CoachContext): Promise<CoachGeneration | null> {
    const model = this.allowedModel;
    if (!model) return null;
    const connection = await this.connection();
    if (!connection) return null;

    const now = this.now();
    this.calls = this.calls.filter((time) => time > now - 60_000);
    if (this.calls.length >= 12) return null;
    this.calls.push(now);

    const choices = context.tone === 'playful' ? undefined : plainOpenings[context.tone];
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (connection.mode === 'direct_api' && this.env.OPENAI_API_KEY) {
      headers.Authorization = `Bearer ${this.env.OPENAI_API_KEY.trim()}`;
    }

    try {
      const result = await this.request(
        `${connection.base}/v1/chat/completions`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model,
            max_completion_tokens: 512,
            response_format: {
              type: 'json_schema',
              json_schema: {
                name: 'stablekeeper_acknowledgment',
                strict: true,
                schema: {
                  type: 'object',
                  properties: {
                    acknowledgment: choices
                      ? { type: 'string', enum: choices }
                      : { type: 'string' },
                  },
                  required: ['acknowledgment'],
                  additionalProperties: false,
                },
              },
            },
            messages: [
              { role: 'system', content: coachInstructions },
              { role: 'user', content: JSON.stringify(context) },
            ],
          }),
        },
        8000,
      );
      const rawContent = extractMessageContent(result);
      const line = validateCoachAcknowledgment(rawContent, choices);
      return line ? { acknowledgment: line, sourceMode: connection.mode } : null;
    } catch {
      return null;
    }
  }
}
