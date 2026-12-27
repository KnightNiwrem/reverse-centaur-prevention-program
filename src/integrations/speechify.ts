import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ConnectorStatusSummary } from '../domain/types';
import { ProviderError } from './coach-policy';

type Connection = { mode: 'sprites_gateway' | 'direct_api'; base: string };

export interface SpeechifyAudioAsset {
  bytes: Uint8Array;
  contentType: 'audio/mpeg' | 'audio/wav';
  billableCharacters: number | null;
  cachedOnDisk: boolean;
}

interface SpeechifyOptions {
  env?: {
    SPEECHIFY_GATEWAY_BASE_URL?: string;
    SPEECHIFY_API_KEY?: string;
    SPEECHIFY_MODEL?: string;
    SPEECHIFY_VOICE_ID?: string;
  };
  cacheDir?: string;
  fetchFn?: (url: string, init: RequestInit) => Promise<Response>;
  timeoutMs?: number;
  now?: () => number;
}

const spriteOrigins = ['http://sprite.internal', 'https://api.sprites.dev'];
const defaultModel = 'simba-3.2';
const defaultVoiceId = 'alec';

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function gatewayBase(value: unknown) {
  if (typeof value !== 'string') return null;
  const url = URL.parse(value);
  if (!url || url.username || url.password || url.search || url.hash) return null;
  if (url.protocol !== 'https:' && url.origin !== 'http://sprite.internal') return null;
  return url.href.replace(/\/+$/, '');
}

function findGateway(body: unknown, origin: string) {
  const entries = record(body) ? (body.connections ?? body.connectors) : body;
  if (!Array.isArray(entries)) return null;
  for (const entry of entries) {
    if (!record(entry) || entry.provider !== 'speechify') continue;
    const base = gatewayBase(entry.gateway_base_url ?? entry.gateway_url ?? entry.url);
    if (base?.startsWith(`${origin}/v1/gateway/speechify/`)) return base;
    const id = entry.id ?? entry.connection_id;
    if (typeof id === 'string' && /^[\w-]+$/.test(id))
      return `${origin}/v1/gateway/speechify/${id}`;
  }
  return null;
}

function decodeBase64(data: string): Uint8Array | null {
  const cleaned = data.replace(/\s+/g, '');
  if (!cleaned || cleaned.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) return null;
  const bytes = Uint8Array.from(Buffer.from(cleaned, 'base64'));
  return bytes.length > 0 ? bytes : null;
}

function isMp3(bytes: Uint8Array) {
  // An optional ID3 tag uses four seven-bit size bytes. The tag alone is not audio.
  let offset = 0;
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    if (bytes.length < 10) return false;
    for (const part of bytes.subarray(6, 10)) {
      if (part > 127) return false;
      offset = offset * 128 + part;
    }
    offset += 10;
  }
  return bytes.length > offset + 4 && bytes[offset] === 0xff && (bytes[offset + 1] & 0xe6) === 0xe2;
}

export class SpeechifyClient {
  private readonly env;
  private readonly now;
  private discovery?: Promise<Connection | null>;
  private refreshAt = 0;
  private calls: number[] = [];

  constructor(private readonly options: SpeechifyOptions = {}) {
    this.env = options.env ?? process.env;
    this.now = options.now ?? Date.now;
  }

  private get model() {
    return this.env.SPEECHIFY_MODEL?.trim() || defaultModel;
  }

  private get voiceId() {
    return this.env.SPEECHIFY_VOICE_ID?.trim() || defaultVoiceId;
  }

  private async request(url: string, init: RequestInit, timeoutMs: number): Promise<unknown> {
    const fetchFn = this.options.fetchFn ?? fetch;
    const response = await fetchFn(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.status === 429)
      throw new ProviderError(
        'speechify_unavailable',
        'Speechify is rate-limited. Please try again later.',
      );
    if (!response.ok)
      throw new ProviderError(
        'speechify_provider_error',
        'Speechify could not complete the narration.',
      );
    try {
      return await response.json();
    } catch {
      throw new ProviderError(
        'speechify_provider_error',
        'Speechify returned an invalid response.',
      );
    }
  }

  private async discover(): Promise<Connection | null> {
    const override = gatewayBase(this.env.SPEECHIFY_GATEWAY_BASE_URL);
    if (override) return { mode: 'sprites_gateway', base: override };
    for (const origin of spriteOrigins) {
      try {
        const body = await this.request(`${origin}/v1/gateway/list`, { method: 'GET' }, 1500);
        const base = findGateway(body, origin);
        if (base) return { mode: 'sprites_gateway', base };
      } catch {
        // Local development or another Sprite generation may lack this gateway.
      }
    }
    return this.env.SPEECHIFY_API_KEY?.trim()
      ? { mode: 'direct_api', base: 'https://api.speechify.ai' }
      : null;
  }

  private connection() {
    if (!this.discovery || this.refreshAt <= this.now()) {
      this.refreshAt = this.now() + 60_000;
      this.discovery = this.discover();
    }
    return this.discovery;
  }

  private allowCall() {
    const now = this.now();
    this.calls = this.calls.filter((time) => time > now - 60_000);
    if (this.calls.length >= 6) return false;
    this.calls.push(now);
    return true;
  }

  async status(): Promise<ConnectorStatusSummary['tts']> {
    const connection = await this.connection();
    if (!connection)
      return { mode: 'unavailable', configured: false, detail: 'Speechify is not configured.' };
    return {
      mode: connection.mode,
      configured: true,
      detail:
        connection.mode === 'sprites_gateway'
          ? `Speechify via Sprites connector (${this.model}, ${this.voiceId})`
          : `Speechify direct API (${this.model}, ${this.voiceId})`,
    };
  }

  private cachePath(script: string) {
    if (!this.options.cacheDir) return null;
    const digest = createHash('sha256')
      .update(`${this.model}:${this.voiceId}:${script}`)
      .digest('hex')
      .slice(0, 24);
    return join(this.options.cacheDir, `speechify-${digest}.mp3`);
  }

  private async readCache(cachedFile: string | null): Promise<SpeechifyAudioAsset | null> {
    if (!cachedFile) return null;
    try {
      const file = Bun.file(cachedFile);
      if (!(await file.exists())) return null;
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!isMp3(bytes)) return null;
      return { bytes, contentType: 'audio/mpeg', billableCharacters: 0, cachedOnDisk: true };
    } catch {
      // An unreadable cache entry is a miss. Speechify can still provide narration.
      return null;
    }
  }

  private async requestNarration(
    connection: Connection,
    script: string,
  ): Promise<SpeechifyAudioAsset> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (connection.mode === 'direct_api' && this.env.SPEECHIFY_API_KEY) {
      headers.Authorization = `Bearer ${this.env.SPEECHIFY_API_KEY.trim()}`;
    }

    let body: unknown;
    try {
      body = await this.request(
        `${connection.base}/v1/audio/speech`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            input: script,
            voice_id: this.voiceId,
            model: this.model,
            audio_format: 'mp3',
          }),
        },
        this.options.timeoutMs ?? 15_000,
      );
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      throw new ProviderError(
        'speechify_unavailable',
        'Speechify could not be reached. Please try again.',
      );
    }

    const bytes =
      record(body) && typeof body.audio_data === 'string' ? decodeBase64(body.audio_data) : null;
    if (!record(body) || !bytes || !isMp3(bytes))
      throw new ProviderError('speechify_provider_error', 'Speechify returned invalid audio.');

    return {
      bytes,
      contentType: 'audio/mpeg',
      billableCharacters:
        typeof body.billable_characters_count === 'number' ? body.billable_characters_count : null,
      cachedOnDisk: false,
    };
  }

  async synthesizeSpeech(script: string): Promise<SpeechifyAudioAsset> {
    const trimmed = script.trim();
    if (!trimmed || trimmed.length > 2000)
      throw new ProviderError('speechify_provider_error', 'Invalid narration script.');
    const cachedFile = this.cachePath(trimmed);
    const cached = await this.readCache(cachedFile);
    if (cached) return cached;
    const connection = await this.connection();
    if (!connection)
      throw new ProviderError(
        'speechify_unavailable',
        'Speechify is not configured. Narration is unavailable.',
      );
    if (!this.allowCall())
      throw new ProviderError(
        'speechify_unavailable',
        'Speechify request limit reached. Please try again later.',
      );
    const asset = await this.requestNarration(connection, trimmed);
    if (cachedFile) {
      try {
        mkdirSync(dirname(cachedFile), { recursive: true });
        await Bun.write(cachedFile, asset.bytes);
      } catch {
        // Cache persistence is best-effort; audio still plays from memory.
      }
    }

    return asset;
  }
}
