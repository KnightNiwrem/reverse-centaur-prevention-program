import { afterEach } from 'bun:test';

export class HermeticFetchError extends Error {
  constructor(url: string) {
    super(
      `Blocked outbound fetch to ${url} during bun test. Inject a fake client or mock fetch explicitly.`,
    );
    this.name = 'HermeticFetchError';
  }
}

const blocked = new Set<HermeticFetchError>();
function block(input: string | URL | Request): never {
  const error = new HermeticFetchError(input instanceof Request ? input.url : String(input));
  blocked.add(error);
  throw error;
}

globalThis.fetch = Object.assign(block, { preconnect: block });

// Provider discovery and fallback code can catch network errors. Fail the test anyway.
afterEach(() => {
  const [failure] = blocked;
  blocked.clear();
  if (failure) throw failure;
});

export function acknowledgeBlockedFetch(error: HermeticFetchError) {
  return blocked.delete(error);
}

export async function withMockFetch<T>(
  mock: (input: string | URL | Request, init?: RequestInit) => Promise<Response>,
  action: () => Promise<T>,
) {
  const previous = globalThis.fetch;
  globalThis.fetch = Object.assign(mock, { preconnect: block });
  try {
    return await action();
  } finally {
    globalThis.fetch = previous;
  }
}
