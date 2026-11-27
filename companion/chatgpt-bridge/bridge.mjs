#!/usr/bin/env node
/**
 * InstaMod ChatGPT Bridge
 *
 * A tiny local server that lets InstaMod Pro use the user's own ChatGPT plan
 * through OpenAI's official "Sign in with ChatGPT" plan-usage flow (open-source /
 * locally hosted apps): https://developers.openai.com/siwc/token-sharing-open-source
 *
 *  - Sign-in: OAuth with PKCE, loopback callback on 127.0.0.1 (as the docs require).
 *  - Tokens: stored in a 0600 file under ~/.config, never in the browser.
 *  - API: exposes an OpenAI-compatible /v1/chat/completions + /v1/models that the
 *    extension's "Custom endpoint" provider talks to; requests are translated to
 *    POST https://api.openai.com/v1/responses with the user's token.
 *  - Local security: every API call needs the bridge's own secret (printed at start),
 *    and requests from web pages (http/https Origin) are rejected.
 *
 * Requires Node.js 20+. No dependencies.  Usage:  node bridge.mjs [--port 1456]
 */
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = Number(process.argv.includes('--port') ? process.argv[process.argv.indexOf('--port') + 1] : 1456);
const HOST = '127.0.0.1';
const AUTH_BASE = 'https://auth.openai.com';
const API_BASE = 'https://api.openai.com/v1';
const RESOURCE = 'https://api.openai.com/v1';
const SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const APP_NAME = 'InstaMod Pro';
const REDIRECT_URI = `http://${HOST}:${PORT}/auth/callback`;

const STATE_DIR = path.join(os.homedir(), '.config', 'instamod-chatgpt-bridge');
const STATE_FILE = path.join(STATE_DIR, 'state.json');

// ───────────────────────── persistent state (0600) ─────────────────────────

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function saveState(next) {
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${STATE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, STATE_FILE); // atomic replace
}

let state = loadState();
// Stable, opaque host id (no email / user id inside), created once per machine
if (!state.hostId) state.hostId = `urn:uuid:${crypto.randomUUID()}`;
// Secret the extension must send; keeps other local programs and web pages out
if (!state.bridgeSecret) state.bridgeSecret = `imb_${crypto.randomBytes(24).toString('base64url')}`;
saveState(state);

// ───────────────────────── helpers ─────────────────────────

const b64url = (buf) => Buffer.from(buf).toString('base64url');

function decodeJwtPayload(jwt) {
  try {
    return JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));
  } catch {
    return {};
  }
}

function send(res, status, body, headers = {}) {
  const isText = typeof body === 'string';
  res.writeHead(status, {
    'Content-Type': isText ? 'text/html; charset=utf-8' : 'application/json',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(isText ? body : JSON.stringify(body));
}

function page(title, html) {
  return `<!doctype html><meta charset="utf-8"><title>${title}</title>
<style>body{font:15px/1.6 system-ui,sans-serif;background:#0c0c0e;color:#f5f5f7;max-width:560px;margin:64px auto;padding:0 20px}
a,button{color:#fff;background:#0095f6;border:0;border-radius:10px;padding:10px 16px;text-decoration:none;font:inherit;cursor:pointer;display:inline-block}
code{background:#1c1c21;padding:2px 6px;border-radius:6px;word-break:break-all}.muted{color:#8e8e93}</style>
<h2>${title}</h2>${html}`;
}

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

async function readBody(req, limit = 60 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new Error('Request too large');
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// ───────────────────────── OAuth: sign in / refresh / sign out ─────────────────────────

const pending = new Map(); // state -> { verifier, nonce, createdAt }

function buildAuthorizeUrl() {
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const oauthState = b64url(crypto.randomBytes(16));
  const nonce = b64url(crypto.randomBytes(16));
  pending.set(oauthState, { verifier, nonce, createdAt: Date.now() });

  const params = new URLSearchParams({
    client_id: state.clientId || 'dynamic_agent_client',
    ext_agent_host_id: state.hostId,
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    scope: SCOPES,
    resource: RESOURCE,
    state: oauthState,
    nonce,
    code_challenge_method: 'S256',
    code_challenge: challenge,
  });
  if (!state.clientId) params.set('agent_name_hint', APP_NAME); // first registration only
  if (state.idToken) params.set('id_token_hint', state.idToken);
  return `${AUTH_BASE}/api/accounts/authorize?${params}`;
}

async function tokenRequest(fields) {
  const res = await fetch(`${AUTH_BASE}/api/accounts/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields),
  });
  const text = await res.text();
  let json = {};
  try {
    json = JSON.parse(text);
  } catch {
    // non-JSON error body
  }
  if (!res.ok) {
    const err = new Error(json.error_description || json.error || text || `HTTP ${res.status}`);
    err.code = json.error || '';
    throw err;
  }
  return json;
}

function storeTokens(tok) {
  state.tokens = {
    accessToken: tok.access_token,
    refreshToken: tok.refresh_token || state.tokens?.refreshToken,
    expiresAt: Date.now() + (Number(tok.expires_in) || 3600) * 1000,
    scope: tok.scope || state.tokens?.scope || '',
  };
  if (tok.id_token) {
    state.idToken = tok.id_token;
    const claims = decodeJwtPayload(tok.id_token);
    state.account = { email: claims.email || '', sub: claims.sub || '' };
  }
  saveState(state);
}

async function handleCallback(url, res) {
  const err = url.searchParams.get('error');
  if (err) {
    return send(res, 400, page('Sign-in cancelled', `<p>${escapeHtml(err)}</p><p><a href="/login">Try again</a></p>`));
  }
  const oauthState = url.searchParams.get('state') || '';
  const flow = pending.get(oauthState);
  pending.delete(oauthState);
  if (!flow || Date.now() - flow.createdAt > 10 * 60_000) {
    return send(res, 400, page('Sign-in expired', '<p><a href="/login">Start again</a></p>'));
  }
  // A new registration returns the issued client id here; never exchange with dynamic_agent_client
  const issued = url.searchParams.get('client_id');
  if (issued) state.clientId = issued;
  if (!state.clientId) return send(res, 400, page('No client id issued', '<p><a href="/login">Start again</a></p>'));
  saveState(state);

  try {
    const tok = await tokenRequest({
      grant_type: 'authorization_code',
      client_id: state.clientId,
      code: url.searchParams.get('code') || '',
      code_verifier: flow.verifier,
      redirect_uri: REDIRECT_URI,
      resource: RESOURCE,
    });
    if (tok.id_token) {
      const claims = decodeJwtPayload(tok.id_token);
      if (claims.nonce && claims.nonce !== flow.nonce) throw new Error('ID token nonce mismatch');
      if (claims.aud && ![].concat(claims.aud).includes(state.clientId)) throw new Error('ID token audience mismatch');
    }
    storeTokens(tok);
    if (!/chatgpt\.tokens\.use\.direct/.test(state.tokens.scope)) {
      return send(
        res,
        403,
        page('Plan usage not granted', '<p>Your ChatGPT account signed in, but plan usage was not authorized. <a href="/login">Try again</a></p>')
      );
    }
    console.log(`[bridge] Signed in as ${state.account?.email || 'ChatGPT user'}`);
    return send(res, 200, page('Connected to ChatGPT', `<p>Signed in as <b>${escapeHtml(state.account?.email || '')}</b>. You can close this tab and return to InstaMod.</p>`));
  } catch (e) {
    return send(res, 400, page('Sign-in failed', `<p>${escapeHtml(e.message)}</p><p><a href="/login">Start again</a></p>`));
  }
}

const TERMINAL_REFRESH = new Set([
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused',
]);
let refreshing = null; // serialize refreshes: the refresh token rotates

async function getAccessToken() {
  const t = state.tokens;
  if (!t?.accessToken) throw Object.assign(new Error('Not signed in to ChatGPT. Open the bridge page and sign in.'), { status: 401 });
  if (Date.now() < t.expiresAt - 120_000) return t.accessToken;
  if (!refreshing) {
    refreshing = (async () => {
      try {
        const tok = await tokenRequest({
          grant_type: 'refresh_token',
          client_id: state.clientId,
          refresh_token: t.refreshToken,
          resource: RESOURCE,
        });
        storeTokens(tok);
      } catch (e) {
        if (TERMINAL_REFRESH.has(e.code)) {
          delete state.tokens;
          saveState(state);
          throw Object.assign(new Error('ChatGPT session ended. Sign in again on the bridge page.'), { status: 401 });
        }
        throw Object.assign(e, { status: 503 });
      } finally {
        refreshing = null;
      }
    })();
  }
  await refreshing;
  return state.tokens.accessToken;
}

async function signOut() {
  const refreshToken = state.tokens?.refreshToken;
  let revoked = false;
  if (refreshToken && state.clientId) {
    try {
      const conf = await (await fetch(`${AUTH_BASE}/.well-known/openid-configuration`)).json();
      if (conf.revocation_endpoint) {
        const r = await fetch(conf.revocation_endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: refreshToken, token_type_hint: 'refresh_token', client_id: state.clientId }),
        });
        revoked = r.ok;
      }
    } catch {
      revoked = false;
    }
  }
  delete state.tokens;
  delete state.account;
  saveState(state); // client id and host id are kept for the next sign-in, as the docs require
  return revoked;
}

// ───────────────────────── OpenAI-compatible API → Responses API ─────────────────────────

function toResponsesInput(messages) {
  const instructions = [];
  const input = [];
  for (const m of messages || []) {
    if (m.role === 'system' || m.role === 'developer') {
      instructions.push(typeof m.content === 'string' ? m.content : (m.content || []).map((p) => p.text || '').join('\n'));
      continue;
    }
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    const textType = role === 'assistant' ? 'output_text' : 'input_text';
    const parts = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content || [];
    const content = [];
    for (const p of parts) {
      if (p.type === 'text') content.push({ type: textType, text: p.text });
      else if (p.type === 'image_url') content.push({ type: 'input_image', image_url: p.image_url?.url || p.image_url });
      else {
        // Plan usage accepts text, images and files only: audio/video must not be sent
        throw Object.assign(new Error(`Unsupported input for ChatGPT plan usage: ${p.type}`), { status: 400 });
      }
    }
    input.push({ role, content });
  }
  return { instructions: instructions.join('\n\n') || undefined, input };
}

async function callResponses(token, body) {
  const res = await fetch(`${API_BASE}/responses`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const text = await res.text();
    let code = '';
    let message = text;
    try {
      const j = JSON.parse(text);
      code = j.error?.code || '';
      message = j.error?.message || j.detail || text;
    } catch {
      // keep raw text
    }
    throw Object.assign(new Error(explainError(code, message)), { status: res.status, code });
  }

  // Parse the SSE stream; success only on response.completed
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let completed = null;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n\n')) !== -1) {
      const block = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const data = block
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('');
      if (!data || data === '[DONE]') continue;
      let ev;
      try {
        ev = JSON.parse(data);
      } catch {
        continue;
      }
      if (ev.type === 'response.completed') completed = ev.response;
      else if (ev.type === 'response.failed' || ev.type === 'error') {
        const e = ev.response?.error || ev.error || {};
        throw Object.assign(new Error(explainError(e.code, e.message || 'Response failed')), { status: 502, code: e.code });
      }
    }
  }
  if (!completed) throw Object.assign(new Error('Stream ended before the response completed'), { status: 502 });
  return completed;
}

function explainError(code, message) {
  switch (code) {
    case 'subscription_sharing_usage_limit_exceeded':
      return 'Your ChatGPT plan usage limit for this app was reached. Manage usage: https://chatgpt.com/settings/usage';
    case 'subscription_sharing_usage_unavailable':
    case 'subscription_sharing_user_unavailable':
      return 'ChatGPT plan usage is temporarily unavailable. Try again shortly.';
    case 'subscription_sharing_user_not_eligible':
      return 'This ChatGPT account is not eligible for plan usage in third-party apps.';
    case 'subscription_sharing_unsupported_capability':
      return `ChatGPT plan usage does not support this input or tool (${message}).`;
    default:
      return message || code || 'ChatGPT request failed';
  }
}

async function handleChat(req, res) {
  const body = JSON.parse((await readBody(req)) || '{}');
  const { instructions, input } = toResponsesInput(body.messages);
  const payload = { model: body.model, input, store: false, stream: true };
  if (instructions) payload.instructions = instructions;
  if (req.headers['x-instamod-web-search'] === '1') payload.tools = [{ type: 'web_search' }];

  const token = await getAccessToken();
  const r = await callResponses(token, payload);

  let text = '';
  const annotations = [];
  for (const item of r.output || []) {
    if (item.type !== 'message') continue;
    for (const c of item.content || []) {
      if (c.type === 'output_text') {
        text += c.text || '';
        for (const a of c.annotations || []) {
          if (a.type === 'url_citation') annotations.push({ type: 'url_citation', url_citation: { url: a.url, title: a.title } });
        }
      }
    }
  }
  send(res, 200, {
    id: r.id,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: r.model || body.model,
    choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: text, annotations } }],
  });
}

async function handleModels(res) {
  const token = await getAccessToken();
  const r = await fetch(`${API_BASE}/models`, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) throw Object.assign(new Error(`Model list failed (${r.status})`), { status: r.status });
  const j = await r.json();
  const list = (j.models || j.data || []).filter((m) => !m.visibility || m.visibility === 'list');
  send(res, 200, { object: 'list', data: list.map((m) => ({ id: m.slug || m.id, object: 'model', name: m.display_name || m.slug || m.id })) });
}

// ───────────────────────── server ─────────────────────────

function isAuthorizedApiCall(req) {
  // Web pages may reach 127.0.0.1 but cannot know the secret; also refuse any http(s) Origin
  const origin = req.headers.origin || '';
  if (/^https?:\/\//i.test(origin)) return false;
  return req.headers.authorization === `Bearer ${state.bridgeSecret}`;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  try {
    // Browser pages for the human (sign-in flow)
    if (req.method === 'GET' && url.pathname === '/') {
      const signedIn = !!state.tokens?.accessToken;
      return send(
        res,
        200,
        page(
          'InstaMod ChatGPT Bridge',
          signedIn
            ? `<p>Connected as <b>${escapeHtml(state.account?.email || 'ChatGPT user')}</b>.</p>
               <p>In InstaMod → AI → <b>Custom endpoint</b>:<br>Base URL <code>http://${HOST}:${PORT}/v1</code><br>API key <code>${state.bridgeSecret}</code></p>
               <form method="post" action="/logout"><button>Sign out</button></form>`
            : `<p>Use your own ChatGPT plan inside InstaMod Pro.</p><p><a href="/login">Sign in with ChatGPT</a></p>
               <p class="muted">Tokens are stored only on this computer (${escapeHtml(STATE_FILE)}).</p>`
        )
      );
    }
    if (req.method === 'GET' && url.pathname === '/login') {
      res.writeHead(302, { Location: buildAuthorizeUrl() });
      return res.end();
    }
    if (req.method === 'GET' && url.pathname === '/auth/callback') return handleCallback(url, res);
    if (req.method === 'POST' && url.pathname === '/logout') {
      // Same-origin form only
      const origin = req.headers.origin || '';
      if (origin && origin !== `http://${HOST}:${PORT}`) return send(res, 403, { error: 'forbidden' });
      const revoked = await signOut();
      return send(res, 200, page('Signed out', `<p>${revoked ? 'Session revoked.' : 'Signed out locally (revocation could not be confirmed; you can also disconnect the app in ChatGPT settings).'}</p><p><a href="/">Back</a></p>`));
    }

    // API for the extension
    if (url.pathname.startsWith('/v1/')) {
      if (!isAuthorizedApiCall(req)) return send(res, 401, { error: { message: 'Missing or wrong bridge key' } });
      if (req.method === 'GET' && url.pathname === '/v1/models') return await handleModels(res);
      if (req.method === 'POST' && url.pathname === '/v1/chat/completions') return await handleChat(req, res);
      if (url.pathname === '/v1/audio/transcriptions') {
        return send(res, 400, { error: { message: 'ChatGPT plan usage does not include transcription.' } });
      }
    }
    send(res, 404, { error: { message: 'Not found' } });
  } catch (e) {
    send(res, e.status || 500, { error: { message: e.message, code: e.code || undefined } });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`InstaMod ChatGPT Bridge on http://${HOST}:${PORT}`);
  console.log(state.tokens?.accessToken ? `Signed in as ${state.account?.email || 'ChatGPT user'}` : `Open http://${HOST}:${PORT}/ to sign in with ChatGPT`);
  console.log(`Extension settings → Custom endpoint: Base URL http://${HOST}:${PORT}/v1  ·  API key ${state.bridgeSecret}`);
});
