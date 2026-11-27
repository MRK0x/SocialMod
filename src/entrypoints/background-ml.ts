import type { CleanAudioModelStatus } from '../types';
import { CLEAN_MODEL_SIZE_MB, deleteModel, isModelCached } from '../ml/separation/model-store';

/**
 * Routes ML requests from content scripts to the offscreen document, which
 * hosts the models (service workers have no DOM/WebAudio/WebGL/WebGPU).
 *
 * content ─{action:'ML_REQUEST', op, payload}→ background ─{target:'offscreen', op, payload}→ offscreen
 * popup   ─{action:'CLEAN_AUDIO_MODEL', op:'status'|'download'|'delete'}→ background → CleanAudioModelStatus
 * offscreen ─{target:'background', type:'CLEAN_AUDIO_*_PROGRESS'}→ background → storage / tab
 */

const OFFSCREEN_PATH = 'offscreen/offscreen.html';
const IDLE_CLOSE_MS = 5 * 60 * 1000;
/** chrome.storage.local key the popup reads (and watches) for model status */
export const CLEAN_AUDIO_STATUS_KEY = 'cleanAudioModel';

const MODEL_SIZE_MB = CLEAN_MODEL_SIZE_MB;

let creating: Promise<void> | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
/** Requests currently running in the offscreen document: never close it under them */
let busy = 0;
/** Which tab asked for which separation job, to relay its progress */
const jobTabs = new Map<string, number>();

async function hasOffscreen(): Promise<boolean> {
  const url = chrome.runtime.getURL(OFFSCREEN_PATH);
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [url],
  });
  return contexts.length > 0;
}

async function ensureOffscreen(): Promise<void> {
  if (await hasOffscreen()) return;
  if (!creating) {
    creating = chrome.offscreen
      .createDocument({
        url: OFFSCREEN_PATH,
        reasons: [chrome.offscreen.Reason.WORKERS, chrome.offscreen.Reason.BLOBS],
        justification: 'On-device audio and image classification and music removal',
      })
      .catch((err) => {
        // Another caller may have won the race; that is fine
        if (!/single offscreen|already/i.test(String(err?.message || err))) throw err;
      })
      .finally(() => {
        creating = null;
      });
  }
  await creating;
}

function scheduleIdleClose(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(async () => {
    idleTimer = null;
    if (busy > 0) return scheduleIdleClose();
    try {
      if (await hasOffscreen()) await chrome.offscreen.closeDocument();
    } catch {
      // already closed
    }
  }, IDLE_CLOSE_MS);
}

async function forward(op: string, payload: unknown): Promise<any> {
  // The document may still be loading its script right after creation: retry briefly
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await chrome.runtime.sendMessage({ target: 'offscreen', op, payload });
      if (res) return res;
    } catch (err: any) {
      if (!/Receiving end does not exist|Could not establish connection/i.test(String(err?.message || err))) throw err;
    }
    await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
  }
  return { ok: false, error: 'ML worker did not respond' };
}

/** WebGPU failure record: makes the next offscreen document run WASM-only. */
const ORT_STATE_KEY = 'ortWebgpu';
let restarting: Promise<void> | null = null;

/** Recreate the offscreen document (its onnxruntime module is poisoned after a WebGPU failure). */
async function restartOffscreen(): Promise<void> {
  if (!restarting) {
    restarting = (async () => {
      try {
        if (await hasOffscreen()) await chrome.offscreen.closeDocument();
      } catch {
        // already closed
      }
      await ensureOffscreen();
    })().finally(() => {
      restarting = null;
    });
  }
  await restarting;
}

async function runInOffscreen(op: string, payload: unknown): Promise<any> {
  busy++;
  try {
    if (restarting) await restarting;
    await ensureOffscreen();
    scheduleIdleClose();
    let res = await forward(op, payload);
    // WebGPU init failed inside the document: retry once in a fresh, WASM-only document
    if (res && res.ok === false && /ORT_RESTART/.test(String(res.error || ''))) {
      await restartOffscreen();
      res = await forward(op, payload);
    }
    return res;
  } finally {
    busy--;
    scheduleIdleClose();
  }
}

// ── Clean Audio model status ────────────────────────────────────────────

async function readStatus(): Promise<CleanAudioModelStatus | undefined> {
  const stored = await chrome.storage.local.get(CLEAN_AUDIO_STATUS_KEY);
  return stored[CLEAN_AUDIO_STATUS_KEY] as CleanAudioModelStatus | undefined;
}

async function writeStatus(status: CleanAudioModelStatus): Promise<void> {
  await chrome.storage.local.set({ [CLEAN_AUDIO_STATUS_KEY]: status });
}

const modelInCache = isModelCached;

let downloadRunning = false;

async function cleanAudioModel(op: string): Promise<CleanAudioModelStatus> {
  const stored = await readStatus();
  if (op === 'status') {
    const cached = await modelInCache();
    if (cached) {
      const status: CleanAudioModelStatus = { ...(stored || {}), state: 'ready', progress: 1, sizeMB: MODEL_SIZE_MB };
      if (stored?.state !== 'ready') await writeStatus(status);
      return status;
    }
    // A 'downloading' record without a live download means the worker was restarted
    if (stored?.state === 'downloading' && !downloadRunning) {
      const status: CleanAudioModelStatus = { state: 'absent', sizeMB: MODEL_SIZE_MB, backend: stored.backend };
      await writeStatus(status);
      return status;
    }
    return stored || { state: 'absent', sizeMB: MODEL_SIZE_MB };
  }

  if (op === 'download') {
    if (await modelInCache()) return cleanAudioModel('status');
    if (!downloadRunning) {
      downloadRunning = true;
      await writeStatus({ state: 'downloading', progress: 0, sizeMB: MODEL_SIZE_MB, backend: stored?.backend });
      // Runs for minutes: answer now, progress arrives through storage
      runInOffscreen('cleanModelDownload', {})
        .then(async (res) => {
          if (res?.ok && res.result) await writeStatus(res.result as CleanAudioModelStatus);
          else await writeStatus({ state: 'error', sizeMB: MODEL_SIZE_MB, error: res?.error || 'Download failed' });
        })
        .catch(async (err) => writeStatus({ state: 'error', sizeMB: MODEL_SIZE_MB, error: err?.message || String(err) }))
        .finally(() => {
          downloadRunning = false;
        });
    }
    return (await readStatus()) || { state: 'downloading', progress: 0, sizeMB: MODEL_SIZE_MB };
  }

  if (op === 'delete') {
    // The offscreen document also drops its ONNX session; the cache can be cleared from here too
    if (await hasOffscreen()) await forward('cleanModelDelete', {}).catch(() => undefined);
    await deleteModel();
    const status: CleanAudioModelStatus = { state: 'absent', sizeMB: MODEL_SIZE_MB, backend: stored?.backend };
    await writeStatus(status);
    return status;
  }

  throw new Error(`Unknown CLEAN_AUDIO_MODEL op: ${op}`);
}

export function registerMlRoutes(): void {
  // A new extension version gets a fresh chance at WebGPU
  chrome.runtime.onInstalled.addListener(() => {
    chrome.storage.local.remove(ORT_STATE_KEY).catch(() => undefined);
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.target === 'offscreen') return; // our own forwards: never loop

    // Progress reports from the offscreen document
    if (msg.target === 'background') {
      if (msg.type === 'CLEAN_AUDIO_MODEL_PROGRESS' && msg.status) {
        writeStatus(msg.status as CleanAudioModelStatus).catch(() => undefined);
      } else if (msg.type === 'CLEAN_AUDIO_JOB_PROGRESS' && msg.key) {
        const tabId = jobTabs.get(String(msg.key));
        if (tabId !== undefined) {
          chrome.tabs
            .sendMessage(tabId, { action: 'CLEAN_AUDIO_PROGRESS', key: msg.key, progress: msg.progress })
            .catch(() => undefined);
        }
      }
      return;
    }

    // onnxruntime backend control (see src/ml/ort-runtime.ts)
    if (msg.action === 'ORT_CONFIG_GET') {
      chrome.storage.local
        .get(ORT_STATE_KEY)
        .then((st) => {
          const rec = st[ORT_STATE_KEY] as { broken?: boolean; error?: string } | undefined;
          sendResponse({ forceWasm: !!rec?.broken, error: rec?.error });
        })
        .catch(() => sendResponse({ forceWasm: false }));
      return true;
    }
    if (msg.action === 'ORT_WEBGPU_BROKEN') {
      chrome.storage.local
        .set({ [ORT_STATE_KEY]: { broken: true, error: String(msg.error || '').slice(0, 300), at: Date.now() } })
        .then(() => sendResponse({ ok: true }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }

    if (msg.action === 'CLEAN_AUDIO_MODEL') {
      cleanAudioModel(String(msg.op || 'status'))
        .then((status) => sendResponse(status))
        .catch((err) => sendResponse({ state: 'error', error: err?.message || String(err) } as CleanAudioModelStatus));
      return true;
    }

    if (msg.action !== 'ML_REQUEST') return;

    const op = String(msg.op);
    const jobKey = op === 'separateVocals' ? String(msg.payload?.key || msg.payload?.videoUrl || '') : '';
    if (jobKey && sender.tab?.id !== undefined) jobTabs.set(jobKey, sender.tab.id);

    runInOffscreen(op, msg.payload)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }))
      .finally(() => {
        if (jobKey) {
          jobTabs.delete(jobKey);
          if (jobTabs.size > 200) jobTabs.clear();
        }
      });
    return true;
  });
}
