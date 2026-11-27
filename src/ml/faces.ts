import * as faceapi from '@vladmandic/face-api';
import { ensureTf } from './tf-backend';
import type { ImageVerdict } from '../core/ml-client';

const MAX_SIDE = 640;
let loaded: Promise<void> | null = null;

function loadModels(): Promise<void> {
  if (!loaded) {
    loaded = (async () => {
      await ensureTf();
      const base = chrome.runtime.getURL('models/face');
      await Promise.all([faceapi.nets.tinyFaceDetector.loadFromUri(base), faceapi.nets.ageGenderNet.loadFromUri(base)]);
    })().catch((err) => {
      loaded = null;
      throw err;
    });
  }
  return loaded;
}

function toCanvas(bitmap: ImageBitmap): HTMLCanvasElement {
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export async function classifyFaces(bitmap: ImageBitmap, mode: 'people' | 'women', strict: boolean): Promise<ImageVerdict> {
  await loadModels();
  const canvas = toCanvas(bitmap);
  const options = new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.4 });

  if (mode === 'people') {
    const dets = await faceapi.detectAllFaces(canvas, options);
    return { faces: dets.length, women: 0, men: 0, uncertain: 0, verdict: dets.length > 0 ? 'blur' : 'show' };
  }

  const results = await faceapi.detectAllFaces(canvas, options).withAgeAndGender();
  let women = 0;
  let men = 0;
  let uncertain = 0;
  for (const r of results) {
    const pFemale = r.gender === 'female' ? r.genderProbability : 1 - r.genderProbability;
    if (pFemale >= 0.6) women++;
    else if (pFemale <= 0.4) men++;
    else uncertain++;
  }
  const blur = women > 0 || (strict && uncertain > 0);
  return { faces: results.length, women, men, uncertain, verdict: blur ? 'blur' : 'show' };
}
