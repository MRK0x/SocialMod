import { VideoController } from './video-controller';
import { PlayerHud } from '../ui/scrubber-bar';
import { VideoVisibility } from './video-visibility';

export class VideoObserver {
  private static controllers = new WeakMap<HTMLVideoElement, VideoController>();
  private static activeController: VideoController | null = null;
  private static hoveredVideo: HTMLVideoElement | null = null;
  private static isInitialized = false;
  private static syncScheduled = false;
  private static lastPointer: { x: number; y: number } | null = null;
  private static pointerScheduled = false;

  public static init(): void {
    if (this.isInitialized) return;
    this.isInitialized = true;

    const hud = PlayerHud.init();

    const syncHudTarget = () => {
      this.syncScheduled = false;
      this.scanAndAttach();
      const ctrl = this.getActiveController();
      hud.setActiveVideo(ctrl ? ctrl.getVideo() : null);
    };
    // Instagram mutates the DOM constantly: coalesce all triggers into one per frame
    const scheduleSync = () => {
      if (this.syncScheduled) return;
      this.syncScheduled = true;
      requestAnimationFrame(syncHudTarget);
    };

    syncHudTarget();

    new MutationObserver((mutations) => {
      if (mutations.some((m) => m.addedNodes.length > 0 || m.removedNodes.length > 0)) scheduleSync();
    }).observe(document.body || document.documentElement, { childList: true, subtree: true });

    setInterval(scheduleSync, 1000);
    window.addEventListener('scroll', scheduleSync, { passive: true, capture: true });
    window.addEventListener('resize', scheduleSync, { passive: true });

    document.addEventListener(
      'play',
      (e) => {
        const v = e.target;
        // Preloaded/hidden players also fire 'play': only adopt one the user can see
        if (v instanceof HTMLVideoElement && VideoVisibility.isUserVisible(v)) {
          const ctrl = this.attachToVideo(v);
          if (ctrl) {
            this.activeController = ctrl;
            if (!this.hoveredVideo) hud.setActiveVideo(v);
          }
        }
      },
      true
    );

    // Focus the video under the pointer, using hit-testing rather than box overlap
    window.addEventListener(
      'pointermove',
      (e: PointerEvent) => {
        this.lastPointer = { x: e.clientX, y: e.clientY };
        if (this.pointerScheduled) return;
        this.pointerScheduled = true;
        requestAnimationFrame(() => {
          this.pointerScheduled = false;
          if (!this.lastPointer) return;
          if (hud.containsPoint(this.lastPointer.x, this.lastPointer.y)) return; // over our own controls
          const v = VideoVisibility.videoAtPoint(this.lastPointer.x, this.lastPointer.y);
          if (v === this.hoveredVideo) return;
          this.hoveredVideo = v;
          if (v) {
            const ctrl = this.attachToVideo(v);
            if (ctrl) {
              this.activeController = ctrl;
              hud.setActiveVideo(v);
            }
          }
        });
      },
      { passive: true }
    );
  }

  /** The video under the pointer, if it is still visible (used for hover-only shortcuts). */
  public static getHoveredController(): VideoController | null {
    if (this.hoveredVideo && VideoVisibility.isUserVisible(this.hoveredVideo, 0.2)) {
      return this.attachToVideo(this.hoveredVideo);
    }
    return null;
  }

  public static getActiveController(): VideoController | null {
    // 1. Hovered video if still visible
    const hovered = this.getHoveredController();
    if (hovered) return hovered;

    // 2. Current target while it keeps playing and stays visible (stability over switching)
    const current = this.activeController?.getVideo();
    if (current && !current.paused && VideoVisibility.isUserVisible(current)) {
      return this.activeController;
    }

    const videos = Array.from(document.querySelectorAll('video')).filter((v) => VideoVisibility.isUserVisible(v));

    // 3. Any playing visible video
    const playing = videos.find((v) => !v.paused);
    if (playing) {
      this.activeController = this.attachToVideo(playing);
      return this.activeController;
    }

    // 4. Current target even if paused, as long as it is still the visible one
    if (current && videos.includes(current)) return this.activeController;

    // 5. Largest visible video
    const best = this.getMostVisibleVideo(videos);
    if (best) {
      this.activeController = this.attachToVideo(best);
      return this.activeController;
    }

    return null;
  }

  public static scanAndAttach(): void {
    document.querySelectorAll('video').forEach((v) => this.attachToVideo(v));
  }

  private static attachToVideo(video: HTMLVideoElement): VideoController | null {
    if (!video || !video.isConnected) return null;
    let ctrl = this.controllers.get(video);
    if (!ctrl) {
      ctrl = new VideoController(video);
      this.controllers.set(video, ctrl);
    }
    return ctrl;
  }

  private static getMostVisibleVideo(videos: HTMLVideoElement[]): HTMLVideoElement | null {
    let best: HTMLVideoElement | null = null;
    let bestArea = 0;
    for (const v of videos) {
      const r = v.getBoundingClientRect();
      const visW = Math.max(0, Math.min(window.innerWidth, r.right) - Math.max(0, r.left));
      const visH = Math.max(0, Math.min(window.innerHeight, r.bottom) - Math.max(0, r.top));
      const area = visW * visH;
      if (area > bestArea) {
        bestArea = area;
        best = v;
      }
    }
    return best;
  }
}
