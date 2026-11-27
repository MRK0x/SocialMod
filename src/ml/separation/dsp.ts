/**
 * STFT / iSTFT that reproduce HTDemucs' `_spec` / `_ispec` (PyTorch) exactly:
 * reflect re-padding, torch.stft(center=True, normalized=True, periodic Hann),
 * dropping the Nyquist bin and the 2 guard frames on each side.
 * Pure TypeScript, no DOM: runs in the offscreen document and in Node tests.
 */

export const SAMPLE_RATE = 44100;
export const NFFT = 4096;
export const HOP = 1024;
/** HTDemucs training segment: 7.8 s at 44.1 kHz */
export const SEGMENT = 343980;
export const BINS = NFFT / 2; // 2048 (Nyquist bin dropped)
export const FRAMES = Math.ceil(SEGMENT / HOP); // 336
const PAD = (HOP / 2) * 3; // 1536
const CENTER = NFFT / 2; // 2048
const TOTAL_FRAMES = FRAMES + 4; // torch.stft frames before cropping
const NORM = 1 / Math.sqrt(NFFT); // torch normalized=True

/** In-place iterative radix-2 complex FFT of fixed size. */
class Fft {
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;
  private readonly rev: Uint32Array;

  constructor(private readonly n: number) {
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / n);
      this.sin[i] = Math.sin((2 * Math.PI * i) / n);
    }
    this.rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
  }

  /** inverse=false: X[k] = Σ x[n] e^{-j2πkn/N}; inverse=true: unscaled e^{+j...} */
  public transform(re: Float64Array, im: Float64Array, inverse: boolean): void {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      const j = this.rev[i];
      if (j > i) {
        let t = re[i];
        re[i] = re[j];
        re[j] = t;
        t = im[i];
        im[i] = im[j];
        im[j] = t;
      }
    }
    const sign = inverse ? 1 : -1;
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1;
      const step = n / size;
      for (let start = 0; start < n; start += size) {
        for (let k = 0; k < half; k++) {
          const wr = this.cos[k * step];
          const wi = sign * this.sin[k * step];
          const a = start + k;
          const b = a + half;
          const tr = re[b] * wr - im[b] * wi;
          const ti = re[b] * wi + im[b] * wr;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
  }
}

const fft = new Fft(NFFT);
const WINDOW = (() => {
  const w = new Float64Array(NFFT);
  for (let i = 0; i < NFFT; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / NFFT); // periodic Hann
  return w;
})();

/** torch 'reflect' padding (mirror without repeating the edge sample). */
function reflectPad(x: Float32Array, left: number, right: number): Float32Array {
  const n = x.length;
  const out = new Float32Array(n + left + right);
  out.set(x, left);
  for (let i = 0; i < left; i++) out[left - 1 - i] = x[Math.min(n - 1, i + 1)];
  for (let i = 0; i < right; i++) out[left + n + i] = x[Math.max(0, n - 2 - i)];
  return out;
}

/**
 * HTDemucs `_spec` for one channel of exactly SEGMENT samples.
 * Returns re/im laid out [bin][frame] (BINS x FRAMES), matching tensor layout.
 */
export function demucsSpec(x: Float32Array): { re: Float32Array; im: Float32Array } {
  if (x.length !== SEGMENT) throw new Error(`demucsSpec expects ${SEGMENT} samples`);
  const x1 = reflectPad(x, PAD, PAD + FRAMES * HOP - SEGMENT);
  const x2 = reflectPad(x1, CENTER, CENTER);
  const re = new Float32Array(BINS * FRAMES);
  const im = new Float32Array(BINS * FRAMES);
  const fr = new Float64Array(NFFT);
  const fi = new Float64Array(NFFT);
  for (let f = 0; f < FRAMES; f++) {
    const start = (f + 2) * HOP; // frames 2..2+FRAMES of torch.stft
    for (let i = 0; i < NFFT; i++) {
      fr[i] = x2[start + i] * WINDOW[i];
      fi[i] = 0;
    }
    fft.transform(fr, fi, false);
    for (let k = 0; k < BINS; k++) {
      re[k * FRAMES + f] = fr[k] * NORM;
      im[k * FRAMES + f] = fi[k] * NORM;
    }
  }
  return { re, im };
}

/** Window-square envelope of torch.istft over all TOTAL_FRAMES frames (constant, cached). */
const ENVELOPE = (() => {
  const len = NFFT + HOP * (TOTAL_FRAMES - 1);
  const env = new Float64Array(len);
  for (let t = 0; t < TOTAL_FRAMES; t++) {
    const s = t * HOP;
    for (let i = 0; i < NFFT; i++) env[s + i] += WINDOW[i] * WINDOW[i];
  }
  return env;
})();

/**
 * HTDemucs `_ispec`: complex spectrogram [bin][frame] (BINS x FRAMES) for one
 * channel back to SEGMENT samples. `get(bin, frame)` supplies [re, im].
 */
export function demucsISpec(reAt: (k: number, f: number) => number, imAt: (k: number, f: number) => number): Float32Array {
  const olaLen = NFFT + HOP * (TOTAL_FRAMES - 1);
  const ola = new Float64Array(olaLen);
  const fr = new Float64Array(NFFT);
  const fi = new Float64Array(NFFT);
  const scale = Math.sqrt(NFFT) / NFFT; // undo normalized=True, and 1/N of the inverse DFT
  for (let f = 0; f < FRAMES; f++) {
    // Build the full Hermitian spectrum; bin 2048 (Nyquist) is zero-padded as in _ispec
    for (let k = 0; k < BINS; k++) {
      fr[k] = reAt(k, f);
      fi[k] = imAt(k, f);
    }
    fr[BINS] = 0;
    fi[BINS] = 0;
    fi[0] = 0; // irfft ignores the imaginary part of DC
    for (let k = 1; k < BINS; k++) {
      fr[NFFT - k] = fr[k];
      fi[NFFT - k] = -fi[k];
    }
    fft.transform(fr, fi, true);
    const s = (f + 2) * HOP; // two zero guard frames precede the real ones
    for (let i = 0; i < NFFT; i++) ola[s + i] += fr[i] * scale * WINDOW[i];
  }
  // torch.istft(center=True): drop n_fft/2, then _ispec drops its own reflect pad
  const out = new Float32Array(SEGMENT);
  const offset = CENTER + PAD;
  for (let i = 0; i < SEGMENT; i++) {
    const e = ENVELOPE[offset + i];
    out[i] = e > 1e-11 ? ola[offset + i] / e : 0;
  }
  return out;
}
