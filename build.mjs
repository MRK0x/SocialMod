import * as esbuild from 'esbuild';
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';

const outdir = 'dist';

if (fs.existsSync(outdir)) {
  fs.rmSync(outdir, { recursive: true, force: true });
}
fs.mkdirSync(outdir, { recursive: true });
fs.mkdirSync(path.join(outdir, 'popup'), { recursive: true });
fs.mkdirSync(path.join(outdir, 'sidepanel'), { recursive: true });
fs.mkdirSync(path.join(outdir, 'sidepanel', 'fonts'), { recursive: true });
fs.mkdirSync(path.join(outdir, 'icons'), { recursive: true });
fs.mkdirSync(path.join(outdir, 'offscreen'), { recursive: true });

await esbuild.build({
  entryPoints: {
    interceptor: 'src/entrypoints/interceptor.ts',
    content: 'src/entrypoints/content.ts',
    background: 'src/entrypoints/background.ts',
    'popup/popup': 'src/popup/popup.ts',
    'sidepanel/main': 'src/sidepanel/main.ts',
    'offscreen/offscreen': 'src/offscreen/offscreen.ts',
    aistudio: 'src/entrypoints/aistudio.ts',
  },
  bundle: true,
  outdir,
  format: 'iife',
  target: ['chrome114', 'firefox115'],
  // onnxruntime-web (offscreen Clean Audio) reads import.meta.url, which iife output lacks.
  // Its wasm path is set explicitly at runtime; this only gives it a valid base URL.
  define: { 'import.meta.url': 'self.location.href' },
  sourcemap: false,
  minify: false,
  logLevel: 'info',
});

fs.copyFileSync('src/manifest.json', path.join(outdir, 'manifest.json'));
// MCP tool snapshot for the local SocialMod MCP server (one source of truth)
fs.copyFileSync('src/mcp/tools.json', 'companion/socialmod-mcp/tools.json');
fs.copyFileSync('src/popup/index.html', path.join(outdir, 'popup', 'index.html'));
fs.copyFileSync('src/popup/style.css', path.join(outdir, 'popup', 'style.css'));
fs.copyFileSync('src/sidepanel/index.html', path.join(outdir, 'sidepanel', 'index.html'));
fs.copyFileSync('src/sidepanel/tokens.css', path.join(outdir, 'sidepanel', 'tokens.css'));
fs.copyFileSync('src/sidepanel/style.css', path.join(outdir, 'sidepanel', 'style.css'));
for (const fontFile of fs.readdirSync('src/sidepanel/fonts')) {
  fs.copyFileSync(path.join('src/sidepanel/fonts', fontFile), path.join(outdir, 'sidepanel', 'fonts', fontFile));
}
fs.copyFileSync('src/offscreen/offscreen.html', path.join(outdir, 'offscreen', 'offscreen.html'));

// onnxruntime-web WebAssembly runtime for Clean Audio (code must ship inside the extension: MV3)
fs.mkdirSync(path.join(outdir, 'ort'), { recursive: true });
fs.copyFileSync(
  'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm',
  path.join(outdir, 'ort', 'ort-wasm-simd-threaded.asyncify.wasm')
);
// Threaded CPU path: the glue module ORT imports (and its pthread workers load)
fs.copyFileSync(
  'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs',
  path.join(outdir, 'ort', 'ort-wasm-simd-threaded.asyncify.mjs')
);

// ── On-device ML models (data, bundled: MV3 forbids remote code, models are fetched once at build time) ──
const MODEL_CACHE = '.model-cache';
const YAMNET_BASE = 'https://tfhub.dev/google/tfjs-model/yamnet/tfjs/1';
const YAMNET_CLASSES =
  'https://raw.githubusercontent.com/tensorflow/models/master/research/audioset/yamnet/yamnet_class_map.csv';

async function download(url, dest) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
}

/** Expected byte length of all weights listed in a TF.js weights manifest. */
function expectedWeightBytes(manifest) {
  const dtypeBytes = { float32: 4, int32: 4, bool: 1, uint8: 1, uint16: 2, float16: 2 };
  let total = 0;
  for (const group of manifest) {
    for (const w of group.weights) {
      const n = (w.shape || []).reduce((a, b) => a * b, 1);
      const b = w.quantization ? dtypeBytes[w.quantization.dtype] : dtypeBytes[w.dtype] ?? 4;
      total += n * b;
    }
  }
  return total;
}

async function ensureYamnet() {
  const dir = path.join(MODEL_CACHE, 'yamnet');
  fs.mkdirSync(dir, { recursive: true });
  const modelPath = path.join(dir, 'model.json');
  if (!fs.existsSync(modelPath)) await download(`${YAMNET_BASE}/model.json?tfjs-format=file`, modelPath);
  const model = JSON.parse(fs.readFileSync(modelPath, 'utf8'));
  const shards = model.weightsManifest.flatMap((g) => g.paths);
  for (const shard of shards) {
    const dest = path.join(dir, shard);
    // Shards live next to model.json on TF Hub; each needs its own (signed) redirect
    if (!fs.existsSync(dest)) await download(`${YAMNET_BASE}/${shard}?tfjs-format=file`, dest);
  }
  const actual = shards.reduce((sum, s) => sum + fs.statSync(path.join(dir, s)).size, 0);
  const expected = expectedWeightBytes(model.weightsManifest);
  if (actual !== expected) {
    for (const s of shards) fs.rmSync(path.join(dir, s), { force: true });
    throw new Error(`YAMNet weights size mismatch (${actual} != ${expected}); cache cleared, rebuild to retry`);
  }
  const csvPath = path.join(dir, 'yamnet_class_map.csv');
  if (!fs.existsSync(csvPath)) await download(YAMNET_CLASSES, csvPath);
  return { dir, files: ['model.json', 'yamnet_class_map.csv', ...shards] };
}

try {
  const { dir, files } = await ensureYamnet();
  const out = path.join(outdir, 'models', 'yamnet');
  fs.mkdirSync(out, { recursive: true });
  for (const f of files) fs.copyFileSync(path.join(dir, f), path.join(out, f));
  console.log(`[Build] YAMNet bundled (${files.length} files)`);
} catch (err) {
  // Build still succeeds; classifyAudio then reports that the model is missing
  console.warn(`[Build] WARNING: YAMNet not bundled, in-video music detection disabled: ${err.message}`);
}

{
  const src = 'node_modules/@vladmandic/face-api/model';
  const out = path.join(outdir, 'models', 'face');
  fs.mkdirSync(out, { recursive: true });
  for (const f of [
    'tiny_face_detector_model-weights_manifest.json',
    'tiny_face_detector_model.bin',
    'age_gender_model-weights_manifest.json',
    'age_gender_model.bin',
  ]) {
    fs.copyFileSync(path.join(src, f), path.join(out, f));
  }
  console.log('[Build] face-api models bundled (tinyFaceDetector, ageGender)');
}

// Pure-Node RGBA PNG generator for crisp anti-aliased extension icons
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function generateGradientIconPng(size) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  const radius = size * 0.24;

  for (let y = 0; y < size; y++) {
    const rowOffset = y * stride;
    raw[rowOffset] = 0; // Filter type 0

    for (let x = 0; x < size; x++) {
      const px = rowOffset + 1 + x * 4;
      const dx = Math.max(0, Math.abs(x + 0.5 - size / 2) - (size / 2 - radius));
      const dy = Math.max(0, Math.abs(y + 0.5 - size / 2) - (size / 2 - radius));
      const dist = Math.hypot(dx, dy);
      const alpha = Math.max(0, Math.min(1, radius - dist + 0.5));

      if (alpha <= 0) {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
        continue;
      }

      // Instagram-inspired gradient (#f58529 -> #dd2a7b -> #8134af)
      const t = (x + y) / (2 * size);
      let r, g, b;
      if (t < 0.5) {
        const k = t * 2;
        r = 245 + (221 - 245) * k;
        g = 133 + (42 - 133) * k;
        b = 41 + (123 - 41) * k;
      } else {
        const k = (t - 0.5) * 2;
        r = 221 + (129 - 221) * k;
        g = 42 + (52 - 42) * k;
        b = 123 + (175 - 123) * k;
      }

      // Crisp white play triangle in center
      const nx = (x + 0.5) / size;
      const ny = (y + 0.5) / size;
      const inPlay =
        nx >= 0.38 &&
        nx <= 0.68 &&
        Math.abs(ny - 0.5) <= (0.68 - nx) * 0.62;

      if (inPlay) {
        r = 255;
        g = 255;
        b = 255;
      }

      raw[px] = Math.round(r);
      raw[px + 1] = Math.round(g);
      raw[px + 2] = Math.round(b);
      raw[px + 3] = Math.round(alpha * 255);
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // 8-bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

[16, 48, 128].forEach((size) => {
  fs.writeFileSync(path.join(outdir, 'icons', `icon${size}.png`), generateGradientIconPng(size));
});

console.log('[Build] Production bundle ready in dist/');
