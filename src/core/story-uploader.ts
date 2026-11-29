import type { StoryMention } from '../ui/story-editor/model';
import { IgError, IgWeb, TrackAudio, TrackRef } from './ig/web';

/**
 * Posts a Story to the signed-in user's own account the way Instagram's own
 * web app does: same-origin rupload + configure_to_story with the web session
 * (csrftoken + fb_dtsg). No mobile User-Agent tricks are needed.
 */

export type FitMode = 'fill' | 'fit';

export type UploadStage = 'preparing' | 'uploading' | 'processing' | 'publishing' | 'done';

export interface UploadProgress {
  stage: UploadStage;
  /** 0-100, only meaningful while uploading */
  percent?: number;
}

export interface StoryUploadOptions {
  closeFriends: boolean;
  fitMode?: FitMode;
  /** Clickable @mentions */
  mentions?: StoryMention[];
  /** Tappable sticker metadata (polls, questions, hashtags, locations, links...), from the editor */
  stickerFields?: Record<string, string>;
  /** Extra configure fields (native music label); dropped automatically if Instagram refuses them */
  extraFields?: Record<string, string>;
  onProgress?: (p: UploadProgress) => void;
}

export interface PlaceResult {
  /** Facebook place id (what location stickers expect) */
  id: string;
  name: string;
  address: string;
}

export interface MusicTrack {
  audioAssetId: string;
  audioClusterId: string;
  title: string;
  artist: string;
  coverUrl?: string;
  /** Playable, CORS-readable audio: the 30 s preview until resolveTrack() fetches the full song */
  audioUrl: string;
  durationMs: number;
  highlightMs: number;
  /** All highlight points Instagram marks in the song */
  highlightsMs?: number[];
  /** True once audioUrl is the full song */
  full?: boolean;
  /** Audio picked from the computer: burned in, no Instagram label */
  local?: boolean;
  ref: TrackRef;
}

export interface VideoInfo {
  width: number;
  height: number;
  duration: number;
}

const STORY_W = 1080;
const STORY_H = 1920;
const MAX_VIDEO_SECONDS = 60;

export class StoryUploadError extends Error {
  /** True when the request carried clickable mentions, so the UI can offer a retry without them */
  public withMentions = false;
  /** True when the request carried any tappable-sticker metadata */
  public withStickers = false;
}

export class StoryUploader {
  public static readonly MAX_VIDEO_SECONDS = MAX_VIDEO_SECONDS;

  public static isImage(file: File): boolean {
    return /^image\/(jpeg|png|webp|gif|bmp)$/i.test(file.type);
  }

  public static isVideo(file: File): boolean {
    return /^video\/(mp4|quicktime|webm)$/i.test(file.type);
  }

  private static wrap(err: unknown): StoryUploadError {
    if (err instanceof StoryUploadError) return err;
    return new StoryUploadError(err instanceof Error ? err.message : String(err));
  }

  private static tagError(err: unknown, opts: StoryUploadOptions): never {
    const e = this.wrap(err);
    e.withMentions = !!opts.mentions && opts.mentions.length > 0;
    e.withStickers = e.withMentions || Object.keys(opts.stickerFields || {}).length > 0;
    throw e;
  }

  private static mentionFields(mentions?: StoryMention[]): Record<string, string> {
    if (!mentions || mentions.length === 0) return {};
    return {
      reel_mentions: JSON.stringify(
        mentions.map((m) => ({ x: m.x, y: m.y, width: m.width, height: m.height, rotation: m.rotation, user_id: m.user_id }))
      ),
    };
  }

  // ───────────────────────── lookups for stickers ─────────────────────────

  public static async searchLocations(query: string): Promise<PlaceResult[]> {
    try {
      return (await IgWeb.searchPlaces(query)).map((p) => ({ id: p.id, name: p.name, address: p.address }));
    } catch (e) {
      throw this.wrap(e);
    }
  }

  /** Kept for API compatibility: Instagram validates the link on configure. */
  public static async validateLink(_url: string): Promise<void> {}

  public static async resolveUserId(username: string): Promise<{ id: string; username: string; picUrl?: string }> {
    try {
      const u = await IgWeb.userByName(username);
      return { id: u.id, username: u.username, picUrl: u.picUrl };
    } catch (e) {
      throw this.wrap(e);
    }
  }

  public static async currentUserAvatar(): Promise<{ username: string; picUrl?: string } | null> {
    const me = await IgWeb.me();
    return me ? { username: me.username, picUrl: me.picUrl } : null;
  }

  // ───────────────────────── music ─────────────────────────

  private static toMusic(t: TrackRef): MusicTrack {
    return {
      audioAssetId: t.id,
      audioClusterId: t.clusterId,
      title: t.title,
      artist: t.artist,
      coverUrl: t.coverUrl,
      audioUrl: t.previewUrl || '',
      durationMs: t.previewUrl ? 30000 : t.durationMs,
      highlightMs: 0,
      ref: t,
    };
  }

  private static forYouCursor: string | undefined;

  /** "For you" list, like the phone's music browser. */
  public static async browseMusic(more = false): Promise<MusicTrack[]> {
    try {
      const r = await IgWeb.forYouMusic(more ? this.forYouCursor : undefined);
      this.forYouCursor = r.hasMore ? r.cursor : undefined;
      return r.tracks.map((t) => this.toMusic(t));
    } catch (e) {
      throw this.wrap(e);
    }
  }

  public static canBrowseMore(): boolean {
    return !!this.forYouCursor;
  }

  public static async searchMusic(query: string): Promise<MusicTrack[]> {
    const q = query.trim();
    if (!q) return this.browseMusic();
    try {
      return (await IgWeb.searchMusic(q)).tracks.map((t) => this.toMusic(t));
    } catch (e) {
      throw this.wrap(e);
    }
  }

  /** Swaps the preview for the full song and the real highlight points. */
  public static async resolveTrack(t: MusicTrack): Promise<MusicTrack> {
    if (t.full) return t;
    let a: TrackAudio;
    try {
      a = await IgWeb.trackAudio(t.ref);
    } catch (e) {
      throw this.wrap(e);
    }
    return {
      ...t,
      audioAssetId: a.assetId,
      audioClusterId: a.clusterId,
      audioUrl: a.url,
      durationMs: a.durationMs,
      highlightMs: a.highlightsMs[0] || 0,
      highlightsMs: a.highlightsMs,
      full: a.durationMs > 30500,
    };
  }

  /**
   * Native music label on the story. The audio itself is always burned into the
   * uploaded video; if Instagram refuses these fields, the story is retried
   * without them, so the label is a bonus and never blocks publishing.
   */
  public static musicFields(track: MusicTrack, startMs: number, overlapMs: number): Record<string, string> {
    return {
      music_params: JSON.stringify({
        audio_asset_id: track.audioAssetId,
        audio_cluster_id: track.audioClusterId,
        audio_asset_start_time_in_ms: Math.round(startMs),
        overlap_duration_in_ms: Math.round(overlapMs),
        product: 'story_camera_music_overlay_post_capture',
        song_name: track.title,
        artist_name: track.artist,
      }),
    };
  }

// ───────────────────────── media preparation ─────────────────────────

  /** Draws an image into a 1080x1920 story frame. Used for both preview and upload. */
  public static drawStoryFrame(
    ctx: CanvasRenderingContext2D,
    source: CanvasImageSource,
    srcW: number,
    srcH: number,
    mode: FitMode,
    outW = STORY_W,
    outH = STORY_H
  ): void {
    ctx.save();
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, outW, outH);

    const cover = Math.max(outW / srcW, outH / srcH);
    const cw = srcW * cover;
    const ch = srcH * cover;

    if (mode === 'fill') {
      ctx.drawImage(source, (outW - cw) / 2, (outH - ch) / 2, cw, ch);
    } else {
      // Blurred, darkened cover background, then the full image contained on top
      const blur = Math.round(Math.max(outW, outH) * 0.03);
      ctx.filter = `blur(${blur}px) brightness(0.55)`;
      const bleed = blur * 2;
      ctx.drawImage(source, (outW - cw) / 2 - bleed, (outH - ch) / 2 - bleed, cw + bleed * 2, ch + bleed * 2);
      ctx.filter = 'none';
      const contain = Math.min(outW / srcW, outH / srcH);
      const w = srcW * contain;
      const h = srcH * contain;
      ctx.drawImage(source, (outW - w) / 2, (outH - h) / 2, w, h);
    }
    ctx.restore();
  }

  public static async loadImage(file: File): Promise<ImageBitmap> {
    try {
      return await createImageBitmap(file);
    } catch {
      throw new StoryUploadError('This image format cannot be read by the browser.');
    }
  }

  private static canvasToJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new StoryUploadError('Could not encode the image.'))),
        'image/jpeg',
        quality
      );
    });
  }

  public static async renderStoryJpeg(bitmap: ImageBitmap, mode: FitMode): Promise<Blob> {
    const canvas = document.createElement('canvas');
    canvas.width = STORY_W;
    canvas.height = STORY_H;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new StoryUploadError('Canvas is not available.');
    this.drawStoryFrame(ctx, bitmap, bitmap.width, bitmap.height, mode);
    return this.canvasToJpeg(canvas, 0.92);
  }

  /** Reads dimensions/duration of a video file and grabs a JPEG cover at ~0.1 s. */
  public static async probeVideo(file: Blob): Promise<{ info: VideoInfo; cover: Blob }> {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = url;

    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new StoryUploadError('Timed out reading the video.')), 15000);
        video.onloadeddata = () => {
          clearTimeout(timer);
          resolve();
        };
        video.onerror = () => {
          clearTimeout(timer);
          reject(new StoryUploadError('This video cannot be decoded by the browser (use H.264 MP4).'));
        };
      });

      const info: VideoInfo = {
        width: video.videoWidth,
        height: video.videoHeight,
        duration: video.duration,
      };
      if (!info.width || !info.height || !Number.isFinite(info.duration)) {
        throw new StoryUploadError('Could not read the video dimensions.');
      }

      await new Promise<void>((resolve) => {
        const done = () => resolve();
        video.onseeked = done;
        setTimeout(done, 3000);
        video.currentTime = Math.min(0.1, info.duration / 2);
      });

      const canvas = document.createElement('canvas');
      canvas.width = info.width;
      canvas.height = info.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new StoryUploadError('Canvas is not available.');
      ctx.drawImage(video, 0, 0, info.width, info.height);
      const cover = await this.canvasToJpeg(canvas, 0.9);
      return { info, cover };
    } finally {
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    }
  }

    // ───────────────────────── publishing ─────────────────────────

  private static stickerSet(opts: StoryUploadOptions): Record<string, string> {
    const f: Record<string, string> = { ...this.mentionFields(opts.mentions), ...(opts.stickerFields || {}) };
    if (opts.closeFriends) f.audience = 'besties';
    return f;
  }

  /** configure_to_story; extra (music label) fields are dropped on refusal, stickers are reported. */
  private static async configure(uploadId: string, opts: StoryUploadOptions, report: (p: UploadProgress) => void): Promise<void> {
    const base = this.stickerSet(opts);
    const extra = opts.extraFields || {};
    const run = (fields: Record<string, string>) => IgWeb.configureStory(uploadId, fields, () => report({ stage: 'processing' }));
    try {
      if (Object.keys(extra).length) {
        try {
          await run({ ...base, ...extra });
          return;
        } catch (e) {
          if (e instanceof IgError && e.status >= 500) throw e;
          console.info('[SocialMod] story extras refused, retrying without them:', (e as Error).message);
        }
      }
      await run(base);
    } catch (err) {
      this.tagError(err, opts);
    }
  }

  public static async postImage(bitmap: ImageBitmap, opts: StoryUploadOptions): Promise<void> {
    (opts.onProgress || (() => {}))({ stage: 'preparing' });
    const jpeg = await this.renderStoryJpeg(bitmap, opts.fitMode || 'fit');
    return this.postImageJpeg(jpeg, opts);
  }

  /** Posts an already composited 1080x1920 JPEG (the editor's export). */
  public static async postImageJpeg(jpeg: Blob, opts: StoryUploadOptions): Promise<void> {
    const report = opts.onProgress || (() => {});
    report({ stage: 'uploading', percent: 0 });
    let media;
    try {
      media = await IgWeb.uploadPhoto(jpeg, { width: STORY_W, height: STORY_H }, { onPercent: (p) => report({ stage: 'uploading', percent: p }) });
    } catch (e) {
      throw this.wrap(e);
    }
    report({ stage: 'publishing' });
    await this.configure(media.uploadId, opts, report);
    report({ stage: 'done' });
  }

  /** Posts a video file, or a recorder output (H.264 MP4 with overlays/music burned in). */
  public static async postVideo(file: Blob, opts: StoryUploadOptions): Promise<void> {
    const report = opts.onProgress || (() => {});
    report({ stage: 'preparing' });
    const { info, cover } = await this.probeVideo(file);
    if (info.duration > MAX_VIDEO_SECONDS + 0.5) {
      throw new StoryUploadError(`Video is longer than ${MAX_VIDEO_SECONDS} seconds.`);
    }
    report({ stage: 'uploading', percent: 0 });
    let media;
    try {
      media = await IgWeb.uploadVideo(file, cover, info, 'story', (p) => report({ stage: 'uploading', percent: p }));
    } catch (e) {
      throw this.wrap(e);
    }
    report({ stage: 'processing' });
    await this.configure(media.uploadId, opts, report);
    report({ stage: 'done' });
  }
}
