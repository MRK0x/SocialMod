import { SettingsManager } from '../core/settings';
import { Diagnostics } from '../core/diagnostics';
import { MediaRegistry } from '../core/media-registry';
import { ReelNavigator } from '../core/reel-navigator';
import { VideoObserver } from '../core/video-observer';
import { VideoVisibility } from '../core/video-visibility';
import { Platform } from '../core/platform';
import { CleanAudioModelStatus, ExtractedMediaData } from '../types';
import { MlClient } from '../core/ml-client';
import { CleanAudioPlayer } from './clean-audio-player';
import { ItemIndex } from '../policy/item-index';
import { MusicCache } from '../policy/music-cache';
import { currentPolicy } from '../policy/settings';
import { describeDecision, evaluate, Surface } from '../policy/engine';

interface VideoState {
  id: string;
  handled: boolean;
  mutedByUs: boolean;
  userOverride: boolean;
}

/**
 * Music policy for the video the user is watching: Clean Audio (music removed,
 * voices kept), mute (with an "unmute" chip), or skip on Reels/Stories.
 * Instagram metadata gives an instant answer for library tracks; the on-device
 * classifier covers music inside the video. When Clean Audio cannot run (model
 * not downloaded, no direct video file, clip too long without WebGPU) the
 * video is muted instead and the chip says why.
 */
export class MusicFilter {
  private static running = false;
  private static timer: number | null = null;
  private static states = new WeakMap<HTMLVideoElement, VideoState>();
  private static listened = new WeakSet<HTMLVideoElement>();
  private static settingMute = false;

  private static host: HTMLElement | null = null;
  private static chip: HTMLElement | null = null;
  private static chipText: HTMLElement | null = null;
  private static chipVideo: HTMLVideoElement | null = null;

  private static modelStatus: CleanAudioModelStatus | null = null;
  private static modelStatusAt = 0;
  private static cleanedVideos = new Set<HTMLVideoElement>();
  private static prefetched = new Set<string>();
  /** Clips Clean Audio already failed on (key -> reason): never retried in a loop */
  private static failedKeys = new Map<string, string>();

  public static start(): void {
    if (this.running) return;
    this.running = true;
    this.mountChip();
    this.timer = window.setInterval(() => this.tick(), 400);
  }

  public static stop(): void {
    if (!this.running) return;
    this.running = false;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.hideChip();
    for (const v of this.cleanedVideos) CleanAudioPlayer.detach(v);
    this.cleanedVideos.clear();
  }

  private static lang(): 'ar' | 'en' {
    return SettingsManager.get().language === 'en' ? 'en' : 'ar';
  }

  private static surface(): Surface {
    if (location.pathname.startsWith('/stories/')) return 'story';
    if (ReelNavigator.isReelsContext()) return 'reels';
    return 'feed';
  }

  /** Other platforms have no API metadata: describe the video by its source. */
  private static genericItem(video: HTMLVideoElement): ExtractedMediaData {
    const src = video.currentSrc || video.src || '';
    return {
      id: `src_${src.slice(-80)}_${Math.round(video.duration || 0)}`,
      mediaType: 'video',
      videoUrl: /^https:\/\//.test(src) ? src : undefined,
      taggedUsers: [],
      hashtags: [],
      locations: [],
    };
  }

  private static tick(): void {
    const p = currentPolicy();
    if (!p.music.enabled) return this.hideChip();

    const isIG = Platform.isInstagram();
    if (isIG && p.music.inVideo) this.preclassify(p.music.sensitivity);
    const cleanMode = p.music.action === 'clean';
    if (cleanMode) this.refreshModelStatus();
    else if (this.cleanedVideos.size) {
      for (const v of this.cleanedVideos) CleanAudioPlayer.detach(v);
      this.cleanedVideos.clear();
    }
    if (cleanMode && isIG) this.prefetchClean(p);

    const video = VideoObserver.getActiveController()?.getVideo();
    if (!video || !VideoVisibility.isUserVisible(video)) return this.hideChip();

    const item = isIG ? MediaRegistry.resolveForVideo(video) : this.genericItem(video);
    if (!item) return this.hideChip();
    // Without API data on Instagram only the in-video classifier can decide
    if (isIG && item.id.startsWith('dom_') && !p.music.inVideo) return this.hideChip();

    let state = this.states.get(video);
    if (!state || state.id !== item.id) {
      state = { id: item.id, handled: false, mutedByUs: false, userOverride: false };
      this.states.set(video, state);
    }
    this.listenForManualUnmute(video);

    // Audio-only DASH track first: it always has sound (the progressive file may not) and is far smaller
    const videoUrl =
      item.audioTrackUrl || item.videoUrl || (/^https:\/\//.test(video.currentSrc) ? video.currentSrc : undefined);
    const musicVerdict = p.music.inVideo ? MusicCache.request(item.id, videoUrl, p.music.sensitivity) : undefined;

    const surface = this.surface();
    const decision = evaluate(item, p, { surface, musicVerdict, parts: { content: false, music: true } });
    // A cleaned player bound to a different (or no longer musical) item gives its audio back
    const player = CleanAudioPlayer.get(video);
    if (player && (decision.action === 'show' || !cleanMode || player.key !== item.id)) {
      CleanAudioPlayer.detach(video);
      this.cleanedVideos.delete(video);
    }
    if (decision.action === 'show') return this.hideChip(video);

    const label = describeDecision(decision, this.lang());

    let note = '';
    if (cleanMode && (decision.action === 'clean' || decision.action === 'mute')) {
      const why = this.clean(video, item.id, videoUrl);
      if (why === null) return; // Clean Audio is preparing or playing
      note = why;
    }

    if ((decision.action === 'skip' || decision.action === 'hide') && (surface === 'reels' || surface === 'story')) {
      if (state.handled) return;
      state.handled = true;
      this.mute(video, state);
      Diagnostics.bump('musicFiltered');
      ReelNavigator.goToNext(video);
      return;
    }

    // mute (or hide on feed, where FeedControl collapses the post): silence it now
    if (state.userOverride) return this.hideChip(video);
    this.mute(video, state);
    if (!state.handled) {
      state.handled = true;
      Diagnostics.bump('musicFiltered');
    }
    this.showChip(video, label, state, note);
  }

  // ── Clean Audio ───────────────────────────────────────────────────────

  private static refreshModelStatus(): void {
    if (Date.now() - this.modelStatusAt < 8000) return;
    this.modelStatusAt = Date.now();
    chrome.runtime
      .sendMessage({ action: 'CLEAN_AUDIO_MODEL', op: 'status' })
      .then((st: CleanAudioModelStatus) => {
        if (st && st.state) this.modelStatus = st;
      })
      .catch(() => undefined);
  }

  /**
   * Starts/continues Clean Audio on this video. Returns null when it is
   * handling the audio, or a short reason why it cannot (caller mutes instead).
   */
  private static clean(video: HTMLVideoElement, key: string, videoUrl: string | undefined): string | null {
    const ar = this.lang() === 'ar';
    const st = this.modelStatus;
    // First status answer not back yet: decide on the next tick instead of flashing a mute
    if (videoUrl && !st) return null;
    let reason = '';
    if (!videoUrl) {
      reason = ar ? 'الموقع يبث الفيديو على أجزاء' : 'site streams in segments';
    } else if (!st || st.state !== 'ready') {
      reason = ar ? 'حمّل نموذج إزالة الموسيقى من الإعدادات' : 'download the music-removal model in Settings';
    } else if (st.backend === 'wasm' && Number.isFinite(video.duration) && video.duration > 90) {
      reason = ar ? 'يحتاج WebGPU للمقاطع الطويلة' : 'long clips need WebGPU';
    }

    const existing = CleanAudioPlayer.get(video);
    if (!reason && this.failedKeys.has(key)) reason = this.failedKeys.get(key)!;
    if (!reason && existing && existing.key === key && existing.phase === 'failed') {
      reason = this.explainFailure(existing.error, ar);
      Diagnostics.error('CleanAudio', existing.error);
      // A missing model is fixed by downloading it: let the status check retry then
      if (!/MODEL_MISSING/.test(existing.error)) {
        this.failedKeys.set(key, reason);
        if (this.failedKeys.size > 300) this.failedKeys.clear();
      } else {
        this.modelStatus = null;
        this.modelStatusAt = 0;
      }
    }
    if (reason) {
      if (existing) {
        CleanAudioPlayer.detach(video);
        this.cleanedVideos.delete(video);
      }
      CleanAudioPlayer.chipFor().hide(video);
      return reason;
    }

    const player = CleanAudioPlayer.attach(video, videoUrl!, key);
    this.cleanedVideos.add(video);
    // Never keep both: Clean Audio controls the volume, so undo an earlier mute of ours
    const state = this.states.get(video);
    if (state?.mutedByUs && video.muted) {
      this.settingMute = true;
      video.muted = false;
      this.settingMute = false;
      state.mutedByUs = false;
    }
    if (player.phase === 'failed') return this.clean(video, key, videoUrl);
    this.hideChip(video, true);
    CleanAudioPlayer.chipFor().show(video, player, ar);
    return null;
  }

  /** Turns a Clean Audio error into a short, honest reason for the chip. */
  private static explainFailure(error: string, ar: boolean): string {
    const e = error || '';
    if (/NO_WEBGPU/.test(e)) return ar ? 'يحتاج WebGPU للمقاطع الطويلة' : 'long clips need WebGPU';
    if (/MODEL_MISSING/.test(e)) return ar ? 'حمّل نموذج إزالة الموسيقى من الإعدادات' : 'download the music-removal model in Settings';
    if (/NO_AUDIO_TRACK/.test(e)) return ar ? 'لم يصل مسار الصوت بعد، أعد تشغيل الريل' : 'audio track not captured yet; replay the reel';
    if (/HTTP 4\d\d|40[13]|expired|Failed to fetch|NetworkError/i.test(e)) {
      return ar ? 'تعذر تنزيل الصوت من إنستقرام، حدّث الصفحة' : 'could not download the audio from Instagram; reload the page';
    }
    if (/ORT_RESTART|out of bounds|RuntimeError|crashed/i.test(e)) {
      return ar ? 'تعطل محرك الذكاء وأُعيد تشغيله، أعد تشغيل الريل' : 'the AI engine crashed and was restarted; replay the reel';
    }
    if (/out of memory|OOM|allocation failed/i.test(e)) {
      const raw = e.replace(/^Error:\s*/, '').slice(0, 60);
      return ar ? `الذاكرة لا تكفي لهذا المقطع (${raw})` : `not enough memory for this clip (${raw})`;
    }
    const short = e.replace(/^Error:\s*/, '').slice(0, 70);
    return ar ? `تعذرت الإزالة: ${short}` : `removal failed: ${short}`;
  }

  /** Separate the next reels ahead of time, so cleaned audio is ready on arrival. */
  private static prefetchClean(p: ReturnType<typeof currentPolicy>): void {
    const st = this.modelStatus;
    if (!st || st.state !== 'ready') return;
    // GPU: prepare the next 2 reels; CPU (multi-threaded now): the next one, so it is
    // ready by the time the user swipes to it
    const ahead = st.backend === 'webgpu' ? 2 : 1;
    for (const it of ItemIndex.recentVideos(ahead)) {
      const src = it.audioTrackUrl || it.videoUrl;
      if (!src || this.prefetched.has(it.id)) continue;
      const d = evaluate(it, p, {
        surface: this.surface(),
        musicVerdict: MusicCache.get(it.id),
        parts: { content: false, music: true },
      });
      if (d.action !== 'clean' && d.action !== 'mute') continue;
      this.prefetched.add(it.id);
      if (this.prefetched.size > 300) this.prefetched.clear();
      // Same key/window as the player's whole-clip request, so it is a cache hit later
      MlClient.separateVocals(src, it.id).catch(() => undefined);
    }
  }

  /** Classify upcoming reels before the user reaches them (max 2 run at once in MusicCache). */
  private static preclassify(sensitivity: 'low' | 'medium' | 'high'): void {
    for (const it of ItemIndex.recentVideos(2)) {
      if (it.audioType === 'licensed') continue; // metadata already decides
      MusicCache.request(it.id, it.audioTrackUrl || it.videoUrl, sensitivity);
    }
  }

  private static mute(video: HTMLVideoElement, state: VideoState): void {
    if (video.muted) return;
    this.settingMute = true;
    video.muted = true;
    this.settingMute = false;
    state.mutedByUs = true;
  }

  private static listenForManualUnmute(video: HTMLVideoElement): void {
    if (this.listened.has(video)) return;
    this.listened.add(video);
    video.addEventListener('volumechange', () => {
      if (this.settingMute || video.muted) return;
      const st = this.states.get(video);
      // The user unmuted this reel themselves: respect it until the reel changes
      if (st && st.mutedByUs) st.userOverride = true;
    });
  }

  // ── Chip ────────────────────────────────────────────────────────────
  private static mountChip(): void {
    if (this.host) return;
    this.host = document.createElement('div');
    this.host.id = 'instamod-music-chip';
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
      button {
        appearance: none; border: none; border-radius: 999px; padding: 5px 10px; cursor: pointer;
        background: rgba(255,255,255,0.14); color: #fff; font-family: inherit; font-size: 11.5px; font-weight: 600; line-height: 1;
      }
      button:hover { background: rgba(255,255,255,0.24); }
      button:focus-visible { outline: 2px solid #0095f6; outline-offset: 1px; }
    `;
    const chip = document.createElement('div');
    chip.className = 'chip';
    const text = document.createElement('span');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const v = this.chipVideo;
      if (!v) return;
      const st = this.states.get(v);
      if (st) st.userOverride = true;
      v.muted = false;
      this.hideChip();
    });
    chip.append(text, btn);
    shadow.append(style, chip);
    this.chip = chip;
    this.chipText = text;
    const attach = () => {
      if (this.host && !this.host.isConnected && document.body) document.body.appendChild(this.host);
    };
    attach();
    setInterval(attach, 2000);
  }

  private static showChip(video: HTMLVideoElement, label: string, _state: VideoState, note = ''): void {
    if (!this.chip || !this.chipText) return;
    CleanAudioPlayer.chipFor().hide(video);
    this.chipVideo = video;
    const ar = this.lang() === 'ar';
    this.chipText.textContent = ar ? `${label} · تم الكتم` : `${label} · muted`;
    if (note) this.chipText.textContent += ` (${note})`;
    (this.chip.querySelector('button') as HTMLButtonElement).textContent = ar ? 'إلغاء الكتم' : 'Unmute';
    this.chip.dir = ar ? 'rtl' : 'ltr';
    const r = video.getBoundingClientRect();
    this.chip.classList.add('show');
    const w = this.chip.offsetWidth || 180;
    this.chip.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w - 12))}px`;
    this.chip.style.top = `${Math.max(8, r.top + 56)}px`;
  }

  private static hideChip(video?: HTMLVideoElement, keepClean = false): void {
    if (!keepClean) CleanAudioPlayer.chipFor().hide(video);
    if (video && this.chipVideo && video !== this.chipVideo) return;
    this.chip?.classList.remove('show');
    this.chipVideo = null;
  }
}
