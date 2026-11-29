import TOOLS from './tools.json';

/**
 * Background side of the SocialMod MCP bridge. When the user turns on
 * "Connect AI agents", the service worker dials the local SocialMod MCP
 * server (ws://127.0.0.1:<port>), announces its tools, and runs each call:
 * Instagram work inside an instagram.com tab (same-origin session), long
 * jobs and downloads here. Nothing goes anywhere but the user's own machine.
 */

export const MCP_PROTOCOL = 1;
export const MCP_DEFAULT_PORT = 48390;
const STATUS_KEY = 'mcpStatus';
const ALARM = 'socialmod-mcp-reconnect';

type Frame = { type: string; [k: string]: any };
type ToolDef = { name: string; risk: 'read' | 'write' };

let ws: WebSocket | null = null;
let enabled = false;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;
let lastIgCall = 0;
let queue: Promise<unknown> = Promise.resolve();
/** True only after the server proved it holds the pairing code */
let verified = false;
let myNonce = '';

async function hmac(label: string, nonce: string): Promise<string> {
  const { mcpToken } = await chrome.storage.local.get('mcpToken');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(mcpToken || '')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${label}:${nonce}`)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('');
}

const risk = new Map((TOOLS as ToolDef[]).map((t) => [t.name, t.risk]));

async function setStatus(state: 'off' | 'connecting' | 'connected' | 'error', extra: Record<string, unknown> = {}): Promise<void> {
  await chrome.storage.local.set({ [STATUS_KEY]: { state, at: Date.now(), ...extra } });
}

async function port(): Promise<number> {
  const { mcpPort } = await chrome.storage.local.get('mcpPort');
  return Number(mcpPort) || MCP_DEFAULT_PORT;
}

async function instanceId(): Promise<string> {
  const { mcpInstance } = await chrome.storage.local.get('mcpInstance');
  if (mcpInstance) return mcpInstance;
  const id = crypto.randomUUID().slice(0, 8);
  await chrome.storage.local.set({ mcpInstance: id });
  return id;
}

function send(f: Frame): void {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(f));
}

// ───────────────────────── connection ─────────────────────────

async function connect(): Promise<void> {
  if (!enabled || ws) return;
  const p = await port();
  await setStatus('connecting', { port: p });
  let sock: WebSocket;
  try {
    sock = new WebSocket(`ws://127.0.0.1:${p}`);
  } catch (e: any) {
    await setStatus('error', { error: e?.message || String(e), port: p });
    return scheduleRetry();
  }
  ws = sock;
  verified = false;
  sock.onopen = () => {
    pingTimer = setInterval(() => send({ type: 'ping', at: Date.now() }), 20_000);
  };
  sock.onmessage = async (ev) => {
    let f: Frame;
    try {
      f = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    if (f.type === 'challenge') {
      const { mcpToken } = await chrome.storage.local.get('mcpToken');
      if (!mcpToken) {
        await setStatus('error', { port: p, error: 'pairing code missing' });
        enabled = false; // wait for the user to paste the code
        return sock.close();
      }
      myNonce = crypto.randomUUID().replace(/-/g, '');
      send({
        type: 'hello',
        protocol: MCP_PROTOCOL,
        client: 'socialmod',
        version: chrome.runtime.getManifest().version,
        instance: await instanceId(),
        tools: (TOOLS as ToolDef[]).map((t) => ({ name: t.name })),
        nonce: myNonce,
        mac: await hmac('ext', String(f.nonce)),
      });
    } else if (f.type === 'welcome') {
      // Mutual auth: the server must prove it holds the same pairing code
      if (f.mac !== (await hmac('srv', myNonce))) {
        await setStatus('error', { port: p, error: 'server failed the pairing check' });
        return sock.close();
      }
      verified = true;
      setStatus('connected', { port: p, server: f.server });
    } else if (f.type === 'call') {
      if (verified) handleCall(f);
    } else if (f.type === 'error') {
      setStatus('error', { error: f.message, port: p });
    }
  };
  sock.onclose = () => {
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = null;
    ws = null;
    verified = false;
    if (enabled) {
      setStatus('connecting', { port: p, note: 'waiting for the SocialMod MCP server' });
      scheduleRetry();
    }
  };
  sock.onerror = () => {
    // onclose follows
  };
}

function scheduleRetry(): void {
  if (retryTimer || !enabled) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    connect();
  }, 4000);
}

function disconnect(): void {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  ws?.close();
  ws = null;
}

async function applySetting(): Promise<void> {
  const { mcpBridge } = await chrome.storage.sync.get({ mcpBridge: false });
  enabled = !!mcpBridge;
  if (enabled) {
    chrome.alarms?.create(ALARM, { periodInMinutes: 1 });
    connect();
  } else {
    chrome.alarms?.clear(ALARM);
    disconnect();
    await setStatus('off');
  }
}

export function startMcpBridge(): void {
  applySetting();
  chrome.storage.onChanged.addListener((changes, area) => {
    if ((area === 'sync' && changes.mcpBridge) || (area === 'local' && (changes.mcpPort || changes.mcpToken))) {
      disconnect();
      applySetting();
    }
  });
  // Wakes the worker so the bridge comes back after Chrome suspends it
  chrome.alarms?.onAlarm.addListener((a) => {
    if (a.name === ALARM) applySetting();
  });
}

// ───────────────────────── calls ─────────────────────────

async function handleCall(f: Frame): Promise<void> {
  const { id, tool } = f;
  const args = f.args || {};
  try {
    const result = await dispatch(String(tool), args, f.assets || {});
    send({ type: 'result', id, ok: true, result });
  } catch (e: any) {
    send({ type: 'result', id, ok: false, error: e?.message || String(e) });
  }
}

/** One Instagram call at a time, spaced like a person (skipped with instant:true). */
function paced<T>(tool: string, instant: boolean, run: () => Promise<T>): Promise<T> {
  const next = queue.then(async () => {
    if (!instant) {
      const gap = risk.get(tool) === 'write' ? 4000 + Math.random() * 3000 : 900 + Math.random() * 900;
      const wait = lastIgCall + gap - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    }
    try {
      return await run();
    } finally {
      lastIgCall = Date.now();
    }
  });
  queue = next.catch(() => {});
  return next;
}

async function dispatch(tool: string, args: Record<string, any>, assets: Record<string, unknown>): Promise<unknown> {
  switch (tool) {
    case 'audience_scan':
      return startAudienceScan(Number(args.limit) || 5000);
    case 'audience_report':
      return audienceReport(Number(args.max) || 200, !!args.csv);
    case 'media_download': {
      const r: any = await paced(tool, !!args.instant, () => inTab('__resolve_media', args));
      return { saved: await saveFiles(r.owner, r.code, r.files) };
    }
    case 'profile_download': {
      const r: any = await paced(tool, !!args.instant, () => inTab('__resolve_profile', args));
      const saved: string[] = [];
      for (const p of r.posts) saved.push(...(await saveFiles(r.username, p.code, p.files)));
      return { username: r.username, posts: r.posts.length, files: saved.length, folder: `Downloads/SocialMod/${r.username}/` };
    }
    default:
      if (!risk.has(tool)) throw new Error(`Unknown tool: ${tool}`);
      return paced(tool, !!args.instant, () => inTab(tool, args, assets));
  }
}

// ───────────────────────── instagram tab ─────────────────────────

function ping(tabId: number): Promise<boolean> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), 1500);
    chrome.tabs.sendMessage(tabId, { action: 'MCP_PING' }, (r) => {
      clearTimeout(t);
      void chrome.runtime.lastError;
      resolve(!!r?.ok);
    });
  });
}

async function igTab(): Promise<number> {
  const tabs = await chrome.tabs.query({ url: 'https://www.instagram.com/*' });
  tabs.sort((a, b) => Number(!!b.active) - Number(!!a.active));
  for (const t of tabs) if (t.id != null && (await ping(t.id))) return t.id;
  // No live Instagram tab: open one in the background
  const tab = await chrome.tabs.create({ url: 'https://www.instagram.com/', active: false });
  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    if (tab.id != null && (await ping(tab.id))) return tab.id;
  }
  throw new Error('Could not reach an Instagram tab. Open instagram.com in this Chrome profile and sign in.');
}

async function inTab(tool: string, args: Record<string, unknown>, assets: Record<string, unknown> = {}): Promise<unknown> {
  const tabId = await igTab();
  const r: any = await chrome.tabs.sendMessage(tabId, { action: 'MCP_TOOL', tool, args, assets });
  if (!r) throw new Error('The Instagram tab did not answer (it may have reloaded). Try again.');
  if (!r.ok) throw new Error(r.error || 'Failed');
  return r.result;
}

// ───────────────────────── downloads ─────────────────────────

function safe(name: string): string {
  return String(name).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').slice(0, 80);
}

async function saveFiles(owner: string, code: string, files: Array<{ url: string; ext: string }>): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < files.length; i++) {
    const name = `SocialMod/${safe(owner)}/${safe(code)}${files.length > 1 ? `_${i + 1}` : ''}.${files[i].ext}`;
    await chrome.downloads.download({ url: files[i].url, filename: name, conflictAction: 'uniquify', saveAs: false });
    out.push(name);
  }
  return out;
}

function csvCell(v: unknown): string {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

async function saveCsv(name: string, users: Lite[]): Promise<string> {
  const rows = [['username', 'full_name', 'id'], ...users.map((u) => [u.username, u.fullName, u.id])];
  const text = '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\n');
  const url = `data:text/csv;charset=utf-8,${encodeURIComponent(text)}`;
  const filename = `SocialMod/${name}.csv`;
  await chrome.downloads.download({ url, filename, conflictAction: 'uniquify', saveAs: false });
  return filename;
}

// ───────────────────────── audience scan ─────────────────────────

type Lite = { id: string; username: string; fullName: string };
interface Scan {
  status: 'running' | 'done' | 'error';
  me?: string;
  followers: Lite[];
  following: Lite[];
  phase: 'followers' | 'following';
  startedAt: number;
  error?: string;
}
let scan: Scan | null = null;

function startAudienceScan(limit: number): unknown {
  if (scan?.status === 'running') {
    return { started: false, running: true, followers: scan.followers.length, following: scan.following.length };
  }
  const s: Scan = { status: 'running', followers: [], following: [], phase: 'followers', startedAt: Date.now() };
  scan = s;
  (async () => {
    try {
      for (const type of ['followers', 'following'] as const) {
        s.phase = type;
        let cursor: string | null = null;
        do {
          const page: any = await paced('followers_list', false, () => inTab('__follow_page', { type, cursor }));
          s.me = page.me;
          s[type].push(...page.users);
          cursor = page.cursor;
          // Human pace between pages, like the web app's own scrolling
          if (cursor) await new Promise((r) => setTimeout(r, 8000 + Math.random() * 5000));
        } while (cursor && s[type].length < limit);
      }
      const key = `audience:${s.me}`;
      const prev = (await chrome.storage.local.get(key))[key];
      await chrome.storage.local.set({
        [key]: { previous: prev?.current || null, current: { at: Date.now(), followers: s.followers, following: s.following } },
      });
      s.status = 'done';
    } catch (e: any) {
      s.status = 'error';
      s.error = e?.message || String(e);
    }
  })();
  return { started: true, note: 'Scanning at a human pace (about 10 s per 50 accounts). Poll audience_report.' };
}

async function audienceReport(max: number, csv: boolean): Promise<unknown> {
  if (scan?.status === 'running') {
    return { status: 'running', phase: scan.phase, followers: scan.followers.length, following: scan.following.length, elapsedSec: Math.round((Date.now() - scan.startedAt) / 1000) };
  }
  if (scan?.status === 'error') return { status: 'error', error: scan.error };
  const me = scan?.me || ((await inTab('__whoami', {}).catch(() => null)) as any)?.me;
  const key = `audience:${me}`;
  const stored = me ? (await chrome.storage.local.get(key))[key] : null;
  if (!stored?.current) return { status: 'none', note: 'No scan yet. Call audience_scan first.' };
  const cur = stored.current as { at: number; followers: Lite[]; following: Lite[] };
  const prev = stored.previous as typeof cur | null;
  const ids = (l: Lite[]) => new Set(l.map((u) => u.id));
  const followerIds = ids(cur.followers);
  const followingIds = ids(cur.following);
  const notFollowingBack = cur.following.filter((u) => !followerIds.has(u.id));
  const fans = cur.followers.filter((u) => !followingIds.has(u.id));
  const unfollowed = prev ? prev.followers.filter((u) => !followerIds.has(u.id)) : [];
  const prevIds = prev ? ids(prev.followers) : null;
  const newFollowers = prevIds ? cur.followers.filter((u) => !prevIds.has(u.id)) : [];
  const cap = (l: Lite[]) => l.slice(0, max).map((u) => ({ username: u.username, fullName: u.fullName }));
  const out: Record<string, unknown> = {
    status: 'done',
    scannedAt: new Date(cur.at).toISOString(),
    comparedWith: prev ? new Date(prev.at).toISOString() : null,
    followers: cur.followers.length,
    following: cur.following.length,
    unfollowedYou: { count: unfollowed.length, users: cap(unfollowed) },
    newFollowers: { count: newFollowers.length, users: cap(newFollowers) },
    notFollowingBack: { count: notFollowingBack.length, users: cap(notFollowingBack) },
    fansYouDontFollow: { count: fans.length, users: cap(fans) },
  };
  if (!prev) out.note = 'First scan: unfollowers appear after the next scan.';
  if (csv) {
    const stamp = new Date(cur.at).toISOString().slice(0, 10);
    out.csv = [
      await saveCsv(`unfollowed_${stamp}`, unfollowed),
      await saveCsv(`not_following_back_${stamp}`, notFollowingBack),
      await saveCsv(`fans_${stamp}`, fans),
      await saveCsv(`followers_${stamp}`, cur.followers),
    ];
  }
  return out;
}
