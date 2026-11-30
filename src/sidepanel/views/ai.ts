import { BuiltinAi, BuiltinStatus } from '../../ai/builtin';
import type { ChatGptStatus } from '../../ai/chatgpt';
import type { Connections } from '../../ai/router';
import { localizeError } from '../../core/error-i18n';
import { SettingsManager } from '../../core/settings';
import {
  AI_KEYS_STORAGE,
  AIKeys,
  AIProvider,
  AISettings,
  DEFAULT_AI_KEYS,
  DEFAULT_MODELS,
  Language,
  MODEL_SUGGESTIONS,
  UserSettings,
} from '../../types';
import { CopyKey, formatNum, UI_COPY } from '../copy';
import { FlashController } from '../flash';

export const AI_PROVIDERS: AIProvider[] = [
  'auto',
  'chatgpt',
  'openrouter',
  'gemini',
  'builtin',
  'openai',
  'claude',
  'custom',
];

const MODEL_MEMORY_KEY = 'instamod_models_by_provider';
const GEMINI_KEY_RE = /AIza[0-9A-Za-z_\-]{30,}/;

type KeyField = Exclude<keyof AIKeys, 'geminiAccessToken'>;
type GgAuth = { configured: boolean; connected: boolean; email?: string; redirectUri: string };

type RawModelOption =
  | { kind: 'auto_router' }
  | { kind: 'openrouter'; id: string; name: string; free: boolean; vision: boolean }
  | { kind: 'plain'; value: string; label?: string };

export interface AiViewController {
  applyLocale: () => void;
  syncFromSettings: (settings: UserSettings, forceInputs?: boolean) => void;
}

export async function initAiView(
  getLang: () => Language,
  flash: FlashController
): Promise<AiViewController> {
  const c = (key: CopyKey): string => UI_COPY[getLang()][key];

  const provChips = Array.from(
    document.querySelectorAll<HTMLButtonElement>('#view-ai [data-prov-choice]')
  );
  const inputModel = document.getElementById('input-ai-model') as HTMLInputElement;
  const modelList = document.getElementById('model-list') as HTMLDataListElement;
  const modelHint = document.getElementById('model-hint') as HTMLElement;
  const modelField = document.getElementById('model-field') as HTMLElement;
  const routeHint = document.getElementById('route-hint') as HTMLElement;
  const inputBase = document.getElementById('input-custom-base') as HTMLInputElement;
  const aiMsg = document.getElementById('ai-status-msg') as HTMLElement;
  const btnSaveAi = document.getElementById('btn-save-ai') as HTMLButtonElement;

  const btnOrLogin = document.getElementById('btn-or-login') as HTMLButtonElement;
  const btnOrLogout = document.getElementById('btn-or-logout') as HTMLButtonElement;
  const orStatus = document.getElementById('or-status') as HTMLElement;
  const orDot = document.getElementById('or-dot') as HTMLElement;

  const btnCgLogin = document.getElementById('btn-cg-login') as HTMLButtonElement;
  const btnCgLogout = document.getElementById('btn-cg-logout') as HTMLButtonElement;
  const cgState = document.getElementById('cg-state') as HTMLElement;
  const cgDot = document.getElementById('cg-dot') as HTMLElement;
  const cgDetail = document.getElementById('cg-detail') as HTMLElement;
  const cgUsage = document.getElementById('cg-usage') as HTMLAnchorElement;

  const btnGgConnect = document.getElementById('btn-gg-connect') as HTMLButtonElement;
  const btnGgDisconnect = document.getElementById('btn-gg-disconnect') as HTMLButtonElement;
  const btnGgSignIn = document.getElementById('btn-gg-signin') as HTMLButtonElement;
  const ggAccount = document.getElementById('gg-account') as HTMLElement;
  const ggSetup = document.getElementById('gg-setup') as HTMLDetailsElement;
  const ggClientId = document.getElementById('gg-client-id') as HTMLInputElement;
  const ggRedirect = document.getElementById('gg-redirect') as HTMLInputElement;
  const btnGgSaveClient = document.getElementById('btn-gg-save-client') as HTMLButtonElement;
  const btnGgPaste = document.getElementById('btn-gg-paste') as HTMLButtonElement;
  const ggSteps = document.getElementById('gg-steps') as HTMLElement;
  const ggState = document.getElementById('gg-state') as HTMLElement;
  const ggDot = document.getElementById('gg-dot') as HTMLElement;

  const btnBiEnable = document.getElementById('btn-bi-enable') as HTMLButtonElement;
  const biState = document.getElementById('bi-state') as HTMLElement;
  const biDot = document.getElementById('bi-dot') as HTMLElement;
  const biDetail = document.getElementById('bi-detail') as HTMLElement;
  const biProgress = document.getElementById('bi-progress') as HTMLElement;
  const biProgressFill = document.getElementById('bi-progress-fill') as HTMLElement;

  const keyInputs: Record<KeyField, HTMLInputElement> = {
    openrouterApiKey: document.getElementById('key-openrouter') as HTMLInputElement,
    geminiApiKey: document.getElementById('key-gemini') as HTMLInputElement,
    openaiApiKey: document.getElementById('key-openai') as HTMLInputElement,
    claudeApiKey: document.getElementById('key-claude') as HTMLInputElement,
    customApiKey: document.getElementById('key-custom') as HTMLInputElement,
  };

  const aiToggleInputs = Array.from(document.querySelectorAll<HTMLInputElement>('input[data-ai]'));

  const initialSettings = SettingsManager.get();
  let keys: AIKeys = { ...DEFAULT_AI_KEYS };
  let provider: AIProvider = AI_PROVIDERS.includes(initialSettings.ai.provider)
    ? initialSettings.ai.provider
    : 'auto';
  let lastSyncedAi: AISettings = { ...initialSettings.ai };
  let modelHintMode: 'live' | 'static' | 'loading' = 'static';
  let conn: Connections | null = null;
  let cgStatus: ChatGptStatus = { state: 'disconnected' };
  let ggAuth: GgAuth | null = null;
  let ggChecking = false;
  let biStatus: BuiltinStatus | null = null;
  let biProgressValue: number | null = null;
  let currentRawOptions: RawModelOption[] = [];
  let openRouterRawCache: RawModelOption[] | null = null;
  let modelMemory: Partial<Record<AIProvider, string>> = {};

  // ── Per-provider model memory in storage.local (migrating legacy localStorage) ──
  const initModelMemory = async () => {
    try {
      const stored = await chrome.storage.local.get(MODEL_MEMORY_KEY);
      const fromStorage =
        stored[MODEL_MEMORY_KEY] && typeof stored[MODEL_MEMORY_KEY] === 'object'
          ? (stored[MODEL_MEMORY_KEY] as Partial<Record<AIProvider, string>>)
          : {};
      let legacy: Partial<Record<AIProvider, string>> = {};
      try {
        const rawLegacy = localStorage.getItem(MODEL_MEMORY_KEY);
        if (rawLegacy) {
          const parsed = JSON.parse(rawLegacy);
          if (parsed && typeof parsed === 'object') legacy = parsed;
          localStorage.removeItem(MODEL_MEMORY_KEY);
        }
      } catch {
        // Ignore legacy storage read error
      }
      modelMemory = { ...legacy, ...fromStorage };
      if (Object.keys(legacy).length > 0) {
        await chrome.storage.local.set({ [MODEL_MEMORY_KEY]: modelMemory });
      }
    } catch {
      modelMemory = {};
    }
  };

  const rememberModel = (prov: AIProvider, model: string) => {
    if (!model) return;
    modelMemory = { ...modelMemory, [prov]: model };
    chrome.storage.local.set({ [MODEL_MEMORY_KEY]: modelMemory }).catch(() => {});
  };

  const setDot = (dot: HTMLElement, kind: 'on' | 'busy' | 'err' | 'off') => {
    dot.className = `status-dot${kind === 'off' ? '' : ` ${kind}`}`;
  };

  const setState = (el: HTMLElement, text: string, kind: 'on' | 'err' | 'off' = 'off') => {
    el.textContent = text;
    el.className = `acct-state${kind === 'off' ? '' : ` ${kind}`}`;
  };

  const loadKeys = async () => {
    const stored = await chrome.storage.local.get(AI_KEYS_STORAGE);
    keys = { ...DEFAULT_AI_KEYS, ...(stored[AI_KEYS_STORAGE] || {}) };
    (Object.keys(keyInputs) as KeyField[]).forEach((k) => {
      if (document.activeElement !== keyInputs[k]) {
        keyInputs[k].value = keys[k] || '';
      }
    });
    renderAccounts();
  };

  const saveKeyPatch = async (patch: Partial<AIKeys>) => {
    const stored = await chrome.storage.local.get(AI_KEYS_STORAGE);
    const next: AIKeys = { ...DEFAULT_AI_KEYS, ...(stored[AI_KEYS_STORAGE] || {}), ...patch };
    await chrome.storage.local.set({ [AI_KEYS_STORAGE]: next });
  };

  const refreshConnections = async () => {
    try {
      const res = await chrome.runtime.sendMessage({ action: 'AI_CONNECTIONS' });
      conn = res?.ok ? (res.conn as Connections) : null;
    } catch {
      conn = null;
    }
    renderRouteHint();
  };

  const refreshGoogleAuth = async () => {
    try {
      const r = await chrome.runtime.sendMessage({ action: 'GOOGLE_STATUS' });
      if (r?.ok) ggAuth = r.status as GgAuth;
    } catch {
      // Keep last known status if background worker is waking up
    }
    renderGoogle();
  };

  function renderOpenRouterState() {
    const connected = Boolean(keys.openrouterApiKey);
    setState(orStatus, connected ? c('stConnected') : c('stDisconnected'), connected ? 'on' : 'off');
    setDot(orDot, connected ? 'on' : 'off');
    btnOrLogin.hidden = connected;
    btnOrLogout.hidden = !connected;
    btnOrLogin.disabled = false;
  }

  function renderChatGpt() {
    const lang = getLang();
    const st = cgStatus;
    const connected = st.state === 'connected';
    setDot(cgDot, connected ? 'on' : st.state === 'signing_in' ? 'busy' : st.state === 'error' ? 'err' : 'off');
    setState(
      cgState,
      connected
        ? st.email || c('stConnected')
        : st.state === 'signing_in'
          ? c('stSigningIn')
          : st.state === 'error'
            ? c('stError')
            : c('stDisconnected'),
      connected ? 'on' : st.state === 'error' ? 'err' : 'off'
    );
    const detail =
      st.state === 'signing_in'
        ? c('cgSigningInHint')
        : st.state === 'error'
          ? localizeError(st.error || '', lang)
          : connected && st.limited
            ? c('cgLimited')
            : '';
    cgDetail.textContent = detail;
    cgDetail.hidden = !detail;
    cgDetail.classList.toggle('err', st.state === 'error' || Boolean(st.limited));
    btnCgLogin.hidden = connected;
    btnCgLogout.hidden = !connected;
    cgUsage.hidden = !connected;
  }

  function renderGoogle() {
    const viaOAuth = Boolean(ggAuth?.connected);
    const connected = Boolean(keys.geminiApiKey) || viaOAuth;
    ggAccount.hidden = !viaOAuth;
    ggAccount.textContent = viaOAuth ? `${c('ggSignedInAs')} ${ggAuth?.email || 'Google'}` : '';
    btnGgSignIn.hidden = connected;
    if (ggAuth) {
      ggRedirect.value = ggAuth.redirectUri;
      if (document.activeElement !== ggClientId) {
        ggClientId.value = ggClientId.value || '';
      }
    }
    setDot(ggDot, ggChecking ? 'busy' : connected ? 'on' : 'off');
    setState(
      ggState,
      ggChecking ? c('stChecking') : connected ? c('stConnected') : c('stDisconnected'),
      connected && !ggChecking ? 'on' : 'off'
    );
    btnGgConnect.hidden = connected;
    btnGgDisconnect.hidden = !connected;
    if (connected) ggSteps.hidden = true;
  }

  function renderBuiltin() {
    const lang = getLang();
    const st = biStatus;
    const state = biProgressValue !== null ? 'downloading' : st?.state || 'unsupported';
    setDot(biDot, state === 'available' ? 'on' : state === 'downloading' ? 'busy' : 'off');
    const pct = biProgressValue !== null ? ` ${formatNum(Math.round(biProgressValue * 100), lang)}%` : '';
    setState(
      biState,
      state === 'available'
        ? c('biAvailable')
        : state === 'downloading'
          ? `${c('biDownloading')}${pct}`
          : state === 'downloadable'
            ? c('biDownloadable')
            : state === 'unavailable'
              ? c('biUnavailable')
              : c('biUnsupported'),
      state === 'available' ? 'on' : 'off'
    );
    biProgress.hidden = state !== 'downloading';
    biProgressFill.style.width = `${Math.round((biProgressValue || 0) * 100)}%`;
    const notes: string[] = [];
    if (state === 'unavailable') notes.push(c('biUnavailableHint'));
    if (state === 'unsupported') notes.push(c('biUnsupportedHint'));
    if (state === 'downloadable') notes.push(c('biDownloadHint'));
    if ((state === 'available' || state === 'downloadable') && st && !st.arabic) notes.push(c('biNoArabic'));
    if (state === 'available' && st?.audio) notes.push(c('biAudio'));
    biDetail.textContent = notes.join(' ');
    biDetail.hidden = notes.length === 0;
    btnBiEnable.hidden = !(state === 'downloadable' || state === 'downloading');
    btnBiEnable.disabled = state === 'downloading';
  }

  function renderRouteHint() {
    const lang = getLang();
    const names: Array<[keyof Connections, string]> = [
      ['chatgpt', 'ChatGPT'],
      ['openrouter', 'OpenRouter'],
      ['gemini', 'Gemini'],
      ['builtin', c('optOnDevice')],
      ['openai', 'OpenAI'],
      ['claude', 'Claude'],
      ['custom', c('optCustom')],
    ];
    const connected = conn ? names.filter(([k]) => conn![k]).map(([, n]) => n) : [];
    if (provider === 'auto') {
      routeHint.textContent = connected.length
        ? `${c('routeUsing')}${connected.join(lang === 'ar' ? '، ' : ', ')}`
        : c('routeNone');
    } else if (conn && !conn[provider as keyof Connections]) {
      routeHint.textContent = c('routeNotConnected');
    } else {
      routeHint.textContent = '';
    }
    routeHint.classList.toggle('error', provider === 'auto' && conn !== null && connected.length === 0);
  }

  function renderAccounts() {
    renderOpenRouterState();
    renderChatGpt();
    renderGoogle();
    renderBuiltin();
    renderRouteHint();
  }

  function renderModelHint() {
    modelHint.textContent =
      modelHintMode === 'loading'
        ? c('modelLoading')
        : modelHintMode === 'live'
          ? c('modelHintLive')
          : c('modelHintStatic');
  }

  function renderModelOptions() {
    modelList.replaceChildren(
      ...currentRawOptions.map((item) => {
        const opt = document.createElement('option');
        if (item.kind === 'auto_router') {
          opt.value = 'openrouter/auto';
          opt.label = c('autoRouter');
        } else if (item.kind === 'openrouter') {
          opt.value = item.id;
          opt.label = `${item.name}${item.free ? ` — ${c('free')}` : ''}${item.vision ? ` · ${c('visionTag')}` : ''}`;
        } else {
          opt.value = item.value;
          const lbl = item.value === 'openrouter/auto' ? c('autoRouter') : item.label;
          if (lbl) opt.label = lbl;
        }
        return opt;
      })
    );
  }

  const setModelOptions = (options: RawModelOption[]) => {
    currentRawOptions = options;
    renderModelOptions();
  };

  const loadOpenRouterModels = async () => {
    if (openRouterRawCache) {
      setModelOptions(openRouterRawCache);
      modelHintMode = 'live';
      renderModelHint();
      return;
    }
    modelHintMode = 'loading';
    renderModelHint();
    try {
      const res = await chrome.runtime.sendMessage({ action: 'OPENROUTER_MODELS' });
      if (!res?.ok) throw new Error(res?.error || 'failed');
      const models: any[] = Array.isArray(res.models) ? res.models : [];
      const rows = models
        .filter((m) => typeof m?.id === 'string')
        .map((m) => {
          const vision =
            Array.isArray(m.architecture?.input_modalities) &&
            m.architecture.input_modalities.includes('image');
          const free = m.pricing?.prompt === '0' && (m.pricing?.completion ?? '0') === '0';
          const name = typeof m.name === 'string' ? m.name : (m.id as string);
          return { id: m.id as string, name, vision, free };
        })
        .sort(
          (a, b) =>
            Number(b.vision) - Number(a.vision) ||
            Number(b.free) - Number(a.free) ||
            a.id.localeCompare(b.id)
        );
      openRouterRawCache = [
        { kind: 'auto_router' },
        ...rows
          .filter((r) => r.id !== 'openrouter/auto')
          .map((r): RawModelOption => ({
            kind: 'openrouter',
            id: r.id,
            name: r.name,
            free: r.free,
            vision: r.vision,
          })),
      ];
      if (provider === 'openrouter') {
        setModelOptions(openRouterRawCache);
        modelHintMode = 'live';
      }
    } catch {
      if (provider === 'openrouter') {
        setModelOptions(MODEL_SUGGESTIONS.openrouter.map((value) => ({ kind: 'plain', value })));
        modelHintMode = 'static';
      }
    }
    renderModelHint();
  };

  const loadChatGptModels = async () => {
    modelHintMode = 'loading';
    renderModelHint();
    try {
      const res = await chrome.runtime.sendMessage({ action: 'CHATGPT_MODELS' });
      if (!res?.ok) throw new Error(res?.error || 'failed');
      if (provider === 'chatgpt') {
        setModelOptions(
          (res.models as Array<{ id: string; name: string }>).map((m) => ({
            kind: 'plain',
            value: m.id,
            label: m.name,
          }))
        );
        modelHintMode = 'live';
      }
    } catch {
      if (provider === 'chatgpt') setModelOptions([]);
      modelHintMode = 'static';
    }
    renderModelHint();
  };

  const normalizeBase = (raw: string): URL | null => {
    try {
      const url = new URL(raw.trim());
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
      return url;
    } catch {
      return null;
    }
  };

  const loadCustomModels = async () => {
    setModelOptions([]);
    modelHintMode = 'static';
    renderModelHint();
    const base = normalizeBase(inputBase.value);
    if (!base) return;
    try {
      const originPattern = `${base.protocol}//${base.hostname}/*`;
      const granted = await chrome.permissions.contains({ origins: [originPattern] });
      if (!granted) return;
      modelHintMode = 'loading';
      renderModelHint();
      const headers: Record<string, string> = {};
      const key = keyInputs.customApiKey.value.trim();
      if (key) headers.Authorization = `Bearer ${key}`;
      const url = `${base.href.replace(/\/+$/, '').replace(/\/chat\/completions$/, '')}/models`;
      const res = await fetch(url, { headers });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      const ids: string[] = (Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [])
        .map((m: any) => (typeof m === 'string' ? m : m?.id))
        .filter((id: unknown): id is string => typeof id === 'string');
      if (provider === 'custom') {
        setModelOptions(ids.map((value) => ({ kind: 'plain', value })));
        modelHintMode = ids.length ? 'live' : 'static';
      }
    } catch {
      modelHintMode = 'static';
    }
    renderModelHint();
  };

  const refreshModelList = () => {
    if (provider === 'openrouter') void loadOpenRouterModels();
    else if (provider === 'custom') void loadCustomModels();
    else if (provider === 'chatgpt') {
      if (cgStatus.state === 'connected') void loadChatGptModels();
      else setModelOptions([]);
    } else {
      setModelOptions(MODEL_SUGGESTIONS[provider].map((value) => ({ kind: 'plain', value })));
      modelHintMode = 'static';
      renderModelHint();
    }
  };

  const hasModelChoice = (prov: AIProvider) => prov !== 'auto' && prov !== 'builtin';

  const selectProvider = (prov: AIProvider, opts: { initial?: boolean; explicitModel?: string } = {}) => {
    provider = prov;
    provChips.forEach((chip) => {
      const on = chip.dataset.provChoice === prov;
      chip.classList.toggle('selected', on);
      chip.setAttribute('aria-checked', String(on));
      chip.tabIndex = on ? 0 : -1;
    });
    modelField.hidden = !hasModelChoice(prov);
    if (opts.explicitModel !== undefined) {
      inputModel.value = hasModelChoice(prov) ? opts.explicitModel : '';
    } else if (!opts.initial) {
      inputModel.value = hasModelChoice(prov) ? modelMemory[prov] ?? DEFAULT_MODELS[prov] : '';
    }
    inputModel.placeholder = DEFAULT_MODELS[prov] || 'model-id';
    if (hasModelChoice(prov)) refreshModelList();
    renderRouteHint();
  };

  provChips.forEach((chip, idx) => {
    chip.addEventListener('click', () => {
      selectProvider((chip.dataset.provChoice || 'auto') as AIProvider);
    });
    chip.addEventListener('keydown', (e) => {
      const rtl = document.documentElement.dir === 'rtl';
      let nextIdx = -1;
      if (e.key === 'ArrowDown' || e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) {
        nextIdx = (idx + 1) % provChips.length;
      } else if (e.key === 'ArrowUp' || e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) {
        nextIdx = (idx - 1 + provChips.length) % provChips.length;
      } else if (e.key === 'Home') {
        nextIdx = 0;
      } else if (e.key === 'End') {
        nextIdx = provChips.length - 1;
      }
      if (nextIdx >= 0) {
        e.preventDefault();
        const target = provChips[nextIdx];
        target.focus();
        selectProvider((target.dataset.provChoice || 'auto') as AIProvider);
      }
    });
  });

  // Immediate AI toggles (videoVision, webSources)
  aiToggleInputs.forEach((el) => {
    const key = el.dataset.ai as 'webSources' | 'videoVision';
    el.checked = Boolean(initialSettings.ai[key]);
    el.addEventListener('change', () => {
      const current = SettingsManager.get().ai;
      const nextAi: AISettings = { ...current, [key]: el.checked };
      lastSyncedAi = { ...nextAi };
      void SettingsManager.set({ ai: nextAi });
    });
  });

  inputBase.value = initialSettings.ai.customBaseUrl || '';
  inputModel.value = hasModelChoice(provider)
    ? initialSettings.ai.modelName || DEFAULT_MODELS[provider]
    : '';
  inputModel.addEventListener('change', () => rememberModel(provider, inputModel.value.trim()));
  inputBase.addEventListener('change', () => {
    if (provider === 'custom') void loadCustomModels();
  });

  // ── OpenRouter OAuth & key ───────────────────────────────────────────────
  btnOrLogin.addEventListener('click', () => {
    btnOrLogin.disabled = true;
    flash.showKey(aiMsg, 'orOpening', 'warn', 0);
    chrome.runtime
      .sendMessage({ action: 'OPENROUTER_LOGIN' })
      .then((res) => {
        btnOrLogin.disabled = false;
        if (res?.ok) {
          flash.showKey(aiMsg, 'orConnected');
          void loadKeys();
          void refreshConnections();
        } else {
          flash.showError(aiMsg, res?.error || 'Sign-in failed', 'error', 6000);
        }
      })
      .catch((err) => {
        btnOrLogin.disabled = false;
        flash.showError(aiMsg, err?.message || err, 'error', 6000);
      });
  });

  btnOrLogout.addEventListener('click', async () => {
    await saveKeyPatch({ openrouterApiKey: '' });
    keyInputs.openrouterApiKey.value = '';
  });

  // ── ChatGPT OAuth ────────────────────────────────────────────────────────
  const loadChatGptStatus = async () => {
    const stored = await chrome.storage.local.get('chatgptStatus');
    cgStatus = (stored.chatgptStatus as ChatGptStatus) || { state: 'disconnected' };
    renderChatGpt();
  };

  btnCgLogin.addEventListener('click', async () => {
    btnCgLogin.disabled = true;
    try {
      const res = await chrome.runtime.sendMessage({ action: 'CHATGPT_LOGIN' });
      if (!res?.ok) flash.showError(aiMsg, res?.error || 'Sign-in failed', 'error', 6000);
    } catch (err: any) {
      flash.showError(aiMsg, err?.message || err, 'error', 6000);
    } finally {
      btnCgLogin.disabled = false;
    }
  });

  btnCgLogout.addEventListener('click', async () => {
    btnCgLogout.disabled = true;
    try {
      const res = await chrome.runtime.sendMessage({ action: 'CHATGPT_LOGOUT' });
      flash.showKey(
        aiMsg,
        res?.revoked ? 'cgSignedOut' : 'cgSignedOutLocal',
        res?.revoked ? 'ok' : 'warn',
        5000
      );
    } finally {
      btnCgLogout.disabled = false;
    }
  });

  // ── Google Gemini OAuth & automatic/pasted free key ──────────────────────
  const acceptGeminiKey = async (raw: string): Promise<void> => {
    const match = (raw || '').match(GEMINI_KEY_RE);
    if (!match) {
      flash.showKey(aiMsg, 'ggNoKey', 'error', 6000);
      return;
    }
    const key = match[0];
    keyInputs.geminiApiKey.value = key;
    ggChecking = true;
    renderGoogle();
    let valid = false;
    try {
      const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', {
        headers: { 'x-goog-api-key': key },
      });
      valid = res.ok;
    } catch {
      valid = false;
    }
    ggChecking = false;
    if (valid) {
      await saveKeyPatch({ geminiApiKey: key });
      flash.showKey(aiMsg, 'ggConnectedMsg');
    } else {
      renderGoogle();
      flash.showKey(aiMsg, 'ggInvalid', 'error', 6000);
    }
  };

  btnGgConnect.addEventListener('click', async () => {
    ggSteps.hidden = false;
    await chrome.storage.local.set({ geminiConnectUntil: Date.now() + 15 * 60_000 });
    chrome.tabs.create({ url: 'https://aistudio.google.com/apikey' });
  });

  btnGgPaste.addEventListener('click', async () => {
    try {
      await acceptGeminiKey(await navigator.clipboard.readText());
    } catch {
      flash.showKey(aiMsg, 'ggNoKey', 'error', 6000);
    }
  });

  keyInputs.geminiApiKey.addEventListener('paste', (e: ClipboardEvent) => {
    const text = e.clipboardData?.getData('text') || '';
    if (GEMINI_KEY_RE.test(text)) {
      e.preventDefault();
      void acceptGeminiKey(text);
    }
  });

  keyInputs.geminiApiKey.addEventListener('change', () => {
    const v = keyInputs.geminiApiKey.value.trim();
    if (GEMINI_KEY_RE.test(v) && v !== keys.geminiApiKey) void acceptGeminiKey(v);
  });

  btnGgSignIn.addEventListener('click', async () => {
    if (!ggAuth?.configured) {
      ggSetup.open = true;
      flash.showKey(aiMsg, 'ggNeedSetup', 'warn', 6000);
      return;
    }
    btnGgSignIn.disabled = true;
    flash.showKey(aiMsg, 'ggSigningIn', 'ok', 4000);
    const r = await chrome.runtime
      .sendMessage({ action: 'GOOGLE_LOGIN' })
      .catch((e) => ({ ok: false, error: String(e) }));
    btnGgSignIn.disabled = false;
    if (r?.ok) {
      ggAuth = r.status as GgAuth;
      renderGoogle();
      void refreshConnections();
      flash.showKey(aiMsg, 'ggConnectedMsg');
    } else {
      flash.showError(aiMsg, r?.error || '', 'error', 9000);
    }
  });

  btnGgSaveClient.addEventListener('click', async () => {
    const r = await chrome.runtime
      .sendMessage({ action: 'GOOGLE_SET_CLIENT_ID', clientId: ggClientId.value })
      .catch((e) => ({ ok: false, error: String(e) }));
    if (r?.ok) {
      ggAuth = r.status as GgAuth;
      renderGoogle();
      flash.showKey(aiMsg, 'ggClientSaved');
    } else {
      flash.showError(aiMsg, r?.error || '', 'error', 8000);
    }
  });

  chrome.storage.local.get('googleOAuthClientId').then((st) => {
    ggClientId.value = String(st.googleOAuthClientId || '');
  });
  void refreshGoogleAuth();

  btnGgDisconnect.addEventListener('click', async () => {
    if (ggAuth?.connected) {
      await chrome.runtime.sendMessage({ action: 'GOOGLE_LOGOUT' }).catch(() => undefined);
      await refreshGoogleAuth();
    }
    await saveKeyPatch({ geminiApiKey: '' });
    keyInputs.geminiApiKey.value = '';
  });

  // ── Chrome On-device model (runs inside panel page for user gesture) ─────
  const loadBuiltinStatus = async () => {
    try {
      biStatus = await BuiltinAi.status();
    } catch {
      biStatus = { state: 'unsupported', audio: false, arabic: false };
    }
    renderBuiltin();
  };

  btnBiEnable.addEventListener('click', async () => {
    biProgressValue = 0;
    renderBuiltin();
    try {
      await BuiltinAi.enable((p) => {
        biProgressValue = p;
        renderBuiltin();
      });
    } catch (err: any) {
      flash.showError(aiMsg, err?.message || err, 'error', 6000);
    }
    biProgressValue = null;
    await loadBuiltinStatus();
    void refreshConnections();
  });

  // ── Live storage.local sync ──────────────────────────────────────────────
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[AI_KEYS_STORAGE]) {
      void loadKeys();
      void refreshConnections();
    }
    if (changes.googleAuth) {
      void refreshGoogleAuth().then(() => refreshConnections());
    }
    if (changes.googleOAuthClientId && document.activeElement !== ggClientId) {
      ggClientId.value = String(changes.googleOAuthClientId.newValue || '');
    }
    if (changes.chatgptStatus) {
      cgStatus = (changes.chatgptStatus.newValue as ChatGptStatus) || { state: 'disconnected' };
      renderChatGpt();
      void refreshConnections();
      if (provider === 'chatgpt') refreshModelList();
    }
    if (changes[MODEL_MEMORY_KEY]?.newValue && typeof changes[MODEL_MEMORY_KEY].newValue === 'object') {
      modelMemory = changes[MODEL_MEMORY_KEY].newValue as Partial<Record<AIProvider, string>>;
    }
  });

  // ── Save AI Configuration (permission request strictly synchronous) ──────
  async function persistAi(model: string, customBaseUrl: string) {
    const patch: Partial<AIKeys> = {};
    (Object.keys(keyInputs) as KeyField[]).forEach((k) => {
      patch[k] = keyInputs[k].value.trim();
    });
    await saveKeyPatch(patch);

    const current = SettingsManager.get().ai;
    const nextAi: AISettings = {
      provider,
      modelName: model,
      customBaseUrl,
      webSources: current.webSources,
      videoVision: current.videoVision,
    };
    lastSyncedAi = { ...nextAi };
    await SettingsManager.set({ ai: nextAi });
    if (model) rememberModel(provider, model);
    inputModel.value = model;
    void refreshConnections();
    if (!flash.hasError(aiMsg)) flash.showKey(aiMsg, 'savedAi');
  }

  btnSaveAi.addEventListener('click', () => {
    flash.clear(aiMsg);
    const model = hasModelChoice(provider) ? inputModel.value.trim() : '';
    const baseRaw = inputBase.value.trim();

    if (provider === 'custom' && !baseRaw) {
      flash.showKey(aiMsg, 'errInvalidUrl', 'error', 5000);
      return;
    }
    if (baseRaw) {
      const url = normalizeBase(baseRaw);
      if (!url) {
        flash.showKey(aiMsg, 'errInvalidUrl', 'error', 5000);
        return;
      }
      // Must run synchronously inside the click handler before any await
      const originPattern = `${url.protocol}//${url.hostname}/*`;
      chrome.permissions
        .request({ origins: [originPattern] })
        .then(async (granted) => {
          if (!granted) {
            flash.showKey(aiMsg, 'errPermDenied', 'error', 6000);
          }
          await persistAi(model, url.href.replace(/\/+$/, ''));
          if (granted && provider === 'custom') void loadCustomModels();
        })
        .catch((err) => flash.showError(aiMsg, err?.message || err, 'error', 6000));
      return;
    }

    void persistAi(model, '');
  });

  await Promise.all([initModelMemory(), loadKeys(), loadChatGptStatus(), loadBuiltinStatus()]);
  selectProvider(provider, { initial: true });
  void refreshConnections();

  return {
    applyLocale: () => {
      renderAccounts();
      renderModelHint();
      renderModelOptions();
    },
    syncFromSettings: (nextSettings: UserSettings, forceInputs = false) => {
      aiToggleInputs.forEach((el) => {
        const key = el.dataset.ai as 'webSources' | 'videoVision';
        el.checked = Boolean(nextSettings.ai[key]);
      });

      const nextProv = AI_PROVIDERS.includes(nextSettings.ai.provider)
        ? nextSettings.ai.provider
        : 'auto';
      const aiChangedExternally =
        forceInputs ||
        nextProv !== lastSyncedAi.provider ||
        nextSettings.ai.modelName !== lastSyncedAi.modelName ||
        nextSettings.ai.customBaseUrl !== lastSyncedAi.customBaseUrl;

      if (aiChangedExternally) {
        lastSyncedAi = { ...nextSettings.ai };
        if (forceInputs || document.activeElement !== inputBase) {
          inputBase.value = nextSettings.ai.customBaseUrl || '';
        }
        const modelTarget = hasModelChoice(nextProv)
          ? nextSettings.ai.modelName || DEFAULT_MODELS[nextProv]
          : '';
        if (forceInputs || document.activeElement !== inputModel) {
          selectProvider(nextProv, { explicitModel: modelTarget });
        } else if (nextProv !== provider) {
          selectProvider(nextProv, { initial: true });
        }
        void refreshConnections();
      }
    },
  };
}
