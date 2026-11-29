import * as ort from 'onnxruntime-web/webgpu';

/**
 * One place that creates onnxruntime sessions for every on-device model
 * (Clean Audio, smart shield).
 *
 * Why: onnxruntime initialises its WASM module ONCE per document. If the
 * WebGPU attempt fails during that init, the module stays poisoned and the
 * WASM fallback then fails too with "previous call to 'initWasm()' failed".
 * So on a WebGPU failure we record the real (first) error, tell the
 * background to recreate this offscreen document, and the retry runs
 * WASM-only in a clean document.
 */
export const ORT_RESTART = 'ORT_RESTART';

interface OrtConfig {
  forceWasm: boolean;
  error?: string;
}

/**
 * ONE engine call at a time for the whole document. The asyncify build yields
 * while waiting for the GPU; a second call entering then (e.g. the shield while
 * Clean Audio runs) corrupts the WASM stack -> "memory access out of bounds".
 */
let lock: Promise<unknown> = Promise.resolve();
function exclusive<T>(job: () => Promise<T>): Promise<T> {
  const next = lock.then(job, job);
  lock = next.catch(() => undefined);
  return next;
}

/** After a WASM trap the module state is garbage: refuse further calls until restarted. */
let poisoned = '';
const TRAP_RE = /memory access out of bounds|RuntimeError|unreachable|Aborted\(|table index is out of bounds|null function/i;

async function handleTrap(err: any, backend: 'webgpu' | 'wasm'): Promise<never> {
  const msg = String(err?.message || err).slice(0, 300);
  if (TRAP_RE.test(msg)) {
    poisoned = msg;
    // A crash on the GPU path: the next (fresh) document runs on the CPU, which is proven
    if (backend === 'webgpu') {
      await chrome.runtime.sendMessage({ action: 'ORT_WEBGPU_BROKEN', error: `crash: ${msg}` }).catch(() => undefined);
    }
    throw new Error(`${ORT_RESTART}: engine crashed (${msg})`);
  }
  throw err;
}

/** Serialise and crash-guard every run of a session. */
function guard(session: ort.InferenceSession, backend: 'webgpu' | 'wasm'): ort.InferenceSession {
  const run = session.run.bind(session) as (...a: any[]) => Promise<any>;
  (session as any).run = (...args: any[]) =>
    exclusive(async () => {
      if (poisoned) throw new Error(`${ORT_RESTART}: engine needs a restart (${poisoned})`);
      try {
        return await run(...args);
      } catch (err) {
        return handleTrap(err, backend);
      }
    });
  return session;
}

let configP: Promise<OrtConfig> | null = null;
let envReady = false;
let deviceP: Promise<GpuInfo | null> | null = null;

export interface GpuInfo {
  vendor: string;
  architecture: string;
  description: string;
  maxBufferMB: number;
}

/**
 * Laptops usually have two GPUs. Without asking, Chrome hands pages the
 * low-power integrated one, with default (small) per-buffer limits; HTDemucs
 * then fails with "out of memory" even on a 12 GB card. So we request the
 * high-performance adapter ourselves, raise the limits to what it really
 * supports, and give that device to onnxruntime.
 */
export function prepareGpuDevice(): Promise<GpuInfo | null> {
  if (!deviceP) {
    deviceP = (async () => {
      const gpu = (navigator as any).gpu;
      if (!gpu) return null;
      const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (!adapter) return null;
      const wanted = [
        'maxBufferSize',
        'maxStorageBufferBindingSize',
        'maxComputeWorkgroupStorageSize',
        'maxComputeInvocationsPerWorkgroup',
        'maxComputeWorkgroupSizeX',
        'maxComputeWorkgroupSizeY',
        'maxComputeWorkgroupSizeZ',
        'maxComputeWorkgroupsPerDimension',
        'maxStorageBuffersPerShaderStage',
      ];
      const requiredLimits: Record<string, number> = {};
      for (const k of wanted) {
        const v = adapter.limits?.[k];
        if (typeof v === 'number') requiredLimits[k] = v;
      }
      const requiredFeatures = ['shader-f16', 'timestamp-query', 'subgroups'].filter((f) => adapter.features?.has(f));
      const device = await adapter.requestDevice({ requiredLimits, requiredFeatures });
      (ort.env.webgpu as any).device = device;
      const info = adapter.info || (await adapter.requestAdapterInfo?.()) || {};
      return {
        vendor: String(info.vendor || ''),
        architecture: String(info.architecture || ''),
        description: String(info.description || ''),
        maxBufferMB: Math.round((requiredLimits.maxBufferSize || 0) / 1048576),
      };
    })().catch((err) => {
      console.warn('[SocialMod] could not prepare a high-performance GPU device:', err);
      return null;
    });
  }
  return deviceP;
}

function getConfig(): Promise<OrtConfig> {
  if (!configP) {
    configP = chrome.runtime
      .sendMessage({ action: 'ORT_CONFIG_GET' })
      .then((c: OrtConfig | undefined) => ({ forceWasm: !!c?.forceWasm, error: c?.error }))
      .catch(() => ({ forceWasm: false }));
  }
  return configP;
}

function configureEnv(): void {
  if (envReady) return;
  envReady = true;
  const isolated = (self as any).crossOriginIsolated === true;
  if (isolated) {
    // Cross-origin isolated (manifest COOP/COEP): load ORT's own glue module so its
    // pthread workers can start, and use most CPU cores
    ort.env.wasm.wasmPaths = {
      wasm: chrome.runtime.getURL('ort/ort-wasm-simd-threaded.asyncify.wasm'),
      mjs: chrome.runtime.getURL('ort/ort-wasm-simd-threaded.asyncify.mjs'),
    };
    ort.env.wasm.numThreads = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1));
  } else {
    // Not isolated: single thread with the bundled glue
    ort.env.wasm.wasmPaths = { wasm: chrome.runtime.getURL('ort/ort-wasm-simd-threaded.asyncify.wasm') };
    ort.env.wasm.numThreads = 1;
  }
  ort.env.wasm.proxy = false;
}

/** True when WebGPU may be tried in this document. */
export async function webgpuAllowed(): Promise<boolean> {
  const cfg = await getConfig();
  if (cfg.forceWasm) return false;
  try {
    const gpu = (navigator as any).gpu;
    return !!(gpu && (await gpu.requestAdapter()));
  } catch {
    return false;
  }
}

export async function createSession(
  model: Uint8Array | ArrayBuffer,
  wantGpu: boolean,
  options: ort.InferenceSession.SessionOptions = {}
): Promise<{ session: ort.InferenceSession; backend: 'webgpu' | 'wasm' }> {
  if (poisoned) throw new Error(`${ORT_RESTART}: engine needs a restart (${poisoned})`);
  configureEnv();
  const bytes = model instanceof Uint8Array ? model : new Uint8Array(model);

  if (wantGpu && (await webgpuAllowed())) {
    const gpu = await prepareGpuDevice();
    if (gpu) console.info('[SocialMod] WebGPU device:', gpu);
    try {
      const session = await exclusive(() =>
        ort.InferenceSession.create(bytes, {
          graphOptimizationLevel: 'all',
          ...options,
          executionProviders: ['webgpu'],
        })
      );
      return { session: guard(session, 'webgpu'), backend: 'webgpu' };
    } catch (err: any) {
      const first = String(err?.message || err).slice(0, 300);
      console.warn('[SocialMod] WebGPU session failed; restarting the ML document on WASM:', err);
      // Persist the real reason and ask the background to recreate this document WASM-only
      await chrome.runtime.sendMessage({ action: 'ORT_WEBGPU_BROKEN', error: first }).catch(() => undefined);
      throw new Error(`${ORT_RESTART}: ${first}`);
    }
  }

  const session = await exclusive(() =>
    ort.InferenceSession.create(bytes, {
      graphOptimizationLevel: 'all',
      ...options,
      executionProviders: ['wasm'],
    })
  ).catch((err) => handleTrap(err, 'wasm'));
  return { session: guard(session, 'wasm'), backend: 'wasm' };
}

export { ort };
