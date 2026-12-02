import {
  AI_KEYS_STORAGE,
  AIKeys,
  AiRequest,
  DEFAULT_AI_KEYS,
  TranscribeRequest,
  DEFAULT_SETTINGS,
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

import { startMcpBridge } from '../mcp/bridge-bg';

registerMlRoutes();
startMcpBridge();
// Top level so the ChatGPT sign-in redirect wakes the worker
registerChatGptAuth();

function configureSidePanel(): void {
  chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});
}
configureSidePanel();

/**
 * Background Service Worker (Manifest V3)
 */

const RULE_GHOST_STORY = 1001;
const RULE_GHOST_DM_ACTIVITY = 1002;
const RULE_GHOST_DM_ITEM = 1003;
const RULE_STORY_UA = 2001;

chrome.runtime.onInstalled.addListener(async (details) => {
  configureSidePanel();
  if (details.reason === 'install') {
    await chrome.storage.sync.set(DEFAULT_SETTINGS);
  }
  await migrateApiKeysToLocal();
  await updateDeclarativeRules();
});

chrome.runtime.onStartup.addListener(() => {
  configureSidePanel();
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
    console.warn('[SocialMod] key migration failed:', err);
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

let storySeenBypassActive = false;

async function updateDeclarativeRules(): Promise<void> {
  const settings = (await chrome.storage.sync.get(DEFAULT_SETTINGS)) as UserSettings;
  const rulesToRemove = [RULE_GHOST_STORY, RULE_GHOST_DM_ACTIVITY, RULE_GHOST_DM_ITEM, RULE_STORY_UA];
  const rulesToAdd: chrome.declarativeNetRequest.Rule[] = [];

  // Ghost Story backstop for the legacy REST beacon (/api/v1/stories/reel/seen/).
  // The GraphQL seen mutation is caught in the MAIN-world interceptor (body-based).
  if (settings.ghostModeStory && !storySeenBypassActive) {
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

  // RULE_STORY_UA (mobile UA for story uploads) is retired: the web session publishes
  // stories directly. It stays in rulesToRemove so old installs drop it.

  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: rulesToRemove,
    addRules: rulesToAdd,
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.action === 'OPEN_SIDE_PANEL') {
    const tabId = sender.tab?.id;
    if (typeof tabId !== 'number') {
      sendResponse({ ok: false, error: 'no tab id' });
      return false;
    }
    const view = typeof message.view === 'string' ? message.view : undefined;
    const subTab = typeof message.subTab === 'string' ? message.subTab : undefined;
    const reportKey = typeof message.reportKey === 'string' ? message.reportKey : undefined;
    const draftText = typeof message.draftText === 'string' ? message.draftText : undefined;
    // Call sidePanel.open synchronously inside onMessage before any await to preserve user gesture
    chrome.sidePanel
      .open({ tabId })
      .then(async () => {
        const patch: Record<string, unknown> = {};
        if (view) {
          patch.sidepanelView = view;
          if (view === 'library' && subTab) patch.sidepanelLibraryTab = subTab;
          if (view === 'settings' && subTab) patch.sidepanelSettingsTab = subTab;
        }
        if (reportKey) {
          patch.sidepanelRadarFocus = {
            reportKey,
            draftText,
            at: Date.now(),
          };
        }
        if (Object.keys(patch).length > 0) {
          await chrome.storage.local.set(patch);
        }
        if (view || reportKey) {
          chrome.runtime
            .sendMessage({ action: 'SIDE_PANEL_SHOW', view, subTab, reportKey, draftText })
            .catch(() => {});
        }
        sendResponse({ ok: true });
      })
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  // App-host relay for the story tools: a few i.instagram.com endpoints the mobile app uses
  // (story seen batch, reels_media, likers_chrono). Same session cookies; whitelisted paths
  // only; callers must be our own content script on instagram.com.
  if (message?.action === 'IG_HOST_REQUEST') {
    const fromIg =
      sender.id === chrome.runtime.id && typeof sender.url === 'string' && /^https:\/\/www\.instagram\.com\//.test(sender.url);
    const path = String(message.path || '');
    const allowed =
      /^\/api\/v2\/media\/seen\/\?reel=1&live_vod=0(&reel_skipped=0&live_vod_skipped=0)?$/.test(path) ||
      /^\/api\/v1\/feed\/reels_media\/\?(reel_ids=\d{1,25}&?){1,20}$/.test(path) ||
      /^\/api\/v1\/feed\/user\/\d{1,25}\/story\/$/.test(path) ||
      /^\/api\/v1\/media\/\d{5,25}\/likers_chrono\/(\?max_id=[A-Za-z0-9_%=.!~*'()-]{1,400})?$/.test(path);
    if (!fromIg || !allowed) {
      sendResponse({ ok: false, status: 0, body: 'not allowed' });
      return false;
    }
    const isPost = message.method === 'POST';
    fetch(`https://i.instagram.com${path}`, {
      method: isPost ? 'POST' : 'GET',
      credentials: 'include',
      headers: {
        'X-IG-App-ID': '936619743392459',
        'X-CSRFToken': String(message.csrf || ''),
        ...(isPost ? { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' } : {}),
      },
      body: isPost ? String(message.body || '') : undefined,
    })
      .then(async (res) => sendResponse({ ok: res.ok, status: res.status, body: (await res.text()).slice(0, 400_000) }))
      .catch((err) => sendResponse({ ok: false, status: 0, body: String(err?.message || err) }));
    return true;
  }

  // Temporarily lift RULE_GHOST_STORY only while user explicitly runs Commenters Story Viewer
  if (message?.action === 'STORY_SEEN_BYPASS') {
    storySeenBypassActive = Boolean(message.active);
    updateDeclarativeRules()
      .then(() => sendResponse({ ok: true, active: storySeenBypassActive }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  // Fallback Relay doc_id discovery from loaded static.cdninstagram.com bundles
  if (message?.action === 'DISCOVER_IG_STORY_OPS' && Array.isArray(message.scriptUrls)) {
    discoverStoryOpsFromBundles(message.scriptUrls as unknown[])
      .then((ops) => sendResponse({ ok: true, ops }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  // Download dispatcher
  if (message?.action === 'DOWNLOAD_MEDIA' && typeof message.url === 'string' && /^(https:|blob:|data:text\/)/.test(message.url)) {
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

  if (message?.action === 'OPENROUTER_MODELS') {
    fetch('https://openrouter.ai/api/v1/models')
      .then(async (res) => {
        if (!res.ok) throw new Error(`OpenRouter model list (${res.status})`);
        const data = await res.json();
        sendResponse({ ok: true, models: Array.isArray(data?.data) ? data.data : [] });
      })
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
    `&key_label=${encodeURIComponent('SocialMod')}`;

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

/**
 * Fetches allowlisted Instagram static JS bundles (*.cdninstagram.com) in small batches
 * to extract the live persisted GraphQL doc_ids for Story fetching and Story seen mutations.
 */
async function discoverStoryOpsFromBundles(rawUrls: unknown[]): Promise<{
  query?: { docId: string; friendly: string; varKeys: string[]; providedVars?: string[] };
  seen?: { docId: string; friendly: string; varKeys: string[] };
}> {
  const safeUrls: string[] = [];
  const seenUrl = new Set<string>();
  for (const item of rawUrls) {
    if (typeof item !== 'string') continue;
    try {
      const u = new URL(item);
      if (
        u.protocol === 'https:' &&
        (u.hostname.endsWith('.cdninstagram.com') || u.hostname === 'static.cdninstagram.com') &&
        !seenUrl.has(u.href)
      ) {
        seenUrl.add(u.href);
        safeUrls.push(u.href);
      }
    } catch {
      // Skip invalid URL
    }
    if (safeUrls.length >= 160) break;
  }

  let query: { docId: string; friendly: string; varKeys: string[]; providedVars?: string[] } | undefined;
  let seen: { docId: string; friendly: string; varKeys: string[] } | undefined;

  const QUERY_RE =
    /(PolarisStoriesV3ReelPageStandaloneQuery)(?:_instagramRelayOperation|\.graphql)?["'][\s\S]{0,220}?(?:exports\s*=\s*|id\s*:\s*|"id"\s*:\s*)["'](\d{10,24})["']/;
  const QUERY_ALT_RE =
    /(?:id\s*:\s*|"id"\s*:\s*)["'](\d{10,24})["'][\s\S]{0,180}?(?:name\s*:\s*|"name"\s*:\s*)["'](PolarisStoriesV3ReelPageStandaloneQuery)["']/;
  const QUERY_PV_RE = /PolarisStoriesV3ReelPageStandaloneQuery\$Parameters[\s\S]{0,600}?providedVariables:\{([^}]*)\}/;
  const SEEN_RE =
    /((?:use)?Polaris(?:StoriesV3|APIReel)Seen(?:Direct)?Mutation)(?:_instagramRelayOperation|\.graphql)?["'][\s\S]{0,220}?(?:exports\s*=\s*|id\s*:\s*|"id"\s*:\s*)["'](\d{10,24})["']/;
  const SEEN_ALT_RE =
    /(?:id\s*:\s*|"id"\s*:\s*)["'](\d{10,24})["'][\s\S]{0,180}?(?:name\s*:\s*|"name"\s*:\s*)["']((?:use)?Polaris(?:StoriesV3|APIReel)Seen(?:Direct)?Mutation)["']/;

  const BATCH = 6;
  for (let i = 0; i < safeUrls.length && (!query || !seen); i += BATCH) {
    const slice = safeUrls.slice(i, i + BATCH);
    const texts = await Promise.all(
      slice.map(async (url) => {
        try {
          const r = await fetch(url, { signal: AbortSignal.timeout(8_000) });
          return r.ok ? await r.text() : '';
        } catch {
          return '';
        }
      })
    );

    for (const js of texts) {
      if (!js) continue;
      if (!query && js.includes('PolarisStoriesV3ReelPageStandaloneQuery')) {
        const m1 = js.match(QUERY_RE);
        const m2 = !m1 ? js.match(QUERY_ALT_RE) : null;
        const friendly = m1 ? m1[1] : m2 ? m2[2] : '';
        const docId = m1 ? m1[2] : m2 ? m2[1] : '';
        if (docId && friendly) {
          const usesArr = js.includes('reel_ids_arr');
          const pvBlock = js.match(QUERY_PV_RE)?.[1] || '';
          const providedVars = [...pvBlock.matchAll(/(__relay_internal__pv__[A-Za-z0-9_]+)/g)].map((m) => m[1]);
          query = { docId, friendly, varKeys: [usesArr ? 'reel_ids_arr' : 'reel_ids'], providedVars };
        }
      }
      if (!seen && (js.includes('StoriesV3Seen') || js.includes('APIReelSeen'))) {
        const m1 = js.match(SEEN_RE);
        const m2 = !m1 ? js.match(SEEN_ALT_RE) : null;
        const friendly = m1 ? m1[1] : m2 ? m2[2] : '';
        const docId = m1 ? m1[2] : m2 ? m2[1] : '';
        if (docId && friendly) {
          seen = {
            docId,
            friendly,
            varKeys: ['reelId', 'reelMediaId', 'reelMediaOwnerId', 'reelMediaTakenAt', 'viewSeenAt'],
          };
        }
      }
      if (query && seen) break;
    }
  }

  return { query, seen };
}
