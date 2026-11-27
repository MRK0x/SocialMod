/**
 * Encrypted-at-rest storage for OAuth tokens.
 *
 * OpenAI asks apps to keep ChatGPT tokens out of plain browser storage. A
 * browser extension has no OS keychain, so tokens are encrypted with an
 * AES-GCM key that is generated NON-EXTRACTABLE and kept in IndexedDB: the raw
 * key bytes never exist outside WebCrypto, and chrome.storage.local only ever
 * holds ciphertext. Works in the service worker and in extension pages.
 */
const DB_NAME = 'instamod-vault';
const STORE = 'keys';
const KEY_ID = 'aes-gcm-v1';
const PREFIX = 'vault:';

let keyPromise: Promise<CryptoKey> | null = null;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        req.onsuccess = () => resolve(req.result as T);
        req.onerror = () => reject(req.error);
        tx.oncomplete = () => db.close();
      })
  );
}

async function getKey(): Promise<CryptoKey> {
  if (!keyPromise) {
    keyPromise = (async () => {
      const existing = await idb<CryptoKey | undefined>('readonly', (s) => s.get(KEY_ID));
      if (existing) return existing;
      const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      await idb('readwrite', (s) => s.put(key, KEY_ID));
      return key;
    })().catch((err) => {
      keyPromise = null;
      throw err;
    });
  }
  return keyPromise;
}

const toB64 = (buf: ArrayBuffer | Uint8Array): string => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
};

const fromB64 = (s: string): Uint8Array => {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

export class TokenVault {
  public static async save(name: string, value: unknown): Promise<void> {
    const key = await getKey();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plain = new TextEncoder().encode(JSON.stringify(value));
    const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
    await chrome.storage.local.set({ [PREFIX + name]: { iv: toB64(iv), data: toB64(cipher) } });
  }

  public static async load<T>(name: string): Promise<T | null> {
    const stored = (await chrome.storage.local.get(PREFIX + name))[PREFIX + name] as { iv: string; data: string } | undefined;
    if (!stored?.iv || !stored?.data) return null;
    try {
      const key = await getKey();
      const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: fromB64(stored.iv) as BufferSource },
        key,
        fromB64(stored.data) as BufferSource
      );
      return JSON.parse(new TextDecoder().decode(plain)) as T;
    } catch {
      // Key was lost (profile reset / IndexedDB cleared): the ciphertext is useless
      await this.clear(name);
      return null;
    }
  }

  public static async clear(name: string): Promise<void> {
    await chrome.storage.local.remove(PREFIX + name);
  }
}
