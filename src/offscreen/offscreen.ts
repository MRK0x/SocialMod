import { Lru } from '../ml/lru';
import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, bytesToBase64, decodeTo16kMono, encodeWav16, fetchBytes } from '../ml/media';
import { classifyMusic } from '../ml/yamnet';
import { classifyFaces } from '../ml/faces';
import type { AudioVerdict, ExtractedAudio, ImageVerdict } from '../core/ml-client';
import { handleCleanOp, isCleanOp } from '../ml/separation/service';
import { runAnalyzePeople, runShieldModels } from '../ml/shield/runtime';

/**
 * Offscreen document: hosts TF.js models (YAMNet, face-api) and audio decoding,
 * which need DOM/WebAudio/WebGL that the service worker does not have.
 * Only answers messages addressed with target:'offscreen'.
 */

type Op = 'classifyImage' | 'classifyAudio' | 'extractAudio';

const verdictCache = new Lru<ImageVerdict | AudioVerdict>(500);
const inflight = new Map<string, Promise<unknown>>();

function cacheKey(op: Op, payload: any): string {
  const ident = payload?.key || payload?.url || payload?.videoUrl || '';
  if (op === 'classifyImage') return `img:${payload?.mode}:${payload?.strict ? 1 : 0}:${ident || `data:${String(payload?.dataUrl || '').length}:${String(payload?.dataUrl || '').slice(-64)}`}`;
  if (op === 'classifyAudio') return `aud:${payload?.sensitivity || 'medium'}:${ident}`;
  return `wav:${payload?.maxSeconds || 180}:${ident}`;
}

async function runClassifyImage(payload: any): Promise<ImageVerdict> {
  const source: string = payload?.dataUrl || payload?.url;
  if (!source) throw new Error('classifyImage needs url or dataUrl');
  const bytes = await fetchBytes(source, MAX_IMAGE_BYTES);
  const bitmap = await createImageBitmap(new Blob([bytes]));
  try {
    const mode = payload?.mode === 'people' ? 'people' : 'women';
    return await classifyFaces(bitmap, mode, payload?.strict !== false);
  } finally {
    bitmap.close();
  }
}

async function runClassifyAudio(payload: any): Promise<AudioVerdict> {
  const url: string = payload?.videoUrl;
  if (!url) throw new Error('classifyAudio needs videoUrl');
  const sensitivity = ['low', 'medium', 'high'].includes(payload?.sensitivity) ? payload.sensitivity : 'medium';
  const bytes = await fetchBytes(url, MAX_VIDEO_BYTES);
  let samples: Float32Array;
  try {
    ({ samples } = await decodeTo16kMono(bytes, 600));
  } catch {
    // No audio track / unsupported codec: we cannot say anything about music
    return { music: 0, singing: 0, speech: 0, verdict: 'unknown' };
  }
  return classifyMusic(samples, sensitivity);
}

async function runExtractAudio(payload: any): Promise<ExtractedAudio> {
  const url: string = payload?.videoUrl;
  if (!url) throw new Error('extractAudio needs videoUrl');
  const maxSeconds = Math.max(1, Math.min(600, Number(payload?.maxSeconds) || 180));
  const bytes = await fetchBytes(url, MAX_VIDEO_BYTES);
  const { samples, durationSec } = await decodeTo16kMono(bytes, maxSeconds);
  return { wavBase64: bytesToBase64(encodeWav16(samples)), durationSec };
}

async function handle(op: Op, payload: any): Promise<unknown> {
  const key = cacheKey(op, payload);
  if (op !== 'extractAudio') {
    const hit = verdictCache.get(key);
    if (hit) return hit;
  }
  const pending = inflight.get(key);
  if (pending) return pending;

  const work = (async () => {
    switch (op) {
      case 'classifyImage': {
        const v = await runClassifyImage(payload);
        verdictCache.set(key, v);
        return v;
      }
      case 'classifyAudio': {
        const v = await runClassifyAudio(payload);
        if (v.verdict !== 'unknown') verdictCache.set(key, v);
        return v;
      }
      case 'extractAudio':
        return runExtractAudio(payload); // large payload: never cached
      default:
        throw new Error(`Unknown ML op: ${op}`);
    }
  })().finally(() => inflight.delete(key));

  inflight.set(key, work);
  return work;
}

// Self-close after a long idle period so the document does not linger if the
// service worker (which normally closes it) was suspended meanwhile.
let idleTimer: ReturnType<typeof setTimeout> | null = null;
function touch(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => window.close(), 6 * 60 * 1000);
}
touch();

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen') return; // not for us
  touch();
  // Clean Audio (music removal): long-running jobs keep the document alive via touch
  if (isCleanOp(String(msg.op))) {
    handleCleanOp(msg.op, msg.payload, touch)
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }
  // Content shield: person detection + CLIP understanding (ONNX)
  if (msg.op === 'analyzePeople' || msg.op === 'shieldModels') {
    (msg.op === 'analyzePeople' ? runAnalyzePeople(msg.payload) : runShieldModels(msg.payload))
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }
  handle(msg.op as Op, msg.payload)
    .then((result) => sendResponse({ ok: true, result }))
    .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
  return true;
});
