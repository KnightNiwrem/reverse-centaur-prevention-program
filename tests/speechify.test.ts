import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SpeechifyClient } from '../src/integrations/speechify';
import { mp3 as sampleMp3 } from './support/fake-clients';

describe('SpeechifyClient', () => {
  test('discovers Sprites 2 Speechify gateway without sending raw credentials and caches to disk', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rcpp-speechify-'));
    try {
      const calls: { url: string; headers: HeadersInit | undefined; body?: string }[] = [];
      const client = new SpeechifyClient({
        env: {},
        cacheDir: dir,
        fetchFn: async (url, init) => {
          calls.push({ url, headers: init.headers, body: init.body as string | undefined });
          if (url === 'http://sprite.internal/v1/gateway/list') {
            return Response.json({
              connections: [
                {
                  provider: 'speechify',
                  id: 'conn_sp1',
                  gateway_base_url: 'http://sprite.internal/v1/gateway/speechify/conn_sp1',
                },
              ],
            });
          }
          if (url === 'http://sprite.internal/v1/gateway/speechify/conn_sp1/v1/audio/speech') {
            return Response.json({
              audio_data: Buffer.from(sampleMp3).toString('base64'),
              billable_characters_count: 24,
            });
          }
          throw new Error(`Unexpected URL ${url}`);
        },
      });

      const status = await client.status();
      expect(status.configured).toBe(true);
      expect(status.detail).toContain('Sprites connector');
      expect(status.detail).toContain('simba-3.2');
      expect(status.detail).toContain('alec');

      const first = await client.synthesizeSpeech('Tuck in the subagents.');
      expect(first).not.toBeNull();
      expect(first?.contentType).toBe('audio/mpeg');
      expect(first?.cachedOnDisk).toBe(false);
      expect(first?.bytes).toEqual(sampleMp3);
      expect(first?.billableCharacters).toBe(24);

      // Verify no Authorization header was sent to Sprites gateway
      const speechCall = calls.find((c) => c.url.endsWith('/v1/audio/speech'));
      expect(speechCall).toBeDefined();
      const hdrs = new Headers(speechCall?.headers);
      expect(hdrs.get('authorization')).toBeNull();

      // Second client instance with failing fetch must reuse the disk cache (0 extra chars billed!)
      const secondClient = new SpeechifyClient({
        env: {},
        cacheDir: dir,
        fetchFn: async () => {
          throw new Error('should not hit network when cached on disk');
        },
      });
      const cached = await secondClient.synthesizeSpeech('Tuck in the subagents.');
      expect(cached).not.toBeNull();
      expect(cached?.cachedOnDisk).toBe(true);
      expect(cached?.billableCharacters).toBe(0);
      expect(cached?.bytes).toEqual(sampleMp3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('rejects invalid base64 and distinguishes unavailable configuration', async () => {
    const client = new SpeechifyClient({
      env: { SPEECHIFY_GATEWAY_BASE_URL: 'http://sprite.internal/v1/gateway/speechify/conn_sp1' },
      fetchFn: async () => Response.json({ audio_data: 'not valid base64!!!' }),
    });
    await expect(client.synthesizeSpeech('Goodnight.')).rejects.toMatchObject({
      code: 'speechify_provider_error',
    });

    const offline = new SpeechifyClient({
      env: {},
      fetchFn: async () => {
        throw new Error('offline');
      },
    });
    expect((await offline.status()).configured).toBe(false);
    await expect(offline.synthesizeSpeech('Goodnight.')).rejects.toMatchObject({
      code: 'speechify_unavailable',
    });
  });
});

test('a tag without audio is rejected and direct credentials stay on the synthesis request', async () => {
  const headers: (string | null)[] = [];
  const client = new SpeechifyClient({
    env: { SPEECHIFY_API_KEY: 'local-test' },
    fetchFn: async (url, init) => {
      headers.push(new Headers(init.headers).get('authorization'));
      if (url.endsWith('/list')) return Response.json([]);
      return Response.json({ audio_data: Buffer.from(sampleMp3.slice(0, 10)).toString('base64') });
    },
  });
  await expect(client.synthesizeSpeech('Goodnight.')).rejects.toMatchObject({
    code: 'speechify_provider_error',
  });
  expect(headers).toEqual([null, null, 'Bearer local-test']);
});
