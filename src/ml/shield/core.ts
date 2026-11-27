/**
 * Content shield core: person detection (D-FINE nano, COCO) + zero-shot
 * understanding per person (CLIP ViT-B/32 vision encoder vs precomputed prompt
 * embeddings). Pure logic, no DOM: the same code runs in the extension's
 * offscreen document (onnxruntime-web) and in Node tests (onnxruntime-node).
 */
import { ALL_PROMPTS, EMBED_DIM, GROUPS } from './prompts';
import { TEXT_EMBEDS_B64, TEXT_EMBEDS_COUNT } from './text-embeds';

// ───────────────────────── platform seams ─────────────────────────

export interface Rgba {
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

/** Image access implemented per platform (OffscreenCanvas in the browser, jpeg-js in tests). */
export interface ImageOps {
  width: number;
  height: number;
  /** Region in source pixels, stretched to w×h. */
  stretch(sx: number, sy: number, sw: number, sh: number, w: number, h: number): Rgba | Promise<Rgba>;
  /** Region in source pixels, aspect kept, letterboxed onto a size×size square. */
  square(sx: number, sy: number, sw: number, sh: number, size: number): Rgba | Promise<Rgba>;
}

export interface TensorLike {
  data: ArrayLike<number>;
  dims: readonly number[];
}

/** Minimal surface shared by onnxruntime-web and onnxruntime-node sessions. */
export interface SessionLike {
  run(feeds: Record<string, unknown>): Promise<Record<string, TensorLike>>;
}

export type TensorFactory = (type: 'float32', data: Float32Array, dims: number[]) => unknown;

export interface ShieldModels {
  detector: SessionLike;
  clip: SessionLike;
  tensor: TensorFactory;
}

// ───────────────────────── result shape (offscreen op 'analyzePeople') ─────────────────────────

export type PersonLabel = 'woman' | 'man' | 'unknown';
export type Box = [number, number, number, number]; // normalised x, y, w, h

export interface PersonResult {
  box: Box;
  label: PersonLabel;
  /** Detector confidence × label confidence */
  score: number;
  /** P(woman | woman or man) from the prompt ensemble, for diagnostics */
  womanRatio: number;
}

export interface PeopleAnalysis {
  people: PersonResult[];
  drawing: boolean;
  verdict: 'blur' | 'show';
  /** Normalised boxes the page should cover ([0,0,1,1] = whole media) */
  regions: Box[];
  /** Whole-image ensemble masses, for diagnostics */
  scene: { woman: number; man: number; other: number; drawing: number };
  ms: number;
}

export interface AnalyzeOptions {
  /** Which people to cover */
  target: 'women' | 'men' | 'both';
  /** Cover people the model cannot decide on */
  strict: boolean;
}

// ───────────────────────── tuning (calibrated, see report) ─────────────────────────

export const TUNING = {
  detectorSize: 640,
  personThreshold: 0.3,
  /** Smaller boxes are noise for covering purposes (fraction of image area) */
  minPersonArea: 0.0025,
  /** People classified individually; any extra detections count as 'unknown' */
  maxPeople: 8,
  /** Below this share of the image a person is too small to judge: 'unknown' without a CLIP run */
  minClassifyArea: 0.012,
  nmsIou: 0.6,
  clipSize: 224,
  cropPad: 0.12,
  /** Softmax temperature of CLIP (logit_scale = 100) */
  logitScale: 100,
  /** ratio = P(woman) / (P(woman) + P(man)) */
  womanAt: 0.62,
  manAt: 0.38,
  /** Ensemble mass on non-person prompts above which a detection is ignored (mannequin, statue...) */
  otherAt: 0.6,
  /** Whole-image fallback when the detector found nobody (illustrations, tiny figures) */
  wholeWomanAt: 0.7,
  /** The fallback needs strong evidence: split scenes (pets, crowds far away) must not blur whole images */
  wholePersonMass: 0.7,
  /** CLIP rates many real photos 0.8-0.9 "drawing": informational flag only, kept conservative */
  drawingAt: 0.93,
  /** Luma standard deviation below which an image is treated as blank/uniform */
  minWholeLumaStd: 14,
  regionPad: 0.06,
};

const PERSON_CLASS = 0; // COCO "person"
const CLIP_MEAN = [0.48145466, 0.4578275, 0.40821073];
const CLIP_STD = [0.26862954, 0.26130258, 0.27577711];

let textMatrix: Float32Array | null = null;
function text(): Float32Array {
  if (!textMatrix) {
    if (TEXT_EMBEDS_COUNT !== ALL_PROMPTS.length) {
      throw new Error('text-embeds.ts is out of date: regenerate it from prompts.ts');
    }
    // atob exists in browsers and in Node 16+
    const bin = atob(TEXT_EMBEDS_B64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    textMatrix = new Float32Array(bytes.buffer);
  }
  return textMatrix;
}

// ───────────────────────── detection ─────────────────────────

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

function iou(a: Box, b: Box): number {
  const x1 = Math.max(a[0], b[0]);
  const y1 = Math.max(a[1], b[1]);
  const x2 = Math.min(a[0] + a[2], b[0] + b[2]);
  const y2 = Math.min(a[1] + a[3], b[1] + b[3]);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a[2] * a[3] + b[2] * b[3] - inter;
  return union > 0 ? inter / union : 0;
}

export async function detectPeople(img: ImageOps, models: ShieldModels): Promise<Array<{ box: Box; score: number }>> {
  const S = TUNING.detectorSize;
  const rgba = await img.stretch(0, 0, img.width, img.height, S, S);
  // RTDetrImageProcessor: resize to 640×640, rescale to 0..1, no normalisation
  const plane = S * S;
  const input = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i++) {
    input[i] = rgba.data[i * 4] / 255;
    input[plane + i] = rgba.data[i * 4 + 1] / 255;
    input[2 * plane + i] = rgba.data[i * 4 + 2] / 255;
  }
  const out = await models.detector.run({ pixel_values: models.tensor('float32', input, [1, 3, S, S]) });
  const logits = out.logits.data;
  const boxes = out.pred_boxes.data;
  const numClasses = out.logits.dims[2];
  const queries = out.logits.dims[1];

  const found: Array<{ box: Box; score: number }> = [];
  for (let q = 0; q < queries; q++) {
    const score = sigmoid(logits[q * numClasses + PERSON_CLASS]);
    if (score < TUNING.personThreshold) continue;
    const cx = boxes[q * 4];
    const cy = boxes[q * 4 + 1];
    const w = boxes[q * 4 + 2];
    const h = boxes[q * 4 + 3];
    const box: Box = [
      Math.max(0, cx - w / 2),
      Math.max(0, cy - h / 2),
      Math.min(1, w),
      Math.min(1, h),
    ];
    box[2] = Math.min(box[2], 1 - box[0]);
    box[3] = Math.min(box[3], 1 - box[1]);
    if (box[2] * box[3] < TUNING.minPersonArea) continue;
    found.push({ box, score });
  }
  found.sort((a, b) => b.score - a.score);
  const kept: typeof found = [];
  for (const f of found) {
    if (kept.every((k) => iou(k.box, f.box) < TUNING.nmsIou)) kept.push(f);
  }
  return kept;
}

// ───────────────────────── understanding (CLIP zero-shot) ─────────────────────────

interface Ensemble {
  woman: number;
  man: number;
  other: number;
  drawing: number;
}

function toClipInput(images: Rgba[]): Float32Array {
  const S = TUNING.clipSize;
  const plane = S * S;
  const out = new Float32Array(images.length * 3 * plane);
  images.forEach((img, n) => {
    const base = n * 3 * plane;
    for (let i = 0; i < plane; i++) {
      out[base + i] = (img.data[i * 4] / 255 - CLIP_MEAN[0]) / CLIP_STD[0];
      out[base + plane + i] = (img.data[i * 4 + 1] / 255 - CLIP_MEAN[1]) / CLIP_STD[1];
      out[base + 2 * plane + i] = (img.data[i * 4 + 2] / 255 - CLIP_MEAN[2]) / CLIP_STD[2];
    }
  });
  return out;
}

function softmaxGroupMass(sims: number[], from: number, to: number): number[] {
  // Softmax over a contiguous slice [from, to) of the prompt list
  let max = -Infinity;
  for (let i = from; i < to; i++) max = Math.max(max, sims[i] * TUNING.logitScale);
  const exps: number[] = [];
  let sum = 0;
  for (let i = from; i < to; i++) {
    const e = Math.exp(sims[i] * TUNING.logitScale - max);
    exps.push(e);
    sum += e;
  }
  return exps.map((e) => e / sum);
}

function ensembleFor(embedding: ArrayLike<number>, offset: number): Ensemble {
  const T = text();
  let norm = 0;
  for (let j = 0; j < EMBED_DIM; j++) norm += embedding[offset + j] ** 2;
  norm = Math.sqrt(norm) || 1;
  const sims: number[] = new Array(ALL_PROMPTS.length);
  for (let p = 0; p < ALL_PROMPTS.length; p++) {
    let dot = 0;
    for (let j = 0; j < EMBED_DIM; j++) dot += (embedding[offset + j] / norm) * T[p * EMBED_DIM + j];
    sims[p] = dot;
  }
  // Person question: softmax across woman + man + other prompts together
  const personProbs = softmaxGroupMass(sims, GROUPS.woman[0], GROUPS.other[1]);
  const mass = (range: readonly [number, number]) => {
    let s = 0;
    for (let i = range[0]; i < range[1]; i++) s += personProbs[i - GROUPS.woman[0]];
    return s;
  };
  // Style question: drawing vs photo, its own softmax
  const styleProbs = softmaxGroupMass(sims, GROUPS.drawing[0], GROUPS.photo[1]);
  let drawing = 0;
  for (let i = GROUPS.drawing[0]; i < GROUPS.drawing[1]; i++) drawing += styleProbs[i - GROUPS.drawing[0]];
  return { woman: mass(GROUPS.woman), man: mass(GROUPS.man), other: mass(GROUPS.other), drawing };
}

async function embed(crops: Rgba[], models: ShieldModels): Promise<Ensemble[]> {
  if (!crops.length) return [];
  const S = TUNING.clipSize;
  const out = await models.clip.run({
    pixel_values: models.tensor('float32', toClipInput(crops), [crops.length, 3, S, S]),
  });
  const e = out.image_embeds;
  return crops.map((_, i) => ensembleFor(e.data, i * EMBED_DIM));
}

function lumaStd(img: Rgba): number {
  let sum = 0;
  let sq = 0;
  const n = img.width * img.height;
  for (let i = 0; i < n; i++) {
    const y = 0.299 * img.data[i * 4] + 0.587 * img.data[i * 4 + 1] + 0.114 * img.data[i * 4 + 2];
    sum += y;
    sq += y * y;
  }
  const mean = sum / n;
  return Math.sqrt(Math.max(0, sq / n - mean * mean));
}

function padBox(b: Box, pad: number): Box {
  const x = Math.max(0, b[0] - b[2] * pad);
  const y = Math.max(0, b[1] - b[3] * pad);
  const x2 = Math.min(1, b[0] + b[2] * (1 + pad));
  const y2 = Math.min(1, b[1] + b[3] * (1 + pad));
  return [x, y, x2 - x, y2 - y];
}

function labelOf(e: Ensemble): { label: PersonLabel; ratio: number; conf: number } {
  const ratio = e.woman / Math.max(1e-6, e.woman + e.man);
  if (ratio >= TUNING.womanAt) return { label: 'woman', ratio, conf: ratio };
  if (ratio <= TUNING.manAt) return { label: 'man', ratio, conf: 1 - ratio };
  return { label: 'unknown', ratio, conf: 0.5 };
}

// ───────────────────────── full analysis ─────────────────────────

export async function analyzePeople(img: ImageOps, models: ShieldModels, opts: AnalyzeOptions): Promise<PeopleAnalysis> {
  const t0 = Date.now();
  const allDetections = await detectPeople(img, models);
  // Largest people first: they matter most and are the most reliable to judge
  const bySize = [...allDetections].sort((a, b) => b.box[2] * b.box[3] - a.box[2] * a.box[3]);
  const judgeable = bySize.filter((d) => d.box[2] * d.box[3] >= TUNING.minClassifyArea);
  const detections = judgeable.slice(0, TUNING.maxPeople);
  const overflow = bySize.filter((d) => !detections.includes(d));

  // One CLIP batch: every person crop + the whole image (style + missed people)
  const crops: Rgba[] = [];
  for (const d of detections) {
    const p = padBox(d.box, TUNING.cropPad);
    crops.push(await img.square(p[0] * img.width, p[1] * img.height, p[2] * img.width, p[3] * img.height, TUNING.clipSize));
  }
  crops.push(await img.square(0, 0, img.width, img.height, TUNING.clipSize));
  const ens = await embed(crops, models);
  const whole = ens[ens.length - 1];

  const people: PersonResult[] = [];
  detections.forEach((d, i) => {
    const e = ens[i];
    if (e.other >= TUNING.otherAt) return; // mannequin / statue / poster object
    const l = labelOf(e);
    people.push({ box: d.box, label: l.label, score: Number((d.score * l.conf).toFixed(3)), womanRatio: Number(l.ratio.toFixed(3)) });
  });
  // Crowds: people beyond the classification budget are not guessed, they are 'unknown'
  for (const d of overflow) people.push({ box: d.box, label: 'unknown', score: Number(d.score.toFixed(3)), womanRatio: 0.5 });

  const drawing = whole.drawing >= TUNING.drawingAt;
  const covers = (label: PersonLabel) =>
    label === 'unknown'
      ? opts.strict
      : opts.target === 'both' || (opts.target === 'women' && label === 'woman') || (opts.target === 'men' && label === 'man');

  const regions: Box[] = people.filter((p) => covers(p.label)).map((p) => padBox(p.box, TUNING.regionPad));

  // Nobody detected but the whole image clearly shows a person (illustration, tiny or partial figure)
  // (near-uniform images such as black frames or masks are excluded: CLIP pairs "black" with niqab/abaya)
  if (!people.length && lumaStd(crops[crops.length - 1]) >= TUNING.minWholeLumaStd) {
    const personMass = whole.woman + whole.man;
    if (personMass >= TUNING.wholePersonMass) {
      const ratio = whole.woman / Math.max(1e-6, personMass);
      // Only a clear label covers the whole media; 'unknown' never does here (no detection to back it)
      const label: PersonLabel | null = ratio >= TUNING.wholeWomanAt ? 'woman' : ratio <= 1 - TUNING.wholeWomanAt ? 'man' : null;
      if (label && covers(label)) regions.push([0, 0, 1, 1]);
    }
  }

  const r3 = (n: number) => Number(n.toFixed(3));
  return {
    people,
    drawing,
    verdict: regions.length ? 'blur' : 'show',
    regions,
    scene: { woman: r3(whole.woman), man: r3(whole.man), other: r3(whole.other), drawing: r3(whole.drawing) },
    ms: Date.now() - t0,
  };
}
