import { expect, test } from 'bun:test';
import { LullabyService } from '../src/integrations/audio';
import { GeminiClient } from '../src/integrations/gemini';
import { SpeechifyClient } from '../src/integrations/speechify';
import { createApp } from '../src/server';

function checkHeader(bytes: Uint8Array, rate: number) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = new TextDecoder();
  expect(text.decode(bytes.subarray(0, 4))).toBe('RIFF');
  expect(view.getUint32(4, true)).toBe(bytes.length - 8);
  expect(text.decode(bytes.subarray(8, 16))).toBe('WAVEfmt ');
  expect(view.getUint32(16, true)).toBe(16);
  expect(view.getUint16(20, true)).toBe(1);
  expect(view.getUint16(22, true)).toBe(1);
  expect(view.getUint32(24, true)).toBe(rate);
  expect(view.getUint32(28, true)).toBe(rate * 2);
  expect(view.getUint16(32, true)).toBe(2);
  expect(view.getUint16(34, true)).toBe(16);
  expect(text.decode(bytes.subarray(36, 40))).toBe('data');
  expect(view.getUint32(40, true)).toBe(bytes.length - 44);
}

test('text-only and chime choices avoid TTS, validate consent and serve a soft fading 24-second WAV', async () => {
  let calls = 0;
  const app = createApp({
    dbPath: ':memory:',
    geminiClient: new GeminiClient({
      env: {},
      fetchFn: async () => {
        calls++;
        return Response.json([]);
      },
    }),
    speechifyClient: new SpeechifyClient({
      env: {},
      fetchFn: async () => {
        calls++;
        return Response.json([]);
      },
    }),
  });
  const post = (data: unknown) =>
    app.fetch(
      new Request('http://localhost/api/lullaby', {
        method: 'POST',
        body: JSON.stringify(data),
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  try {
    for (const data of [
      { includeAudio: 1 },
      { timerSeconds: -1 },
      { timerSeconds: 1.5 },
      { preferTts: 'yes' },
    ])
      expect((await post(data)).status).toBe(422);
    const text = await (await post({ includeAudio: false, timerSeconds: 60 })).json();
    expect(text).toMatchObject({
      audioSource: 'text_only',
      audioUrl: null,
      defaultVolume: 0.35,
      timerSeconds: 60,
      closingLine: 'The stable is dark. Goodnight.',
    });
    expect(text.verses).toHaveLength(4);
    const chimes = await (await post({ preferTts: false })).json();
    expect(calls).toBe(0);
    expect(chimes).toMatchObject({
      audioSource: 'gentle_chimes',
      durationSeconds: 24,
      verses: text.verses,
    });
    const get = await app.fetch(new Request(`http://localhost${chimes.audioUrl}`));
    expect(get.headers.get('content-type')).toBe('audio/wav');
    const wav = await get.bytes();
    checkHeader(wav, 22050);
    expect(wav.length).toBe(44 + 24 * 22050 * 2);
    const samples = new Int16Array(wav.buffer, wav.byteOffset + 44, 24 * 22050);
    expect(samples[0]).toBe(0);
    expect(samples.at(-1)).toBe(0);
    const peak = (part: Int16Array) => part.reduce((max, x) => Math.max(max, Math.abs(x)), 0);
    expect(peak(samples)).toBeGreaterThan(3000);
    expect(peak(samples)).toBeLessThan(7000);
    expect(peak(samples.slice(-22050))).toBeLessThan(100);
    expect((await (await post({})).json()).id).toBe(chimes.id);
    expect((await app.fetch(new Request('http://localhost/api/audio/missing'))).status).toBe(404);
  } finally {
    app.close();
  }
});

const env = { GEMINI_GATEWAY_BASE_URL: 'https://example.org/connector' };
function pcm(data: string, mimeType = 'audio/L16;codec=pcm;rate=24000') {
  return Response.json({
    candidates: [{ content: { parts: [{ inlineData: { data, mimeType } }] } }],
  });
}

test('Gemini narrates only the fictional script once and wraps unchanged PCM samples in a WAV', async () => {
  const calls: { url: string; body: string }[] = [];
  const client = new GeminiClient({
    env,
    fetchFn: async (url, init) => {
      calls.push({ url, body: String(init.body) });
      return pcm('AQIDBA==');
    },
  });
  const service = new LullabyService(client);
  const [first, second] = await Promise.all([
    service.create({ message: 'private sleep note', voiceName: 'Other' }),
    service.create({}),
  ]);
  expect(first.audioSource).toBe('gemini_tts');
  expect(second.id).toBe(first.id);
  expect(first.audioUrl).toBe(`/api/audio/${first.id}`);
  expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe(
    'https://example.org/connector/v1beta/models/gemini-3.8-flash-tts:generateContent',
  );
  const payload = JSON.parse(calls[0].body);
  expect(payload.generationConfig).toEqual({
    responseModalities: ['AUDIO'],
    speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } },
  });
  for (const verse of first.verses) expect(payload.contents[0].parts[0].text).toContain(verse);
  expect(calls[0].body).not.toContain('private sleep note');
  const asset = service.audio(first.id);
  if (!asset) throw new Error('Missing audio');
  expect(asset.contentType).toBe('audio/wav');
  checkHeader(asset.bytes, 24000);
  expect([...asset.bytes.slice(44)]).toEqual([1, 2, 3, 4]);
});

test('Speechify narrates primary Operation Lullaby as MP3 and falls back to Gemini/chimes on error', async () => {
  const sampleMp3 = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x01, 0x02]);
  const app = createApp({
    dbPath: ':memory:',
    speechifyClient: new SpeechifyClient({
      env: { SPEECHIFY_GATEWAY_BASE_URL: 'http://sprite.internal/v1/gateway/speechify/sp1' },
      fetchFn: async () => Response.json({ audio_data: Buffer.from(sampleMp3).toString('base64') }),
    }),
    geminiClient: new GeminiClient({
      env: {},
      fetchFn: async () => {
        throw new Error('should not call gemini when speechify succeeds');
      },
    }),
  });
  try {
    const res = await app.fetch(
      new Request('http://localhost/api/lullaby', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ includeAudio: true, preferTts: true }),
      }),
    );
    const body = await res.json();
    expect(body.audioSource).toBe('speechify_tts');
    expect(body.rightsNote).toContain('Speechify');
    const audioRes = await app.fetch(new Request(`http://localhost${body.audioUrl}`));
    expect(audioRes.status).toBe(200);
    expect(audioRes.headers.get('content-type')).toBe('audio/mpeg');
    expect(new Uint8Array(await audioRes.arrayBuffer())).toEqual(sampleMp3);
  } finally {
    app.close();
  }
});

test('bad PCM, wrong format and provider failure fall back to chimes with complete text', async () => {
  const calls: string[] = [];
  const client = new GeminiClient({
    env: { ...env, GEMINI_TTS_MODEL: 'custom' },
    fetchFn: async (url) => {
      calls.push(url);
      switch (calls.length) {
        case 1:
          return pcm('!!!!');
        case 2:
          return pcm('AQ==');
        case 3:
          return pcm('AQIDBA==', 'audio/mpeg');
        default:
          throw new Error('offline');
      }
    },
  });
  const service = new LullabyService(client);
  for (let i = 0; i < 4; i++) {
    const result = await service.create({});
    expect(result.audioSource).toBe('gentle_chimes');
    expect(result.verses).toHaveLength(4);
    expect(result.fallbackNotice).toBeTruthy();
  }
  expect(calls).toHaveLength(4);
  expect(calls[0]).toEndWith('/custom:generateContent');
});
