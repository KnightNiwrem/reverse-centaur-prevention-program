import { describe, expect, test } from 'bun:test';
import { GeminiClient } from '../src/integrations/gemini';
import { OpenAiClient, resolveAllowedOpenAiModel } from '../src/integrations/openai';
import { SpeechifyClient } from '../src/integrations/speechify';
import { createApp } from '../src/server';

const baseContext = {
  stage: 'human' as const,
  bedtimeStart: '23:00',
  bedtimeEnd: '07:00',
  tone: 'playful' as const,
  recentNights: 3,
  poorInvoluntaryNights: 0,
  openIdeas: 1,
  memories: [{ category: 'helpful_habit' as const, content: 'Putting laptop in hallway' }],
  message: 'My coding agent is still working',
};

describe('OpenAiClient', () => {
  test('restricts model strictly to gpt-6.1-terra and fails closed on disallowed models', async () => {
    expect(resolveAllowedOpenAiModel(undefined)).toBe('gpt-6.1-terra');
    expect(resolveAllowedOpenAiModel('gpt-6.1-terra')).toBe('gpt-6.1-terra');
    expect(resolveAllowedOpenAiModel('gpt-6.3-astra')).toBeNull();
    expect(resolveAllowedOpenAiModel('gpt-5-mini')).toBeNull();

    let called = 0;
    const restricted = new OpenAiClient({
      env: {
        OPENAI_GATEWAY_BASE_URL: 'http://sprite.internal/v1/gateway/openai/conn_1',
        OPENAI_CHAT_MODEL: 'gpt-6.3-astra',
      },
      fetchFn: async () => {
        called++;
        return Response.json({});
      },
    });
    const status = await restricted.status();
    expect(status.configured).toBe(false);
    expect(status.detail).toContain('gpt-6.1-terra');
    expect(await restricted.generateCoachJson(baseContext)).toBeNull();
    expect(called).toBe(0);
  });

  test('discovers Sprites 2 OpenAI gateway without raw credentials and calls gpt-6.1-terra', async () => {
    const calls: { url: string; headers: HeadersInit | undefined; body?: string }[] = [];
    const client = new OpenAiClient({
      env: {},
      fetchFn: async (url, init) => {
        calls.push({ url, headers: init.headers, body: init.body as string | undefined });
        if (url === 'http://sprite.internal/v1/gateway/list') {
          return Response.json({
            connections: [
              {
                provider: 'openai',
                id: 'conn_oa1',
                gateway_base_url: 'http://sprite.internal/v1/gateway/openai/conn_oa1',
              },
            ],
          });
        }
        if (url === 'http://sprite.internal/v1/gateway/openai/conn_oa1/v1/chat/completions') {
          return Response.json({
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: JSON.stringify({
                    acknowledgment: 'Your coding agent can chew hay on its own until daylight.',
                  }),
                },
              },
            ],
          });
        }
        throw new Error(`Unexpected URL ${url}`);
      },
    });

    const status = await client.status();
    expect(status).toEqual({
      mode: 'sprites_gateway',
      configured: true,
      detail: 'OpenAI via Sprites connector (gpt-6.1-terra)',
    });

    const reply = await client.generateCoachJson(baseContext);
    expect(reply).toEqual({
      acknowledgment: 'Your coding agent can chew hay on its own until daylight.',
      sourceMode: 'sprites_gateway',
    });

    const chatCall = calls.find((c) => c.url.endsWith('/v1/chat/completions'));
    expect(chatCall).toBeDefined();
    expect(new Headers(chatCall?.headers).get('authorization')).toBeNull();
    const payload = JSON.parse(chatCall?.body ?? '{}');
    expect(payload.model).toBe('gpt-6.1-terra');
    expect(payload.response_format.type).toBe('json_schema');
  });

  test('enforces closed-set empathy enum on compassionate tone and falls back on unsafe output', async () => {
    let seenBody = '';
    const client = new OpenAiClient({
      env: { OPENAI_GATEWAY_BASE_URL: 'http://sprite.internal/v1/gateway/openai/conn_oa1' },
      fetchFn: async (_url, init) => {
        seenBody = String(init.body ?? '');
        return Response.json({
          choices: [
            {
              finish_reason: 'stop',
              message: { content: JSON.stringify({ acknowledgment: 'You did nothing wrong.' }) },
            },
          ],
        });
      },
    });

    const compassionate = await client.generateCoachJson({
      ...baseContext,
      tone: 'compassionate',
      message: 'A family emergency kept me awake',
    });
    expect(compassionate?.acknowledgment).toBe('You did nothing wrong.');
    const parsed = JSON.parse(seenBody);
    expect(parsed.response_format.json_schema.schema.properties.acknowledgment.enum).toContain(
      'You did nothing wrong.',
    );

    const unsafe = new OpenAiClient({
      env: { OPENAI_GATEWAY_BASE_URL: 'http://sprite.internal/v1/gateway/openai/conn_oa1' },
      fetchFn: async () =>
        Response.json({
          choices: [
            {
              finish_reason: 'stop',
              message: {
                content: JSON.stringify({
                  acknowledgment: 'You should take melatonin tonight and brainstorm more.',
                }),
              },
            },
          ],
        }),
    });
    expect(await unsafe.generateCoachJson(baseContext)).toBeNull();
  });

  test('createApp uses OpenAI (gpt-6.1-terra) as primary coach brain and discloses it in privacy', async () => {
    const app = createApp({
      dbPath: ':memory:',
      openaiClient: new OpenAiClient({
        env: { OPENAI_GATEWAY_BASE_URL: 'http://sprite.internal/v1/gateway/openai/conn_oa1' },
        fetchFn: async () =>
          Response.json({
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: JSON.stringify({
                    acknowledgment: 'The stablekeeper sees your seventh subagent spinning.',
                  }),
                },
              },
            ],
          }),
      }),
      geminiClient: new GeminiClient({ env: {}, fetchFn: async () => Response.json([]) }),
      speechifyClient: new SpeechifyClient({ env: {}, fetchFn: async () => Response.json([]) }),
    });
    try {
      const dash = await (await app.fetch(new Request('http://localhost/api/dashboard'))).json();
      expect(dash.connectors.llm.detail).toBe('OpenAI via Sprites connector (gpt-6.1-terra)');
      expect(dash.privacy.outboundLlmPolicy).toContain('OpenAI (gpt-6.1-terra)');

      const res = await app.fetch(
        new Request('http://localhost/api/coach/message', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: 'My coding agent is still working' }),
        }),
      );
      const body = await res.json();
      expect(body.turn.sourceMode).toBe('sprites_gateway');
      expect(body.turn.content).toContain('The stablekeeper sees your seventh subagent spinning.');
    } finally {
      app.close();
    }
  });
});
