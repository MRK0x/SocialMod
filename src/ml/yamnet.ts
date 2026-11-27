import { tf, ensureTf } from './tf-backend';
import { TARGET_RATE } from './media';
import type { AudioVerdict } from '../core/ml-client';

type Sensitivity = 'low' | 'medium' | 'high';

/** Per-frame score needed to count a 0.96 s frame as music / singing. */
const FRAME_THRESHOLD: Record<Sensitivity, number> = { low: 0.4, medium: 0.25, high: 0.15 };
/** Share of music frames needed for the whole clip to be 'music'. */
const SHARE_THRESHOLD: Record<Sensitivity, number> = { low: 0.5, medium: 0.35, high: 0.2 };
const SPEECH_THRESHOLD = 0.3;

/** Non-musical sounds that sit inside AudioSet's music block. */
const NON_MUSICAL = new Set([
  'Bell',
  'Church bell',
  'Jingle bell',
  'Bicycle bell',
  'Tuning fork',
  'Chime',
  'Wind chime',
  'Change ringing (campanology)',
  'Singing bowl',
  'Shofar',
]);
/** Voice-only classes reported as singing, not as instrumental music. */
const SINGING = new Set([
  'Singing',
  'Choir',
  'Yodeling',
  'Child singing',
  'Synthetic singing',
  'Rapping',
  'Humming',
  'Beatboxing',
  'Vocal music',
  'A capella',
]);
// 'Chant' and 'Mantra' are left out of both groups so recitation is not flagged as music.

interface ClassIndex {
  music: number;
  otherMusic: number[];
  singing: number[];
  speech: number;
}

let modelPromise: Promise<{ model: any; idx: ClassIndex }> | null = null;

function parseCsv(text: string): string[] {
  // index,mid,display_name (display_name may be quoted and contain commas)
  const names: string[] = [];
  for (const line of text.split(/\r?\n/).slice(1)) {
    if (!line.trim()) continue;
    const m = line.match(/^(\d+),([^,]*),(.*)$/);
    if (!m) continue;
    names[Number(m[1])] = m[3].replace(/^"|"$/g, '').trim();
  }
  return names;
}

function buildIndex(names: string[]): ClassIndex {
  const find = (n: string) => {
    const i = names.indexOf(n);
    if (i < 0) throw new Error(`YAMNet class "${n}" not found in class map`);
    return i;
  };
  const music = find('Music');
  const last = find('Scary music'); // end of AudioSet's music block (instruments, genres, moods)
  const otherMusic: number[] = [];
  for (let i = music + 1; i <= last; i++) {
    const n = names[i];
    if (!n || NON_MUSICAL.has(n) || SINGING.has(n)) continue;
    otherMusic.push(i);
  }
  const singing = names.map((n, i) => (SINGING.has(n) ? i : -1)).filter((i) => i >= 0);
  return { music, otherMusic, singing, speech: find('Speech') };
}

function load(): Promise<{ model: any; idx: ClassIndex }> {
  if (!modelPromise) {
    modelPromise = (async () => {
      await ensureTf();
      const base = chrome.runtime.getURL('models/yamnet/');
      const csvRes = await fetch(`${base}yamnet_class_map.csv`).catch(() => null);
      if (!csvRes || !csvRes.ok) {
        throw new Error('YAMNet model is not bundled in this build (models/yamnet missing)');
      }
      const idx = buildIndex(parseCsv(await csvRes.text()));
      const model = await tf.loadGraphModel(`${base}model.json`);
      return { model, idx };
    })().catch((err) => {
      modelPromise = null; // allow a retry later
      throw err;
    });
  }
  return modelPromise;
}

/** Runs YAMNet over 16 kHz mono audio in 10 s chunks and summarises frame classes. */
export async function classifyMusic(samples: Float32Array, sensitivity: Sensitivity): Promise<AudioVerdict> {
  const { model, idx } = await load();
  const CHUNK = TARGET_RATE * 10;
  const MIN = 15600; // one 0.975 s analysis window

  let frames = 0;
  let musicFrames = 0;
  let singingFrames = 0;
  let speechFrames = 0;
  const frameThr = FRAME_THRESHOLD[sensitivity];

  for (let start = 0; start < samples.length; start += CHUNK) {
    let chunk = samples.subarray(start, Math.min(samples.length, start + CHUNK));
    if (chunk.length < MIN) {
      if (chunk.length < TARGET_RATE * 0.3) break; // tail too short to matter
      const padded = new Float32Array(MIN);
      padded.set(chunk);
      chunk = padded;
    }
    const scores: Float32Array = tf.tidy(() => {
      const out = model.predict(tf.tensor1d(chunk));
      const s = Array.isArray(out) ? out[0] : out;
      return s.dataSync() as Float32Array;
    });
    const n = Math.floor(scores.length / 521);
    for (let f = 0; f < n; f++) {
      const row = scores.subarray(f * 521, (f + 1) * 521);
      // Top-3 sum of instrument/genre classes: robust without letting
      // 130 tiny scores add up to a false positive
      let a = 0;
      let b = 0;
      let c = 0;
      for (const i of idx.otherMusic) {
        const v = row[i];
        if (v > a) {
          c = b;
          b = a;
          a = v;
        } else if (v > b) {
          c = b;
          b = v;
        } else if (v > c) {
          c = v;
        }
      }
      const musicScore = Math.max(row[idx.music], Math.min(1, a + b + c));
      let singingScore = 0;
      for (const i of idx.singing) singingScore = Math.max(singingScore, row[i]);

      frames++;
      if (musicScore >= frameThr) musicFrames++;
      if (singingScore >= frameThr) singingFrames++;
      if (row[idx.speech] >= SPEECH_THRESHOLD) speechFrames++;
    }
  }

  if (frames === 0) return { music: 0, singing: 0, speech: 0, verdict: 'unknown' };
  const music = musicFrames / frames;
  return {
    music,
    singing: singingFrames / frames,
    speech: speechFrames / frames,
    verdict: music >= SHARE_THRESHOLD[sensitivity] ? 'music' : 'clean',
  };
}
