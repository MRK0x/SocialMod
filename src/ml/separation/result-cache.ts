/**
 * On-disk LRU (Cache Storage of the extension origin) for separated audio, so
 * a reel watched twice, or scrolled back to, is not processed again.
 */

const CACHE_NAME = 'instamod-clean-audio-v1';
const INDEX_URL = 'https://clean.instamod.invalid/__index';
const MAX_BYTES = 300 * 1024 * 1024;

interface IndexEntry {
  size: number;
  at: number;
}
type Index = Record<string, IndexEntry>;

let indexCache: Index | null = null;
let chain: Promise<unknown> = Promise.resolve();

/** Serialise index mutations (get/put may interleave across jobs). */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn, fn);
  chain = next.catch(() => undefined);
  return next;
}

async function readIndex(cache: Cache): Promise<Index> {
  if (indexCache) return indexCache;
  try {
    const res = await cache.match(INDEX_URL);
    indexCache = res ? ((await res.json()) as Index) : {};
  } catch {
    indexCache = {};
  }
  return indexCache;
}

async function writeIndex(cache: Cache, index: Index): Promise<void> {
  indexCache = index;
  await cache.put(INDEX_URL, new Response(JSON.stringify(index), { headers: { 'content-type': 'application/json' } }));
}

export async function cacheId(parts: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(parts));
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `https://clean.instamod.invalid/r/${hex}`;
}

export function getCached<T>(url: string): Promise<T | null> {
  return serial(async () => {
    try {
      const cache = await caches.open(CACHE_NAME);
      const res = await cache.match(url);
      if (!res) return null;
      const index = await readIndex(cache);
      if (index[url]) {
        index[url].at = Date.now();
        await writeIndex(cache, index);
      }
      return (await res.json()) as T;
    } catch {
      return null;
    }
  });
}

export function putCached(url: string, value: unknown): Promise<void> {
  return serial(async () => {
    try {
      const body = JSON.stringify(value);
      const cache = await caches.open(CACHE_NAME);
      const index = await readIndex(cache);
      await cache.put(url, new Response(body, { headers: { 'content-type': 'application/json' } }));
      index[url] = { size: body.length, at: Date.now() };

      let total = Object.values(index).reduce((a, e) => a + e.size, 0);
      const oldestFirst = Object.entries(index).sort((a, b) => a[1].at - b[1].at);
      for (const [key, entry] of oldestFirst) {
        if (total <= MAX_BYTES) break;
        if (key === url) continue;
        await cache.delete(key);
        delete index[key];
        total -= entry.size;
      }
      await writeIndex(cache, index);
    } catch {
      // Quota or storage errors only cost a re-computation later
    }
  });
}
