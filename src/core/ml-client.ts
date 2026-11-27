/**
 * Content-side API for on-device ML. Requests go content → background →
 * offscreen document (TF.js: YAMNet for audio, face-api for images).
 */
export interface ImageVerdict {
  faces: number;
  women: number;
  men: number;
  uncertain: number;
  verdict: 'blur' | 'show';
}

export interface AudioVerdict {
  /** Share of 0.96 s windows classified as music / singing / speech (0..1) */
  music: number;
  singing: number;
  speech: number;
  verdict: 'music' | 'clean' | 'unknown';
}

export interface ExtractedAudio {
  /** 16 kHz mono 16-bit PCM WAV, base64 without data: prefix */
  wavBase64: string;
  durationSec: number;
}

/** Music removed, voices kept (Clean Audio): 32 kHz mono WAV chunks of ≤ 30 s */
export interface SeparatedVocals {
  chunks: Array<{ startSec: number; wavBase64: string }>;
  /** Full media duration in seconds */
  durationSec: number;
  backend: 'webgpu' | 'wasm';
  /** The processed window (absolute seconds) */
  startSec: number;
  endSec: number;
}

/** Content shield (person detection + CLIP understanding). Normalised [x, y, w, h]. */
export type ShieldBox = [number, number, number, number];
export interface PeopleAnalysis {
  people: Array<{ box: ShieldBox; label: 'woman' | 'man' | 'unknown'; score: number; womanRatio: number }>;
  drawing: boolean;
  verdict: 'blur' | 'show';
  /** Boxes to cover; [0,0,1,1] means the whole media */
  regions: ShieldBox[];
  scene: { woman: number; man: number; other: number; drawing: number };
  ms: number;
}
export interface ShieldModelStatus {
  state: 'absent' | 'downloading' | 'ready' | 'error';
  progress?: number;
  sizeMB: number;
  backend?: string;
  error?: string;
}
/** Error message prefix while the shield models are downloading on first use. */
export const SHIELD_MODELS_PENDING = 'SHIELD_MODELS_PENDING';

type Op = 'classifyImage' | 'classifyAudio' | 'extractAudio' | 'separateVocals' | 'analyzePeople' | 'shieldModels';

const IMAGE_TIMEOUT_MS = 20_000;
const AUDIO_TIMEOUT_MS = 60_000;
/** Separation runs queued behind other jobs and can take minutes without WebGPU */
const SEPARATION_TIMEOUT_MS = 15 * 60_000;

export class MlClient {
  private static inflight = new Map<string, Promise<any>>();

  private static call<T>(op: Op, payload: Record<string, unknown>, dedupeKey: string, timeoutMs: number): Promise<T> {
    const key = `${op}:${dedupeKey}`;
    const existing = this.inflight.get(key);
    if (existing) return existing as Promise<T>;

    const p = new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`ML ${op} timed out`)), timeoutMs);
      chrome.runtime
        .sendMessage({ action: 'ML_REQUEST', op, payload })
        .then((res) => {
          clearTimeout(timer);
          if (!res) reject(new Error('ML worker did not respond'));
          else if (!res.ok) reject(new Error(res.error || 'ML request failed'));
          else resolve(res.result as T);
        })
        .catch((err) => {
          clearTimeout(timer);
          reject(err instanceof Error ? err : new Error(String(err)));
        });
    }).finally(() => this.inflight.delete(key));

    this.inflight.set(key, p);
    return p;
  }

  public static async classifyImage(
    input: { url?: string; dataUrl?: string; key?: string },
    mode: 'people' | 'women',
    strict = true
  ): Promise<ImageVerdict> {
    if (!input.url && !input.dataUrl) throw new Error('classifyImage needs url or dataUrl');
    const ident =
      input.key || input.url || `data:${input.dataUrl!.length}:${input.dataUrl!.slice(-64)}`;
    return this.call<ImageVerdict>(
      'classifyImage',
      { url: input.url, dataUrl: input.dataUrl, key: input.key, mode, strict },
      `${mode}:${strict ? 1 : 0}:${ident}`,
      IMAGE_TIMEOUT_MS
    );
  }

  public static async classifyAudio(videoUrl: string, sensitivity: 'low' | 'medium' | 'high' = 'medium'): Promise<AudioVerdict> {
    return this.call<AudioVerdict>('classifyAudio', { videoUrl, sensitivity }, `${sensitivity}:${videoUrl}`, AUDIO_TIMEOUT_MS);
  }

  public static async extractAudio(videoUrl: string, maxSeconds = 180): Promise<ExtractedAudio> {
    return this.call<ExtractedAudio>('extractAudio', { videoUrl, maxSeconds }, `${maxSeconds}:${videoUrl}`, AUDIO_TIMEOUT_MS);
  }

  /**
   * Clean Audio: removes the music and keeps the voices (HTDemucs, on-device).
   * `key` identifies the media (progress messages and the disk cache use it);
   * pass startSec/durationSec to process a window of a long video.
   */
  public static async separateVocals(
    videoUrl: string,
    key: string,
    opts: { startSec?: number; durationSec?: number } = {}
  ): Promise<SeparatedVocals> {
    const startSec = opts.startSec || 0;
    const durationSec = opts.durationSec || 0;
    return this.call<SeparatedVocals>(
      'separateVocals',
      { videoUrl, key, startSec, durationSec },
      `${key}:${startSec}:${durationSec}`,
      SEPARATION_TIMEOUT_MS
    );
  }

  /** Who is in the image and which regions to cover (on-device, offscreen). */
  public static async analyzePeople(
    input: { url?: string; dataUrl?: string; key?: string },
    target: 'women' | 'men' | 'both',
    strict = true
  ): Promise<PeopleAnalysis> {
    if (!input.url && !input.dataUrl) throw new Error('analyzePeople needs url or dataUrl');
    const ident = input.key || input.url || `data:${input.dataUrl!.length}:${input.dataUrl!.slice(-64)}`;
    return this.call<PeopleAnalysis>(
      'analyzePeople',
      { url: input.url, dataUrl: input.dataUrl, key: input.key, target, strict },
      `${target}:${strict ? 1 : 0}:${ident}`,
      IMAGE_TIMEOUT_MS
    );
  }

  /** Shield model files: status / download (first use) / delete. */
  public static async shieldModels(op: 'status' | 'download' | 'delete' = 'status'): Promise<ShieldModelStatus> {
    return this.call<ShieldModelStatus>('shieldModels', { op }, `${op}:${Date.now()}`, IMAGE_TIMEOUT_MS);
  }
}
