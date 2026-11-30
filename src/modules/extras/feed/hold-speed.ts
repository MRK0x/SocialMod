import { VideoVisibility } from '../../../core/video-visibility';
import { extras } from './common';

/**
 * Press and hold on a playing video to play faster; release to return.
 * Not on /stories/, where Instagram's own press-and-hold pauses the story.
 */
export class HoldSpeed {
  private static active = false;
  private static timer: number | null = null;
  private static holding: { video: HTMLVideoElement; prevRate: number } | null = null;
  private static start0: { x: number; y: number } | null = null;
  private static suppressClickUntil = 0;
  private static pill: HTMLElement | null = null;

  public static start(): void {
    if (this.active) return;
    this.active = true;
    document.addEventListener('pointerdown', this.onDown, true);
    document.addEventListener('pointermove', this.onMove, true);
    document.addEventListener('pointerup', this.onUp, true);
    document.addEventListener('pointercancel', this.onUp, true);
    document.addEventListener('click', this.onClick, true);
    window.addEventListener('blur', this.onUp);
  }

  public static stop(): void {
    if (!this.active) return;
    this.active = false;
    this.release();
    document.removeEventListener('pointerdown', this.onDown, true);
    document.removeEventListener('pointermove', this.onMove, true);
    document.removeEventListener('pointerup', this.onUp, true);
    document.removeEventListener('pointercancel', this.onUp, true);
    document.removeEventListener('click', this.onClick, true);
    window.removeEventListener('blur', this.onUp);
    this.pill?.remove();
    this.pill = null;
  }

  private static onDown = (e: PointerEvent): void => {
    if (e.button !== 0 || e.pointerType === 'touch' || location.pathname.startsWith('/stories/')) return;
    if (
      e.target instanceof Element &&
      (e.target.id?.startsWith('instamod-') ||
        e.target.id?.startsWith('socialmod-') ||
        e.target.closest('button, [role="button"], a, input, textarea'))
    ) {
      return;
    }
    const video = VideoVisibility.videoAtPoint(e.clientX, e.clientY);
    if (!video || video.paused) return;
    this.start0 = { x: e.clientX, y: e.clientY };
    this.clearTimer();
    this.timer = window.setTimeout(() => {
      this.timer = null;
      const rate = Math.max(1.25, Math.min(4, Number(extras().holdSpeedRate) || 2));
      this.holding = { video, prevRate: video.playbackRate };
      video.playbackRate = rate;
      this.showPill(video, rate);
    }, 350);
  };

  private static onMove = (e: PointerEvent): void => {
    if (!this.start0 || this.holding) return;
    if (Math.hypot(e.clientX - this.start0.x, e.clientY - this.start0.y) > 10) {
      this.clearTimer(); // a drag or scroll, not a hold
      this.start0 = null;
    }
  };

  private static onUp = (): void => {
    this.clearTimer();
    this.start0 = null;
    if (this.holding) {
      // The click that ends a hold must not reach Instagram (it would pause the video)
      this.suppressClickUntil = performance.now() + 400;
      this.release();
    }
  };

  private static onClick = (e: MouseEvent): void => {
    if (performance.now() < this.suppressClickUntil) {
      this.suppressClickUntil = 0;
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  };

  private static release(): void {
    if (!this.holding) return;
    const { video, prevRate } = this.holding;
    this.holding = null;
    if (video.isConnected) video.playbackRate = prevRate;
    if (this.pill) this.pill.style.opacity = '0';
  }

  private static clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private static showPill(video: HTMLVideoElement, rate: number): void {
    if (!this.pill || !this.pill.isConnected) {
      this.pill = document.createElement('div');
      this.pill.setAttribute('data-instamod-hold-speed', '');
      this.pill.style.cssText =
        'position:fixed;z-index:2147483640;pointer-events:none;padding:5px 12px;border-radius:999px;' +
        'background:rgba(0,0,0,0.62);color:#fff;font:600 13px/1.2 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;' +
        'transition:opacity 120ms ease;opacity:0;transform:translateX(-50%);';
      (document.body || document.documentElement).appendChild(this.pill);
    }
    const r = video.getBoundingClientRect();
    this.pill.textContent = `${rate}x ▸▸`;
    this.pill.style.left = `${r.left + r.width / 2}px`;
    this.pill.style.top = `${Math.max(8, r.top + 16)}px`;
    this.pill.style.opacity = '1';
  }
}
