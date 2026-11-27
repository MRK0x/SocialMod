import { SettingsManager } from './settings';
import { OsdToast } from '../ui/osd-toast';
import { I18n } from './i18n';
import { PlayerHud } from '../ui/scrubber-bar';
import { ReelNavigator } from './reel-navigator';
import { Diagnostics } from './diagnostics';

export class VideoController {
  private video: HTMLVideoElement;
  private isInternalVolumeSync = false;
  private originalLoop: boolean;
  private loopOverridden = false;
  private lastTime = 0;

  constructor(video: HTMLVideoElement) {
    this.video = video;
    this.originalLoop = video.loop;
    this.init();
  }

  public getVideo(): HTMLVideoElement {
    return this.video;
  }

  private init(): void {
    this.applySavedAudio();
    this.applySavedSpeed();
    this.syncLoopWithAutoAdvance();
    this.bindEvents();
  }

  /** Sites reset playbackRate whenever they swap the source, so re-apply on load/play. */
  private applySavedSpeed(): void {
    const s = SettingsManager.get();
    if (!s.rememberSpeed) return;
    const rate = Number(s.playbackSpeed) || 1;
    if (rate !== 1 && Math.abs(this.video.playbackRate - rate) > 0.01) {
      this.video.playbackRate = rate;
    }
  }

  /**
   * The controller often attaches after 'loadedmetadata'/'play' already fired,
   * so loop must be enforced on attach and re-checked continuously: Instagram
   * re-renders can restore it, and the user can toggle the setting at any time.
   */
  private syncLoopWithAutoAdvance(): void {
    const wanted = SettingsManager.get().autoAdvance && ReelNavigator.isReelsContext();
    if (wanted) {
      if (!this.loopOverridden) {
        this.originalLoop = this.video.loop;
        this.loopOverridden = true;
      }
      if (this.video.loop) this.video.loop = false;
    } else if (this.loopOverridden) {
      this.video.loop = this.originalLoop;
      this.loopOverridden = false;
    }
  }

  /** Only the Reel the user is actually watching may trigger navigation. */
  private isEligibleForAdvance(): boolean {
    if (!SettingsManager.get().autoAdvance || !ReelNavigator.isReelsContext()) return false;
    if (!this.video.isConnected) return false;
    const r = this.video.getBoundingClientRect();
    if (r.width < 140 || r.height < 140) return false;
    const visH = Math.min(window.innerHeight, r.bottom) - Math.max(0, r.top);
    return visH >= r.height * 0.6;
  }

  private tryAdvance(): void {
    if (this.isEligibleForAdvance()) {
      this.advanceToNextReel();
    }
  }

  private applySavedAudio(): void {
    const settings = SettingsManager.get();
    if (!settings.volumePersistence) return;

    this.isInternalVolumeSync = true;
    this.video.volume = Math.max(0, Math.min(1, settings.savedVolume));
    // Only unmute automatically if browser userActivation permits autoplay with sound
    if ((navigator as any).userActivation?.hasBeenActive && settings.savedVolume > 0) {
      this.video.muted = false;
    }
    this.isInternalVolumeSync = false;
  }

  private bindEvents(): void {
    this.video.addEventListener('loadedmetadata', () => {
      this.applySavedAudio();
      this.applySavedSpeed();
      this.syncLoopWithAutoAdvance();
    });

    this.video.addEventListener('play', () => {
      this.applySavedSpeed();
      this.syncLoopWithAutoAdvance();
    });

    // End detection that survives both native loop and script-driven looping:
    // advance just before the end, or when playback wraps from the end back to 0.
    this.video.addEventListener('timeupdate', () => {
      this.syncLoopWithAutoAdvance();
      const v = this.video;
      const dur = v.duration;
      const t = v.currentTime;
      const prev = this.lastTime;
      this.lastTime = t;
      if (!Number.isFinite(dur) || dur < 1.5 || v.paused) return;

      const nearEnd = t >= dur - 0.25;
      const wrapped = prev >= dur - 0.8 && t < 0.6;
      if (nearEnd || wrapped) this.tryAdvance();
    });

    this.video.addEventListener('volumechange', () => {
      if (this.isInternalVolumeSync) return;
      if (!this.video.muted && this.video.volume > 0) {
        SettingsManager.set({ savedVolume: this.video.volume }, { debounceMs: 600 });
      }
    });

    this.video.addEventListener('ended', () => this.tryAdvance());
  }

  public togglePlay(): void {
    if (this.video.paused) {
      this.video.play().catch(() => {});
      OsdToast.showOnVideo(this.video, I18n.isRtl() ? 'تشغيل' : 'Play', 'play');
    } else {
      this.video.pause();
      OsdToast.showOnVideo(this.video, I18n.isRtl() ? 'إيقاف' : 'Pause', 'pause');
    }
  }

  public seekBy(seconds: number): void {
    const dur =
      Number.isFinite(this.video.duration) && this.video.duration > 0
        ? this.video.duration
        : this.video.seekable?.length > 0
          ? this.video.seekable.end(this.video.seekable.length - 1)
          : this.video.currentTime + 60;

    const target = Math.max(0, Math.min(dur, this.video.currentTime + seconds));
    this.video.currentTime = target;

    const label = seconds > 0 ? `+${seconds}s` : `${seconds}s`;
    OsdToast.showOnVideo(this.video, label, seconds > 0 ? 'forward' : 'backward');
  }

  public stepFrame(forward: boolean): void {
    this.video.pause();
    const step = 1 / 30;
    const dur = Number.isFinite(this.video.duration) ? this.video.duration : 9999;
    this.video.currentTime = Math.max(0, Math.min(dur, this.video.currentTime + (forward ? step : -step)));
    OsdToast.showOnVideo(this.video, forward ? '+1f' : '-1f', forward ? 'forward' : 'backward');
  }

  public setVolume(val: number): void {
    const clamped = Math.max(0, Math.min(1, val));
    this.video.volume = clamped;
    this.video.muted = clamped === 0;
    SettingsManager.set({ savedVolume: clamped }, { debounceMs: 600 });
    OsdToast.showOnVideo(this.video, `${Math.round(clamped * 100)}%`, clamped === 0 ? 'mute' : 'volume');
  }

  public toggleMute(): void {
    this.video.muted = !this.video.muted;
    const t = I18n.t();
    OsdToast.showOnVideo(
      this.video,
      this.video.muted ? t.osd.muted : `${Math.round(this.video.volume * 100)}%`,
      this.video.muted ? 'mute' : 'volume'
    );
  }

  public setPlaybackRate(rate: number): void {
    const clamped = Math.max(0.25, Math.min(4, Math.round(rate * 100) / 100));
    this.video.playbackRate = clamped;
    if (SettingsManager.get().rememberSpeed) {
      SettingsManager.set({ playbackSpeed: clamped }, { debounceMs: 600 });
    }
    OsdToast.showOnVideo(this.video, `${clamped}x`, 'bolt');
  }

  public togglePiP(): void {
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(() => {});
    } else if (document.pictureInPictureEnabled && this.video.requestPictureInPicture) {
      this.video.requestPictureInPicture().catch(() => {});
    }
  }

  public advanceToNextReel(): void {
    // A synthetic ArrowDown is deliberately NOT dispatched: if Instagram honours it
    // on top of our scroll, two Reels get skipped at once.
    if (ReelNavigator.goToNext(this.video)) Diagnostics.bump('autoAdvanced');
  }

  public downloadCurrentVideo(): void {
    PlayerHud.init().setActiveVideo(this.video);
    PlayerHud.init().triggerDownload();
  }
}
