import { BINS, FRAMES, SEGMENT, demucsISpec, demucsSpec } from './dsp';

/**
 * HTDemucs vocal separation driver (model: Ghilda/htdemucs-onnx).
 *
 * Model I/O (fixed segment of 7.8 s @ 44.1 kHz stereo):
 *   in  mix  [1, 2, 343980]          raw waveform
 *   in  mag  [1, 4, 2048, 336]       un-normalised CAC STFT [L.re, L.im, R.re, R.im]
 *   out freq [1, 4, 4, 2048, 336]    per-source CAC spectrogram (denormalised)
 *   out time [1, 4, 2, 343980]       per-source waveform (denormalised)
 * source order: drums, bass, other, vocals.  vocals = time[3] + iSTFT(freq[3])
 *
 * Long inputs follow demucs.apply_model: 25 % overlap, centred context padding
 * for the last chunk, triangular weights and normalised overlap-add.
 */

export const SOURCES = ['drums', 'bass', 'other', 'vocals'] as const;
export type SourceName = (typeof SOURCES)[number];
const VOCALS = 3;
const OVERLAP = 0.25;

export interface DemucsOutputs {
  freq: Float32Array;
  time: Float32Array;
}

/** Runs one segment through the ONNX graph (onnxruntime-web or -node). */
export type DemucsRunner = (mix: Float32Array, mag: Float32Array) => Promise<DemucsOutputs>;

export interface StereoBuffer {
  left: Float32Array;
  right: Float32Array;
}

const WEIGHT = (() => {
  // torch.cat([arange(1, L//2+1), arange(L - L//2, 0, -1)]) / max
  const w = new Float32Array(SEGMENT);
  const half = Math.floor(SEGMENT / 2);
  for (let i = 0; i < half; i++) w[i] = i + 1;
  for (let i = 0; i < SEGMENT - half; i++) w[half + i] = SEGMENT - half - i;
  let max = 0;
  for (let i = 0; i < SEGMENT; i++) max = Math.max(max, w[i]);
  for (let i = 0; i < SEGMENT; i++) w[i] /= max;
  return w;
})();

/** Prepares the two model inputs for one SEGMENT-long stereo window. */
export function prepareInputs(left: Float32Array, right: Float32Array): { mix: Float32Array; mag: Float32Array } {
  const mix = new Float32Array(2 * SEGMENT);
  mix.set(left, 0);
  mix.set(right, SEGMENT);
  const plane = BINS * FRAMES;
  const mag = new Float32Array(4 * plane);
  const l = demucsSpec(left);
  const r = demucsSpec(right);
  mag.set(l.re, 0);
  mag.set(l.im, plane);
  mag.set(r.re, 2 * plane);
  mag.set(r.im, 3 * plane);
  return { mix, mag };
}

/** Reconstructs one source (stereo, SEGMENT samples) from the model outputs. */
export function reconstructSource(out: DemucsOutputs, source: number): StereoBuffer {
  const plane = BINS * FRAMES;
  const chans: Float32Array[] = [];
  for (let ch = 0; ch < 2; ch++) {
    const reBase = (source * 4 + ch * 2) * plane;
    const imBase = reBase + plane;
    const spec = demucsISpec(
      (k, f) => out.freq[reBase + k * FRAMES + f],
      (k, f) => out.freq[imBase + k * FRAMES + f]
    );
    const tBase = (source * 2 + ch) * SEGMENT;
    for (let i = 0; i < SEGMENT; i++) spec[i] += out.time[tBase + i];
    chans.push(spec);
  }
  return { left: chans[0], right: chans[1] };
}

/** Copies [start, start+SEGMENT) of a channel, zero outside the signal. */
function window(x: Float32Array, start: number): Float32Array {
  const out = new Float32Array(SEGMENT);
  const from = Math.max(0, start);
  const to = Math.min(x.length, start + SEGMENT);
  if (to > from) out.set(x.subarray(from, to), from - start);
  return out;
}

/**
 * Separates the requested sources from a full-length stereo signal.
 * `onProgress(done, total)` is called after each segment.
 */
export async function separate(
  input: StereoBuffer,
  run: DemucsRunner,
  sources: number[] = [VOCALS],
  onProgress?: (done: number, total: number) => void,
  shouldAbort?: () => boolean
): Promise<StereoBuffer[]> {
  const length = input.left.length;
  const stride = Math.floor((1 - OVERLAP) * SEGMENT);
  const offsets: number[] = [];
  for (let o = 0; o < length; o += stride) offsets.push(o);

  const acc = sources.map(() => ({ left: new Float32Array(length), right: new Float32Array(length) }));
  const sumWeight = new Float32Array(length);

  for (let n = 0; n < offsets.length; n++) {
    if (shouldAbort?.()) throw new Error('Separation cancelled');
    const offset = offsets[n];
    const chunkLen = Math.min(SEGMENT, length - offset);
    // demucs TensorChunk.padded: centre the real chunk, fill context from the neighbours
    const delta = SEGMENT - chunkLen;
    const start = offset - Math.floor(delta / 2);
    const { mix, mag } = prepareInputs(window(input.left, start), window(input.right, start));
    const out = await run(mix, mag);
    const trim = Math.floor(delta / 2); // center_trim back to chunkLen

    sources.forEach((s, si) => {
      const src = reconstructSource(out, s);
      const dst = acc[si];
      for (let i = 0; i < chunkLen; i++) {
        const w = WEIGHT[i];
        dst.left[offset + i] += w * src.left[trim + i];
        dst.right[offset + i] += w * src.right[trim + i];
      }
    });
    for (let i = 0; i < chunkLen; i++) sumWeight[offset + i] += WEIGHT[i];
    onProgress?.(n + 1, offsets.length);
  }

  for (const buf of acc) {
    for (let i = 0; i < length; i++) {
      const w = sumWeight[i] || 1;
      buf.left[i] /= w;
      buf.right[i] /= w;
    }
  }
  return acc;
}

export const VOCALS_INDEX = VOCALS;
