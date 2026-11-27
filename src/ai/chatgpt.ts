import { AiResult, AiSource } from '../types';
import { TokenVault } from './token-vault';

/**
 * "Sign in with ChatGPT" plan usage, inside the extension.
 * Docs: https://developers.openai.com/siwc/token-sharing-open-source
 *
 * The flow requires a loopback redirect (http://127.0.0.1:<port>/auth/callback).
 * An extension cannot listen on a port, so the authorize page opens in a normal
 * tab and the redirect is caught with chrome.tabs.onUpdated (our host permission
 * for http://127.0.0.1/* exposes the URL); nothing is ever served on that port.
 *
 * Storage: registration (host id, issued client id) in chrome.storage.local;
 * tokens encrypted in TokenVault; the in-flight sign-in in chrome.storage.session
 * so it survives service-worker restarts while the user is on OpenAI's page.
 */

const AUTH_BASE = 'https://auth.openai.com';
const API_BASE = 'https://api.openai.com/v1';
const RESOURCE = 'https://api.openai.com/v1';
const SCOPES = 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
const REDIRECT_URI = 'http://127.0.0.1:1455/auth/callback';
const APP_NAME = 'InstaMod Pro';

const REG_KEY = 'chatgptReg';
const STATUS_KEY = 'chatgptStatus';
const PENDING_KEY = 'chatgptPending';
const VAULT_NAME = 'chatgpt';

export interface ChatGptStatus {
  state: 'disconnected' | 'signing_in' | 'connected' | 'error';
  email?: string;
  error?: string;
  /** Set when plan usage hit a limit; the popup links to chatgpt.com/settings/usage */
  limited?: boolean;
}

interface Registration {
  hostId: string;
  clientId?: string;
}

interface Pending {
  tabId: number;
  state: string;
  verifier: string;
  nonce: string;
  createdAt: number;
}

interface Tokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  scope: string;
}

const b64url = (bytes: Uint8Array): string => {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const decodeJwt = (jwt: string): Record<string, any> => {
  try {
    const part = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(decodeURIComponent(escape(atob(part.padEnd(Math.ceil(part.length / 4) * 4, '=')))));
  } catch {
    return {};
  }
};

async function getRegistration(): Promise<Registration> {
  const stored = (await chrome.storage.local.get(REG_KEY))[REG_KEY] as Registration | undefined;
  if (stored?.hostId) return stored;
  // Opaque, stable per install: no email or user id inside
  const reg: Registration = { hostId: `urn:uuid:${crypto.randomUUID()}` };
  await chrome.storage.local.set({ [REG_KEY]: reg });
  return reg;
}

async function setStatus(status: ChatGptStatus): Promise<void> {
  await chrome.storage.local.set({ [STATUS_KEY]: status });
}

export async function getChatGptStatus(): Promise<ChatGptStatus> {
  return ((await chrome.storage.local.get(STATUS_KEY))[STATUS_KEY] as ChatGptStatus) || { state: 'disconnected' };
}

async function tokenRequest(fields: Record<string, string>): Promise<any> {
  const res = await fetch(`${AUTH_BASE}/api/accounts/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields),
  });
  const text = await res.text();
  let json: any = {};
  try {
    json = JSON.parse(text);
  } catch {
    // non-JSON error body
  }
  if (!res.ok) {
    throw Object.assign(new Error(json.error_description || json.error || text || `HTTP ${res.status}`), {
      code: json.error || '',
    });
  }
  return json;
}

async function storeTokens(tok: any, previous?: Tokens | null): Promise<Tokens> {
  const tokens: Tokens = {
    accessToken: tok.access_token,
    // Refresh tokens rotate: always keep the newest one
    refreshToken: tok.refresh_token || previous?.refreshToken || '',
    expiresAt: Date.now() + (Number(tok.expires_in) || 3600) * 1000,
    scope: tok.scope || previous?.scope || '',
  };
  await TokenVault.save(VAULT_NAME, tokens);
  return tokens;
}

// ───────────────────────── sign-in ─────────────────────────

export async function startChatGptLogin(): Promise<void> {
  const reg = await getRegistration();
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const nonce = b64url(crypto.getRandomValues(new Uint8Array(16)));

  const params = new URLSearchParams({
    client_id: reg.clientId || 'dynamic_agent_client',
    ext_agent_host_id: reg.hostId,
    response_type: 'code',
    redirect_uri: REDIRECT_URI,
    scope: SCOPES,
    resource: RESOURCE,
    state,
    nonce,
    code_challenge_method: 'S256',
    code_challenge: challenge,
  });
  if (!reg.clientId) params.set('agent_name_hint', APP_NAME); // first registration only

  const tab = await chrome.tabs.create({ url: `${AUTH_BASE}/api/accounts/authorize?${params}`, active: true });
  const pending: Pending = { tabId: tab.id ?? -1, state, verifier, nonce, createdAt: Date.now() };
  await chrome.storage.session.set({ [PENDING_KEY]: pending });
  await setStatus({ state: 'signing_in' });
}

async function finishLogin(url: URL, pending: Pending): Promise<void> {
  const reg = await getRegistration();
  const err = url.searchParams.get('error');
  if (err) {
    // access_denied: the user declined; never exchange a code in that case
    await setStatus({ state: err === 'access_denied' ? 'disconnected' : 'error', error: err === 'access_denied' ? undefined : err });
    return;
  }
  if (url.searchParams.get('state') !== pending.state) {
    await setStatus({ state: 'error', error: 'Sign-in state mismatch. Please try again.' });
    return;
  }
  const issued = url.searchParams.get('client_id');
  if (issued) {
    reg.clientId = issued;
    await chrome.storage.local.set({ [REG_KEY]: reg });
  }
  if (!reg.clientId) {
    await setStatus({ state: 'error', error: 'OpenAI did not issue a client id. Please try again.' });
    return;
  }

  try {
    const tok = await tokenRequest({
      grant_type: 'authorization_code',
      client_id: reg.clientId,
      code: url.searchParams.get('code') || '',
      code_verifier: pending.verifier,
      redirect_uri: REDIRECT_URI,
      resource: RESOURCE,
    });
    const claims = tok.id_token ? decodeJwt(tok.id_token) : {};
    if (claims.nonce && claims.nonce !== pending.nonce) throw new Error('ID token nonce mismatch');
    if (claims.aud && ![].concat(claims.aud).includes(reg.clientId as never)) throw new Error('ID token audience mismatch');

    const tokens = await storeTokens(tok);
    if (!/(^|\s)chatgpt\.tokens\.use\.direct(\s|$)/.test(tokens.scope.replace(/\+/g, ' '))) {
      await TokenVault.clear(VAULT_NAME);
      await setStatus({ state: 'error', error: 'Plan usage was not authorized for this account.' });
      return;
    }
    await setStatus({ state: 'connected', email: claims.email || '' });
  } catch (e: any) {
    // invalid_grant on exchange: discard the code; the user simply signs in again
    await setStatus({ state: 'error', error: e?.message || String(e) });
  }
}

/** Must be called once at service-worker start (top level) so redirects wake it up. */
export function registerChatGptAuth(): void {
  chrome.tabs.onUpdated.addListener(async (tabId, changeInfo) => {
    const raw = changeInfo.url;
    if (!raw || !raw.startsWith(REDIRECT_URI)) return;
    const pending = (await chrome.storage.session.get(PENDING_KEY))[PENDING_KEY] as Pending | undefined;
    if (!pending || pending.tabId !== tabId) return;
    await chrome.storage.session.remove(PENDING_KEY);
    chrome.tabs.remove(tabId).catch(() => {});
    if (Date.now() - pending.createdAt > 15 * 60_000) {
      await setStatus({ state: 'error', error: 'Sign-in took too long. Please try again.' });
      return;
    }
    await finishLogin(new URL(raw), pending);
  });

  // User closed the sign-in tab before finishing
  chrome.tabs.onRemoved.addListener(async (tabId) => {
    const pending = (await chrome.storage.session.get(PENDING_KEY))[PENDING_KEY] as Pending | undefined;
    if (pending?.tabId !== tabId) return;
    await chrome.storage.session.remove(PENDING_KEY);
    const status = await getChatGptStatus();
    if (status.state === 'signing_in') await setStatus({ state: 'disconnected' });
  });
}

// ───────────────────────── tokens ─────────────────────────

const TERMINAL_REFRESH = new Set([
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused',
]);
let refreshing: Promise<Tokens> | null = null;

export async function isChatGptConnected(): Promise<boolean> {
  return (await getChatGptStatus()).state === 'connected' && !!(await TokenVault.load<Tokens>(VAULT_NAME));
}

async function getAccessToken(force = false): Promise<string> {
  const tokens = await TokenVault.load<Tokens>(VAULT_NAME);
  if (!tokens?.accessToken) throw Object.assign(new Error('ChatGPT is not connected. Sign in from the extension popup.'), { code: 'not_connected' });
  if (!force && Date.now() < tokens.expiresAt - 120_000) return tokens.accessToken;

  // Rotating refresh tokens: never run two refreshes at once
  if (!refreshing) {
    refreshing = (async () => {
      const reg = await getRegistration();
      try {
        const tok = await tokenRequest({
          grant_type: 'refresh_token',
          client_id: reg.clientId || '',
          refresh_token: tokens.refreshToken,
          resource: RESOURCE,
        });
        return await storeTokens(tok, tokens);
      } catch (e: any) {
        if (TERMINAL_REFRESH.has(e.code)) {
          await TokenVault.clear(VAULT_NAME);
          await setStatus({ state: 'error', error: 'Your ChatGPT session ended. Please sign in again.' });
        }
        // Temporary failures keep the credentials (per OpenAI's guidance)
        throw e;
      } finally {
        refreshing = null;
      }
    })();
  }
  return (await refreshing).accessToken;
}

export async function chatGptLogout(): Promise<{ revoked: boolean }> {
  const tokens = await TokenVault.load<Tokens>(VAULT_NAME);
  const reg = await getRegistration();
  let revoked = false;
  if (tokens?.refreshToken && reg.clientId) {
    try {
      const conf = await (await fetch(`${AUTH_BASE}/.well-known/openid-configuration`)).json();
      if (conf.revocation_endpoint) {
        const r = await fetch(conf.revocation_endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: tokens.refreshToken, token_type_hint: 'refresh_token', client_id: reg.clientId }),
        });
        revoked = r.ok;
      }
    } catch {
      revoked = false;
    }
  }
  await TokenVault.clear(VAULT_NAME);
  // The issued client id and host id stay: signing in again reuses them
  await setStatus({ state: 'disconnected' });
  return { revoked };
}

// ───────────────────────── API ─────────────────────────

let modelCache: { at: number; ids: string[] } | null = null;

export async function listChatGptModels(): Promise<Array<{ id: string; name: string }>> {
  const token = await getAccessToken();
  const res = await fetch(`${API_BASE}/models`, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`ChatGPT model list failed (${res.status})`);
  const j = await res.json();
  const list: any[] = (j.models || j.data || []).filter((m: any) => !m.visibility || m.visibility === 'list');
  const out = list
    .map((m) => ({ id: String(m.slug || m.id || ''), name: String(m.display_name || m.slug || m.id || '') }))
    .filter((m) => m.id);
  modelCache = { at: Date.now(), ids: out.map((m) => m.id) };
  return out;
}

async function defaultModel(): Promise<string> {
  if (!modelCache || Date.now() - modelCache.at > 6 * 3600_000) await listChatGptModels();
  const id = modelCache?.ids[0];
  if (!id) throw new Error('No ChatGPT models are available to this account.');
  return id;
}

function explain(code: string, message: string): string {
  switch (code) {
    case 'subscription_sharing_usage_limit_exceeded':
      return 'Your ChatGPT plan usage limit for this app was reached. Manage usage: https://chatgpt.com/settings/usage';
    case 'subscription_sharing_usage_unavailable':
    case 'subscription_sharing_user_unavailable':
      return 'ChatGPT plan usage is temporarily unavailable. Try again shortly.';
    case 'subscription_sharing_user_not_eligible':
      return 'This ChatGPT account is not eligible to use its plan in other apps.';
    case 'subscription_sharing_unsupported_capability':
      return `ChatGPT plan usage does not support part of this request (${message}).`;
    default:
      return message || code || 'ChatGPT request failed';
  }
}

export async function callChatGpt(
  prompt: string,
  frames: string[] | undefined,
  webSources: boolean,
  model: string
): Promise<AiResult & { model: string }> {
  const chosen = model || (await defaultModel());
  // Plan usage accepts text and images only: audio/video are never sent
  const content: any[] = [{ type: 'input_text', text: prompt }];
  for (const f of frames || []) content.push({ type: 'input_image', image_url: `data:image/jpeg;base64,${f}` });
  const body: Record<string, unknown> = {
    model: chosen,
    instructions: 'You are an expert social media, video and open-source intelligence analyst.',
    input: [{ role: 'user', content }],
    store: false,
    stream: true,
  };
  if (webSources) body.tools = [{ type: 'web_search' }];

  const send = async (token: string) =>
    fetch(`${API_BASE}/responses`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(body),
    });

  let res = await send(await getAccessToken());
  if (res.status === 401) res = await send(await getAccessToken(true)); // one forced refresh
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
    if (code === 'subscription_sharing_usage_limit_exceeded') {
      await setStatus({ ...(await getChatGptStatus()), limited: true });
    }
    throw Object.assign(new Error(`ChatGPT: ${explain(code, message)}`), { code, status: res.status });
  }

  // SSE: success only on response.completed. Plan-usage streams deliver the text
  // as deltas and may send a completed response WITHOUT output, so collect
  // text from every event shape and use the most complete one.
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let completed: any = null;
  const deltas = new Map<string, string>(); // item:content -> streamed text
  const doneTexts = new Map<string, string>(); // item:content -> final part text
  const doneItems: any[] = [];
  const sources: AiSource[] = [];
  const partKey = (ev: any) => `${ev.item_id ?? ev.output_index ?? 0}:${ev.content_index ?? 0}`;
  const addCitation = (a: any) => {
    const url = a?.url || a?.url_citation?.url;
    if (a && (a.type === 'url_citation' || a.url_citation) && url) {
      sources.push({ url, title: a.title || a.url_citation?.title || url });
    }
  };

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let idx: number;
    while ((idx = buf.indexOf('\n\n')) !== -1) {
      const block = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const data = block
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('');
      if (!data || data === '[DONE]') continue;
      let ev: any;
      try {
        ev = JSON.parse(data);
      } catch {
        continue;
      }
      switch (ev.type) {
        case 'response.output_text.delta':
          deltas.set(partKey(ev), (deltas.get(partKey(ev)) || '') + (ev.delta || ''));
          break;
        case 'response.output_text.done':
          if (typeof ev.text === 'string') doneTexts.set(partKey(ev), ev.text);
          break;
        case 'response.output_text.annotation.added':
          addCitation(ev.annotation);
          break;
        case 'response.output_item.done':
          if (ev.item) doneItems.push(ev.item);
          break;
        case 'response.completed':
          completed = ev.response;
          break;
        case 'response.failed':
        case 'error': {
          const e = ev.response?.error || ev.error || {};
          throw Object.assign(new Error(`ChatGPT: ${explain(e.code, e.message || 'Response failed')}`), { code: e.code });
        }
      }
    }
  }
  if (!completed) throw new Error('ChatGPT: the response ended before completing.');

  const fromItems = (items: any[]): string => {
    let out = '';
    for (const item of items || []) {
      if (item?.type !== 'message') continue;
      for (const c of item.content || []) {
        if (c.type !== 'output_text') continue;
        out += c.text || '';
        for (const a of c.annotations || []) addCitation(a);
      }
    }
    return out;
  };
  const joined = (m: Map<string, string>) => Array.from(m.values()).join('');
  const candidates = [fromItems(completed.output), fromItems(doneItems), joined(doneTexts), joined(deltas)];
  const text = candidates.reduce((best, t) => (t.trim().length > best.trim().length ? t : best), '');
  // Deduplicate citations collected from several event shapes
  const seen = new Set<string>();
  const uniqueSources = sources.filter((s) => (seen.has(s.url) ? false : (seen.add(s.url), true)));

  return {
    text: text.trim() || 'ChatGPT finished without any text. Try again, or pick another model in Settings.',
    sources: uniqueSources,
    input: frames?.length ? 'frames' : 'text',
    model: chosen,
  };
}
