import { createSession, ort, webgpuAllowed } from '../ort-runtime';
import { fetchBytes, encodeWav16, bytesToBase64 } from '../media';
import { BINS, FRAMES, SAMPLE_RATE, SEGMENT } from './dsp';
import { separate, VOCALS_INDEX } from './demucs';
import { CLEAN_MODEL_SIZE_MB, deleteModel, downloadModel, isModelCached, loadModelBytes } from './model-store';
import { cacheId, getCached, putCached } from './result-cache';
import type { CleanAudioModelStatus } from '../../types';

/**
 * Offscreen-side Clean Audio service: model download, ONNX session (WebGPU,
 * WASM fallback) and the 'separateVocals' job. One model run at a time.
 */

export type CleanOp = 'separateVocals' | 'cleanModelDownload' | 'cleanModelDelete' | 'cleanModelProbe';
const CLEAN_OPS = new Set<string>(['separateVocals', 'cleanModelDownload', 'cleanModelDelete', 'cleanModelProbe']);
export const isCleanOp = (op: string): op is CleanOp => CLEAN_OPS.has(op);

export interface SeparatedVocalsResult {
  chunks: Array<{ startSec: number; wavBase64: string }>;
  /** Full media duration in seconds */
  durationSec: number;
  backend: 'webgpu' | 'wasm';
  /** The processed window (absolute seconds) */
  startSec: number;
  endSec: number;
}

const MAX_MEDIA_BYTES = 60 * 1024 * 1024;
const OUT_RATE = 32000;
const CHUNK_SEC = 30;
/** Context added around a window so its edges are separated as well as its middle */
const CONTEXT_SEC = 3;
const MAX_WASM_SEC = 90;
const MAX_JOB_SEC = 240;

type Backend = 'webgpu' | 'wasm';
let sessionP: Promise<{ session: ort.InferenceSession; backend: Backend }> | null = null;
let backendProbe: Promise<Backend> | null = null;

function post(message: Record<string, unknown>): void {
  chrome.runtime.sendMessage({ target: 'background', ...message }).catch(() => undefined);
}

export function probeBackend(): Promise<Backend> {
  if (!backendProbe) {
    backendProbe = (async () => {
      // Also 'wasm' when an earlier WebGPU failure forced this document to WASM
      return (await webgpuAllowed()) ? 'webgpu' : 'wasm';
    })();
  }
  return backendProbe;
}

function getSession(): Promise<{ session: ort.InferenceSession; backend: Backend }> {
  if (!sessionP) {
    sessionP = (async () => {
      const model = await loadModelBytes();
      // On a WebGPU failure this throws ORT_RESTART; the background recreates the
      // document WASM-only and retries (see ort-runtime.ts)
      const { session, backend } = await createSession(model, (await probeBackend()) === 'webgpu');
      return { session, backend: backend as Backend };
    })().catch((err) => {
      sessionP = null; // allow a retry later (e.g. after the model is downloaded)
      throw err;
    });
  }
  return sessionP;
}

async function releaseSession(): Promise<void> {
  const p = sessionP;
  sessionP = null;
  if (!p) return;
  try {
    (await p).session.release();
  } catch {
    // already gone
  }
}

// ── model lifecycle ─────────────────────────────────────────────────────

async function modelStatus(): Promise<CleanAudioModelStatus> {
  const ready = await isModelCached();
  return { state: ready ? 'ready' : 'absent', sizeMB: CLEAN_MODEL_SIZE_MB, backend: await probeBackend() };
}

async function runDownload(keepAlive: () => void): Promise<CleanAudioModelStatus> {
  const backend = await probeBackend();
  post({ type: 'CLEAN_AUDIO_MODEL_PROGRESS', status: { state: 'downloading', progress: 0, sizeMB: CLEAN_MODEL_SIZE_MB, backend } });
  try {
    await downloadModel((fraction) => {
      keepAlive();
      post({
        type: 'CLEAN_AUDIO_MODEL_PROGRESS',
        status: { state: 'downloading', progress: fraction, sizeMB: CLEAN_MODEL_SIZE_MB, backend },
      });
    });
    const status: CleanAudioModelStatus = { state: 'ready', progress: 1, sizeMB: CLEAN_MODEL_SIZE_MB, backend };
    post({ type: 'CLEAN_AUDIO_MODEL_PROGRESS', status });
    return status;
  } catch (err: any) {
    const status: CleanAudioModelStatus = { state: 'error', sizeMB: CLEAN_MODEL_SIZE_MB, backend, error: err?.message || String(err) };
    post({ type: 'CLEAN_AUDIO_MODEL_PROGRESS', status });
    return status;
  }
}

// ── separation ──────────────────────────────────────────────────────────

let queue: Promise<unknown> = Promise.resolve();
const inflight = new Map<string, Promise<SeparatedVocalsResult>>();

async function decodeStereo(bytes: ArrayBuffer): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, 1, SAMPLE_RATE); // decodeAudioData resamples to 44.1 kHz
  try {
    return await ctx.decodeAudioData(bytes);
  } catch {
    throw new Error('NO_AUDIO_TRACK: this file has no decodable audio track');
  }
}

async function resampleMono(mono: Float32Array): Promise<Float32Array> {
  const src = new AudioBuffer({ length: mono.length, numberOfChannels: 1, sampleRate: SAMPLE_RATE });
  src.copyToChannel(mono as Float32Array<ArrayBuffer>, 0);
  const outLen = Math.max(1, Math.ceil((mono.length * OUT_RATE) / SAMPLE_RATE));
  const ctx = new OfflineAudioContext(1, outLen, OUT_RATE);
  const node = ctx.createBufferSource();
  node.buffer = src;
  node.connect(ctx.destination);
  node.start(0);
  return (await ctx.startRendering()).getChannelData(0);
}

async function runSeparation(payload: any, keepAlive: () => void): Promise<SeparatedVocalsResult> {
  const videoUrl: string = payload?.videoUrl;
  if (!videoUrl || !/^https:\/\//.test(videoUrl)) throw new Error('Clean Audio needs a direct https video URL');
  const reqStart = Math.max(0, Number(payload?.startSec) || 0);
  const reqDur = Number(payload?.durationSec) > 0 ? Number(payload.durationSec) : 0;
  const ident = String(payload?.key || videoUrl);
  const progressKey = String(payload?.key || videoUrl);

  const cacheUrl = await cacheId(`v1|${ident}|${reqStart}|${reqDur}`);
  const cached = await getCached<SeparatedVocalsResult>(cacheUrl);
  if (cached) {
    post({ type: 'CLEAN_AUDIO_JOB_PROGRESS', key: progressKey, progress: 1 });
    return cached;
  }

  if (!(await isModelCached())) throw new Error('MODEL_MISSING: download the Clean Audio model first');
  let { session, backend } = await getSession();

  const bytes = await fetchBytes(videoUrl, MAX_MEDIA_BYTES);
  keepAlive();
  const audio = await decodeStereo(bytes);
  const total = audio.duration;
  const start = Math.min(reqStart, total);
  const end = reqDur ? Math.min(total, start + reqDur) : total;
  const span = end - start;
  if (span <= 0.05) throw new Error('Nothing to process in this window');
  if (span > MAX_JOB_SEC) throw new Error(`Window too long (${Math.round(span)} s); request at most ${MAX_JOB_SEC} s at a time`);
  if (backend === 'wasm' && span > MAX_WASM_SEC) {
    throw new Error(`NO_WEBGPU: without WebGPU only clips up to ${MAX_WASM_SEC} s can be cleaned`);
  }

  // Window plus context on both sides, separated, then trimmed back
  const from = Math.max(0, start - CONTEXT_SEC);
  const to = Math.min(total, end + CONTEXT_SEC);
  const i0 = Math.floor(from * SAMPLE_RATE);
  const i1 = Math.min(audio.length, Math.ceil(to * SAMPLE_RATE));
  const left = audio.getChannelData(0).slice(i0, i1);
  const right = (audio.numberOfChannels > 1 ? audio.getChannelData(1) : audio.getChannelData(0)).slice(i0, i1);

  const runner = async (mix: Float32Array, mag: Float32Array) => {
    keepAlive();
    const feeds = {
      mix: new ort.Tensor('float32', mix, [1, 2, SEGMENT]),
      mag: new ort.Tensor('float32', mag, [1, 4, BINS, FRAMES]),
    };
    let out: Awaited<ReturnType<typeof session.run>>;
    try {
      out = await session.run(feeds);
    } catch (err: any) {
      // Small/integrated GPUs run out of memory mid-job: finish this job on the CPU
      // (the WASM module is already initialised, so a CPU session can be created here)
      if (backend !== 'webgpu' || /ORT_RESTART/.test(String(err?.message || err))) throw err;
      const reason = String(err?.message || err).slice(0, 300);
      console.warn('[SocialMod] WebGPU run failed, continuing on WASM:', err);
      chrome.runtime.sendMessage({ action: 'ORT_WEBGPU_BROKEN', error: `run: ${reason}` }).catch(() => undefined);
      await releaseSession();
      const cpu = await createSession(await loadModelBytes(), false);
      sessionP = Promise.resolve({ session: cpu.session, backend: 'wasm' as Backend });
      session = cpu.session;
      backend = 'wasm';
      out = await session.run(feeds);
    }
    const freqT = out.freq;
    const timeT = out.time;
    const result = {
      freq: (await freqT.getData()) as Float32Array,
      time: (await timeT.getData()) as Float32Array,
    };
    freqT.dispose();
    timeT.dispose();
    return result;
  };

  const [vocals] = await separate({ left, right }, runner, [VOCALS_INDEX], (done, n) => {
    post({ type: 'CLEAN_AUDIO_JOB_PROGRESS', key: progressKey, progress: done / n });
  });

  const t0 = Math.round((start - from) * SAMPLE_RATE);
  const t1 = Math.min(vocals.left.length, t0 + Math.round(span * SAMPLE_RATE));
  const mono = new Float32Array(t1 - t0);
  for (let i = 0; i < mono.length; i++) mono[i] = 0.5 * (vocals.left[t0 + i] + vocals.right[t0 + i]);
  const out = await resampleMono(mono);

  const chunks: SeparatedVocalsResult['chunks'] = [];
  const per = CHUNK_SEC * OUT_RATE;
  for (let o = 0; o < out.length; o += per) {
    chunks.push({
      startSec: start + o / OUT_RATE,
      wavBase64: bytesToBase64(encodeWav16(out.subarray(o, Math.min(out.length, o + per)), OUT_RATE)),
    });
  }

  const result: SeparatedVocalsResult = { chunks, durationSec: total, backend, startSec: start, endSec: end };
  await putCached(cacheUrl, result);
  return result;
}

function enqueueSeparation(payload: any, keepAlive: () => void): Promise<SeparatedVocalsResult> {
  const ident = `${payload?.key || payload?.videoUrl}|${payload?.startSec || 0}|${payload?.durationSec || 0}`;
  const existing = inflight.get(ident);
  if (existing) return existing;
  // Never two model runs in flight: chain jobs
  const job = queue.then(() => runSeparation(payload, keepAlive));
  queue = job.catch(() => undefined);
  const tracked = job.finally(() => inflight.delete(ident));
  inflight.set(ident, tracked);
  return tracked;
}

export async function handleCleanOp(op: CleanOp, payload: any, keepAlive: () => void): Promise<unknown> {
  switch (op) {
    case 'cleanModelProbe':
      return modelStatus();
    case 'cleanModelDownload':
      return runDownload(keepAlive);
    case 'cleanModelDelete':
      await releaseSession();
      await deleteModel();
      return modelStatus();
    case 'separateVocals':
      return enqueueSeparation(payload, keepAlive);
  }
}
