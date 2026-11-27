import { MlClient } from '../core/ml-client';
import { Diagnostics } from '../core/diagnostics';
import { SettingsManager } from '../core/settings';

/**
 * Clean Audio playback: the original track is silenced (volume 0, so the
 * user's mute intent stays in `video.muted`) and the separated voices play
 * through an AudioContext, locked to the video clock.
 *
 * Reels (≤ 2 min) are processed whole; longer direct-file videos are processed
 * in 30 s windows kept ahead of the playhead.
 */

export type CleanPhase = 'preparing' | 'active' | 'original' | 'failed';

interface Chunk {
  startSec: number;
  buffer: AudioBuffer;
}

// Whole-clip jobs above this hold too much audio + model state at once on small GPUs
const WHOLE_MAX_SEC = 60;
const WINDOW_SEC = 30;
const LOOKAHEAD_SEC = 45;
const DRIFT_TOLERANCE = 0.08;

let sharedCtx: AudioContext | null = null;
function audioContext(): AudioContext {
  if (!sharedCtx) {
    sharedCtx = new AudioContext({ latencyHint: 'playback' });
    // Autoplay policy: resume on the next user gesture if the page had none yet
    const resume = () => sharedCtx?.resume().catch(() => undefined);
    window.addEventListener('pointerdown', resume, { capture: true });
    window.addEventListener('keydown', resume, { capture: true });
  }
  return sharedCtx;
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export class CleanAudioPlayer {
  private static players = new WeakMap<HTMLVideoElement, CleanAudioPlayer>();
  private static byKey = new Map<string, CleanAudioPlayer>();
  private static progressListener = false;
  private static chip: CleanChip | null = null;

  /** Player for this video (created on first use). */
  public static attach(video: HTMLVideoElement, videoUrl: string, key: string): CleanAudioPlayer {
    let p = this.players.get(video);
    if (p && p.key !== key) {
      p.destroy();
      p = undefined;
    }
    if (!p) {
      p = new CleanAudioPlayer(video, videoUrl, key);
      this.players.set(video, p);
      this.byKey.set(key, p);
    }
    this.listenProgress();
    return p;
  }

  public static get(video: HTMLVideoElement): CleanAudioPlayer | undefined {
    return this.players.get(video);
  }

  /** Restores the original audio of a video we cleaned. */
  public static detach(video: HTMLVideoElement): void {
    this.players.get(video)?.destroy();
  }

  public static chipFor(): CleanChip {
    if (!this.chip) this.chip = new CleanChip();
    return this.chip;
  }

  private static listenProgress(): void {
    if (this.progressListener) return;
    this.progressListener = true;
    chrome.runtime.onMessage.addListener((msg) => {
      if (msg?.action !== 'CLEAN_AUDIO_PROGRESS') return;
      const p = this.byKey.get(String(msg.key));
      if (p) p.onProgress(Number(msg.progress) || 0);
    });
  }

  // ── instance ──────────────────────────────────────────────────────────

  public phase: CleanPhase = 'preparing';
  public progress = 0;
  public error = '';
  /** The user chose to hear the original for this video */
  public userOriginal = false;

  private chunks: Chunk[] = [];
  private pendingWindows = new Set<number>();
  private sources: AudioBufferSourceNode[] = [];
  private gain: GainNode | null = null;
  private startCtxTime = 0;
  private startMediaTime = 0;
  private playingRate = 1;
  private scheduled = false;
  private userVolume: number;
  private settingVolume = false;
  private destroyed = false;
  private driftTimer: number;
  private listeners: Array<[string, EventListener]> = [];
  private whole = false;

  private constructor(
    private readonly video: HTMLVideoElement,
    private readonly videoUrl: string,
    public readonly key: string
  ) {
    this.userVolume = video.volume > 0 ? video.volume : SettingsManager.get().savedVolume || 0.8;

    const on = (type: string, fn: EventListener) => {
      video.addEventListener(type, fn);
      this.listeners.push([type, fn]);
    };
    on('play', () => this.restart());
    on('playing', () => this.restart());
    on('seeked', () => this.restart());
    on('ratechange', () => this.restart());
    on('pause', () => this.stopSources());
    on('waiting', () => this.stopSources());
    on('seeking', () => this.stopSources());
    on('ended', () => this.stopSources());
    on('volumechange', () => this.onVolumeChange());
    on('timeupdate', () => this.ensureCoverage());

    this.driftTimer = window.setInterval(() => this.tick(), 500);
    this.silenceOriginal();
    this.ensureCoverage();
  }

  public setUserOriginal(original: boolean): void {
    this.userOriginal = original;
    if (original) {
      this.stopSources();
      this.restoreOriginal();
      this.phase = 'original';
    } else {
      this.phase = this.chunks.length ? 'active' : 'preparing';
      this.silenceOriginal();
      this.restart();
    }
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    clearInterval(this.driftTimer);
    for (const [type, fn] of this.listeners) this.video.removeEventListener(type, fn);
    this.stopSources();
    this.gain?.disconnect();
    this.restoreOriginal();
    CleanAudioPlayer.players.delete(this.video);
    if (CleanAudioPlayer.byKey.get(this.key) === this) CleanAudioPlayer.byKey.delete(this.key);
  }

  // ── original track ────────────────────────────────────────────────────

  private silenceOriginal(): void {
    if (this.userOriginal || this.video.volume === 0) return;
    this.userVolume = this.video.volume;
    this.settingVolume = true;
    this.video.volume = 0;
    this.settingVolume = false;
  }

  private restoreOriginal(): void {
    if (this.video.volume !== 0) return;
    this.settingVolume = true;
    this.video.volume = this.userVolume;
    this.settingVolume = false;
  }

  private onVolumeChange(): void {
    if (this.settingVolume || this.destroyed) return;
    // The site or the user changed the volume: remember it as the user's level, keep the original silent
    if (!this.userOriginal && this.video.volume > 0) {
      this.userVolume = this.video.volume;
      this.silenceOriginal();
    }
    this.updateGain();
  }

  private updateGain(): void {
    if (!this.gain) return;
    const level = this.video.muted || this.userOriginal ? 0 : this.userVolume;
    this.gain.gain.setTargetAtTime(level, audioContext().currentTime, 0.015);
  }

  // ── processing ────────────────────────────────────────────────────────

  private onProgress(fraction: number): void {
    if (this.phase === 'preparing') this.progress = Math.max(this.progress, Math.min(0.99, fraction));
  }

  private covered(t: number): Chunk | undefined {
    return this.chunks.find((c) => t >= c.startSec - 0.01 && t < c.startSec + c.buffer.duration - 0.02);
  }

  private coveredUntil(t: number): number {
    let end = t;
    for (;;) {
      const c = this.covered(end);
      if (!c) return end;
      end = c.startSec + c.buffer.duration;
    }
  }

  private ensureCoverage(): void {
    if (this.destroyed || this.phase === 'failed') return;
    const duration = Number.isFinite(this.video.duration) ? this.video.duration : 0;
    if (!duration) return;

    if (duration <= WHOLE_MAX_SEC) {
      if (!this.whole) {
        this.whole = true;
        this.request(0, 0);
      }
      return;
    }
    // Long video: keep windows ahead of the playhead
    const t = this.video.currentTime;
    const until = this.coveredUntil(t);
    if (until - t < LOOKAHEAD_SEC && until < duration) {
      const start = Math.floor(until / WINDOW_SEC) * WINDOW_SEC;
      this.request(start, WINDOW_SEC);
    }
  }

  private request(startSec: number, durationSec: number): void {
    if (this.pendingWindows.has(startSec)) return;
    this.pendingWindows.add(startSec);
    MlClient.separateVocals(this.videoUrl, this.key, { startSec, durationSec })
      .then(async (res) => {
        if (this.destroyed) return;
        const ctx = audioContext();
        for (const c of res.chunks) {
          const buffer = await ctx.decodeAudioData(base64ToArrayBuffer(c.wavBase64));
          this.chunks.push({ startSec: c.startSec, buffer });
        }
        this.chunks.sort((a, b) => a.startSec - b.startSec);
        if (this.phase === 'preparing') {
          this.phase = 'active';
          this.progress = 1;
          Diagnostics.bump('musicFiltered');
        }
        this.restart();
      })
      .catch((err: any) => {
        if (this.destroyed) return;
        this.error = err?.message || String(err);
        if (!this.chunks.length) {
          // Nothing to play: hand the decision back to the caller (MusicFilter mutes instead)
          this.phase = 'failed';
          this.restoreOriginal();
        }
      })
      .finally(() => this.pendingWindows.delete(startSec));
  }

  // ── playback ──────────────────────────────────────────────────────────

  private stopSources(): void {
    for (const s of this.sources) {
      try {
        s.onended = null;
        s.stop();
      } catch {
        // already stopped
      }
      s.disconnect();
    }
    this.sources = [];
    this.scheduled = false;
  }

  private restart(): void {
    this.stopSources();
    if (this.destroyed || this.userOriginal || this.phase === 'failed') return;
    if (this.video.paused || this.video.seeking) return;

    const t = this.video.currentTime;
    const first = this.covered(t);
    if (!first) {
      // Not processed yet: stay silent (original muted) until this part is ready
      if (this.phase === 'active') this.ensureCoverage();
      return;
    }

    const ctx = audioContext();
    if (ctx.state === 'suspended') ctx.resume().catch(() => undefined);
    if (!this.gain) {
      this.gain = ctx.createGain();
      this.gain.connect(ctx.destination);
    }
    this.updateGain();

    const rate = this.video.playbackRate || 1;
    const now = ctx.currentTime + 0.02;
    this.startCtxTime = now;
    this.startMediaTime = t;
    this.playingRate = rate;

    // Chain contiguous chunks from the playhead onwards
    let mediaPos = t;
    let when = now;
    let chunk: Chunk | undefined = first;
    while (chunk) {
      const offset = Math.max(0, mediaPos - chunk.startSec);
      const src = ctx.createBufferSource();
      src.buffer = chunk.buffer;
      src.playbackRate.value = rate; // pitch follows speed changes
      src.connect(this.gain);
      src.start(when, offset);
      this.sources.push(src);
      const remaining = chunk.buffer.duration - offset;
      when += remaining / rate;
      mediaPos = chunk.startSec + chunk.buffer.duration;
      chunk = this.covered(mediaPos);
    }
    this.scheduled = true;
  }

  private tick(): void {
    if (this.destroyed) return;
    if (!this.video.isConnected) return this.destroy();
    if (!this.userOriginal && this.phase !== 'failed') this.silenceOriginal();
    if (!this.scheduled || this.video.paused) {
      // Became coverable (new window arrived) while playing
      if (!this.video.paused && !this.scheduled) this.restart();
      return;
    }
    const ctx = audioContext();
    const expected = this.startMediaTime + (ctx.currentTime - this.startCtxTime) * this.playingRate;
    if (Math.abs(expected - this.video.currentTime) > DRIFT_TOLERANCE) this.restart();
  }
}

/** One small chip that follows the video being cleaned. */
export class CleanChip {
  private host: HTMLElement;
  private chip: HTMLElement;
  private text: HTMLElement;
  private btn: HTMLButtonElement;
  private video: HTMLVideoElement | null = null;
  private onToggle: (() => void) | null = null;

  constructor() {
    this.host = document.createElement('div');
    this.host.id = 'instamod-clean-audio-chip';
    const shadow = this.host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      :host { all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483600; }
      .chip {
        position: fixed; display: none; align-items: center; gap: 8px; pointer-events: auto;
        padding: 5px 6px 5px 11px; border-radius: 999px; background: rgba(20,20,24,0.78);
        border: 1px solid rgba(255,255,255,0.14); color: #f5f5f7;
        font: 500 12px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
        backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px); white-space: nowrap;
      }
      .chip.show { display: inline-flex; }
      .dot { width: 7px; height: 7px; border-radius: 50%; background: #30d158; flex: none; }
      .chip.preparing .dot { background: #ffd60a; animation: pulse 1.2s ease-in-out infinite; }
      .chip.original .dot { background: #8e8e93; }
      @keyframes pulse { 50% { opacity: 0.35; } }
      @media (prefers-reduced-motion: reduce) { .chip.preparing .dot { animation: none; } }
      button {
        appearance: none; border: none; border-radius: 999px; padding: 5px 10px; cursor: pointer;
        background: rgba(255,255,255,0.14); color: #fff; font-family: inherit; font-size: 11.5px; font-weight: 600; line-height: 1;
      }
      button:hover { background: rgba(255,255,255,0.24); }
      button:focus-visible { outline: 2px solid #0095f6; outline-offset: 1px; }
    `;
    this.chip = document.createElement('div');
    this.chip.className = 'chip';
    const dot = document.createElement('span');
    dot.className = 'dot';
    this.text = document.createElement('span');
    this.btn = document.createElement('button');
    this.btn.type = 'button';
    this.btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.onToggle?.();
    });
    this.chip.append(dot, this.text, this.btn);
    shadow.append(style, this.chip);
    const attach = () => {
      if (!this.host.isConnected && document.body) document.body.appendChild(this.host);
    };
    attach();
    setInterval(attach, 2000);
  }

  public show(video: HTMLVideoElement, player: CleanAudioPlayer, ar: boolean): void {
    this.video = video;
    this.onToggle = () => player.setUserOriginal(!player.userOriginal);
    const pct = Math.round(player.progress * 100);
    const phase = player.userOriginal ? 'original' : player.phase;
    this.chip.className = `chip show ${phase}`;
    this.chip.dir = ar ? 'rtl' : 'ltr';
    if (phase === 'original') {
      this.text.textContent = ar ? 'الصوت الأصلي' : 'Original audio';
      this.btn.textContent = ar ? 'إزالة الموسيقى' : 'Remove music';
    } else if (phase === 'preparing') {
      this.text.textContent = ar ? `جاري إزالة الموسيقى ${pct}%` : `Removing music ${pct}%`;
      this.btn.textContent = ar ? 'الأصلي' : 'Original';
    } else {
      this.text.textContent = ar ? 'تمت إزالة الموسيقى' : 'Music removed';
      this.btn.textContent = ar ? 'الأصلي' : 'Original';
    }
    const r = video.getBoundingClientRect();
    const w = this.chip.offsetWidth || 190;
    this.chip.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w - 12))}px`;
    this.chip.style.top = `${Math.max(8, r.top + 56)}px`;
  }

  public hide(video?: HTMLVideoElement): void {
    if (video && this.video && video !== this.video) return;
    this.chip.classList.remove('show');
    this.video = null;
    this.onToggle = null;
  }
}
