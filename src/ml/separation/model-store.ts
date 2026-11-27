/**
 * Clean Audio model: HTDemucs v4 (Meta, MIT) exported to ONNX by Ghilda
 * (https://huggingface.co/Ghilda/htdemucs-onnx, MIT). It is DATA, downloaded on
 * first enable from a pinned commit, verified by sha256 and kept in the
 * extension origin's Cache Storage (shared by the service worker and the
 * offscreen document). Nothing executable is downloaded.
 */

export const CLEAN_MODEL = {
  url: 'https://huggingface.co/Ghilda/htdemucs-onnx/resolve/850cd89461d0817276337061c29e6abceb86d75f/htdemucs.onnx',
  sha256: 'e528a932a7d091e15938369135569884b62c2193fb11044c3d4a0d4c7b9221af',
  bytes: 174266088,
  cacheName: 'instamod-models-v1',
  cacheKey: 'https://models.instamod.invalid/htdemucs-850cd894.onnx',
} as const;

export const CLEAN_MODEL_SIZE_MB = Math.round(CLEAN_MODEL.bytes / (1024 * 1024));

export async function isModelCached(): Promise<boolean> {
  try {
    const cache = await caches.open(CLEAN_MODEL.cacheName);
    return !!(await cache.match(CLEAN_MODEL.cacheKey));
  } catch {
    return false;
  }
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

let downloading: Promise<void> | null = null;

/** Downloads, verifies and stores the model. Concurrent callers share one download. */
export function downloadModel(onProgress: (fraction: number) => void): Promise<void> {
  if (!downloading) {
    downloading = (async () => {
      if (await isModelCached()) {
        onProgress(1);
        return;
      }
      const res = await fetch(CLEAN_MODEL.url, { credentials: 'omit' });
      if (!res.ok || !res.body) throw new Error(`Model download failed (HTTP ${res.status})`);
      const total = Number(res.headers.get('content-length')) || CLEAN_MODEL.bytes;
      if (total !== CLEAN_MODEL.bytes) throw new Error(`Unexpected model size ${total}`);

      const out = new Uint8Array(CLEAN_MODEL.bytes);
      const reader = res.body.getReader();
      let received = 0;
      let lastReport = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (received + value.length > out.length) throw new Error('Model larger than expected');
        out.set(value, received);
        received += value.length;
        if (received - lastReport > 2 * 1024 * 1024) {
          lastReport = received;
          onProgress(Math.min(0.99, received / CLEAN_MODEL.bytes));
        }
      }
      if (received !== CLEAN_MODEL.bytes) throw new Error(`Model download incomplete (${received} bytes)`);

      const digest = toHex(await crypto.subtle.digest('SHA-256', out));
      if (digest !== CLEAN_MODEL.sha256) throw new Error('Model integrity check failed (sha256 mismatch)');

      const cache = await caches.open(CLEAN_MODEL.cacheName);
      await cache.put(
        CLEAN_MODEL.cacheKey,
        new Response(out, { headers: { 'content-type': 'application/octet-stream', 'x-sha256': digest } })
      );
      onProgress(1);
    })().finally(() => {
      downloading = null;
    });
  }
  return downloading;
}

export async function loadModelBytes(): Promise<Uint8Array> {
  const cache = await caches.open(CLEAN_MODEL.cacheName);
  const res = await cache.match(CLEAN_MODEL.cacheKey);
  if (!res) throw new Error('Clean Audio model is not downloaded');
  return new Uint8Array(await res.arrayBuffer());
}

export async function deleteModel(): Promise<void> {
  try {
    const cache = await caches.open(CLEAN_MODEL.cacheName);
    await cache.delete(CLEAN_MODEL.cacheKey);
  } catch {
    // nothing stored
  }
}
