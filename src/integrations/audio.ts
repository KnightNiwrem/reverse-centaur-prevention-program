import { inputObject, integer, readBoolean } from '../db/database';
import type { LullabyRequestInput, LullabyResult } from '../domain/types';
import type { GeminiClient } from './gemini';
import type { SpeechifyClient } from './speechify';

const song = {
  title: 'Operation Lullaby: Tuck In the Subagents',
  introLine: 'The last little light is yours to turn down.',
  verses: [
    'Tuck in the subagents, one at a time,\nFold up the moon in a blanket of sky.',
    'Small busy workers, lie down in a row,\nLet the last line of the lantern burn low.',
    'Jobs in the background, curl up in the hay,\nMorning will find you where evening gave way.',
    'Softly the gate clicks, the long watch is through,\nNothing is waiting tonight upon you.',
  ],
  closingLine: 'The stable is dark. Goodnight.',
};

export function pcm16Wav(pcm: Uint8Array, sampleRate: number) {
  const wav = new Uint8Array(44 + pcm.length);
  const header = new DataView(wav.buffer);
  const text = new TextEncoder();
  wav.set(text.encode('RIFF'));
  header.setUint32(4, 36 + pcm.length, true);
  wav.set(text.encode('WAVEfmt '), 8);
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, sampleRate, true);
  header.setUint32(28, sampleRate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  wav.set(text.encode('data'), 36);
  header.setUint32(40, pcm.length, true);
  wav.set(pcm, 44);
  return wav;
}

function musicBox() {
  const rate = 22050;
  const seconds = 24;
  const pcm = new Uint8Array(rate * seconds * 2);
  const samples = new DataView(pcm.buffer);
  // Semitones above middle C. Each note rings softly into the next.
  const melody = [7, 12, 9, 4, 7, 2, 4, 0, 4, 9, 12, 7, 4, 2, 0];
  const mix = new Float32Array(rate * seconds);
  for (const [index, semitones] of melody.entries()) {
    const start = index * 1.5 * rate;
    const radiansPerSecond = 2 * Math.PI * 261.626 * 2 ** (semitones / 12);
    // After seven seconds the note is quieter than one 16-bit sample.
    const end = Math.min(mix.length, start + 7 * rate);
    for (let i = start; i < end; i++) {
      const age = (i - start) / rate;
      const phase = radiansPerSecond * age;
      const envelope = (1 - Math.exp(-age * 24)) * Math.exp(-age * 1.45);
      mix[i] += envelope * (Math.sin(phase) + 0.09 * Math.sin(2 * phase));
    }
  }
  for (let i = 0; i < mix.length; i++) {
    const fade = Math.min(1, (seconds - i / rate) / 4);
    samples.setInt16(i * 2, Math.round(5300 * mix[i] * fade * fade), true);
  }
  return pcm16Wav(pcm, rate);
}

function parseRequest(input: unknown): Required<LullabyRequestInput> {
  const data = inputObject(input);
  const includeAudio =
    data.includeAudio === undefined || readBoolean(data.includeAudio, 'includeAudio');
  const preferTts = data.preferTts === undefined || readBoolean(data.preferTts, 'preferTts');
  const timerSeconds =
    data.timerSeconds === undefined ? 300 : integer(data.timerSeconds, 'timerSeconds', 1, 3600);
  return { includeAudio, preferTts, timerSeconds };
}

export interface AudioAsset {
  bytes: Uint8Array;
  contentType: 'audio/mpeg' | 'audio/wav';
}

type Track = {
  id: string;
  bytes: Uint8Array;
  contentType: 'audio/mpeg' | 'audio/wav';
  source: 'speechify_tts' | 'gemini_tts' | 'gentle_chimes';
  duration: number;
};

export class LullabyService {
  private speech?: Track;
  private pending?: Promise<Track | null>;
  private chimes?: Track;

  constructor(
    private readonly gemini: Pick<GeminiClient, 'synthesizeTtsWav'>,
    private readonly speechify?: Pick<SpeechifyClient, 'synthesizeSpeech'>,
  ) {}

  private async narrate(): Promise<Track | null> {
    const plainScript = [song.introLine, ...song.verses, song.closingLine].join('\n\n');

    if (this.speechify) {
      const spoken = await this.speechify.synthesizeSpeech(plainScript);
      if (spoken) {
        this.speech = {
          id: crypto.randomUUID(),
          bytes: spoken.bytes,
          contentType: spoken.contentType,
          source: 'speechify_tts',
          duration: 32,
        };
        return this.speech;
      }
    }

    const geminiScript = ['Read very softly and slowly, like a lullaby.', plainScript].join('\n\n');
    const wav = await this.gemini.synthesizeTtsWav(geminiScript);
    if (!wav) return null;
    this.speech = {
      id: crypto.randomUUID(),
      bytes: wav,
      contentType: 'audio/wav',
      source: 'gemini_tts',
      duration: (wav.length - 44) / 48000,
    };
    return this.speech;
  }

  private async track(preferTts: boolean) {
    if (preferTts) {
      if (this.speech) return this.speech;
      this.pending ??= this.narrate()
        .catch(() => null)
        .finally(() => {
          this.pending = undefined;
        });
      const speech = await this.pending;
      if (speech) return speech;
    }
    this.chimes ??= {
      id: crypto.randomUUID(),
      bytes: musicBox(),
      contentType: 'audio/wav',
      source: 'gentle_chimes',
      duration: 24,
    };
    return this.chimes;
  }

  audio(id: string): AudioAsset | undefined {
    const found = [this.speech, this.chimes].find((track) => track?.id === id);
    return found ? { bytes: found.bytes, contentType: found.contentType } : undefined;
  }

  async create(input: unknown): Promise<LullabyResult> {
    const { includeAudio, preferTts, timerSeconds } = parseRequest(input);
    const track = includeAudio ? await this.track(preferTts) : null;
    const rightsNote =
      track?.source === 'speechify_tts'
        ? 'Original Stablekeeper verses narrated via Speechify TTS.'
        : track?.source === 'gemini_tts'
          ? 'Original Stablekeeper verses narrated via Gemini TTS.'
          : 'Original Stablekeeper verses and music-box melody.';
    return {
      ...song,
      id: track?.id ?? crypto.randomUUID(),
      audioUrl: track ? `/api/audio/${track.id}` : null,
      audioSource: track?.source ?? 'text_only',
      durationSeconds: track?.duration ?? 0,
      defaultVolume: 0.35,
      timerSeconds,
      rightsNote,
      fallbackNotice:
        preferTts && track?.source === 'gentle_chimes'
          ? 'Speech is unavailable. Soft local chimes are ready.'
          : null,
    };
  }
}
