import { STORY_H, STORY_W } from './model';
import type { StoryEditor } from './editor';

/**
 * Re-encodes a story (video or still image) with its overlays burned in, like
 * the app does, using MediaRecorder on a 1080x1920 canvas plus a WebAudio mix
 * (original sound + optional music track). Output must be H.264 MP4: Instagram
 * does not accept WebM, so we never fall back to it.
 */

export interface RecordMusic {
  /** Track audio (progressive download URL); must be CORS-readable */
  url: string;
  startMs: number;
  volume: number;
}

export interface RecordOptions {
  editor: StoryEditor;
  /** Object URL of the source video, or null for a still image */
  videoUrl: string | null;
  durationSec: number;
  originalVolume: number;
  music: RecordMusic | null;
  onProgress?: (fraction: number) => void;
}

export interface RecordResult {
  blob: Blob;
  width: number;
  height: number;
  duration: number;
  mime: string;
}

export class RecorderUnsupportedError extends Error {}

const FPS = 30;

/** Best MP4 type this browser can record, or null. AAC first; Opus-in-MP4 where AAC encoding is missing. */
export function pickMp4Type(withAudio: boolean): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  const candidates = withAudio
    ? [
        'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
        'video/mp4;codecs=avc1.640028,mp4a.40.2',
        'video/mp4;codecs=avc1,mp4a.40.2',
        'video/mp4;codecs=avc1,opus',
      ]
    : ['video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1'];
  return candidates.find((t) => MediaRecorder.isTypeSupported(t)) || null;
}

export function canRecordStories(): boolean {
  return !!pickMp4Type(true) || !!pickMp4Type(false);
}

function waitFor(el: HTMLMediaElement, event: string, timeoutMs: number, error: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(error)), timeoutMs);
    el.addEventListener(
      event,
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true }
    );
    el.addEventListener(
      'error',
      () => {
        clearTimeout(t);
        reject(new Error(error));
      },
      { once: true }
    );
  });
}

export async function recordStory(opts: RecordOptions): Promise<RecordResult> {
  const canvas = document.createElement('canvas');
  canvas.width = STORY_W;
  canvas.height = STORY_H;
  const ctx = canvas.getContext('2d')!;

  const audioCtx = new AudioContext();
  const dest = audioCtx.createMediaStreamDestination();
  let hasAudio = false;

  // A fresh element: createMediaElementSource can only be called once per element
  let video: HTMLVideoElement | null = null;
  if (opts.videoUrl) {
    video = document.createElement('video');
    video.src = opts.videoUrl;
    video.playsInline = true;
    video.preload = 'auto';
    video.muted = false;
    video.volume = 1;
    await waitFor(video, 'loadeddata', 15000, 'Could not read the video for re-encoding.');
    if (opts.originalVolume > 0) {
      const src = audioCtx.createMediaElementSource(video);
      const gain = audioCtx.createGain();
      gain.gain.value = opts.originalVolume;
      src.connect(gain).connect(dest);
      hasAudio = true;
    } else {
      video.muted = true;
    }
  }

  let music: HTMLAudioElement | null = null;
  if (opts.music) {
    music = new Audio();
    music.crossOrigin = 'anonymous';
    music.preload = 'auto';
    music.src = opts.music.url;
    await waitFor(music, 'canplay', 20000, 'Could not load the music track (the server refused cross-origin access).');
    music.currentTime = Math.max(0, opts.music.startMs / 1000);
    const src = audioCtx.createMediaElementSource(music);
    const gain = audioCtx.createGain();
    gain.gain.value = opts.music.volume;
    src.connect(gain).connect(dest);
    hasAudio = true;
  }

  const mime = pickMp4Type(hasAudio);
  if (!mime) {
    await audioCtx.close().catch(() => {});
    throw new RecorderUnsupportedError('This browser cannot record H.264 MP4 video.');
  }

  const stream = canvas.captureStream(FPS);
  if (hasAudio) dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));

  const recorder = new MediaRecorder(stream, {
    mimeType: mime,
    videoBitsPerSecond: 8_000_000,
    audioBitsPerSecond: 128_000,
  });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size) chunks.push(e.data);
  };
  const stopped = new Promise<void>((resolve) => (recorder.onstop = () => resolve()));

  const duration = Math.max(1, opts.durationSec);
  opts.editor.paintFrame(ctx, video || undefined);
  if (audioCtx.state === 'suspended') await audioCtx.resume().catch(() => {});
  recorder.start(1000);
  if (video) {
    video.currentTime = 0;
    await video.play();
  }
  if (music) await music.play();

  const started = performance.now();
  await new Promise<void>((resolve) => {
    // setTimeout instead of rAF: keeps ticking (slower) if the tab is backgrounded
    const tick = () => {
      const elapsed = (performance.now() - started) / 1000;
      opts.editor.paintFrame(ctx, video || undefined);
      opts.onProgress?.(Math.min(1, elapsed / duration));
      const ended = video ? video.ended || video.currentTime >= duration - 0.02 : elapsed >= duration;
      if (ended || elapsed > duration + 3) return resolve();
      setTimeout(tick, 1000 / FPS);
    };
    tick();
  });

  recorder.stop();
  await stopped;
  video?.pause();
  music?.pause();
  stream.getTracks().forEach((t) => t.stop());
  await audioCtx.close().catch(() => {});

  const type = mime.split(';')[0];
  return {
    blob: new Blob(chunks, { type }),
    width: STORY_W,
    height: STORY_H,
    duration: video ? Math.min(duration, video.duration || duration) : duration,
    mime,
  };
}
