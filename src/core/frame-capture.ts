/**
 * Samples evenly spaced JPEG frames from a playing <video> so any vision model
 * (Claude, GPT, OpenRouter, custom endpoints) can "see" the whole reel.
 *
 * Instagram feeds its players through MediaSource (blob: URLs), which are
 * same-origin, so drawing them to a canvas does not taint it. The video is
 * paused, seeked to each sample point and restored afterwards.
 */
export class FrameCapture {
  public static async sample(
    video: HTMLVideoElement,
    count = 10,
    maxWidth = 640,
    onProgress?: (done: number, total: number) => void
  ): Promise<string[]> {
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    if (!duration || video.readyState < 1) {
      const single = this.grab(video, maxWidth);
      return single ? [single] : [];
    }

    const wasPaused = video.paused;
    const originalTime = video.currentTime;
    const originalMuted = video.muted;
    video.pause();
    video.muted = true;

    const frames: string[] = [];
    try {
      const n = Math.max(1, Math.min(count, Math.ceil(duration / 1.5)));
      for (let i = 0; i < n; i++) {
        // Sample the middle of each slice; avoids black first/last frames
        const t = Math.min(duration - 0.05, ((i + 0.5) / n) * duration);
        const ok = await this.seek(video, t);
        if (ok) {
          const jpeg = this.grab(video, maxWidth);
          if (jpeg) frames.push(jpeg);
        }
        onProgress?.(i + 1, n);
      }
    } finally {
      await this.seek(video, originalTime);
      video.muted = originalMuted;
      if (!wasPaused) video.play().catch(() => {});
    }
    return frames;
  }

  private static seek(video: HTMLVideoElement, time: number): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        video.removeEventListener('seeked', onSeeked);
        clearTimeout(timer);
        // One frame of slack so the decoder has painted the new position
        requestAnimationFrame(() => resolve(ok));
      };
      const onSeeked = () => done(true);
      // Unbuffered positions make Instagram fetch segments; give up on slow ones
      const timer = setTimeout(() => done(video.readyState >= 2), 3000);
      video.addEventListener('seeked', onSeeked);
      try {
        video.currentTime = time;
      } catch {
        done(false);
      }
    });
  }

  /** Returns base64 JPEG without the data: prefix, or null if the canvas is tainted. */
  private static grab(video: HTMLVideoElement, maxWidth: number): string | null {
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w || !h) return null;
    const scale = Math.min(1, maxWidth / w);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    try {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.72).split(',')[1] || null;
    } catch {
      return null; // SecurityError: cross-origin source
    }
  }
}
