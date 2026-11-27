import {
  AI_KEYS_STORAGE,
  AIKeys,
  AiRequest,
  DEFAULT_AI_KEYS,
  TranscribeRequest,
  DEFAULT_SETTINGS,
  STORY_UPLOAD_MARKER,
  UserSettings,
} from '../types';
import { AiEngine, EngineContext } from '../core/ai-engine';
import { GoogleAuth } from '../ai/google-auth';
import { registerMlRoutes } from './background-ml';
import { Connections } from '../ai/router';
import {
  chatGptLogout,
  isChatGptConnected,
  listChatGptModels,
  registerChatGptAuth,
  startChatGptLogin,
} from '../ai/chatgpt';
import { BuiltinAi, BuiltinStatus } from '../ai/builtin';

registerMlRoutes();
// Top level so the ChatGPT sign-in redirect wakes the worker
registerChatGptAuth();

/**
 * Background Service Worker (Manifest V3)
 */

// Instagram's mobile-web story flow is the one that accepts configure_to_story.
// Only requests the extension's own story uploader tags with this marker get the
// mobile User-Agent; normal desktop browsing and desktop feed uploads are untouched.
const MOBILE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';

const RULE_GHOST_STORY = 1001;
const RULE_GHOST_DM_ACTIVITY = 1002;
const RULE_GHOST_DM_ITEM = 1003;
const RULE_STORY_UA = 2001;

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') {
    await chrome.storage.sync.set(DEFAULT_SETTINGS);
  }
  await migrateApiKeysToLocal();
  await updateDeclarativeRules();
});

chrome.runtime.onStartup.addListener(() => {
  migrateApiKeysToLocal();
  updateDeclarativeRules();
});

/**
 * v1.1 kept API keys inside settings.ai in chrome.storage.sync, which syncs them
 * to the Google account. Move them to chrome.storage.local once and strip them.
 */
async function migrateApiKeysToLocal(): Promise<void> {
  try {
    const { ai } = (await chrome.storage.sync.get('ai')) as { ai?: Record<string, unknown> };
    if (!ai) return;
    const legacy = ['geminiApiKey', 'openaiApiKey', 'claudeApiKey'] as const;
    if (!legacy.some((k) => k in ai)) return;

    const current = await readAiKeys();
    for (const k of legacy) {
      if (typeof ai[k] === 'string' && ai[k] && !current[k]) current[k] = ai[k] as string;
    }
    await chrome.storage.local.set({ [AI_KEYS_STORAGE]: current });

    const cleaned = { ...ai };
    for (const k of legacy) delete cleaned[k];
    // Retired model ids from v1.1 defaults move to the current defaults
    if (cleaned.modelName === 'gemini-1.5-flash') cleaned.modelName = 'gemini-flash-latest';
    if (cleaned.modelName === 'claude-3-5-sonnet-20241022') cleaned.modelName = 'claude-opus-5-5';
    if (cleaned.modelName === 'gpt-4o-mini') cleaned.modelName = 'gpt-5.4-mini';
    await chrome.storage.sync.set({ ai: cleaned });
  } catch (err) {
    console.warn('[InstaMod] key migration failed:', err);
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && (changes.ghostModeStory || changes.ghostModeDM)) {
    updateDeclarativeRules();
  }
});

const XHR_TYPES = [
  chrome.declarativeNetRequest.ResourceType.XMLHTTPREQUEST,
  chrome.declarativeNetRequest.ResourceType.OTHER,
];

async function updateDeclarativeRules(): Promise<void> {
  const settings = (await chrome.storage.sync.get(DEFAULT_SETTINGS)) as UserSettings;
  const rulesToRemove = [RULE_GHOST_STORY, RULE_GHOST_DM_ACTIVITY, RULE_GHOST_DM_ITEM, RULE_STORY_UA];
  const rulesToAdd: chrome.declarativeNetRequest.Rule[] = [];

  // Ghost Story backstop for the legacy REST beacon (/api/v1/stories/reel/seen/).
  // The GraphQL seen mutation is caught in the MAIN-world interceptor (body-based).
  if (settings.ghostModeStory) {
    rulesToAdd.push({
      id: RULE_GHOST_STORY,
      priority: 1,
      action: { type: chrome.declarativeNetRequest.RuleActionType.BLOCK },
      condition: { urlFilter: '/stories/reel/seen', requestDomains: ['instagram.com'], resourceTypes: XHR_TYPES },
    });
  }

  // Ghost DM backstops for REST receipts. Live chat goes over WebSocket and is
  // filtered in the interceptor.
  if (settings.ghostModeDM) {
    rulesToAdd.push(
      {
        id: RULE_GHOST_DM_ACTIVITY,
        priority: 1,
        action: { type: chrome.declarativeNetRequest.RuleActionType.BLOCK },
        condition: {
          urlFilter: '||instagram.com/api/v1/direct_v2/threads/*/activity_status_seen*',
          resourceTypes: XHR_TYPES,
        },
      },
      {
        id: RULE_GHOST_DM_ITEM,
        priority: 1,
        action: { type: chrome.declarativeNetRequest.RuleActionType.BLOCK },
        condition: {
          urlFilter: '||instagram.com/api/v1/direct_v2/threads/*/items/*/seen',
          resourceTypes: XHR_TYPES,
        },
      }
    );
  }

  rulesToAdd.push({
    id: RULE_STORY_UA,
    priority: 2,
    action: {
      type: chrome.declarativeNetRequest.RuleActionType.MODIFY_HEADERS,
      requestHeaders: [
        {
          header: 'user-agent',
          operation: chrome.declarativeNetRequest.HeaderOperation.SET,
          value: MOBILE_UA,
        },
      ],
    },
    condition: { urlFilter: STORY_UPLOAD_MARKER, requestDomains: ['instagram.com'], resourceTypes: XHR_TYPES },
  });

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: rulesToRemove,
    addRules: rulesToAdd,
  });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  // Download dispatcher
  // Proxy an Instagram API call through the service worker: host_permissions bypass CORS,
  // and web cookies (.instagram.com) are sent to app hosts like i.instagram.com.
  if (message?.action === 'IG_API' && typeof message.url === 'string' && /^https:\/\/[a-z.]*instagram\.com\//.test(message.url)) {
    (async () => {
      try {
        const res = await fetch(message.url, {
          method: message.method || 'GET',
          credentials: 'include',
          headers: message.headers || {},
          body: message.body,
        });
        const text = await res.text();
        sendResponse({ ok: res.ok, status: res.status, text: text.slice(0, 300000) });
      } catch (err: any) {
        sendResponse({ ok: false, status: 0, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (message?.action === 'DOWNLOAD_MEDIA' && message.url) {
    chrome.downloads.download(
      {
        url: message.url,
        filename: sanitizeFilename(message.filename || `instagram_${Date.now()}.mp4`),
        saveAs: false,
      },
      (downloadId) => {
        sendResponse({ success: !!downloadId, downloadId, error: chrome.runtime.lastError?.message });
      }
    );
    return true; // Keep message channel open for async response
  }

  // AI requests run here: keys stay in chrome.storage.local, tokens in the
  // encrypted vault, and CORS does not apply
  if (message?.action === 'AI_COMPLETE' && message.request) {
    (async () => {
      try {
        const ctx = await engineContext();
        const result = await AiEngine.complete(message.request as AiRequest, ctx);
        sendResponse({ ok: true, result });
      } catch (err: any) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (message?.action === 'AI_TRANSCRIBE' && message.request) {
    (async () => {
      try {
        const ctx = await engineContext();
        const { ai } = (await chrome.storage.sync.get({ ai: DEFAULT_SETTINGS.ai })) as Pick<UserSettings, 'ai'>;
        const result = await AiEngine.transcribe(message.request as TranscribeRequest, ctx, ai?.provider || 'auto');
        sendResponse({ ok: true, result });
      } catch (err: any) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  // Popup → which accounts are connected (for the account cards and Auto mode)
  if (message?.action === 'AI_CONNECTIONS') {
    getConnections(true)
      .then((conn) => sendResponse({ ok: true, conn }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  // ChatGPT: the sign-in continues in a tab; the result lands in chrome.storage.local
  // Sign in with Google (Gemini API OAuth, no key)
  if (typeof message?.action === 'string' && message.action.startsWith('GOOGLE_')) {
    (async () => {
      try {
        switch (message.action) {
          case 'GOOGLE_STATUS':
            return sendResponse({ ok: true, status: await GoogleAuth.status() });
          case 'GOOGLE_SET_CLIENT_ID':
            await GoogleAuth.setClientId(String(message.clientId || ''));
            return sendResponse({ ok: true, status: await GoogleAuth.status() });
          case 'GOOGLE_LOGIN':
            return sendResponse({ ok: true, status: await GoogleAuth.signIn() });
          case 'GOOGLE_LOGOUT':
            await GoogleAuth.signOut();
            return sendResponse({ ok: true, status: await GoogleAuth.status() });
          default:
            return sendResponse({ ok: false, error: 'unknown action' });
        }
      } catch (err: any) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  if (message?.action === 'CHATGPT_LOGIN') {
    startChatGptLogin()
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }
  if (message?.action === 'CHATGPT_LOGOUT') {
    chatGptLogout()
      .then((r) => sendResponse({ ok: true, ...r }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }
  if (message?.action === 'CHATGPT_MODELS') {
    listChatGptModels()
      .then((models) => sendResponse({ ok: true, models }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  // Gemini key picked up on aistudio.google.com after the user confirmed it
  if (message?.action === 'GEMINI_KEY_CAPTURED' && typeof message.key === 'string') {
    (async () => {
      const key = message.key.trim();
      if (!/^AIza[0-9A-Za-z_-]{35}$/.test(key)) return sendResponse({ ok: false, error: 'invalid key format' });
      try {
        const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', {
          headers: { 'x-goog-api-key': key },
        });
        if (!r.ok) return sendResponse({ ok: false, error: `Google answered ${r.status}` });
        const keys = await readAiKeys();
        keys.geminiApiKey = key;
        await chrome.storage.local.set({ [AI_KEYS_STORAGE]: keys });
        await chrome.storage.local.remove('geminiConnectUntil');
        sendResponse({ ok: true });
      } catch (err: any) {
        sendResponse({ ok: false, error: err?.message || String(err) });
      }
    })();
    return true;
  }

  // The popup closes as soon as the sign-in window takes focus, so the whole
  // OAuth flow has to live here in the service worker.
  if (message?.action === 'OPENROUTER_LOGIN') {
    openRouterLogin()
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }
});

let builtinCache: { at: number; status: BuiltinStatus } | null = null;

async function builtinStatus(fresh = false): Promise<BuiltinStatus> {
  if (fresh || !builtinCache || Date.now() - builtinCache.at > 60_000) {
    builtinCache = { at: Date.now(), status: await BuiltinAi.status() };
  }
  return builtinCache.status;
}

async function getConnections(fresh = false): Promise<Connections> {
  const keys = await readAiKeys();
  const { ai } = (await chrome.storage.sync.get({ ai: DEFAULT_SETTINGS.ai })) as Pick<UserSettings, 'ai'>;
  const [chatgpt, builtin] = await Promise.all([isChatGptConnected(), builtinStatus(fresh)]);
  return {
    chatgpt,
    openrouter: !!keys.openrouterApiKey,
    gemini: !!keys.geminiApiKey || (await GoogleAuth.status()).connected,
    openai: !!keys.openaiApiKey,
    claude: !!keys.claudeApiKey,
    builtin: builtin.state === 'available',
    builtinAudio: builtin.state === 'available' && builtin.audio,
    custom: !!ai?.customBaseUrl,
  };
}

async function engineContext(): Promise<EngineContext> {
  const keys = await readAiKeys();
  // No Gemini key: use the Google sign-in token (refreshed silently)
  if (!keys.geminiApiKey && (await GoogleAuth.status()).connected) {
    keys.geminiAccessToken = await GoogleAuth.token().catch(() => undefined);
  }
  const sync = (await chrome.storage.sync.get({ ai: DEFAULT_SETTINGS.ai, language: DEFAULT_SETTINGS.language })) as Pick<
    UserSettings,
    'ai' | 'language'
  >;
  return {
    keys,
    customBaseUrl: sync.ai?.customBaseUrl || '',
    conn: await getConnections(),
    lang: sync.language === 'en' ? 'en' : 'ar',
  };
}

async function readAiKeys(): Promise<AIKeys> {
  const stored = await chrome.storage.local.get(AI_KEYS_STORAGE);
  return { ...DEFAULT_AI_KEYS, ...(stored[AI_KEYS_STORAGE] || {}) };
}

/**
 * "Sign in with OpenRouter" (OAuth PKCE): the user logs in with their own
 * OpenRouter account and OpenRouter issues a user-controlled API key to the
 * extension. No key copy-pasting, and free models are available.
 */
async function openRouterLogin(): Promise<void> {
  const verifierBytes = crypto.getRandomValues(new Uint8Array(48));
  const verifier = base64Url(verifierBytes);
  const challenge = base64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const redirect = chrome.identity.getRedirectURL('openrouter');

  const authUrl =
    'https://openrouter.ai/auth' +
    `?callback_url=${encodeURIComponent(redirect)}` +
    `&code_challenge=${encodeURIComponent(challenge)}` +
    '&code_challenge_method=S256' +
    `&key_label=${encodeURIComponent('InstaMod Pro')}`;

  const finalUrl = await chrome.identity.launchWebAuthFlow({ url: authUrl, interactive: true });
  if (!finalUrl) throw new Error('Sign-in was cancelled.');
  const code = new URL(finalUrl).searchParams.get('code');
  if (!code) throw new Error('OpenRouter did not return an authorization code.');

  const res = await fetch('https://openrouter.ai/api/v1/auth/keys', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }),
  });
  if (!res.ok) throw new Error(`OpenRouter key exchange failed (${res.status}): ${await res.text()}`);
  const { key } = await res.json();
  if (!key) throw new Error('OpenRouter returned no key.');

  const keys = await readAiKeys();
  keys.openrouterApiKey = key;
  await chrome.storage.local.set({ [AI_KEYS_STORAGE]: keys });
}

function base64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function sanitizeFilename(name: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').slice(0, 180);
}
