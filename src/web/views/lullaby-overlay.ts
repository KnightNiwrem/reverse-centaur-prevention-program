import type { LullabyResult } from '../../domain/types.ts';
import { ApiError, api } from '../api.ts';
import { button, el, setTrustedSvg } from '../dom.ts';
import { icon } from './icons.ts';

export const LULLABY_VOLUME = { initial: 0.35, max: 0.6 };
/** How long the session lasts when there is no audio track to end it sooner. */
const SLEEP_TIMER_SECONDS = 90;
const FADE_OUT_SECONDS = 4;
const TICK_MS = 100;
/** Only audio served by this app is played: generated narration, or the demo's recording. */
const GENERATED_AUDIO_PREFIX = '/api/audio/';
const DEMO_AUDIO_PATH = '/demo-lullaby.mp3';

const LANTERN_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 160" aria-hidden="true">' +
  '<radialGradient id="lullaby-glow"><stop offset="0" stop-color="#d99b52" stop-opacity="0.55"/>' +
  '<stop offset="1" stop-color="#d99b52" stop-opacity="0"/></radialGradient>' +
  '<circle class="lantern-glow" cx="60" cy="92" r="60" fill="url(#lullaby-glow)"/>' +
  '<path d="M60 4v26M44 44q16-22 32 0" fill="none" stroke="#8a6a45" stroke-width="4" stroke-linecap="round"/>' +
  '<rect x="36" y="44" width="48" height="10" rx="3" fill="#8a6a45"/>' +
  '<path d="M40 54h40l6 62H34Z" fill="#3a2b1d" stroke="#8a6a45" stroke-width="4" stroke-linejoin="round"/>' +
  '<path class="lantern-flame" d="M60 68c14 16 12 34 0 34s-14-18 0-34Z" fill="#f0b86a"/>' +
  '<rect x="30" y="116" width="60" height="12" rx="4" fill="#8a6a45"/>' +
  '</svg>';

export interface LullabyClock {
  now(): number;
  /** Calls `tick` every `intervalMs` until the returned function is called. */
  every(intervalMs: number, tick: () => void): () => void;
}

const browserClock: LullabyClock = {
  now: () => Date.now(),
  every(intervalMs, tick) {
    const timer = setInterval(tick, intervalMs);
    return () => clearInterval(timer);
  },
};

interface LullabyDependencies {
  onActiveChange(active: boolean): void;
  /** Reloads the page's data after the server says the profile on screen is out of date. */
  onRefreshView(): void;
  clock?: LullabyClock;
}

export interface LullabyOverlay {
  element: HTMLDialogElement;
  /** Whether the overlay is on screen, from the consent question until it is closed. */
  readonly active: boolean;
  /** Asks for consent. Nothing is fetched or played until the user picks how to begin. */
  open(): void;
  close(): void;
}

function isTrustedAudioPath(path: string): boolean {
  return path.startsWith(GENERATED_AUDIO_PREFIX) || path === DEMO_AUDIO_PATH;
}

function formatCountdown(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/**
 * Operation Lullaby: a consented, dark, full-screen wind-down. It plays once, fades out, and ends
 * on a quiet card with nothing to replay.
 */
export function createLullabyOverlay(dependencies: LullabyDependencies): LullabyOverlay {
  const clock = dependencies.clock ?? browserClock;
  const element = el('dialog', { class: 'lullaby', 'aria-label': 'Operation Lullaby' });

  let active = false;
  /** Bumped on every start and close, so a late reply cannot revive a closed session. */
  let session = 0;
  let stopTicking: (() => void) | null = null;
  let audio: HTMLAudioElement | null = null;
  let audioControls: HTMLElement | null = null;
  let chosenVolume = LULLABY_VOLUME.initial;

  function releaseAudio(): void {
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audio.remove();
      audio = null;
    }
    audioControls?.remove();
    audioControls = null;
  }

  function endPlayback(): void {
    stopTicking?.();
    stopTicking = null;
    releaseAudio();
  }

  function cleanUp(): void {
    if (!active) {
      return;
    }
    active = false;
    session += 1;
    endPlayback();
    element.replaceChildren();
    dependencies.onActiveChange(false);
  }

  function close(): void {
    if (element.open) {
      element.close();
    }
    cleanUp();
  }

  const stopButton = () => button('Stop & close', close, { class: 'button lullaby-stop' });

  /** The words scroll above controls that stay put, however short the screen. */
  function playingLayout(stage: HTMLElement[], controls: HTMLElement): HTMLElement[] {
    return [
      el('div', { class: 'lullaby-scroll' }, el('div', { class: 'lullaby-stage' }, ...stage)),
      controls,
    ];
  }

  function showPhase(
    phase: 'consent' | 'failed' | 'playing' | 'settled',
    ...children: HTMLElement[]
  ): void {
    element.dataset.phase = phase;
    element.replaceChildren(...children);
  }

  function showConsent(): void {
    const title = el('h2', { tabindex: -1 }, 'Operation Lullaby');
    const playSoftly = button('Play softly', () => void begin(true), {
      class: 'button button-primary',
    });
    playSoftly.prepend(icon('lullaby'));
    showPhase(
      'consent',
      el(
        'div',
        { class: 'lullaby-consent' },
        title,
        el('p', {}, 'Listen softly, or just read?'),
        el(
          'div',
          { class: 'actions' },
          playSoftly,
          button('Quiet text only', () => void begin(false)),
          button('Cancel', close, { class: 'button button-quiet' }),
        ),
      ),
    );
    title.focus();
  }

  /** Reports why there is no lullaby, and offers only choices that can still work. */
  function showFailure(error: ApiError, includeAudio: boolean): void {
    let recovery: HTMLButtonElement | null = null;
    if (error.code === 'profile_changed') {
      recovery = button(
        'Refresh view',
        () => {
          close();
          dependencies.onRefreshView();
        },
        { class: 'button button-primary' },
      );
    } else if (includeAudio) {
      recovery = button('Continue in quiet text mode', () => void begin(false), {
        class: 'button button-primary',
      });
    }
    const title = el('h2', { tabindex: -1 }, 'Couldn’t start Operation Lullaby');
    const narrationFailed = error.code.startsWith('speechify_');
    showPhase(
      'failed',
      el(
        'div',
        { class: 'lullaby-consent' },
        title,
        el(
          'p',
          { role: 'alert' },
          narrationFailed
            ? 'Voice narration isn’t available right now — you can still unwind in quiet text mode.'
            : error.message,
        ),
        narrationFailed &&
          el(
            'details',
            { class: 'hint' },
            el('summary', {}, 'Technical details'),
            el('p', {}, error.message),
          ),
        el(
          'div',
          { class: 'actions' },
          recovery,
          button('Close', close, { class: 'button button-quiet' }),
        ),
      ),
    );
    title.focus();
  }

  async function begin(includeAudio: boolean): Promise<void> {
    session += 1;
    const thisSession = session;
    const waiting = el('p', { role: 'status' }, 'Preparing lullaby…');
    showPhase(
      'playing',
      ...playingLayout([waiting], el('div', { class: 'lullaby-controls' }, stopButton())),
    );
    let lullaby: LullabyResult;
    try {
      lullaby = await api.requestLullaby({ includeAudio, timerSeconds: SLEEP_TIMER_SECONDS });
    } catch (error) {
      if (!(error instanceof ApiError)) {
        throw error;
      }
      if (thisSession === session) {
        showFailure(error, includeAudio);
      }
      return;
    }
    if (thisSession === session) {
      play(lullaby, includeAudio);
    }
  }

  function volumeControls(player: HTMLAudioElement): HTMLElement {
    const slider = el('input', {
      type: 'range',
      min: 0,
      max: Math.round(LULLABY_VOLUME.max * 100),
      step: 1,
      'aria-label': 'Lullaby volume',
    });
    slider.value = String(Math.round(chosenVolume * 100));
    slider.addEventListener('input', () => {
      chosenVolume = Math.min(LULLABY_VOLUME.max, Math.max(0, Number(slider.value) / 100));
      player.volume = chosenVolume;
    });
    return el('label', { class: 'lullaby-volume' }, el('span', {}, 'Volume'), slider);
  }

  function play(lullaby: LullabyResult, includeAudio: boolean): void {
    const portrait = el('div', { class: 'lantern' });
    setTrustedSvg(portrait, LANTERN_SVG);
    // "Operation Lullaby: Tuck In the Subagents" reads as a small series name over a song title.
    const [series, songTitle] = lullaby.title.includes(': ')
      ? lullaby.title.split(': ', 2)
      : [null, lullaby.title];
    const title = el('h2', { tabindex: -1 }, songTitle);
    const countdown = el('p', { class: 'timer-pill' });
    const notice = el('p', { class: 'lullaby-fine', role: 'status' }, lullaby.fallbackNotice ?? '');
    const verses = [...lullaby.verses, lullaby.closingLine].map((text) =>
      el('p', { class: 'lullaby-verse' }, text),
    );
    const controls = el('div', { class: 'lullaby-controls' }, countdown, stopButton());
    showPhase(
      'playing',
      ...playingLayout(
        [
          portrait,
          ...(series ? [el('p', { class: 'eyebrow' }, series)] : []),
          title,
          el('p', { class: 'lullaby-verse lullaby-intro' }, lullaby.introLine),
          ...verses,
          notice,
          el('p', { class: 'lullaby-fine' }, lullaby.rightsNote),
        ],
        controls,
      ),
    );
    title.focus();

    function continueWithoutAudio(reason: string): void {
      releaseAudio();
      notice.textContent = `${reason} You can still read along quietly.`;
    }

    if (includeAudio && lullaby.audioUrl && isTrustedAudioPath(lullaby.audioUrl)) {
      // No `loop`: the track is heard once.
      const player = el('audio', { src: lullaby.audioUrl, preload: 'auto' });
      chosenVolume = LULLABY_VOLUME.initial;
      player.volume = chosenVolume;
      audio = player;
      audioControls = volumeControls(player);
      controls.prepend(audioControls);
      element.append(player);
      player.addEventListener('ended', () => {
        if (audio === player) {
          settle();
        }
      });
      player.addEventListener('error', () => {
        if (audio === player) {
          continueWithoutAudio('Couldn’t load the audio.');
        }
      });
      player.play().catch(() => {
        // Autoplay rules may refuse; a session closed meanwhile has already let go of the player.
        if (audio === player) {
          continueWithoutAudio('Audio couldn’t start.');
        }
      });
    } else if (includeAudio) {
      continueWithoutAudio('Audio isn’t available right now.');
    }

    const startedAt = clock.now();
    const timerSeconds = lullaby.timerSeconds > 0 ? lullaby.timerSeconds : SLEEP_TIMER_SECONDS;
    function tick(): void {
      let remaining = timerSeconds - (clock.now() - startedAt) / 1000;
      if (audio && Number.isFinite(audio.duration)) {
        remaining = Math.min(remaining, audio.duration - audio.currentTime);
      }
      if (remaining <= 0) {
        settle();
        return;
      }
      if (audio) {
        audio.volume = chosenVolume * Math.min(1, remaining / FADE_OUT_SECONDS);
      }
      countdown.textContent = `Sleep timer ${formatCountdown(remaining)}`;
    }
    stopTicking = clock.every(TICK_MS, tick);
    tick();
  }

  function settle(): void {
    if (audio) {
      audio.volume = 0;
    }
    endPlayback();
    const goodnight = el('h2', { tabindex: -1 }, 'Lights out. Goodnight.');
    showPhase('settled', goodnight, button('Close', close, { class: 'link-button' }));
    goodnight.focus();
  }

  // Escape closes, exactly like the stop button.
  element.addEventListener('close', () => {
    // The event arrives late; a session reopened in the meantime must be left alone.
    if (!element.open) {
      cleanUp();
    }
  });

  return {
    element,
    get active() {
      return active;
    },
    open() {
      if (active) {
        return;
      }
      active = true;
      element.showModal();
      showConsent();
      dependencies.onActiveChange(true);
    },
    close,
  };
}
