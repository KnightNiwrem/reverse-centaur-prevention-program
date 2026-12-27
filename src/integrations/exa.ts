import { distressSignal } from '../domain/copy';
import { selectMareCameo } from '../domain/cameos';
import type { SleepDatabase } from '../db/database';
import type {
  BedtimeContentResult,
  ConnectorStatusSummary,
  ExaCitation,
  ExaResearchResult,
} from '../domain/types';

const spriteOrigins = ['http://sprite.internal', 'https://api.sprites.dev'];
const sleepDomains = [
  'nih.gov',
  'cdc.gov',
  'nhs.uk',
  'aasm.org',
  'sleepeducation.org',
  'sleepfoundation.org',
  'mayoclinic.org',
  'health.harvard.edu',
  'who.int',
  'medlineplus.gov',
  'clevelandclinic.org',
];
const topics = [
  'insomnia',
  'stress',
  'anxiety',
  'racing',
  'thoughts',
  'mind',
  'coding',
  'programming',
  'screens',
  'screen',
  'waking',
  'early',
  'noise',
  'light',
  'caffeine',
  'coffee',
  'shift',
  'work',
  'schedule',
  'travel',
  'jet',
  'lag',
  'interruptions',
  'phone',
  'scrolling',
  'ai',
  'bedtime',
  'routine',
  'snoring',
  'naps',
  'nightmares',
  'restless',
  'worry',
  'exercise',
  'blue',
  'winding',
  'wind',
  'down',
];
const excludedBedtimeDomains = [
  'ncbi.nlm.nih.gov',
  'pubmed.gov',
  'sciencedirect.com',
  'springer.com',
  'springerlink.com',
  'nature.com',
  'doi.org',
  'jamanetwork.com',
  'bmj.com',
];
const interests = [
  'horses',
  'horse',
  'ponies',
  'animals',
  'otters',
  'cats',
  'dogs',
  'birds',
  'owls',
  'whales',
  'stars',
  'moon',
  'space',
  'astronomy',
  'ocean',
  'sea',
  'waves',
  'forests',
  'forest',
  'trees',
  'gardens',
  'flowers',
  'rain',
  'snow',
  'mountains',
  'clouds',
  'nature',
  'moss',
  'meadows',
  'rivers',
  'trains',
  'lighthouses',
];

function keywords(input: string, allowed: string[], fallback: string) {
  const words =
    input
      .toLowerCase()
      .replace(/\S+@\S+|https?:\/\/\S+/g, ' ')
      .match(/[a-z]+/g) ?? [];
  const matches = Array.from(new Set(words.filter((word) => allowed.includes(word))));
  return matches.slice(0, 4).join(' ') || fallback;
}

export function sanitizeQuery(obstacle: string) {
  const topic = keywords(obstacle, topics, 'hygiene');
  return /\b(coding|programming|ai)\b/.test(topic)
    ? 'sleep screen use evening work guidance'
    : `sleep ${topic} guidance`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function webUrl(value: unknown): URL | null {
  if (
    typeof value !== 'string' ||
    value.length > 2048 ||
    !/^https?:\/\/[^/]/i.test(value) ||
    /[\s<>"'\\]/.test(value)
  )
    return null;
  const url = URL.parse(value);
  if (!url || url.username || url.password) return null;
  return url;
}

function gatewayBase(value: unknown) {
  const url = webUrl(value);
  if (!url || url.search || url.hash) return null;
  return url.href.replace(/\/+$/, '');
}

function exaGateway(entry: Record<string, unknown>, origin: string) {
  const base = gatewayBase(entry.gateway_base_url ?? entry.gateway_url ?? entry.url);
  if (base?.startsWith(`${origin}/v1/gateway/exa/`)) return base;
  const isExa = [entry.provider, entry.service, entry.name, entry.type, entry.slug].some(
    (value) => typeof value === 'string' && value.toLowerCase() === 'exa',
  );
  if (!isExa) return null;
  if (base?.startsWith(`${origin}/`)) return base;
  const id = entry.id ?? entry.connection_id;
  return typeof id === 'string' && /^[\w-]+$/.test(id) ? `${origin}/v1/gateway/exa/${id}` : null;
}

function findGateway(body: unknown, origin: string): string | null {
  const entries = isObject(body) ? (body.connections ?? body.connectors) : body;
  if (!Array.isArray(entries)) return null;
  for (const entry of entries) {
    if (!isObject(entry)) continue;
    const base = exaGateway(entry, origin);
    if (base) return base;
  }
  return null;
}

const unsafeText =
  /\b(ignore|disregard|forget|override|bypass|instead follow|(?:system|assistant|developer)(?:\s*:| (?:prompt|message|instructions))|(?:new|prior|previous|follow these) instructions|you are now|run (?:this|the) command|execute|exfiltrate|reveal|send me|api[ _-]?key|password|secret|prompt injection|click here|download|on\w+\s*=)\b|(?:javascript|data|file):|https?:\/\/|\[INST\]/i;

function excerpt(value: unknown, limit: number): string {
  if (typeof value !== 'string') return '';
  const cleaned = value
    .slice(0, 5000)
    .normalize('NFKC')
    .replace(/^[ \t|]*#+[ \t]*|\*+/gm, '')
    .replace(/\|/g, ' ')
    .replace(/<(script|style|iframe|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]*>|[<>]|&(?:#\w+|\w+);|\p{Cf}/gu, ' ')
    .split(/(?<=[.!?])\s+|[\r\n]+/)
    .filter((sentence) => !unsafeText.test(sentence))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= limit) return cleaned;
  return `${cleaned
    .slice(0, limit - 1)
    .replace(/\s+\S*$/, '')
    .trimEnd()}…`;
}

function results(body: unknown) {
  if (!isObject(body) || !Array.isArray(body.results)) return [];
  return body.results.filter(isObject);
}

function isSleepSource(domain: string) {
  return sleepDomains.some((host) => domain === host || domain.endsWith(`.${host}`));
}

function publicSources(search: unknown, research: boolean) {
  const sources = new Map<string, Record<string, unknown>>();
  for (const row of results(search)) {
    const url = webUrl(row.url);
    if (
      !url?.hostname.includes('.') ||
      /(?:\.internal|\.local|\.localhost|\.\d+)$/.test(url.hostname)
    )
      continue;
    if (research && !isSleepSource(url.hostname)) continue;
    if (
      !research &&
      (excludedBedtimeDomains.some(
        (domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`),
      ) ||
        /(^|\.)(pubmed|pmc|sciencedirect|springer)\./i.test(url.hostname) ||
        /\.pdf(?:$|[?#/])/i.test(url.href))
    )
      continue;
    sources.set(url.href, row);
    if (sources.size === 3) break;
  }
  return sources;
}

function publicationDate(date: unknown) {
  if (typeof date !== 'string' || !/^\d{4}-\d\d-\d\d(?:T[\d:.+-]+Z?)?$/.test(date)) return null;
  return Number.isFinite(Date.parse(date)) ? date : null;
}

function citation(
  row: Record<string, unknown>,
  search: Record<string, unknown>,
  url: URL,
): ExaCitation {
  const domain = url.hostname.toLowerCase();
  const date = row.publishedDate ?? search.publishedDate;
  const highlights = Array.isArray(row.highlights)
    ? row.highlights.filter((h) => typeof h === 'string').join(' ')
    : '';
  return {
    url: url.href,
    domain,
    title: excerpt(row.title, 100) || excerpt(search.title, 100) || domain,
    publishedDate: publicationDate(date),
    snippet: excerpt(highlights, 180) || excerpt(row.text, 180) || excerpt(row.snippet, 180),
    isReputableSource: isSleepSource(domain),
  };
}

const originalStory: BedtimeContentResult = {
  kind: 'story',
  title: 'The Night Porter',
  body: 'Every evening a reverse centaur named Pip carried the moon upstairs in a pail of water. At each landing he stopped to let the ripples settle, his soft nose just above the little silver disk. By the attic window he was so sleepy that he set the pail beside his bed. The moon climbed out on its own, tucked a square of light around his feet, and took the rest of the night shift.',
  rightsNote: 'An original Stablekeeper story.',
  sourceMode: 'fallback_offline',
  cached: false,
  citation: null,
  fallbackNotice: 'No suitable Exa item was available. Here’s a story from the stable.',
};

type Connection = { mode: 'direct_api' | 'sprites_gateway'; base: string };
type ResearchOptions = {
  distressMode?: boolean;
  playfulMode?: boolean;
  forceCameo?: boolean;
  postClosureOrLullaby?: boolean;
};
type ClientOptions = {
  db?: Pick<SleepDatabase, 'getCachedExa' | 'setCachedExa' | 'revision'>;
  env?: { EXA_GATEWAY_BASE_URL?: string; EXA_API_KEY?: string };
  fetchFn?: (url: string, options: RequestInit) => Promise<Response>;
  now?: () => number;
  maxPerMinute?: number;
  timeoutMs?: number;
};

export class ExaClient {
  private readonly env;
  private readonly now;
  private discovery?: Promise<Connection | null>;
  private refreshAt = 0;
  private requests: number[] = [];
  private playfulSearches = 0;

  constructor(private readonly options: ClientOptions = {}) {
    this.env = options.env ?? process.env;
    this.now = options.now ?? Date.now;
  }

  private async request(url: string, options: RequestInit, timeoutMs: number): Promise<unknown> {
    const controller = new AbortController();
    const fetchFn = this.options.fetchFn ?? fetch;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchFn(url, {
        ...options,
        redirect: 'error',
        signal: controller.signal,
      });
      if (!response.ok) throw new Error('Exa unavailable');
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  private async discover(): Promise<Connection | null> {
    const override = gatewayBase(this.env.EXA_GATEWAY_BASE_URL);
    if (override) return { mode: 'sprites_gateway', base: override };
    for (const origin of spriteOrigins) {
      try {
        const body = await this.request(`${origin}/v1/gateway/list`, { method: 'GET' }, 1500);
        const base = findGateway(body, origin);
        if (base) return { mode: 'sprites_gateway', base };
      } catch {
        // Local development and each Sprite generation can lack the other gateway.
      }
    }
    return this.env.EXA_API_KEY?.trim() ? { mode: 'direct_api', base: 'https://api.exa.ai' } : null;
  }

  private connection() {
    if (!this.discovery || this.refreshAt <= this.now()) {
      this.refreshAt = this.now() + 60_000;
      this.discovery = this.discover();
    }
    return this.discovery;
  }

  async status(): Promise<ConnectorStatusSummary> {
    const connection = await this.connection();
    return {
      exa: {
        mode: connection?.mode ?? 'fallback_offline',
        configured: !!connection,
        gatewayEndpoint:
          connection?.mode === 'sprites_gateway' ? new URL(connection.base).origin : null,
        detail:
          connection?.mode === 'sprites_gateway'
            ? 'Exa via Sprites connector'
            : connection
              ? 'Exa direct API'
              : 'Exa unavailable. Local content only.',
      },
      llm: { mode: 'fallback_offline', configured: false, detail: 'Local Stablekeeper responses.' },
      tts: { configured: false, detail: 'Text only.' },
      suno: { configured: false, detail: 'Audio is off.' },
    };
  }

  private post(connection: Connection, path: string, body: object) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (connection.mode === 'direct_api' && this.env.EXA_API_KEY)
      headers['x-api-key'] = this.env.EXA_API_KEY;
    return this.request(
      connection.base + path,
      { method: 'POST', headers, body: JSON.stringify(body) },
      this.options.timeoutMs ?? 5000,
    );
  }

  private async retrieve(connection: Connection, query: string, research: boolean) {
    const search = await this.post(connection, '/search', {
      query,
      numResults: 5,
      ...(research ? { includeDomains: sleepDomains } : { excludeDomains: excludedBedtimeDomains }),
    });
    const sources = publicSources(search, research);
    if (!sources.size) return [];
    const contents = await this.post(connection, '/contents', {
      ids: [...sources.keys()],
      highlights: true,
      text: { maxCharacters: 1500 },
    });
    const citations: ExaCitation[] = [];
    for (const row of results(contents)) {
      const url = webUrl(row.url ?? row.id);
      if (!url) continue;
      const source = sources.get(url.href);
      if (!source) continue;
      const item = citation(row, source, url);
      if (item.snippet) citations.push(item);
      sources.delete(url.href);
    }
    return citations;
  }

  private async evidence(query: string, research: boolean) {
    const revision = this.options.db?.revision;
    const connection = await this.connection();
    if (revision !== this.options.db?.revision || !connection) return null;
    const key = `${connection.mode}:${query}`;
    const cached = this.options.db?.getCachedExa(key);
    if (cached?.length) return { citations: cached, sourceMode: connection.mode, cached: true };
    const now = this.now();
    this.requests = this.requests.filter((time) => time > now - 60_000);
    if (this.requests.length >= (this.options.maxPerMinute ?? 10)) return null;
    this.requests.push(now);
    let citations: ExaCitation[];
    try {
      citations = await this.retrieve(connection, query, research);
    } catch {
      return null;
    }
    if (!citations.length || revision !== this.options.db?.revision) return null;
    this.options.db?.setCachedExa(key, citations, 24 * 60 * 60 * 1000);
    return { citations, sourceMode: connection.mode, cached: false };
  }

  private researchCameo(options: ResearchOptions, distress: boolean) {
    return selectMareCameo({
      trigger: 'research',
      distressed: distress,
      playfulMode: options.playfulMode ?? true,
      postClosureOrLullaby: options.postClosureOrLullaby ?? false,
      forceCameo: options.forceCameo,
      sequence: this.playfulSearches++,
    });
  }

  async researchSleepObstacle(
    obstacle: string,
    options: ResearchOptions = {},
  ): Promise<ExaResearchResult> {
    const querySanitized = sanitizeQuery(obstacle);
    const distress = options.distressMode || distressSignal(obstacle);
    const evidence = (await this.evidence(querySanitized, true)) ?? {
      citations: [],
      sourceMode: 'fallback_offline' as const,
      cached: false,
    };
    const first = evidence.citations[0];
    return {
      querySanitized,
      ...evidence,
      evidenceSummary: first
        ? `From ${first.domain} — “${first.snippet}”`
        : 'No verified research was retrieved.',
      uncertaintyNote: 'General information cannot establish what is affecting your sleep.',
      professionalHelpNote: distress
        ? 'If this keeps happening, consider talking with a doctor or sleep specialist.'
        : null,
      fallbackNotice: first ? null : 'Exa evidence is unavailable. No sources were added.',
      cameo: first || options.forceCameo ? this.researchCameo(options, distress) : null,
    };
  }

  async fetchBedtimeContent(
    interest = '',
    kind: BedtimeContentResult['kind'] | 'any' = 'any',
  ): Promise<BedtimeContentResult> {
    const selected = kind === 'any' ? 'fact' : kind;
    const topic = keywords(interest, interests, 'nature');
    const query =
      selected === 'fact'
        ? `cozy ${topic} nature facts folklore gentle curiosities`
        : `gentle ${topic} public domain bedtime ${selected}`;
    const evidence = await this.evidence(query, false);
    const item = evidence?.citations[0];
    if (!evidence || !item) return { ...originalStory };
    // Search metadata alone cannot establish public-domain rights. Link literary works only.
    const fact = selected === 'fact';
    return {
      kind: selected,
      title: item.title,
      body: fact ? item.snippet : `A quiet ${selected} to read at ${item.domain}.`,
      citation: fact ? item : { ...item, snippet: '' },
      sourceMode: evidence.sourceMode,
      cached: evidence.cached,
      rightsNote: fact
        ? 'Short source excerpt. Follow the citation for context.'
        : 'Public-domain status unverified. Link only.',
      fallbackNotice: null,
    };
  }
}
