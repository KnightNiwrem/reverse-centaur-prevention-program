/**
 * Boots the real browser app on the fake DOM against the real server, in memory, so tests exercise
 * the same requests a browser would send. No request leaves the process.
 */
import { createApp } from '../../src/server.ts';
import { boot } from '../../src/web/stable-app.ts';
import { FakeElement, fake, findByClass, findButton, setViewportWidth } from './fake-dom.ts';
import { fakeExa, fakeOpenAi, fakeSpeechify } from './fake-clients.ts';

export const NOW = new Date('2026-12-27T10:00:00Z');

const SEEDED_PROFILE = {
  displayName: 'Sam',
  timezone: 'UTC',
  goalMinutes: 480,
  bedtimeStart: '23:00',
  bedtimeEnd: '07:00',
  routineNotes: '',
  commonTriggers: [],
  playfulMode: true,
  nightModeOverride: 'day',
  festiveSweater: false,
  reminderLeadMinutes: 0,
};

interface SentRequest {
  method: string;
  path: string;
  body: Record<string, unknown>;
}

interface StartOptions {
  /** Saved before the page loads; `null` leaves a first-time visitor. */
  profile?: Partial<typeof SEEDED_PROFILE> | null;
  openaiClient?: ReturnType<typeof fakeOpenAi>;
  width?: number;
  /** The server's clock. Set the system time to match, which the page reads. */
  now?: Date;
}

export async function startStable({
  profile = {},
  openaiClient = fakeOpenAi(),
  width = 1440,
  now = NOW,
}: StartOptions = {}) {
  const app = createApp({
    dbPath: ':memory:',
    now: () => now,
    exaClient: fakeExa(),
    openaiClient,
    speechifyClient: fakeSpeechify(),
  });
  const sent: SentRequest[] = [];
  let cookie = '';
  let pending = 0;

  async function send(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (cookie) {
      headers.set('Cookie', cookie);
    }
    const response = await app.fetch(
      new Request(`http://stable.test${path}`, { ...init, headers }),
    );
    const issued = response.headers.get('Set-Cookie')?.split(';')[0];
    if (issued) {
      cookie = issued.endsWith('=') ? '' : issued;
    }
    return response;
  }

  const previousFetch = globalThis.fetch;
  globalThis.fetch = Object.assign(
    async (input: string | URL | Request, init: RequestInit = {}) => {
      const path = String(input);
      sent.push({
        method: init.method ?? 'GET',
        path,
        body: init.body ? JSON.parse(String(init.body)) : {},
      });
      pending += 1;
      try {
        return await send(path, init);
      } finally {
        pending -= 1;
      }
    },
    { preconnect: previousFetch.preconnect },
  );

  /** Waits until no request is in flight and whatever followed the last one has run. */
  async function idle(): Promise<void> {
    let quietTicks = 0;
    while (quietTicks < 3) {
      await Bun.sleep(1);
      quietTicks = pending === 0 ? quietTicks + 1 : 0;
    }
  }

  /** A write made by someone else: it goes to the server but not through this page. */
  async function writeElsewhere(method: string, path: string, body: object): Promise<Response> {
    const dashboard = await (await send('/api/dashboard')).json();
    return send(path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-RCPP-Profile-Id': dashboard.profile.id,
        'X-RCPP-Profile-Revision': String(dashboard.profileRevision),
      },
      body: JSON.stringify(body),
    });
  }

  if (profile) {
    const saved = await writeElsewhere('PUT', '/api/profile', { ...SEEDED_PROFILE, ...profile });
    if (!saved.ok) {
      throw new Error(`Could not seed the profile: ${await saved.text()}`);
    }
  }

  setViewportWidth(width);
  const root = new FakeElement('div');
  fake(document.body).append(root);
  const dispose = await boot(root as unknown as HTMLElement);
  await idle();

  const one = (className: string): FakeElement => {
    const [found] = findByClass(root, className);
    if (!found) {
      throw new Error(`No element with class "${className}"`);
    }
    return found;
  };

  return {
    app,
    root,
    sent,
    idle,
    writeElsewhere,
    one,
    /** Every request since the page loaded that was not a read. */
    writes: () => sent.filter(({ method }) => method !== 'GET').map(({ path }) => path),
    /** The sidebar entry for a destination. */
    nav(destination: string): FakeElement {
      const found = root
        .descendants()
        .find((element) => element.getAttribute('data-destination') === destination);
      if (!found) {
        throw new Error(`No navigation entry "${destination}"`);
      }
      return found;
    },
    /** The shortcut chips on offer under the conversation. */
    chips: () => one('composer-chips').children.map((chip) => chip.textContent),
    chip: (label: string) => findButton(one('composer-chips'), label),
    async say(message: string): Promise<void> {
      const form = one('composer-form');
      const input = form.descendants().find((element) => element.tagName === 'INPUT');
      if (!input) {
        throw new Error('No message field');
      }
      input.value = message;
      form.dispatch('submit');
      await idle();
    },
    dispose(): void {
      dispose();
      root.remove();
      globalThis.fetch = previousFetch;
    },
  };
}

export type Stable = Awaited<ReturnType<typeof startStable>>;
