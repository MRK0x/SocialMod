/**
 * Decides whether a <video> is the one the user actually sees.
 *
 * Sites keep several <video> elements stacked in the same area (preloaded
 * Reels, transparent or zero-opacity players, blurred copies). Picking "the
 * first video whose box contains the pointer" attached the HUD to one of those
 * hidden players, drawing it beside the real video and making it flicker as
 * play events switched between them.
 */
export class VideoVisibility {
  public static readonly MIN_SIZE = 140;

  /** Rendered (not hidden by opacity/visibility/display) and big enough. */
  public static isRendered(video: HTMLVideoElement): boolean {
    if (!video.isConnected) return false;
    const r = video.getBoundingClientRect();
    if (r.width < this.MIN_SIZE || r.height < this.MIN_SIZE) return false;
    const anyVideo = video as any;
    if (typeof anyVideo.checkVisibility === 'function') {
      return anyVideo.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
    }
    const cs = getComputedStyle(video);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity) > 0.05;
  }

  /** Share of the element's height inside the viewport (0..1). */
  public static visibleRatio(video: HTMLVideoElement): number {
    const r = video.getBoundingClientRect();
    if (r.height <= 0) return 0;
    const visH = Math.min(window.innerHeight, r.bottom) - Math.max(0, r.top);
    const visW = Math.min(window.innerWidth, r.right) - Math.max(0, r.left);
    if (visH <= 0 || visW <= 0) return 0;
    return visH / r.height;
  }

  /**
   * True when, at the centre of its visible part, this video is the first
   * <video> in the hit-test stack, i.e. no other player is painted above it.
   */
  public static isTopmostVideo(video: HTMLVideoElement): boolean {
    const r = video.getBoundingClientRect();
    const cx = (Math.max(0, r.left) + Math.min(window.innerWidth, r.right)) / 2;
    const cy = (Math.max(0, r.top) + Math.min(window.innerHeight, r.bottom)) / 2;
    if (cx <= 0 || cy <= 0 || cx >= window.innerWidth || cy >= window.innerHeight) return false;
    const stack = document.elementsFromPoint(cx, cy);
    const first = stack.find((el) => el instanceof HTMLVideoElement);
    // No video in the stack (e.g. pointer-events:none) is not evidence against it
    return !first || first === video;
  }

  /** The full test used for every HUD target decision. */
  public static isUserVisible(video: HTMLVideoElement, minRatio = 0.4): boolean {
    return this.isRendered(video) && this.visibleRatio(video) >= minRatio && this.isTopmostVideo(video);
  }

  /** The visible video directly under a screen point, if any. */
  public static videoAtPoint(x: number, y: number): HTMLVideoElement | null {
    for (const el of document.elementsFromPoint(x, y)) {
      if (el instanceof HTMLVideoElement && this.isRendered(el)) return el;
    }
    // Overlays with pointer-events:none hide the video from hit-testing: fall back to geometry
    for (const v of Array.from(document.querySelectorAll('video'))) {
      const r = v.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom && this.isUserVisible(v, 0.2)) return v;
    }
    return null;
  }
}
