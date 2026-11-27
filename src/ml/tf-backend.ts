import * as faceapi from '@vladmandic/face-api';

/** One tfjs copy for everything: the build that ships inside @vladmandic/face-api. */
export const tf: any = (faceapi as any).tf;

let ready: Promise<string> | null = null;

/** WebGL first, CPU fallback. The wasm backend is deliberately never selected. */
export function ensureTf(): Promise<string> {
  if (!ready) {
    ready = (async () => {
      for (const backend of ['webgl', 'cpu']) {
        try {
          if (await tf.setBackend(backend)) {
            await tf.ready();
            return backend;
          }
        } catch {
          // try the next backend
        }
      }
      throw new Error('No TensorFlow.js backend available');
    })();
  }
  return ready;
}
