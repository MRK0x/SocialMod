#!/usr/bin/env node
/**
 * SocialMod MCP server.
 *
 *   AI agent (Claude Code, Codex, Cursor, Claude Desktop)
 *     │ stdio (MCP)
 *     ▼
 *   socialmod-mcp  ── ws://127.0.0.1:48390 ──▶  SocialMod extension  ──▶  Instagram (your session)
 *
 * The server never sees Instagram credentials. It binds to loopback only and
 * accepts sockets solely from the SocialMod extension's origin. Local files
 * and URLs passed as media are read here and handed to the extension.
 */
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { existsSync, readFileSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const VERSION = '1.0.0';
const PROTOCOL = 1;
const PORT = Number(process.env.SOCIALMOD_MCP_PORT) || 48390;
// The extension's id is fixed by the key in its manifest
const DEFAULT_EXTENSION_IDS = ['lbojibgkifdhncgpbllfjadnonhmpjkc'];
const ALLOWED_IDS = (process.env.SOCIALMOD_EXTENSION_IDS || DEFAULT_EXTENSION_IDS.join(','))
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const MAX_FILE = 100 * 1024 * 1024;
const MAX_TOTAL = 200 * 1024 * 1024;

const here = path.dirname(fileURLToPath(import.meta.url));

// ───────────────────────── pairing secret ─────────────────────────
// Both sides prove they hold this secret (HMAC challenge) before any call:
// a stray local process can neither impersonate the server nor the extension.
const HOME = process.env.SOCIALMOD_MCP_HOME || path.join(os.homedir(), '.socialmod');
const TOKEN_FILE = path.join(HOME, 'mcp-token');
function pairingToken() {
  if (existsSync(TOKEN_FILE)) return readFileSync(TOKEN_FILE, 'utf8').trim();
  mkdirSync(HOME, { recursive: true, mode: 0o700 });
  const t = crypto.randomBytes(18).toString('base64url');
  writeFileSync(TOKEN_FILE, t + '\n', { mode: 0o600 });
  try {
    chmodSync(TOKEN_FILE, 0o600);
  } catch {}
  return t;
}
const TOKEN = pairingToken();
const mac = (label, nonce) => crypto.createHmac('sha256', TOKEN).update(`${label}:${nonce}`).digest('hex');
const sameMac = (a, b) => typeof a === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const SNAPSHOT = JSON.parse(readFileSync(path.join(here, 'tools.json'), 'utf8'));

const log = (...a) => process.stderr.write(`[socialmod-mcp] ${a.join(' ')}\n`);

// ───────────────────────── extension bridge ─────────────────────────

/** @type {Map<string, {ws: import('ws').WebSocket, tools: any[], version: string, at: number}>} */
const browsers = new Map();
let active = null; // instance id
let bridgeError = '';
let seq = 0;
const pending = new Map();

function liveTools() {
  const b = active && browsers.get(active);
  return b?.tools?.length ? b.tools : SNAPSHOT;
}

const wss = new WebSocketServer({
  host: '127.0.0.1',
  port: PORT,
  maxPayload: MAX_TOTAL * 1.4,
  verifyClient: ({ origin }) => {
    const m = /^chrome-extension:\/\/([a-p]{32})$/.exec(origin || '');
    if (!m) return false;
    if (!ALLOWED_IDS.includes(m[1])) {
      log(`refused extension ${m[1]} (set SOCIALMOD_EXTENSION_IDS to allow it)`);
      return false;
    }
    return true;
  },
});

wss.on('error', (e) => {
  bridgeError = e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use (another socialmod-mcp running?). Set SOCIALMOD_MCP_PORT here and in the extension.` : String(e.message || e);
  log(bridgeError);
});
wss.on('listening', () => log(`bridge listening on ws://127.0.0.1:${PORT}`));

wss.on('connection', (ws) => {
  let instance = null;
  let authed = false;
  const challenge = crypto.randomBytes(16).toString('hex');
  ws.send(JSON.stringify({ type: 'challenge', nonce: challenge, protocol: PROTOCOL }));
  const authTimer = setTimeout(() => !authed && ws.close(), 10_000);
  ws.on('message', (data) => {
    let f;
    try {
      f = JSON.parse(String(data));
    } catch {
      return;
    }
    if (f.type === 'hello') {
      if (!sameMac(f.mac, mac('ext', challenge)) || typeof f.nonce !== 'string' || f.nonce.length < 16) {
        ws.send(JSON.stringify({ type: 'error', message: 'Pairing code mismatch. Run `node index.mjs --pair` and paste the code in SocialMod settings.' }));
        log('refused a browser with a wrong pairing code');
        return ws.close();
      }
      authed = true;
      clearTimeout(authTimer);
      if (f.protocol !== PROTOCOL) {
        ws.send(JSON.stringify({ type: 'error', message: `Protocol mismatch: extension ${f.protocol}, server ${PROTOCOL}. Update the older one.` }));
        return ws.close();
      }
      instance = String(f.instance || 'default');
      // Tool descriptions/schemas always come from the bundled snapshot; the browser only says which exist
      const names = new Set((Array.isArray(f.tools) ? f.tools : []).map((t) => t?.name));
      browsers.set(instance, { ws, tools: SNAPSHOT.filter((t) => names.has(t.name)), version: String(f.version || ''), at: Date.now() });
      active = instance;
      ws.send(JSON.stringify({ type: 'welcome', server: VERSION, mac: mac('srv', f.nonce) }));
      log(`browser connected (${instance}, extension ${f.version})`);
      mcp.sendToolListChanged().catch(() => {});
    } else if (authed && f.type === 'result' && pending.has(f.id) && pending.get(f.id).ws === ws) {
      const p = pending.get(f.id);
      pending.delete(f.id);
      clearTimeout(p.timer);
      f.ok ? p.resolve(f.result) : p.reject(new Error(f.error || 'Failed'));
    }
  });
  ws.on('close', () => {
    clearTimeout(authTimer);
    if (!instance) return;
    if (browsers.get(instance)?.ws === ws) browsers.delete(instance);
    if (active === instance) active = [...browsers.keys()].pop() || null;
    for (const [id, p] of pending) {
      if (p.instance === instance) {
        pending.delete(id);
        clearTimeout(p.timer);
        p.reject(new Error('The browser disconnected during the call. Check Instagram before retrying a publish.'));
      }
    }
    log(`browser disconnected (${instance})`);
  });
});

function call(tool, args, assets, timeoutMs) {
  const b = active && browsers.get(active);
  if (!b) {
    throw new Error(
      bridgeError ||
        'No browser is connected. In Chrome: open instagram.com, open SocialMod settings → Tools → "Connect AI agents", paste the pairing code (`node index.mjs --pair`) and turn it on.'
    );
  }
  const id = `${++seq}.${crypto.randomBytes(8).toString('hex')}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Timed out after ${Math.round(timeoutMs / 1000)} s. For publishing, check Instagram before retrying.`));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer, instance: active, ws: b.ws });
    b.ws.send(JSON.stringify({ type: 'call', id, tool, args, assets }));
  });
}

// ───────────────────────── media assets ─────────────────────────

const MIME = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
  '.heic': 'image/heic', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.m4v': 'video/mp4', '.webm': 'video/webm',
};

/** Windows paths given to a server running inside WSL (C:\x → /mnt/c/x). */
function localPath(p) {
  let s = p.replace(/^file:\/\//, '');
  if (s.startsWith('~')) s = path.join(os.homedir(), s.slice(1));
  if (!existsSync(s) && /^[A-Za-z]:[\\/]/.test(s) && process.platform === 'linux') {
    const wsl = `/mnt/${s[0].toLowerCase()}/${s.slice(3).replace(/\\/g, '/')}`;
    if (existsSync(wsl)) return wsl;
  }
  return path.resolve(s);
}

const MEDIA_EXT = new Set(Object.keys(MIME));

/** Real media only: checks the file signature, not just the name. */
function sniff(buf) {
  const h = buf.subarray(0, 16);
  if (h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff) return 'image/jpeg';
  if (h.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (h.subarray(0, 4).toString('latin1') === 'GIF8') return 'image/gif';
  if (h.subarray(0, 4).toString('latin1') === 'RIFF' && h.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (h.subarray(4, 8).toString('latin1') === 'ftyp') {
    const brand = h.subarray(8, 12).toString('latin1');
    if (/^(heic|heix|mif1|msf1)/.test(brand)) return 'image/heic';
    return brand.startsWith('qt') ? 'video/quicktime' : 'video/mp4';
  }
  if (h[0] === 0x1a && h[1] === 0x45 && h[2] === 0xdf && h[3] === 0xa3) return 'video/webm';
  return null;
}

function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return privateIp(v.slice(7));
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb');
}

/** Public http(s) only, re-checked on every redirect (no loopback / LAN / link-local). */
async function safeFetch(url, hops = 0) {
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol)) throw new Error('Only http(s) URLs are accepted.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  if (!addrs.length || addrs.some((a) => privateIp(a.address))) throw new Error(`Refused a private or local address: ${u.hostname}`);
  const res = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(120_000) });
  if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
    if (hops >= 5) throw new Error('Too many redirects.');
    return safeFetch(new URL(res.headers.get('location'), u).toString(), hops + 1);
  }
  return res;
}

async function loadAsset(ref, budget) {
  if (typeof ref !== 'string' || !ref.trim()) throw new Error('Media must be a file path or an http(s) URL.');
  ref = ref.trim();
  let buf;
  let name;
  let mime;
  if (/^https?:\/\//i.test(ref)) {
    const res = await safeFetch(ref);
    if (!res.ok) throw new Error(`Download failed (${res.status}): ${ref}`);
    buf = Buffer.from(await res.arrayBuffer());
    name = decodeURIComponent(new URL(ref).pathname.split('/').pop() || 'media');
    mime = (res.headers.get('content-type') || '').split(';')[0];
  } else {
    const file = await fs.realpath(localPath(ref)).catch(() => null);
    if (!file) throw new Error(`File not found: ${ref}`);
    if (!MEDIA_EXT.has(path.extname(file).toLowerCase())) throw new Error(`Only photo/video files are accepted (${[...MEDIA_EXT].join(' ')}): ${ref}`);
    const st = await fs.stat(file).catch(() => null);
    if (!st?.isFile()) throw new Error(`File not found: ${ref}`);
    if (st.size > MAX_FILE) throw new Error(`File too large (max 100 MB): ${ref}`);
    buf = await fs.readFile(file);
    name = path.basename(file);
  }
  if (buf.length > MAX_FILE) throw new Error(`File too large (max 100 MB): ${ref}`);
  budget.used += buf.length;
  if (budget.used > MAX_TOTAL) throw new Error('Media too large in total (max 200 MB per call).');
  const real = sniff(buf);
  if (!real) throw new Error(`Not a photo or video (unrecognized file signature): ${ref}`);
  mime = real;
  return { name, mime, b64: buf.toString('base64') };
}

const ASSET_ARGS = { publish_post: ['media', true], publish_reel: ['video', false], publish_story: ['media', false] };

async function resolveAssets(tool, args) {
  const spec = ASSET_ARGS[tool];
  if (!spec) return {};
  const [key, many] = spec;
  const budget = { used: 0 };
  const v = args[key];
  if (many) {
    const list = Array.isArray(v) ? v : v ? [v] : [];
    const out = [];
    for (const ref of list) out.push(await loadAsset(ref, budget));
    return { [key]: out };
  }
  return { [key]: await loadAsset(v, budget) };
}

// ───────────────────────── MCP ─────────────────────────

const INSTANT = {
  type: 'boolean',
  description: 'Skip the human-pace queue. Only when the user asked for an immediate action.',
};

function asMcpTool(t) {
  const schema = JSON.parse(JSON.stringify(t.inputSchema || { type: 'object', properties: {} }));
  schema.properties = { ...(schema.properties || {}), instant: INSTANT };
  return {
    name: t.name,
    description: t.description,
    inputSchema: schema,
    annotations: { readOnlyHint: t.risk === 'read', destructiveHint: false, openWorldHint: true },
  };
}

const mcp = new Server({ name: 'socialmod', version: VERSION }, { capabilities: { tools: { listChanged: true } } });

mcp.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: liveTools()
    .filter((t) => !t.name.startsWith('__'))
    .map(asMcpTool),
}));

mcp.setRequestHandler(CallToolRequestSchema, async (req) => {
  const tool = req.params.name;
  const args = req.params.arguments || {};
  const def = liveTools().find((t) => t.name === tool);
  if (!def) return { isError: true, content: [{ type: 'text', text: `Unknown tool: ${tool}` }] };
  const timeout = def.risk === 'write' ? 20 * 60_000 : /download|followers_list/.test(tool) ? 15 * 60_000 : 3 * 60_000;
  try {
    const assets = await resolveAssets(tool, args);
    const result = await call(tool, args, assets, timeout);
    return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
  } catch (e) {
    return { isError: true, content: [{ type: 'text', text: String(e?.message || e) }] };
  }
});

if (process.argv.includes('--pair')) {
  console.log(TOKEN);
  process.exit(0);
}
if (process.argv.includes('--version')) {
  console.log(VERSION);
  process.exit(0);
}
if (process.argv.includes('--help')) {
  console.log(`socialmod-mcp ${VERSION}\nMCP server for the SocialMod extension.\n--pair prints the pairing code to paste in SocialMod settings.\nEnv: SOCIALMOD_MCP_PORT (default 48390), SOCIALMOD_EXTENSION_IDS (comma list), SOCIALMOD_MCP_HOME (default ~/.socialmod)`);
  process.exit(0);
}

await mcp.connect(new StdioServerTransport());
log(`ready (MCP over stdio, ${SNAPSHOT.length} tools)`);
