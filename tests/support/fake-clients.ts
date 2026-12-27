import { ExaClient } from '../../src/integrations/exa';
import { OpenAiClient } from '../../src/integrations/openai';
import { SpeechifyClient } from '../../src/integrations/speechify';

export function reply(text: string) {
  return {
    status: 'completed',
    output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }],
  };
}

export function call(name: string, args: object, call_id = name) {
  return { type: 'function_call', call_id, name, arguments: JSON.stringify(args) };
}

export const idea = {
  title: 'Sleep game',
  essence: 'An avatar changes with sleep.',
  morningNextStep: 'Sketch the first avatar transformation.',
};

// A synthetic MPEG-1 Layer III frame following an empty ID3 tag.
export const mp3 = new Uint8Array(10 + 417);
mp3.set([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 0, 0xff, 0xfb, 0x90, 0]);

type Mode = 'success' | 'failure' | 'unconfigured';
type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

function fakeFetch(mode: Mode, respond: FetchFn): FetchFn {
  if (mode === 'unconfigured') return async () => Response.json({ connections: [] });
  if (mode === 'failure') return async () => new Response('Provider error', { status: 500 });
  return respond;
}

export function fakeOpenAi(
  mode: Mode = 'success',
  respond: FetchFn = async () => Response.json(reply('I hear you.')),
) {
  return new OpenAiClient({
    env: mode === 'unconfigured' ? {} : { OPENAI_GATEWAY_BASE_URL: 'https://example.org/openai' },
    fetchFn: fakeFetch(mode, respond),
  });
}

export function scriptedOpenAi(...rounds: unknown[]) {
  const requests: string[] = [];
  const openaiClient = fakeOpenAi('success', async (_, init) => {
    requests.push(String(init.body));
    const response = rounds.shift();
    return response instanceof Response ? response : Response.json(response ?? {});
  });
  return { openaiClient, requests };
}

export function fakeExa(mode: Mode = 'success') {
  return new ExaClient({
    env:
      mode === 'unconfigured' ? {} : { EXA_GATEWAY_BASE_URL: 'https://example.org/exa/private-id' },
    fetchFn: fakeFetch(mode, async () =>
      Response.json({
        results: [
          { url: 'https://www.cdc.gov/sleep/', title: 'Quiet time', text: 'A quiet moment.' },
        ],
      }),
    ),
  });
}

export function fakeSpeechify(
  mode: Mode = 'success',
  respond: FetchFn = async () => Response.json({ audio_data: Buffer.from(mp3).toString('base64') }),
) {
  return new SpeechifyClient({
    env:
      mode === 'unconfigured'
        ? {}
        : { SPEECHIFY_GATEWAY_BASE_URL: 'https://example.org/speechify' },
    fetchFn: fakeFetch(mode, respond),
  });
}

export function fakeClients(mode: Mode = 'success') {
  return {
    exaClient: fakeExa(mode),
    openaiClient: fakeOpenAi(mode),
    speechifyClient: fakeSpeechify(mode),
  };
}
