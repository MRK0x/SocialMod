/** Fetching and decoding media inside the offscreen document (extension origin, host permissions). */

export const MAX_VIDEO_BYTES = 40 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
export const TARGET_RATE = 16000;

export async function fetchBytes(url: string, maxBytes: number): Promise<ArrayBuffer> {
  if (!/^(https:|data:)/.test(url)) throw new Error('Only https: and data: URLs are allowed');
  const res = await fetch(url, { credentials: 'omit' });
  if (!res.ok) throw new Error(`Fetch failed (${res.status})`);
  const declared = Number(res.headers.get('content-length') || 0);
  if (declared > maxBytes) throw new Error(`Media too large (${Math.round(declared / 1048576)} MB)`);
  const buf = await res.arrayBuffer();
  if (buf.byteLength > maxBytes) throw new Error(`Media too large (${Math.round(buf.byteLength / 1048576)} MB)`);
  return buf;
}

/**
 * Decodes the audio track of an mp4 and returns 16 kHz mono samples.
 * OfflineAudioContext is used for both decoding and resampling, so no
 * autoplay/user-gesture policy applies.
 */
export async function decodeTo16kMono(bytes: ArrayBuffer, maxSeconds: number): Promise<{ samples: Float32Array; durationSec: number }> {
  const decoder = new OfflineAudioContext(1, 1, 44100);
  let decoded: AudioBuffer;
  try {
    decoded = await decoder.decodeAudioData(bytes);
  } catch {
    throw new Error('No decodable audio track in this video');
  }
  const seconds = Math.max(0, Math.min(decoded.duration, maxSeconds));
  const length = Math.max(1, Math.ceil(seconds * TARGET_RATE));
  const offline = new OfflineAudioContext(1, length, TARGET_RATE);
  const src = offline.createBufferSource();
  src.buffer = decoded; // channel count 1 on the context down-mixes to mono
  src.connect(offline.destination);
  src.start(0);
  const rendered = await offline.startRendering();
  return { samples: rendered.getChannelData(0).slice(0, length), durationSec: seconds };
}

export function encodeWav16(samples: Float32Array, sampleRate = TARGET_RATE): Uint8Array {
  const bytesPerSample = 2;
  const dataSize = samples.length * bytesPerSample;
  const buf = new ArrayBuffer(44 + dataSize);
  const v = new DataView(buf);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  v.setUint32(4, 36 + dataSize, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * bytesPerSample, true);
  v.setUint16(32, bytesPerSample, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, dataSize, true);
  let o = 44;
  for (let i = 0; i < samples.length; i++, o += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buf);
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(binary);
}
