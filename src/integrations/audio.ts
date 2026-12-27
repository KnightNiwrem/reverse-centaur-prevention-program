import { inputObject, integer, readBoolean } from '../db/database';
import type { LullabyResult } from '../domain/types';
import { ProviderError } from './coach-policy';
import type { SpeechifyClient, SpeechifyAudioAsset } from './speechify';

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

function parseRequest(input: unknown) {
  const data = inputObject(input);
  const includeAudio =
    data.includeAudio === undefined || readBoolean(data.includeAudio, 'includeAudio');
  if (data.preferTts !== undefined) readBoolean(data.preferTts, 'preferTts');
  const timerSeconds =
    data.timerSeconds === undefined ? 300 : integer(data.timerSeconds, 'timerSeconds', 1, 3600);
  return { includeAudio, timerSeconds };
}

type Track = SpeechifyAudioAsset & { id: string };

export class LullabyService {
  private speech?: Track;
  private pending?: Promise<Track>;

  constructor(private readonly speechify: Pick<SpeechifyClient, 'synthesizeSpeech'>) {}

  private async narrate(): Promise<Track> {
    const plainScript = [song.introLine, ...song.verses, song.closingLine].join('\n\n');
    const spoken = await this.speechify.synthesizeSpeech(plainScript).catch((error: unknown) => {
      if (error instanceof ProviderError) throw error;
      throw new ProviderError(
        'speechify_unavailable',
        'Speechify could not be reached. Please try again.',
      );
    });
    if (!spoken?.bytes.length)
      throw new ProviderError('speechify_provider_error', 'Speechify returned no audio.');
    this.speech = { ...spoken, id: crypto.randomUUID() };
    return this.speech;
  }

  private track() {
    if (this.speech) return this.speech;
    this.pending ??= this.narrate().finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }

  audio(id: string) {
    return this.speech?.id === id ? this.speech : undefined;
  }

  async create(input: unknown, { isDemo }: { isDemo: boolean }): Promise<LullabyResult> {
    const { includeAudio, timerSeconds } = parseRequest(input);
    const base = {
      ...song,
      id: crypto.randomUUID(),
      defaultVolume: 0.35,
      timerSeconds,
      fallbackNotice: null,
    };
    if (!includeAudio)
      return {
        ...base,
        audioUrl: null,
        audioSource: 'text_only',
        durationSeconds: 0,
        rightsNote: 'Original Stablekeeper verses.',
      };
    if (isDemo)
      return {
        ...base,
        audioUrl: '/demo-lullaby.mp3',
        audioSource: 'demo_audio',
        durationSeconds: 28,
        rightsNote: 'Pre-prepared Speechify demo narration of original Stablekeeper verses.',
      };
    const track = await this.track();
    return {
      ...base,
      id: track.id,
      audioUrl: `/api/audio/${track.id}`,
      audioSource: 'speechify_tts',
      durationSeconds: 32,
      rightsNote: 'Original Stablekeeper verses narrated via Speechify TTS.',
    };
  }
}
