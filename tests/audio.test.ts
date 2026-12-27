import { expect, test } from 'bun:test';
import { createApp } from '../src/server';
import { fakeClients, fakeSpeechify, mp3 } from './support/fake-clients';

function lullaby(body: object) {
  return new Request('http://localhost/api/lullaby', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('text mode and invalid consent or timer values never request speech', async () => {
  let calls = 0;
  const app = createApp({
    dbPath: ':memory:',
    ...fakeClients(),
    speechifyClient: fakeSpeechify('success', async () => {
      calls++;
      return Response.json({});
    }),
  });
  try {
    const response = await app.fetch(lullaby({ includeAudio: false, timerSeconds: 90 }));
    expect(await response.json()).toMatchObject({
      audioSource: 'text_only',
      audioUrl: null,
      defaultVolume: 0.35,
      durationSeconds: 0,
      timerSeconds: 90,
      fallbackNotice: null,
    });
    for (const body of [
      { includeAudio: 1 },
      { preferTts: null },
      { timerSeconds: 0 },
      { timerSeconds: 3601 },
      { timerSeconds: 1.5 },
    ])
      expect((await app.fetch(lullaby(body))).status).toBe(422);
    expect(calls).toBe(0);
  } finally {
    app.close();
  }
});

test('concurrent audio requests share only a fixed Speechify narration and serve MP3', async () => {
  const scripts: string[] = [];
  const app = createApp({
    dbPath: ':memory:',
    ...fakeClients(),
    speechifyClient: fakeSpeechify('success', async (_, init) => {
      scripts.push(JSON.parse(String(init.body)).input);
      return Response.json({ audio_data: Buffer.from(mp3).toString('base64') });
    }),
  });
  try {
    app.db.createMemory({ category: 'preference', content: 'Private' });
    const [one, two] = await Promise.all(
      [true, false].map(async (preferTts) =>
        (await app.fetch(lullaby({ includeAudio: true, preferTts, message: 'Private' }))).json(),
      ),
    );
    expect(one).toMatchObject({
      audioSource: 'speechify_tts',
      audioUrl: `/api/audio/${one.id}`,
      fallbackNotice: null,
    });
    expect(two).toEqual(one);
    expect(scripts).toEqual([[one.introLine, ...one.verses, one.closingLine].join('\n\n')]);
    expect(scripts[0]).not.toContain('Private');
    const audio = await app.fetch(new Request(`http://localhost${one.audioUrl}`));
    expect(audio.headers.get('content-type')).toBe('audio/mpeg');
    expect(new Uint8Array(await audio.arrayBuffer())).toEqual(mp3);
  } finally {
    app.close();
  }
});

test('Speechify failures give explicit errors and text remains available by choice', async () => {
  for (const [client, status] of [
    [fakeSpeechify('failure'), 502],
    [fakeSpeechify('unconfigured'), 503],
    [fakeSpeechify('success', async () => new Response(null, { status: 429 })), 503],
    [fakeSpeechify('success', async () => Response.json({ audio_data: 'bm90IG11c2lj' })), 502],
    [
      fakeSpeechify('success', async () => {
        throw new Error('offline');
      }),
      503,
    ],
  ] as const) {
    const app = createApp({ dbPath: ':memory:', ...fakeClients(), speechifyClient: client });
    try {
      const response = await app.fetch(lullaby({ includeAudio: true }));
      expect(response.status).toBe(status);
      const error = (await response.json()).error;
      expect(error.code).toBe(
        status === 503 ? 'speechify_unavailable' : 'speechify_provider_error',
      );
      expect(error.message).toContain('Speechify');
      expect(app.db.recentlyClosed()).toBeFalse();
      expect((await (await app.fetch(lullaby({ includeAudio: false }))).json()).audioSource).toBe(
        'text_only',
      );
    } finally {
      app.close();
    }
  }
});

test('a reset while Speechify is outstanding prevents late closure even without headers', async () => {
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<Response>();
  const app = createApp({
    dbPath: ':memory:',
    now: () => new Date('2026-12-27T02:00Z'),
    ...fakeClients(),
    speechifyClient: fakeSpeechify('success', async () => {
      started.resolve();
      return finish.promise;
    }),
  });
  try {
    const pending = app.fetch(lullaby({ includeAudio: true }));
    await started.promise;
    app.db.resetAllData();
    finish.resolve(Response.json({ audio_data: Buffer.from(mp3).toString('base64') }));
    const result = await pending;
    expect(result.status).toBe(409);
    expect((await result.json()).error.code).toBe('profile_changed');
    expect(app.db.recentlyClosed()).toBeFalse();
  } finally {
    app.close();
  }
});
