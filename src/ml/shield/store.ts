/**
 * Content-shield models: DATA downloaded on first use from pinned Hugging Face
 * commits, verified by sha256, kept in the extension origin's Cache Storage.
 *
 *  - D-FINE nano (COCO object detection, Apache-2.0), ONNX by onnx-community, fp32, 14.6 MB
 *  - CLIP ViT-B/32 vision encoder (OpenAI, MIT), ONNX by Xenova, one variant per device:
 *      WebGPU → q4f16 (50.8 MB, native fp16)   ·   WASM → uint8 (85.0 MB, 2-3x faster than q4f16 on CPU)
 */

export interface ShieldModelSpec {
  id: 'detector' | 'clip-gpu' | 'clip-wasm';
  url: string;
  sha256: string;
  bytes: number;
  cacheKey: string;
}

export const SHIELD_CACHE = 'instamod-shield-v1';

export const SHIELD_MODELS: ShieldModelSpec[] = [
  {
    id: 'detector',
    url: 'https://huggingface.co/onnx-community/dfine_n_coco-ONNX/resolve/380d2839c327efaf65dd0fe0c2c10ab7fadd5473/onnx/model.onnx',
    sha256: '0f684f409618ee8a822410e754a29caa817d1aa16283ce89cad936d0a48e2f35',
    bytes: 15258358,
    cacheKey: 'https://models.instamod.invalid/shield/dfine_n_coco-380d2839.onnx',
  },
  {
    id: 'clip-gpu',
    url: 'https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/6b7c523703ae26e39be4b03774966f8571c7f523/onnx/vision_model_q4f16.onnx',
    sha256: 'd238c4e0afe798c47c5991a046b923c5bcbeed19c2d75d7c0db845ba73bb7b87',
    bytes: 53267374,
    cacheKey: 'https://models.instamod.invalid/shield/clip-b32-vision-q4f16-6b7c5237.onnx',
  },
  {
    id: 'clip-wasm',
    url: 'https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/6b7c523703ae26e39be4b03774966f8571c7f523/onnx/vision_model_quantized.onnx',
    sha256: '583fd1110a514667812fee7d684952aaf82a99b959760c8d7dca7e0ab9839299',
    bytes: 89117001,
    cacheKey: 'https://models.instamod.invalid/shield/clip-b32-vision-uint8-6b7c5237.onnx',
  },
];

export type ShieldBackend = 'webgpu' | 'wasm';

/** The two files this device needs (detector + the CLIP variant for its backend). */
export function modelsFor(backend: ShieldBackend): ShieldModelSpec[] {
  return SHIELD_MODELS.filter((m) => m.id === 'detector' || m.id === (backend === 'webgpu' ? 'clip-gpu' : 'clip-wasm'));
}

const mb = (specs: ShieldModelSpec[]) => Math.round(specs.reduce((s, m) => s + m.bytes, 0) / (1024 * 1024));

export interface ShieldModelStatus {
  state: 'absent' | 'downloading' | 'ready' | 'error';
  progress?: number;
  sizeMB: number;
  backend?: string;
  error?: string;
}

let wanted: ShieldBackend = 'wasm';
const status: ShieldModelStatus = { state: 'absent', sizeMB: mb(modelsFor('wasm')) };

/** Chooses which CLIP variant to fetch/load (call once the backend is known). */
export function setShieldBackend(backend: ShieldBackend | string): void {
  status.backend = backend;
  if (backend === 'webgpu' || backend === 'wasm') {
    wanted = backend;
    status.sizeMB = mb(modelsFor(backend));
  }
}

export function shieldStatus(): ShieldModelStatus {
  return { ...status };
}


async function isCached(spec: ShieldModelSpec): Promise<boolean> {
  try {
    const cache = await caches.open(SHIELD_CACHE);
    return !!(await cache.match(spec.cacheKey));
  } catch {
    return false;
  }
}

export async function shieldModelsReady(): Promise<boolean> {
  for (const m of modelsFor(wanted)) if (!(await isCached(m))) return false;
  status.state = 'ready';
  status.progress = 1;
  return true;
}

function hex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

let downloading: Promise<void> | null = null;

/** Downloads + verifies every missing model. Concurrent callers share one download. */
export function downloadShieldModels(): Promise<void> {
  if (!downloading) {
    downloading = (async () => {
      status.state = 'downloading';
      status.error = undefined;
      const specs = modelsFor(wanted);
      const total = specs.reduce((s, m) => s + m.bytes, 0);
      let done = 0;
      for (const spec of specs) {
        if (await isCached(spec)) {
          done += spec.bytes;
          status.progress = done / total;
          continue;
        }
        const res = await fetch(spec.url, { credentials: 'omit' });
        if (!res.ok || !res.body) throw new Error(`Model download failed (HTTP ${res.status})`);
        const out = new Uint8Array(spec.bytes);
        const reader = res.body.getReader();
        let received = 0;
        for (;;) {
          const { done: end, value } = await reader.read();
          if (end) break;
          if (received + value.length > out.length) throw new Error('Model larger than expected');
          out.set(value, received);
          received += value.length;
          status.progress = Math.min(0.99, (done + received) / total);
        }
        if (received !== spec.bytes) throw new Error(`Model download incomplete (${received} bytes)`);
        const digest = hex(await crypto.subtle.digest('SHA-256', out));
        if (digest !== spec.sha256) throw new Error('Model integrity check failed (sha256 mismatch)');
        const cache = await caches.open(SHIELD_CACHE);
        await cache.put(spec.cacheKey, new Response(out, { headers: { 'content-type': 'application/octet-stream' } }));
        done += spec.bytes;
      }
      status.state = 'ready';
      status.progress = 1;
    })()
      .catch((err) => {
        status.state = 'error';
        status.error = err?.message || String(err);
        throw err;
      })
      .finally(() => {
        downloading = null;
      });
  }
  return downloading;
}

export async function loadShieldModel(id: ShieldModelSpec['id']): Promise<Uint8Array> {
  const spec = SHIELD_MODELS.find((m) => m.id === id)!;
  const cache = await caches.open(SHIELD_CACHE);
  const res = await cache.match(spec.cacheKey);
  if (!res) throw new Error('Shield model is not downloaded');
  return new Uint8Array(await res.arrayBuffer());
}

export async function deleteShieldModels(): Promise<void> {
  try {
    await caches.delete(SHIELD_CACHE);
  } catch {
    // nothing stored
  }
  status.state = 'absent';
  status.progress = 0;
}
