import { execSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

const ROOT = process.cwd();
const BASELINE_CONTENT_BYTES = 946_176; // 924.0 KB baseline at 6707279~1
const MAX_CONTENT_BYTES = Math.floor(BASELINE_CONTENT_BYTES * 1.1);

function walkFiles(dir, exts) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, exts));
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
}

const failures = [];
const fail = (msg) => failures.push(msg);

// ── 1. Popup inventory parity against 6707279~1:src/popup/index.html ──────
const oldPopupHtml = execSync('git show 6707279~1:src/popup/index.html', { encoding: 'utf8' });
const panelFiles = walkFiles(path.join(ROOT, 'src', 'sidepanel'), ['.html', '.ts']);
const panelCorpus = panelFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');
const panelHtml = fs.readFileSync(path.join(ROOT, 'src', 'sidepanel', 'index.html'), 'utf8');

const ATTRS = [
  'data-setting',
  'data-radar',
  'data-radar-choice',
  'data-extra',
  'data-extra-path',
  'data-extra-choice',
  'data-platform',
  'data-ai',
  'data-policy',
  'data-policy-choice',
  'data-policy-list',
  'data-theme',
  'data-prov-choice',
];

for (const attr of ATTRS) {
  const re = new RegExp(`${attr}="([^"]+)"`, 'g');
  const expected = new Set([...oldPopupHtml.matchAll(re)].map((m) => m[1]));
  for (const val of expected) {
    const inAttr = new RegExp(`${attr}="${val.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`).test(panelCorpus);
    const inThemePreset = attr === 'data-theme' && new RegExp(`['"]${val}['"]`).test(panelCorpus);
    if (!inAttr && !inThemePreset) {
      fail(`Missing ${attr}="${val}" in src/sidepanel`);
    }
  }
}

// Verify every segmented option (`data-value`) inside each `[data-*-choice]` group
const groupRe = /<div[^>]*data-(?:radar|extra|policy)-choice="([^"]+)"[^>]*>([\s\S]*?)<\/div>/g;
for (const gm of oldPopupHtml.matchAll(groupRe)) {
  const groupName = gm[1];
  const groupBody = gm[2];
  const vals = [...groupBody.matchAll(/data-value="([^"]+)"/g)].map((m) => m[1]);
  const panelGroupMatch = panelCorpus.match(
    new RegExp(`data-(?:radar|extra|policy)-choice="${groupName.replace('.', '\\.')}"[\\s\\S]*?<\\/div>`)
  );
  if (!panelGroupMatch) {
    fail(`Missing choice group "${groupName}" in src/sidepanel`);
    continue;
  }
  for (const v of vals) {
    if (!panelGroupMatch[0].includes(`data-value="${v}"`)) {
      fail(`Missing segmented option data-value="${v}" in choice group "${groupName}"`);
    }
  }
}

// ── 2. Radar drawer methods from Section 4.1 still called in src/ ─────────
const allSrcTs = walkFiles(path.join(ROOT, 'src'), ['.ts'])
  .map((f) => fs.readFileSync(f, 'utf8'))
  .join('\n');

const RADAR_METHODS = [
  'resolveCurrentTarget',
  'scanPost',
  'changeReportNiche',
  'harvestPostComments',
  'startForPost',
  'toggleStarTool',
  'regenerateComments',
  'saveReport',
  'sendComment',
  'addManualComment',
  'getTrainingSamples',
  'exportToolsCsv',
  'createCustomNiche',
  'formatStoryNote',
  'quotaStats',
  'clearHistory',
  'pickCommentForStyle',
];

for (const fn of RADAR_METHODS) {
  const callRe = new RegExp(`\\b${fn}\\s*\\(`, 'g');
  const matches = [...allSrcTs.matchAll(callRe)];
  if (matches.length < 2) {
    // At least 1 definition + 1 call site
    fail(`Section 4.1 method "${fn}" is not called anywhere in src/ (matches=${matches.length})`);
  }
}

// ── 3. i18n parity & literal string discipline ────────────────────────────
const copyTs = fs.readFileSync(path.join(ROOT, 'src', 'sidepanel', 'copy.ts'), 'utf8');
if (!/const\s+EN_COPY\s*:\s*Record<\s*CopyKey\s*,\s*string\s*>/.test(copyTs)) {
  fail('EN_COPY must be typed as Record<CopyKey, string> in src/sidepanel/copy.ts');
}

const I18N_ATTRS = ['data-i18n', 'data-i18n-placeholder', 'data-i18n-aria', 'data-i18n-title'];
for (const attr of I18N_ATTRS) {
  const re = new RegExp(`${attr}="([^"]+)"`, 'g');
  for (const m of panelHtml.matchAll(re)) {
    const key = m[1];
    if (!new RegExp(`\\b${key}\\s*:`).test(copyTs)) {
      fail(`Missing CopyKey "${key}" referenced via ${attr} in sidepanel/index.html`);
    }
  }
}

// Check view/UI TS files (excluding copy.ts) for literal visible text assignments
const ALLOWED_LITERALS = new Set([
  '',
  '-',
  '—',
  '0',
  '1.5x',
  '2x',
  '3x',
  'EN',
  'عربي',
  'model-id',
  'ChatGPT',
  'OpenRouter',
  'Google Gemini',
  'Gemini',
  'OpenAI',
  'Claude',
  'Instagram',
  'X (Twitter)',
  'Facebook',
  'YouTube',
  'TikTok',
  'SocialMod',
  'Ctrl+K',
  '⌘K',
  'Esc',
]);

for (const file of walkFiles(path.join(ROOT, 'src', 'sidepanel'), ['.ts'])) {
  if (file.endsWith('copy.ts')) continue;
  const src = fs.readFileSync(file, 'utf8');
  const lines = src.split('\n');
  lines.forEach((line, idx) => {
    const assignMatch = line.match(
      /\.(?:textContent|innerHTML|title|placeholder)\s*=\s*(['"])([^'"]*)\1|\.setAttribute\(\s*['"](?:aria-label|title|placeholder)['"]\s*,\s*(['"])([^'"]*)\3\s*\)/
    );
    if (!assignMatch) return;
    const lit = (assignMatch[2] ?? assignMatch[4] ?? '').trim();
    if (ALLOWED_LITERALS.has(lit)) return;
    if (/^<svg\b/.test(lit)) return;
    if (/[A-Za-z\u0600-\u06FF]{2,}/.test(lit)) {
      fail(`Literal UI string in ${path.relative(ROOT, file)}:${idx + 1} -> "${lit}"`);
    }
  });
}

// ── 4. Panel bundle isolation (zero Instagram endpoints / forbidden globals) ─
const panelBundlePath = path.join(ROOT, 'dist', 'sidepanel', 'main.js');
if (!fs.existsSync(panelBundlePath)) {
  fail('dist/sidepanel/main.js does not exist (run npm run build first)');
} else {
  const bundle = fs.readFileSync(panelBundlePath, 'utf8');
  for (const forbidden of ['/api/v1', '/api/graphql', 'rupload', 'fb_dtsg', 'window.close', 'location.reload']) {
    if (bundle.includes(forbidden)) {
      fail(`dist/sidepanel/main.js contains forbidden token "${forbidden}"`);
    }
  }
}

// ── 5. Page bundle size & existing message names preserved ────────────────
const contentBundlePath = path.join(ROOT, 'dist', 'content.js');
if (!fs.existsSync(contentBundlePath)) {
  fail('dist/content.js does not exist');
} else {
  const bytes = fs.statSync(contentBundlePath).size;
  if (bytes > MAX_CONTENT_BYTES) {
    fail(`dist/content.js grew beyond 10% cap (${bytes} > ${MAX_CONTENT_BYTES} bytes)`);
  }
}

const REQUIRED_MESSAGES = [
  'GET_DIAGNOSTICS',
  'OPEN_STORY_COMPOSER',
  'OPEN_RADAR_PANEL',
  'CLOSE_FLOATING_PANEL',
  'MCP_PING',
  'MCP_TOOL',
  'STORY_SEEN_BYPASS',
  'DISCOVER_IG_STORY_OPS',
  'DOWNLOAD_MEDIA',
  'AI_COMPLETE',
  'AI_TRANSCRIBE',
  'AI_CONNECTIONS',
  'GOOGLE_STATUS',
  'GOOGLE_LOGIN',
  'GOOGLE_LOGOUT',
  'GOOGLE_SET_CLIENT_ID',
  'CHATGPT_LOGIN',
  'CHATGPT_LOGOUT',
  'CHATGPT_MODELS',
  'GEMINI_KEY_CAPTURED',
  'OPENROUTER_LOGIN',
  'CLEAN_AUDIO_MODEL',
  'ML_REQUEST',
  'ORT_',
  'CLEAN_AUDIO_',
];

for (const msg of REQUIRED_MESSAGES) {
  if (!allSrcTs.includes(msg)) {
    fail(`Required runtime/tab message "${msg}" is no longer handled in src/`);
  }
}

if (failures.length > 0) {
  console.error('SELF-CHECKS FAILED:');
  for (const f of failures) console.error(' -', f);
  process.exit(1);
}

const contentBytes = fs.statSync(contentBundlePath).size;
const deltaPct = (((contentBytes - BASELINE_CONTENT_BYTES) / BASELINE_CONTENT_BYTES) * 100).toFixed(2);
console.log(
  `[check-parity] PASS | controls+options OK | 17 radar methods OK | i18n strict OK | panel bundle isolated | content.js=${(contentBytes / 1024).toFixed(1)}KB (${deltaPct}% vs baseline)`
);
