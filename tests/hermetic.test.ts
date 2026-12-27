import { expect, test } from 'bun:test';
import { createApp } from '../src/server';
import { fakeClients } from './support/fake-clients';
import { acknowledgeBlockedFetch, HermeticFetchError, withMockFetch } from './support/hermetic';

test('the preload blocks and identifies an unmocked outbound fetch', () => {
  try {
    globalThis.fetch('https://example.com');
    throw new Error('Expected the preload guard to block fetch.');
  } catch (error) {
    if (!(error instanceof HermeticFetchError)) throw error;
    expect(error.message).toContain('https://example.com');
    expect(acknowledgeBlockedFetch(error)).toBeTrue();
  }
});

test('injected clients never discover connectors or contact providers even with real configuration present', async () => {
  const keys = ['OPENAI_API_KEY', 'SPEECHIFY_API_KEY', 'EXA_API_KEY'];
  const original = keys.map((key) => process.env[key]);
  const requests: string[] = [];
  try {
    for (const key of keys) process.env[key] = 'synthetic-key';
    await withMockFetch(
      async (url) => {
        requests.push(String(url));
        return new Response(null, { status: 500 });
      },
      async () => {
        const app = createApp({ dbPath: ':memory:', ...fakeClients() });
        try {
          for (const [path, data] of Object.entries({
            health: null,
            dashboard: null,
            'integrations/status': null,
            'coach/message': { message: 'Hi' },
            research: { obstacle: 'coding' },
            'bedtime-content': { interest: 'moon' },
            lullaby: { includeAudio: true },
          })) {
            const response = await app.fetch(
              new Request(
                `http://localhost/api/${path}`,
                data
                  ? {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify(data),
                    }
                  : {},
              ),
            );
            expect(response.status).toBe(200);
          }
        } finally {
          app.close();
        }
      },
    );
    expect(requests).toEqual([]);
  } finally {
    for (const [index, key] of keys.entries()) {
      const value = original[index];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
