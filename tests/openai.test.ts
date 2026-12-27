import { expect, test } from 'bun:test';
import { type AgentRequest, OpenAiClient } from '../src/integrations/openai';
import { call, fakeOpenAi, reply, scriptedOpenAi } from './support/fake-clients';

const request: AgentRequest = {
  instructions: 'Be brief.',
  context: { message: 'What helps?' },
  tools: [
    {
      type: 'function',
      name: 'lookup',
      description: 'Look up facts.',
      strict: true,
      parameters: {
        type: 'object',
        properties: { topic: { type: 'string' } },
        required: ['topic'],
        additionalProperties: false,
      },
    },
  ],
  executeTool: async (_, args) => ({ output: { result: args } }),
};

for (const origin of ['http://sprite.internal', 'https://api.sprites.dev']) {
  test(`discovers only granted OpenAI connectors on ${origin} and uses Responses without raw credentials`, async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const client = new OpenAiClient({
      env: { OPENAI_API_KEY: 'secret' },
      fetchFn: async (url, init) => {
        calls.push({ url, init });
        if (url.endsWith('/list'))
          return Response.json({
            connections: url.startsWith(origin) ? [{ provider: 'openai', id: 'grant' }] : [],
            restricted: [{ provider: 'openai', id: 'denied' }],
          });
        return Response.json({ ...reply('Done.'), model: 'deployed-model' });
      },
    });
    expect(await client.status()).toMatchObject({
      mode: 'sprites_gateway',
      configured: true,
      model: 'gpt-6.1-terra',
      reasoningEffort: 'low',
    });
    expect(await client.generate(request)).toEqual({
      ok: true,
      text: 'Done.',
      model: 'deployed-model',
      sourceMode: 'sprites_gateway',
      toolCallsExecuted: 0,
    });
    const last = calls.at(-1);
    expect(last?.url).toBe(`${origin}/v1/gateway/openai/grant/v1/responses`);
    expect(last?.init.method).toBe('POST');
    expect(JSON.parse(String(last?.init.body))).toMatchObject({
      model: 'gpt-6.1-terra',
      reasoning: { effort: 'low' },
      max_output_tokens: 800,
      store: false,
      instructions: request.instructions,
      input: [{ role: 'user', content: JSON.stringify(request.context) }],
      tools: request.tools,
    });
    for (const { init } of calls) {
      expect(new Headers(init.headers).has('Authorization')).toBeFalse();
      expect(init.redirect).toBe('error');
    }
  });
}

test('direct API uses configurable model and each valid effort, key only on generation', async () => {
  for (const effort of ['none', 'low', 'medium', 'high', 'xhigh', 'max']) {
    const calls: { url: string; key: string | null; body?: string }[] = [];
    const client = new OpenAiClient({
      env: {
        OPENAI_API_KEY: 'test-only',
        OPENAI_MODEL: 'custom-model',
        OPENAI_REASONING_EFFORT: effort,
      },
      fetchFn: async (url, init) => {
        calls.push({
          url,
          key: new Headers(init.headers).get('authorization'),
          body: String(init.body),
        });
        return Response.json(
          url.endsWith('/list')
            ? { connections: [{ provider: 'openai', url: 'https://foreign.example' }] }
            : reply('OK'),
        );
      },
    });
    expect(await client.generate(request)).toMatchObject({
      ok: true,
      model: 'custom-model',
      sourceMode: 'direct_api',
    });
    expect(calls.map((c) => c.key)).toEqual([null, null, 'Bearer test-only']);
    expect(calls[2].url).toBe('https://api.openai.com/v1/responses');
    expect(JSON.parse(String(calls[2].body))).toMatchObject({
      model: 'custom-model',
      reasoning: { effort },
    });
  }
});

test('invalid config fails before discovery and does not silently substitute defaults', async () => {
  for (const env of [
    { OPENAI_MODEL: ' ' },
    { OPENAI_REASONING_EFFORT: 'extreme' },
    { OPENAI_REASONING_EFFORT: '' },
    { OPENAI_GATEWAY_BASE_URL: 'http://foreign.example' },
  ]) {
    let calls = 0;
    const client = new OpenAiClient({
      env,
      fetchFn: async () => {
        calls++;
        return Response.json({});
      },
    });
    expect(await client.status()).toMatchObject({ mode: 'unavailable', configured: false });
    expect(await client.generate(request)).toMatchObject({ ok: false, code: 'invalid_config' });
    expect(calls).toBe(0);
  }
  expect(await fakeOpenAi('unconfigured').generate(request)).toMatchObject({
    ok: false,
    code: 'unconfigured',
  });
});

test('multi-round responses preserve calls, reasoning and tool outputs until final text', async () => {
  const first = call('lookup', { topic: 'tea' }, 'a');
  const second = call('lookup', { topic: 'books' }, 'b');
  const reasoning = { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'opaque' };
  const { openaiClient, requests } = scriptedOpenAi(
    { output: [reasoning, first] },
    { output: [second] },
    reply('Final.'),
  );
  expect(await openaiClient.generate(request)).toMatchObject({
    ok: true,
    text: 'Final.',
    toolCallsExecuted: 2,
  });
  expect(requests).toHaveLength(3);
  expect(JSON.parse(requests[2]).input.slice(1)).toEqual([
    reasoning,
    first,
    {
      type: 'function_call_output',
      call_id: 'a',
      output: JSON.stringify({ result: { topic: 'tea' } }),
    },
    second,
    {
      type: 'function_call_output',
      call_id: 'b',
      output: JSON.stringify({ result: { topic: 'books' } }),
    },
  ]);
});

test('malformed arguments and unknown tools return bounded errors without execution', async () => {
  let executed = 0;
  const { openaiClient, requests } = scriptedOpenAi(
    { output: [{ ...call('lookup', {}), arguments: '{' }, call('unknown', {})] },
    reply('I need more information.'),
  );
  const result = await openaiClient.generate({
    ...request,
    executeTool: async () => {
      executed++;
      return { output: {} };
    },
  });
  expect(result.ok).toBeTrue();
  expect(executed).toBe(0);
  const errors = JSON.parse(requests[1]).input.slice(-2);
  for (const output of errors) expect(JSON.parse(output.output).error).toBeTruthy();
});

test('after four rounds forces a final response and rejects any additional calls', async () => {
  const steps = Array.from({ length: 4 }, (_, index) => ({
    output: [call('lookup', {}, String(index))],
  }));
  for (const success of [true, false]) {
    const { openaiClient, requests } = scriptedOpenAi(
      ...steps,
      success ? reply('Done.') : { output: [call('lookup', {})] },
    );
    const result = await openaiClient.generate(request);
    expect(result.ok).toBe(success);
    if (result.ok) expect(result.toolCallsExecuted).toBe(4);
    expect(requests).toHaveLength(5);
    expect(JSON.parse(requests[4]).tool_choice).toBe('none');
  }
});

test('HTTP errors, rate limits, malformed responses and incomplete output fail explicitly', async () => {
  const invalid = [
    new Response('{'),
    {},
    reply('  '),
    { output: [] },
    { ...reply('partial'), status: 'incomplete' },
    { ...reply('failed'), status: 'failed' },
    { ...reply('text'), error: { message: 'private' } },
    { output: [{ type: 'function_call' }] },
  ];
  for (const item of invalid)
    expect(await scriptedOpenAi(item).openaiClient.generate(request)).toMatchObject({
      ok: false,
      code: 'invalid_response',
    });
  for (const [status, code] of [
    [403, 'upstream_error'],
    [429, 'rate_limited'],
    [500, 'upstream_error'],
  ] as const) {
    const result = await scriptedOpenAi(new Response('private', { status })).openaiClient.generate(
      request,
    );
    expect(result).toMatchObject({ ok: false, code });
    expect(JSON.stringify(result)).not.toContain('private');
  }
  const offline = fakeOpenAi('success', async () => {
    throw new Error('offline');
  });
  expect(await offline.generate(request)).toMatchObject({ ok: false, unreachable: true });
});

test('a tool exception is returned as a safe error so the agent can finish the turn', async () => {
  const { openaiClient, requests } = scriptedOpenAi(
    { output: [call('lookup', { topic: 'sleep' })] },
    reply('No evidence retrieved.'),
  );
  const result = await openaiClient.generate({
    ...request,
    executeTool: async () => {
      throw new Error('sensitive details');
    },
  });
  expect(result).toMatchObject({ ok: true, text: 'No evidence retrieved.' });
  expect(requests[1]).toContain('Tool could not complete');
  expect(requests[1]).not.toContain('sensitive details');
});
