/**
 * Offscreen-document side of the content shield. Shares the single
 * onnxruntime-web instance (and its env) with Clean Audio.
 */
import { createSession as createOrtSession, ort, webgpuAllowed } from '../ort-runtime';
import { Lru } from '../lru';
import { MAX_IMAGE_BYTES, fetchBytes } from '../media';
import { analyzePeople, ImageOps, PeopleAnalysis, Rgba, ShieldModels } from './core';
import {
  downloadShieldModels,
  loadShieldModel,
  setShieldBackend,
  shieldModelsReady,
  shieldStatus,
  deleteShieldModels,
  ShieldModelStatus,
} from './store';

export interface AnalyzePeoplePayload {
  url?: string;
  dataUrl?: string;
  key?: string;
  target?: 'women' | 'men' | 'both';
  /** Back-compat with the classifyImage-style payload */
  mode?: 'women' | 'people';
  strict?: boolean;
}

/** Error code the content script recognises: models are still downloading (pre-blur meanwhile). */
export const MODELS_PENDING = 'SHIELD_MODELS_PENDING';

const MAX_SIDE = 1280;
let verdicts = new Lru<PeopleAnalysis>(800);
const inflight = new Map<string, Promise<PeopleAnalysis>>();
let modelsP: Promise<ShieldModels> | null = null;
let backendP: Promise<'webgpu' | 'wasm'> | null = null;

/** Decided once per document: it selects which CLIP file is downloaded and loaded. */
function backend(): Promise<'webgpu' | 'wasm'> {
  if (!backendP) {
    backendP = webgpuAvailable().then((gpu) => {
      const b = gpu ? 'webgpu' : 'wasm';
      setShieldBackend(b);
      return b;
    });
  }
  return backendP;
}
let chain: Promise<unknown> = Promise.resolve();

/** Sessions are not re-entrant on the web: run analyses one at a time. */
function serial<T>(job: () => Promise<T>): Promise<T> {
  const next = chain.then(job, job);
  chain = next.catch(() => undefined);
  return next;
}

async function webgpuAvailable(): Promise<boolean> {
  return webgpuAllowed();
}

async function createSession(bytes: Uint8Array, gpu: boolean): Promise<{ s: ort.InferenceSession; ep: string }> {
  const { session, backend } = await createOrtSession(bytes, gpu);
  return { s: session, ep: backend };
}

function getModels(): Promise<ShieldModels> {
  if (!modelsP) {
    modelsP = (async () => {
      const gpu = (await backend()) === 'webgpu';
      const det = await createSession(await loadShieldModel('detector'), gpu);
      const clip = await createSession(await loadShieldModel(gpu ? 'clip-gpu' : 'clip-wasm'), gpu);
      // (q4f16 still runs on WASM if WebGPU session creation failed, just slower)
      return {
        detector: det.s as any,
        clip: clip.s as any,
        tensor: (type, data, dims) => new ort.Tensor(type, data, dims),
      };
    })().catch((err) => {
      modelsP = null;
      throw err;
    });
  }
  return modelsP;
}

function opsFor(bitmap: ImageBitmap): ImageOps {
  const canvasFor = (w: number, h: number) => {
    const c = new OffscreenCanvas(w, h);
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    return { c, ctx };
  };
  const read = (ctx: OffscreenCanvasRenderingContext2D, w: number, h: number): Rgba => {
    const d = ctx.getImageData(0, 0, w, h);
    return { data: d.data, width: w, height: h };
  };
  return {
    width: bitmap.width,
    height: bitmap.height,
    stretch(sx, sy, sw, sh, w, h) {
      const { ctx } = canvasFor(w, h);
      ctx.imageSmoothingQuality = 'medium';
      ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, w, h);
      return read(ctx, w, h);
    },
    square(sx, sy, sw, sh, size) {
      const { ctx } = canvasFor(size, size);
      ctx.fillStyle = 'rgb(123,117,104)'; // CLIP mean colour: neutral letterbox
      ctx.fillRect(0, 0, size, size);
      const scale = size / Math.max(sw, sh);
      const w = Math.max(1, Math.round(sw * scale));
      const h = Math.max(1, Math.round(sh * scale));
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, sx, sy, sw, sh, Math.floor((size - w) / 2), Math.floor((size - h) / 2), w, h);
      return read(ctx, size, size);
    },
  };
}

async function decode(payload: AnalyzePeoplePayload): Promise<ImageBitmap> {
  const source = payload.dataUrl || payload.url;
  if (!source) throw new Error('analyzePeople needs url or dataUrl');
  const bytes = await fetchBytes(source, MAX_IMAGE_BYTES);
  const blob = new Blob([bytes]);
  const probe = await createImageBitmap(blob);
  const longest = Math.max(probe.width, probe.height);
  if (longest <= MAX_SIDE) return probe;
  probe.close();
  const scale = MAX_SIDE / longest;
  return createImageBitmap(blob, {
    resizeWidth: Math.round(probe.width * scale),
    resizeHeight: Math.round(probe.height * scale),
    resizeQuality: 'medium',
  });
}

export async function runAnalyzePeople(payload: AnalyzePeoplePayload): Promise<PeopleAnalysis> {
  const target = payload.target || (payload.mode === 'people' ? 'both' : 'women');
  const strict = payload.strict !== false;
  const ident = payload.key || payload.url || `data:${(payload.dataUrl || '').length}:${(payload.dataUrl || '').slice(-48)}`;
  const cacheKey = `${target}:${strict ? 1 : 0}:${ident}`;
  const hit = verdicts.get(cacheKey);
  if (hit) return hit;
  const pending = inflight.get(cacheKey);
  if (pending) return pending;

  await backend();
  if (!(await shieldModelsReady())) {
    // First use: fetch the models in the background; the page pre-blurs meanwhile
    downloadShieldModels().catch(() => undefined);
    const st = shieldStatus();
    throw new Error(`${MODELS_PENDING}:${Math.round((st.progress || 0) * 100)}`);
  }

  const work = (async () => {
    const models = await getModels();
    const bitmap = await decode(payload);
    try {
      const result = await serial(() => analyzePeople(opsFor(bitmap), models, { target, strict }));
      // Video frames are throw-away: only cache real images (url/key)
      if (payload.url || payload.key) verdicts.set(cacheKey, result);
      return result;
    } finally {
      bitmap.close();
    }
  })().finally(() => inflight.delete(cacheKey));
  inflight.set(cacheKey, work);
  return work;
}

/** Popup / content: { op: 'status' | 'download' | 'delete' } */
export async function runShieldModels(payload: { op?: string }): Promise<ShieldModelStatus> {
  const op = payload?.op || 'status';
  await backend();
  if (op === 'download') {
    downloadShieldModels().catch(() => undefined);
    await new Promise((r) => setTimeout(r, 50));
  } else if (op === 'delete') {
    modelsP = null;
    verdicts = new Lru<PeopleAnalysis>(800);
    await deleteShieldModels();
  } else {
    await shieldModelsReady();
  }
  return shieldStatus();
}
