import { localizeError } from '../../core/error-i18n';
import { SettingsManager } from '../../core/settings';
import { sha256Hex } from '../../modules/extras/focus/time';
import { BUILT_IN_IG_THEMES, IgTheme } from '../../modules/theme-presets';
import { mergePolicy } from '../../policy/settings';
import { TOPIC_IDS, TopicId, TOPICS } from '../../policy/topics';
import {
  AISettings,
  CleanAudioModelStatus,
  DEFAULT_SETTINGS,
  DiagnosticsSnapshot,
  ExtrasSettings,
  Language,
  PlatformId,
  PolicySettings,
  RadarCommentMode,
  RadarCommentStyle,
  RadarSettings,
  ThemeExtrasSettings,
  ThemeScheduleSettings,
  UserSettings,
} from '../../types';
import { ActiveTabTracker } from '../active-tab';
import { PanelBridge } from '../bridge-panel';
import { CopyKey, formatNum, PLATFORM_NAMES, UI_COPY } from '../copy';
import { FlashController } from '../flash';
import { ToastManager } from '../ui/toast';
import { AI_PROVIDERS } from './ai';
import { initThemesEditor } from './themes-editor';

export type SettingsSubTab = 'player' | 'privacy' | 'look' | 'filters' | 'extras' | 'status';
type ResettableSection = 'player' | 'privacy' | 'look' | 'filters' | 'extras';

const SETTINGS_SUBTABS: SettingsSubTab[] = ['player', 'privacy', 'look', 'filters', 'extras', 'status'];
const SETTINGS_TAB_STORAGE = 'sidepanelSettingsTab';
const INSTAGRAM_URL_RE = /^https:\/\/([a-z0-9-]+\.)*instagram\.com\//i;
const MAX_LIST = 300;
const VALID_BUILTIN_THEME_IDS = new Set<string>([
  ...BUILT_IN_IG_THEMES.map((t) => t.id),
  'custom',
]);

type OtherPlatform = Exclude<PlatformId, 'instagram'>;
type ListKey = 'blockedKeywords' | 'blockedAccounts' | 'trustedAccounts';
type ReelsCodeNotice = 'set' | 'unset' | 'too_short';

export interface SettingsViewOptions {
  getLang: () => Language;
  flash: FlashController;
  toast: ToastManager;
  tabTracker: ActiveTabTracker;
  bridge: PanelBridge;
  navigateTo: (view: 'stories' | 'library', subTab?: 'tools' | 'bank' | 'history') => void;
  onSettingsImported: () => void;
}

export interface SettingsViewController {
  applyLocale: () => void;
  syncFromSettings: (settings: UserSettings, forceInputs?: boolean) => void;
  setViewActive: (active: boolean) => void;
  showSubTab: (subTab: SettingsSubTab, persist?: boolean) => void;
  clearSearch: () => void;
  exportSettingsJson: () => void;
  openStoryComposer: (feedbackEl: HTMLElement | null) => Promise<void>;
  getAllThemes: () => IgTheme[];
}

export async function initSettingsView(opts: SettingsViewOptions): Promise<SettingsViewController> {
  const { getLang, flash, toast, tabTracker, bridge, navigateTo, onSettingsImported } = opts;
  const c = (key: CopyKey): string => UI_COPY[getLang()][key];

  // ── Sub-tab routing (Player, Privacy, Look, Filters, Extras, Status) ─────
  const subTabBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-set-tab]'));
  const subPanes: Record<SettingsSubTab, HTMLElement> = {
    player: document.getElementById('set-pane-player') as HTMLElement,
    privacy: document.getElementById('set-pane-privacy') as HTMLElement,
    look: document.getElementById('set-pane-look') as HTMLElement,
    filters: document.getElementById('set-pane-filters') as HTMLElement,
    extras: document.getElementById('set-pane-extras') as HTMLElement,
    status: document.getElementById('set-pane-status') as HTMLElement,
  };

  let viewActive = false;
  let activeSubTab: SettingsSubTab = 'player';

  const storedTab = await chrome.storage.local.get(SETTINGS_TAB_STORAGE).catch(() => ({} as Record<string, unknown>));
  if (
    typeof storedTab[SETTINGS_TAB_STORAGE] === 'string' &&
    SETTINGS_SUBTABS.includes(storedTab[SETTINGS_TAB_STORAGE] as SettingsSubTab)
  ) {
    activeSubTab = storedTab[SETTINGS_TAB_STORAGE] as SettingsSubTab;
  }

  const updateDiagnosticsLifecycle = () => {
    if (viewActive && activeSubTab === 'status' && !document.hidden) {
      startDiagnostics();
    } else {
      stopDiagnostics();
    }
  };

  const showSubTab = (id: SettingsSubTab, persist = true) => {
    if (!SETTINGS_SUBTABS.includes(id)) return;
    activeSubTab = id;
    subTabBtns.forEach((btn) => {
      const on = btn.dataset.setTab === id;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', String(on));
      btn.tabIndex = on ? 0 : -1;
    });
    (Object.keys(subPanes) as SettingsSubTab[]).forEach((k) => {
      subPanes[k].classList.toggle('active', k === id);
    });
    if (persist) {
      chrome.storage.local.set({ [SETTINGS_TAB_STORAGE]: id }).catch(() => {});
    }
    updateDiagnosticsLifecycle();
  };

  subTabBtns.forEach((btn, idx) => {
    btn.addEventListener('click', () => {
      showSubTab((btn.dataset.setTab || 'player') as SettingsSubTab);
    });
    btn.addEventListener('keydown', (e) => {
      const rtl = document.documentElement.dir === 'rtl';
      let nextIdx = -1;
      if (e.key === 'ArrowDown' || e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) {
        nextIdx = (idx + 1) % subTabBtns.length;
      } else if (e.key === 'ArrowUp' || e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) {
        nextIdx = (idx - 1 + subTabBtns.length) % subTabBtns.length;
      } else if (e.key === 'Home') {
        nextIdx = 0;
      } else if (e.key === 'End') {
        nextIdx = subTabBtns.length - 1;
      }
      if (nextIdx >= 0) {
        e.preventDefault();
        const target = subTabBtns[nextIdx];
        target.focus();
        showSubTab((target.dataset.setTab || 'player') as SettingsSubTab);
      }
    });
  });

  // Keyboard arrow navigation for all segmented radiogroups inside Settings
  const wireRadioGroupKeys = (group: HTMLElement) => {
    const buttons = Array.from(group.querySelectorAll<HTMLButtonElement>('.seg-opt'));
    buttons.forEach((btn, idx) => {
      btn.addEventListener('keydown', (e) => {
        const rtl = document.documentElement.dir === 'rtl';
        let nextIdx = -1;
        if (e.key === 'ArrowDown' || e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) {
          nextIdx = (idx + 1) % buttons.length;
        } else if (e.key === 'ArrowUp' || e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) {
          nextIdx = (idx - 1 + buttons.length) % buttons.length;
        } else if (e.key === 'Home') {
          nextIdx = 0;
        } else if (e.key === 'End') {
          nextIdx = buttons.length - 1;
        }
        if (nextIdx >= 0) {
          e.preventDefault();
          buttons[nextIdx].focus();
          buttons[nextIdx].click();
        }
      });
    });
  };
  document.querySelectorAll<HTMLElement>('#view-settings .seg[role="radiogroup"]').forEach(wireRadioGroupKeys);

  // ── 3.1 & 3.2 & General boolean settings (`data-setting` & `data-platform`) ──
  const initialSettings = SettingsManager.get();
  const settingCheckboxes = Array.from(document.querySelectorAll<HTMLInputElement>('input[data-setting]'));
  settingCheckboxes.forEach((el) => {
    const key = el.dataset.setting as keyof UserSettings;
    el.checked = Boolean(initialSettings[key]);
    el.addEventListener('change', () => {
      void SettingsManager.set({ [key]: el.checked } as Partial<UserSettings>);
    });
  });

  const platformCheckboxes = Array.from(document.querySelectorAll<HTMLInputElement>('input[data-platform]'));
  platformCheckboxes.forEach((el) => {
    const key = el.dataset.platform as OtherPlatform;
    el.checked = initialSettings.platforms?.[key] ?? DEFAULT_SETTINGS.platforms[key];
    el.addEventListener('change', () => {
      const current = SettingsManager.get().platforms || DEFAULT_SETTINGS.platforms;
      void SettingsManager.set({ platforms: { ...current, [key]: el.checked } });
    });
  });

  // ── 3.3 Look (Instagram Themes 2.0 Studio + Custom CSS) ──────────────────
  const themeStudioMount = document.getElementById('theme-studio-mount') as HTMLElement;
  const themesEditor = await initThemesEditor({
    mountEl: themeStudioMount,
    getLang,
    toast,
  });

  const textareaCss = document.getElementById('textarea-custom-css') as HTMLTextAreaElement;
  const btnApplyCss = document.getElementById('btn-apply-css') as HTMLButtonElement;
  let cssAppliedNotice = false;
  let cssAppliedTimer: number | null = null;

  textareaCss.value = initialSettings.customCss || '';

  const renderApplyCssBtn = () => {
    btnApplyCss.textContent = c(cssAppliedNotice ? 'appliedCss' : 'btnApplyCss');
  };

  btnApplyCss.addEventListener('click', async () => {
    await SettingsManager.set({ customCss: textareaCss.value });
    cssAppliedNotice = true;
    renderApplyCssBtn();
    if (cssAppliedTimer !== null) clearTimeout(cssAppliedTimer);
    cssAppliedTimer = window.setTimeout(() => {
      cssAppliedNotice = false;
      cssAppliedTimer = null;
      renderApplyCssBtn();
    }, 1400);
  });

  // ── 3.6 Filters (`settings.policy` via `mergePolicy`) ────────────────────
  const getPolicy = (): PolicySettings => mergePolicy(SettingsManager.get().policy);
  const savePolicy = (mutate: (p: PolicySettings) => void) => {
    const next = getPolicy();
    mutate(next);
    return SettingsManager.set({ policy: next });
  };
  const readPolicyPath = (p: PolicySettings, path: string): unknown => {
    const [section, key] = path.split('.') as [keyof PolicySettings, string];
    return (p[section] as Record<string, unknown>)[key];
  };
  const writePolicyPath = (p: PolicySettings, path: string, value: unknown) => {
    const [section, key] = path.split('.') as [keyof PolicySettings, string];
    (p[section] as Record<string, unknown>)[key] = value;
  };

  const migrateLegacyShieldMode = async () => {
    if (getPolicy().shield.mode === 'blur_women') {
      await savePolicy((p) => {
        p.shield.mode = 'blur_people';
        p.shield.target = 'women';
      });
    }
  };
  await migrateLegacyShieldMode();

  const policyCheckboxes = Array.from(document.querySelectorAll<HTMLInputElement>('input[data-policy]'));
  policyCheckboxes.forEach((el) => {
    const path = el.dataset.policy || '';
    el.checked = Boolean(readPolicyPath(getPolicy(), path));
    el.addEventListener('change', () => {
      void savePolicy((p) => writePolicyPath(p, path, el.checked));
    });
  });

  const policyChoiceGroups = Array.from(document.querySelectorAll<HTMLElement>('[data-policy-choice]'));
  const syncPolicyChoice = (group: HTMLElement) => {
    const value = String(readPolicyPath(getPolicy(), group.dataset.policyChoice || ''));
    group.querySelectorAll<HTMLButtonElement>('.seg-opt').forEach((b) => {
      const on = b.dataset.value === value;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
  };
  policyChoiceGroups.forEach((group) => {
    syncPolicyChoice(group);
    group.querySelectorAll<HTMLButtonElement>('.seg-opt').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await savePolicy((p) => writePolicyPath(p, group.dataset.policyChoice || '', btn.dataset.value));
        syncPolicyChoice(group);
        if (group.dataset.policyChoice === 'shield.coverStyle') syncShieldExtras();
      });
    });
  });

  const strengthInput = document.getElementById('shield-strength') as HTMLInputElement;
  const strengthVal = document.getElementById('shield-strength-val') as HTMLElement;
  const colorRow = document.getElementById('cover-color-row') as HTMLElement;
  const colorInput = document.getElementById('shield-color') as HTMLInputElement;

  function renderStrengthLabel(rawVal: number) {
    const lang = getLang();
    strengthVal.textContent = `${formatNum(rawVal, lang)}/${formatNum(10, lang)}`;
  }

  function syncShieldExtras() {
    const sh = getPolicy().shield;
    strengthInput.value = String(sh.strength);
    renderStrengthLabel(sh.strength);
    colorInput.value = /^#[0-9a-f]{6}$/i.test(sh.coverColor) ? sh.coverColor : '#1c1c21';
    colorRow.hidden = sh.coverStyle !== 'color';
  }
  syncShieldExtras();

  strengthInput.addEventListener('input', () => {
    renderStrengthLabel(Number(strengthInput.value) || 6);
  });
  strengthInput.addEventListener('change', () => {
    void savePolicy((p) => {
      p.shield.strength = Math.max(1, Math.min(10, Number(strengthInput.value) || 6));
    });
  });
  colorInput.addEventListener('change', () => {
    void savePolicy((p) => {
      p.shield.coverColor = colorInput.value;
    });
  });

  const filtersMsg = document.getElementById('filters-msg') as HTMLElement;
  const sitesBox = document.getElementById('list-shield-sites') as HTMLTextAreaElement;
  sitesBox.value = getPolicy().shield.disabledSites.join('\n');

  document.getElementById('btn-save-shield-sites')?.addEventListener('click', async () => {
    const hosts: string[] = [];
    for (const line of sitesBox.value.split(/\r?\n/)) {
      let h = line.trim().toLowerCase();
      if (!h) continue;
      try {
        h = new URL(h.includes('://') ? h : `https://${h}`).hostname;
      } catch {
        continue;
      }
      h = h.replace(/^www\./, '');
      if (h && !hosts.includes(h)) hosts.push(h);
      if (hosts.length >= MAX_LIST) break;
    }
    await savePolicy((p) => {
      p.shield.disabledSites = hosts;
    });
    sitesBox.value = hosts.join('\n');
    flash.showKey(filtersMsg, 'savedSites');
  });

  const renderTopicGrid = (containerId: string, listKey: 'blockedTopics' | 'allowedTopics') => {
    const grid = document.getElementById(containerId);
    if (!grid) return;
    const lang = getLang();
    const selected = new Set(getPolicy().feed[listKey]);
    grid.replaceChildren(
      ...TOPIC_IDS.map((id: TopicId) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'topic-chip';
        btn.textContent = TOPICS[id][lang];
        btn.setAttribute('aria-pressed', String(selected.has(id)));
        btn.classList.toggle('selected', selected.has(id));
        btn.addEventListener('click', async () => {
          await savePolicy((p) => {
            const set = new Set(p.feed[listKey]);
            if (set.has(id)) set.delete(id);
            else set.add(id);
            p.feed[listKey] = Array.from(set);
          });
          renderTopicGrids();
        });
        return btn;
      })
    );
  };

  function renderTopicGrids() {
    renderTopicGrid('topics-blocked', 'blockedTopics');
    renderTopicGrid('topics-allowed', 'allowedTopics');
  }
  renderTopicGrids();

  const listBoxes = Array.from(document.querySelectorAll<HTMLTextAreaElement>('textarea[data-policy-list]'));
  listBoxes.forEach((box) => {
    const key = box.dataset.policyList as ListKey;
    box.value = getPolicy().feed[key].join('\n');
  });

  const parseList = (raw: string, accounts: boolean): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const line of raw.split(/\r?\n/)) {
      let v = line.trim().slice(0, 80);
      if (accounts) v = v.replace(/^@/, '').toLowerCase();
      if (!v || seen.has(v)) continue;
      seen.add(v);
      out.push(v);
      if (out.length >= MAX_LIST) break;
    }
    return out;
  };

  document.getElementById('btn-save-lists')?.addEventListener('click', async () => {
    await savePolicy((p) => {
      listBoxes.forEach((box) => {
        const key = box.dataset.policyList as ListKey;
        p.feed[key] = parseList(box.value, key !== 'blockedKeywords');
      });
    });
    listBoxes.forEach((box) => {
      box.value = getPolicy().feed[box.dataset.policyList as ListKey].join('\n');
    });
    flash.showKey(filtersMsg, 'savedLists');
  });

  // ── Shield models card (`ML_REQUEST { op: 'shieldModels' }`) ─────────────
  const shieldDot = document.getElementById('shield-dot') as HTMLElement;
  const shieldState = document.getElementById('shield-state') as HTMLElement;
  const shieldDetail = document.getElementById('shield-detail') as HTMLElement;
  const shieldProgress = document.getElementById('shield-progress') as HTMLElement;
  const shieldProgressFill = document.getElementById('shield-progress-fill') as HTMLElement;
  const btnShieldDownload = document.getElementById('btn-shield-download') as HTMLButtonElement;
  const btnShieldDelete = document.getElementById('btn-shield-delete') as HTMLButtonElement;
  let shieldStatus: CleanAudioModelStatus | null = null;
  let shieldPoll: number | null = null;

  const queryShield = async (op: 'status' | 'download' | 'delete'): Promise<CleanAudioModelStatus | null> => {
    try {
      const res = await chrome.runtime.sendMessage({ action: 'ML_REQUEST', op: 'shieldModels', payload: { op } });
      const st = res?.result?.state ? res.result : res?.state ? res : null;
      return (st as CleanAudioModelStatus) || null;
    } catch {
      return null;
    }
  };

  function renderShield() {
    const lang = getLang();
    const st = shieldStatus;
    const state = st?.state || 'absent';
    shieldDot.className = `status-dot${state === 'ready' ? ' on' : state === 'downloading' ? ' busy' : state === 'error' ? ' err' : ''}`;
    shieldState.className = `acct-state${state === 'ready' ? ' on' : state === 'error' ? ' err' : ''}`;
    shieldState.textContent =
      state === 'ready'
        ? c('shieldReady')
        : state === 'downloading'
          ? `${c('shieldDownloading')} ${formatNum(Math.round((st?.progress || 0) * 100), lang)}%`
          : state === 'error'
            ? c('shieldError')
            : c('shieldAbsent');
    shieldProgress.hidden = state !== 'downloading';
    shieldProgressFill.style.width = `${Math.round((st?.progress || 0) * 100)}%`;

    const details: string[] = [];
    if (st?.sizeMB) details.push(`${c('cleanSize')}: ${formatNum(Math.round(st.sizeMB), lang)} MB`);
    if (st?.backend) details.push(`${c('cleanBackend')}: ${st.backend === 'webgpu' ? 'WebGPU' : st.backend.toUpperCase()}`);
    if (state === 'error' && st?.error) details.push(localizeError(st.error, lang));
    shieldDetail.textContent = details.join(' · ');
    shieldDetail.hidden = details.length === 0;
    shieldDetail.classList.toggle('err', state === 'error');
    btnShieldDownload.hidden = state === 'ready' || state === 'downloading';
    btnShieldDelete.hidden = state !== 'ready';
  }

  const pollShield = () => {
    if (shieldPoll !== null) return;
    shieldPoll = window.setInterval(async () => {
      shieldStatus = await queryShield('status');
      renderShield();
      if (shieldStatus?.state !== 'downloading' && shieldPoll !== null) {
        clearInterval(shieldPoll);
        shieldPoll = null;
      }
    }, 1000);
  };

  btnShieldDownload.addEventListener('click', async () => {
    btnShieldDownload.disabled = true;
    shieldStatus = (await queryShield('download')) || { state: 'downloading', progress: 0 };
    btnShieldDownload.disabled = false;
    renderShield();
    pollShield();
  });
  btnShieldDelete.addEventListener('click', async () => {
    shieldStatus = await queryShield('delete');
    renderShield();
  });
  void queryShield('status').then((st) => {
    shieldStatus = st;
    renderShield();
    if (st?.state === 'downloading') pollShield();
  });

  // ── Clean Audio model card (`CLEAN_AUDIO_MODEL`) ─────────────────────────
  const cleanDot = document.getElementById('clean-dot') as HTMLElement;
  const cleanState = document.getElementById('clean-state') as HTMLElement;
  const cleanDetail = document.getElementById('clean-detail') as HTMLElement;
  const cleanProgress = document.getElementById('clean-progress') as HTMLElement;
  const cleanProgressFill = document.getElementById('clean-progress-fill') as HTMLElement;
  const btnCleanDownload = document.getElementById('btn-clean-download') as HTMLButtonElement;
  const btnCleanDelete = document.getElementById('btn-clean-delete') as HTMLButtonElement;
  let cleanStatus: CleanAudioModelStatus | null = null;
  let cleanLoadedOnce = false;
  let gpuFailure = '';
  let cleanPoll: number | null = null;

  chrome.storage.local.get('ortWebgpu').then((st) => {
    const rec = st.ortWebgpu as { broken?: boolean; error?: string } | undefined;
    gpuFailure = rec?.broken ? rec.error || '?' : '';
    renderCleanAudio();
  });

  const queryClean = async (op: 'status' | 'download' | 'delete'): Promise<CleanAudioModelStatus | null> => {
    try {
      const res = await chrome.runtime.sendMessage({ action: 'CLEAN_AUDIO_MODEL', op });
      const st = res?.state ? res : res?.status?.state ? res.status : null;
      return (st as CleanAudioModelStatus) || null;
    } catch {
      return null;
    }
  };

  function renderCleanAudio() {
    if (!cleanDot) return;
    const lang = getLang();
    const st = cleanStatus;
    const state = st?.state || 'absent';
    cleanDot.className = `status-dot${state === 'ready' ? ' on' : state === 'downloading' ? ' busy' : state === 'error' ? ' err' : ''}`;
    cleanState.className = `acct-state${state === 'ready' ? ' on' : state === 'error' ? ' err' : ''}`;
    cleanState.textContent =
      state === 'ready'
        ? c('cleanReady')
        : state === 'downloading'
          ? `${c('cleanDownloading')} ${formatNum(Math.round((st?.progress || 0) * 100), lang)}%`
          : state === 'error'
            ? c('cleanError')
            : c('cleanAbsent');
    cleanProgress.hidden = state !== 'downloading';
    cleanProgressFill.style.width = `${Math.round((st?.progress || 0) * 100)}%`;

    const details: string[] = [];
    if (st?.sizeMB) details.push(`${c('cleanSize')}: ${formatNum(Math.round(st.sizeMB), lang)} MB`);
    if (st?.backend) details.push(`${c('cleanBackend')}: ${st.backend === 'webgpu' ? 'WebGPU' : st.backend.toUpperCase()}`);
    if (state === 'error' && st?.error) details.push(localizeError(st.error, lang));
    if (gpuFailure) details.push(`${c('cleanGpuOff')}: ${localizeError(gpuFailure, lang)}`);
    if (cleanLoadedOnce && !st) details.push(c('cleanNoAnswer'));
    cleanDetail.textContent = details.join(' · ');
    cleanDetail.hidden = details.length === 0;
    cleanDetail.classList.toggle('err', state === 'error' || (cleanLoadedOnce && !st));

    btnCleanDownload.hidden = state === 'ready' || state === 'downloading';
    btnCleanDelete.hidden = state !== 'ready';
  }

  const pollClean = () => {
    if (cleanPoll !== null) return;
    cleanPoll = window.setInterval(async () => {
      cleanStatus = await queryClean('status');
      cleanLoadedOnce = true;
      renderCleanAudio();
      if (cleanStatus?.state !== 'downloading' && cleanPoll !== null) {
        clearInterval(cleanPoll);
        cleanPoll = null;
      }
    }, 1000);
  };

  btnCleanDownload.addEventListener('click', async () => {
    btnCleanDownload.disabled = true;
    cleanStatus = (await queryClean('download')) || { state: 'downloading', progress: 0 };
    cleanLoadedOnce = true;
    btnCleanDownload.disabled = false;
    renderCleanAudio();
    pollClean();
  });
  btnCleanDelete.addEventListener('click', async () => {
    cleanStatus = await queryClean('delete');
    cleanLoadedOnce = true;
    renderCleanAudio();
  });
  void queryClean('status').then((st) => {
    cleanStatus = st;
    cleanLoadedOnce = true;
    renderCleanAudio();
    if (st?.state === 'downloading') pollClean();
  });

  // ── 3.5 Extras (Radar, Extra features, Messages, Focus, Stories, MCP) ────
  const toolsMsg = document.getElementById('tools-msg') as HTMLElement;
  const btnPostStory = document.getElementById('btn-post-story') as HTMLButtonElement;
  const btnOpenRadar = document.getElementById('btn-open-radar') as HTMLButtonElement | null;
  const btnOpenBank = document.getElementById('btn-open-bank') as HTMLButtonElement | null;
  const btnOpenStories = document.getElementById('btn-open-stories') as HTMLButtonElement | null;

  const getRadar = (): RadarSettings => ({
    ...DEFAULT_SETTINGS.radar,
    ...(SettingsManager.get().radar || {}),
  });
  const saveRadar = (mutate: (r: RadarSettings) => void) => {
    const next = getRadar();
    mutate(next);
    return SettingsManager.set({ radar: next });
  };

  const radarCheckboxes = Array.from(document.querySelectorAll<HTMLInputElement>('input[data-radar]'));
  radarCheckboxes.forEach((el) => {
    const key = el.dataset.radar as
      | 'enabled'
      | 'autoScan'
      | 'manualButton'
      | 'autoHarvestComments'
      | 'useTrainedBank';
    el.checked = Boolean(getRadar()[key]);
    el.addEventListener('change', () => {
      void saveRadar((r) => {
        r[key] = el.checked;
      });
    });
  });

  const storyDelayInput = document.getElementById('radar-story-delay') as HTMLInputElement;
  storyDelayInput.value = String(getRadar().storyDelaySeconds ?? 2);
  storyDelayInput.addEventListener('change', () => {
    const n = Number(storyDelayInput.value);
    const clamped = Number.isFinite(n) ? Math.max(0, Math.min(60, Math.round(n * 10) / 10)) : 2;
    storyDelayInput.value = String(clamped);
    void saveRadar((r) => {
      r.storyDelaySeconds = clamped;
    });
  });

  const radarChoiceGroups = Array.from(document.querySelectorAll<HTMLElement>('[data-radar-choice]'));
  const syncRadarChoice = (group: HTMLElement) => {
    const key = group.dataset.radarChoice as keyof RadarSettings;
    const value = String(getRadar()[key]);
    group.querySelectorAll<HTMLButtonElement>('.seg-opt').forEach((b) => {
      const on = b.dataset.value === value;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
  };
  radarChoiceGroups.forEach((group) => {
    syncRadarChoice(group);
    group.querySelectorAll<HTMLButtonElement>('.seg-opt').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const key = group.dataset.radarChoice as 'dwellSeconds' | 'commentMode' | 'commentStyle';
        const raw = btn.dataset.value || '';
        await saveRadar((r) => {
          if (key === 'dwellSeconds') {
            r.dwellSeconds = Math.max(2, Math.min(15, Number(raw) || 4));
          } else if (key === 'commentMode') {
            r.commentMode = raw as RadarCommentMode;
          } else if (key === 'commentStyle') {
            r.commentStyle = raw as RadarCommentStyle;
          }
        });
        syncRadarChoice(group);
      });
    });
  });

  const secButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-sec]'));
  function renderSecButtons() {
    const lang = getLang();
    const unit = c('secShort');
    secButtons.forEach((btn) => {
      const n = Number(btn.dataset.sec || 0);
      btn.textContent = `${formatNum(n, lang)}${unit}`;
    });
  }
  renderSecButtons();

  // Spec §3.5: quick-open buttons switch Side Panel views directly
  btnOpenRadar?.addEventListener('click', () => navigateTo('library', 'tools'));
  btnOpenBank?.addEventListener('click', () => navigateTo('library', 'bank'));
  btnOpenStories?.addEventListener('click', () => navigateTo('stories'));

  // Extra features + Messages + Focus (`settings.extras`)
  const getExtras = (): ExtrasSettings => {
    const d = DEFAULT_SETTINGS.extras;
    const e = (SettingsManager.get().extras || {}) as Partial<ExtrasSettings>;
    return {
      ...d,
      ...e,
      reelsLock: { ...d.reelsLock, ...(e.reelsLock || {}) },
      quietHours: { ...d.quietHours, ...(e.quietHours || {}) },
    };
  };
  const saveExtras = (mutate: (x: ExtrasSettings) => void) => {
    const next = getExtras();
    mutate(next);
    return SettingsManager.set({ extras: next });
  };
  const readExtra = (x: ExtrasSettings, path: string): unknown =>
    path.split('.').reduce<any>((o, k) => (o == null ? o : o[k]), x);
  const writeExtra = (x: ExtrasSettings, path: string, value: unknown) => {
    const keys = path.split('.');
    const last = keys.pop()!;
    const obj = keys.reduce<any>((o, k) => o[k], x);
    obj[last] = value;
  };

  const extraCheckboxes = Array.from(
    document.querySelectorAll<HTMLInputElement>('input[data-extra], input[data-extra-path]')
  );
  extraCheckboxes.forEach((el) => {
    const path = el.dataset.extra || el.dataset.extraPath || '';
    el.checked = Boolean(readExtra(getExtras(), path));
    el.addEventListener('change', () => {
      void saveExtras((x) => writeExtra(x, path, el.checked));
    });
  });

  const extraChoiceGroups = Array.from(document.querySelectorAll<HTMLElement>('[data-extra-choice]'));
  const syncExtraChoice = (group: HTMLElement) => {
    const value = String(readExtra(getExtras(), group.dataset.extraChoice || ''));
    group.querySelectorAll<HTMLButtonElement>('.seg-opt').forEach((b) => {
      const on = b.dataset.value === value;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
  };
  extraChoiceGroups.forEach((group) => {
    syncExtraChoice(group);
    group.querySelectorAll<HTMLButtonElement>('.seg-opt').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const path = group.dataset.extraChoice || '';
        const raw = btn.dataset.value || '';
        await saveExtras((x) => writeExtra(x, path, path === 'holdSpeedRate' ? Number(raw) : raw));
        syncExtraChoice(group);
      });
    });
  });

  const reelsCode = document.getElementById('reels-code') as HTMLInputElement;
  const reelsCodeState = document.getElementById('reels-code-state') as HTMLElement;
  let reelsCodeNotice: ReelsCodeNotice = getExtras().reelsLock.codeHash ? 'set' : 'unset';

  const renderCodeState = () => {
    if (reelsCodeNotice !== 'too_short') {
      reelsCodeNotice = getExtras().reelsLock.codeHash ? 'set' : 'unset';
    }
    reelsCodeState.textContent =
      reelsCodeNotice === 'too_short'
        ? c('codeTooShort')
        : reelsCodeNotice === 'set'
          ? c('codeSet')
          : c('codeNotSet');
  };
  renderCodeState();

  document.getElementById('btn-reels-code')?.addEventListener('click', async () => {
    const code = reelsCode.value.trim();
    if (code.length < 4) {
      reelsCodeNotice = 'too_short';
      renderCodeState();
      return;
    }
    const hash = await sha256Hex(code);
    await saveExtras((x) => {
      x.reelsLock.codeHash = hash;
    });
    reelsCode.value = '';
    reelsCodeNotice = 'set';
    renderCodeState();
  });

  const qhFrom = document.getElementById('qh-from') as HTMLInputElement;
  const qhTo = document.getElementById('qh-to') as HTMLInputElement;
  qhFrom.value = getExtras().quietHours.from;
  qhTo.value = getExtras().quietHours.to;
  qhFrom.addEventListener('change', () => {
    void saveExtras((x) => {
      x.quietHours.from = qhFrom.value || '23:00';
    });
  });
  qhTo.addEventListener('change', () => {
    void saveExtras((x) => {
      x.quietHours.to = qhTo.value || '07:00';
    });
  });

  // Stories: "Post a story now" via bridge (no window.close())
  const openStoryComposer = async (feedbackEl: HTMLElement | null) => {
    if (!SettingsManager.get().storyUploader) {
      flash.showKey(feedbackEl, 'storyDisabled', 'warn', 3500);
      return;
    }
    const snap = await tabTracker.refresh();
    if (!snap.tabId || !snap.url || !INSTAGRAM_URL_RE.test(snap.url)) {
      flash.showKey(feedbackEl, 'storyNotIg', 'warn', 3500);
      return;
    }
    try {
      await bridge.call('composer.open');
      flash.showKey(feedbackEl, 'storyOpened');
    } catch (err: any) {
      flash.showError(feedbackEl, err?.message || err, 'error', 5000);
    }
  };

  btnPostStory.addEventListener('click', () => {
    void openStoryComposer(toolsMsg);
  });

  // AI agents (MCP)
  const mcpStatusEl = document.getElementById('mcp-status') as HTMLElement;
  const tokenInput = document.getElementById('mcp-token') as HTMLInputElement;
  let mcpStateRaw: { state?: string; port?: number | string; error?: string } | null = null;

  const renderMcpStatus = () => {
    const lang = getLang();
    const state = mcpStateRaw?.state || 'off';
    mcpStatusEl.textContent =
      state === 'connected'
        ? c('mcpOn')
        : state === 'error'
          ? `${c('mcpErr')} ${localizeError(mcpStateRaw?.error || '', lang)}`
          : state === 'connecting'
            ? `${c('mcpWaiting')} ${mcpStateRaw?.port || ''}`
            : c('mcpOff');
    mcpStatusEl.classList.toggle('ok', state === 'connected');
  };

  chrome.storage.local.get(['mcpStatus', 'mcpToken']).then(({ mcpStatus, mcpToken }) => {
    mcpStateRaw = (mcpStatus as typeof mcpStateRaw) || null;
    if (document.activeElement !== tokenInput) {
      tokenInput.value = String(mcpToken || '');
    }
    renderMcpStatus();
  });
  tokenInput.addEventListener('change', () => {
    void chrome.storage.local.set({ mcpToken: tokenInput.value.trim() });
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.mcpStatus) {
      mcpStateRaw = (changes.mcpStatus.newValue as typeof mcpStateRaw) || null;
      renderMcpStatus();
    }
    if (changes.mcpToken && document.activeElement !== tokenInput) {
      tokenInput.value = String(changes.mcpToken.newValue || '');
    }
    if (changes.ortWebgpu) {
      const rec = changes.ortWebgpu.newValue as { broken?: boolean; error?: string } | undefined;
      gpuFailure = rec?.broken ? rec.error || '?' : '';
      renderCleanAudio();
    }
  });

  // ── 3.7 Status & backup (driven by bridge `diagnostics` subscription) ───
  const diagCard = document.getElementById('diag-card') as HTMLElement;
  const diagEmpty = document.getElementById('diag-empty') as HTMLElement;
  let lastDiagSnap: (DiagnosticsSnapshot & { platform?: PlatformId }) | undefined;

  const setStat = (id: string, text: string, tone?: 'ok' | 'bad') => {
    const el = document.getElementById(`diag-${id}`);
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('ok', tone === 'ok');
    el.classList.toggle('bad', tone === 'bad');
  };

  function renderDiagnostics() {
    const hasConnectedSnap = Boolean(lastDiagSnap) && bridge.getState() === 'connected';
    diagEmpty.hidden = hasConnectedSnap;
    diagCard.hidden = !hasConnectedSnap;
    if (!hasConnectedSnap || !lastDiagSnap) return;

    const snap = lastDiagSnap;
    const lang = getLang();
    const platform = snap.platform || 'instagram';
    setStat('platform', PLATFORM_NAMES[platform] || platform);
    if (platform === 'instagram') {
      setStat(
        'interceptorAlive',
        snap.interceptorAlive ? c('active') : c('inactive'),
        snap.interceptorAlive ? 'ok' : 'bad'
      );
    } else {
      setStat('interceptorAlive', c('notApplicable'));
    }

    (
      [
        'mediaCaptured',
        'storySeenBlocked',
        'dmSeenBlocked',
        'adsHidden',
        'suggestedHidden',
        'autoAdvanced',
        'videosTracked',
        'musicFiltered',
        'imagesShielded',
        'policyHidden',
        'radarScanned',
        'commentsPosted',
        'commentsHarvested',
        'storiesViewed',
      ] as const
    ).forEach((k) => {
      setStat(k, formatNum(Number(snap[k] || 0), lang));
    });

    setStat('lastError', snap.lastError ? localizeError(snap.lastError, lang) : c('none'));
  }

  bridge.onEvent('diagnostics', (snap) => {
    lastDiagSnap = snap;
    if (viewActive && activeSubTab === 'status') renderDiagnostics();
  });

  bridge.onStateChange((state) => {
    if (state !== 'connected') {
      lastDiagSnap = undefined;
    }
    if (viewActive && activeSubTab === 'status') renderDiagnostics();
  });

  function startDiagnostics() {
    bridge.setDiagnosticsSubscribed(true);
    renderDiagnostics();
  }

  function stopDiagnostics() {
    bridge.setDiagnosticsSubscribed(false);
  }

  document.addEventListener('visibilitychange', () => {
    updateDiagnosticsLifecycle();
  });

  // Export & Import (in-place re-render without location.reload())
  const backupMsg = document.getElementById('backup-msg') as HTMLElement;
  const fileImport = document.getElementById('file-import') as HTMLInputElement;

  const exportSettingsJson = () => {
    const snapshot = JSON.parse(JSON.stringify(SettingsManager.get())) as Record<string, any>;
    if (snapshot.ai && typeof snapshot.ai === 'object') {
      for (const k of Object.keys(snapshot.ai)) {
        if (/apikey/i.test(k)) delete snapshot.ai[k];
      }
    }
    const blob = new Blob(
      [JSON.stringify({ app: 'SocialMod', version: 1, settings: snapshot }, null, 2)],
      { type: 'application/json' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `instamod-settings-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    flash.showKey(backupMsg, 'exportOk');
    toast.showKey('exportOk', 'success');
  };

  document.getElementById('btn-export')?.addEventListener('click', exportSettingsJson);

  document.getElementById('btn-import')?.addEventListener('click', () => fileImport.click());

  fileImport.addEventListener('change', async () => {
    const file = fileImport.files?.[0];
    fileImport.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const source =
        parsed && typeof parsed === 'object' && parsed.settings && typeof parsed.settings === 'object'
          ? parsed.settings
          : parsed;
      const partial = sanitizeImportedSettings(source);
      if (!partial || Object.keys(partial).length === 0) throw new Error('empty');
      await SettingsManager.set(partial);
      await migrateLegacyShieldMode();
      onSettingsImported();
      flash.showKey(backupMsg, 'importOk');
      toast.showKey('importOk', 'success');
    } catch {
      flash.showKey(backupMsg, 'importBad', 'error', 4000);
    }
  });

  // ── Per-section Reset with inline confirmation (Section 8.3) ─────────────
  const resetSlots = Array.from(document.querySelectorAll<HTMLElement>('[data-reset-section]'));
  let armedResetSection: ResettableSection | null = null;

  const performSectionReset = async (sec: ResettableSection) => {
    const d = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as UserSettings;
    let patch: Partial<UserSettings> = {};
    if (sec === 'player') {
      patch = {
        reelsScrubber: d.reelsScrubber,
        volumePersistence: d.volumePersistence,
        rememberSpeed: d.rememberSpeed,
        enableShortcuts: d.enableShortcuts,
        autoAdvance: d.autoAdvance,
        enableDownload: d.enableDownload,
      };
    } else if (sec === 'privacy') {
      patch = {
        ghostModeStory: d.ghostModeStory,
        ghostModeDM: d.ghostModeDM,
        detectHiddenMentions: d.detectHiddenMentions,
        showExactTimestamps: d.showExactTimestamps,
        showProfileFullRes: d.showProfileFullRes,
        blockAds: d.blockAds,
        blockSuggestedPosts: d.blockSuggestedPosts,
      };
    } else if (sec === 'look') {
      patch = {
        theme: d.theme,
        themeSchedule: d.themeSchedule,
        themeExtras: d.themeExtras,
        hideReelsTab: d.hideReelsTab,
        hideExploreTab: d.hideExploreTab,
        customCss: d.customCss,
      };
      await themesEditor.clearLiveDraft();
    } else if (sec === 'filters') {
      patch = { policy: d.policy };
    } else if (sec === 'extras') {
      patch = {
        radar: d.radar,
        extras: d.extras,
        storyUploader: d.storyUploader,
        mcpBridge: d.mcpBridge,
        imageDownload: d.imageDownload,
        floatingLauncher: d.floatingLauncher,
        platforms: d.platforms,
      };
    }
    armedResetSection = null;
    await SettingsManager.set(patch);
    ctrl.syncFromSettings(SettingsManager.get(), true);
    renderResetSlots();
    toast.showKey('sectionResetDone', 'success');
  };

  function renderResetSlots() {
    resetSlots.forEach((slot) => {
      const sec = slot.dataset.resetSection as ResettableSection;
      if (armedResetSection === sec) {
        const confirmBtn = document.createElement('button');
        confirmBtn.type = 'button';
        confirmBtn.className = 'reset-link-btn danger';
        confirmBtn.textContent = c('btnConfirmReset');
        confirmBtn.addEventListener('click', () => void performSectionReset(sec));

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'reset-link-btn';
        cancelBtn.textContent = c('btnCancel');
        cancelBtn.addEventListener('click', () => {
          armedResetSection = null;
          renderResetSlots();
        });
        slot.replaceChildren(confirmBtn, cancelBtn);
      } else {
        const resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'reset-link-btn';
        resetBtn.textContent = c('btnResetSection');
        resetBtn.addEventListener('click', () => {
          armedResetSection = sec;
          renderResetSlots();
        });
        slot.replaceChildren(resetBtn);
      }
    });
  }
  renderResetSlots();

  // ── Live Settings Filter Input (Section 8.3) ─────────────────────────────
  const settingsViewEl = document.getElementById('view-settings') as HTMLElement;
  const searchInput = document.getElementById('settings-search-input') as HTMLInputElement;
  const searchEmpty = document.getElementById('settings-search-empty') as HTMLElement;

  const normalizeText = (s: string) =>
    s
      .toLowerCase()
      .replace(/[\u064B-\u065F\u0670]/g, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي')
      .trim();

  const bilingualTextOf = (el: HTMLElement): string => {
    const parts: string[] = [el.textContent || ''];
    el.querySelectorAll<HTMLElement>('[data-i18n]').forEach((node) => {
      const k = node.dataset.i18n as CopyKey;
      if (k in UI_COPY.ar) parts.push(UI_COPY.ar[k], UI_COPY.en[k]);
    });
    if (el.dataset.i18n) {
      const k = el.dataset.i18n as CopyKey;
      if (k in UI_COPY.ar) parts.push(UI_COPY.ar[k], UI_COPY.en[k]);
    }
    return normalizeText(parts.join(' '));
  };

  const applySettingsSearch = () => {
    const q = normalizeText(searchInput.value);
    if (!q) {
      settingsViewEl.classList.remove('searching');
      searchEmpty.hidden = true;
      (Object.values(subPanes) as HTMLElement[]).forEach((pane) => {
        pane.classList.remove('search-pane-empty');
        pane.querySelectorAll<HTMLElement>('.card-group, .row, .field, .info-card').forEach((el) => {
          if (el.id === 'diag-empty' || el.id === 'diag-card' || el.id === 'cover-color-row') return;
          el.hidden = false;
        });
      });
      syncShieldExtras();
      renderDiagnostics();
      return;
    }

    settingsViewEl.classList.add('searching');
    let totalMatches = 0;

    (Object.entries(subPanes) as Array<[SettingsSubTab, HTMLElement]>).forEach(([tabKey, pane]) => {
      if (tabKey === 'status') {
        pane.classList.add('search-pane-empty');
        return;
      }
      let paneMatches = 0;

      pane.querySelectorAll<HTMLElement>('.card-group').forEach((card) => {
        let cardMatches = 0;
        card.querySelectorAll<HTMLElement>(':scope > .row').forEach((row) => {
          const hit = bilingualTextOf(row).includes(q);
          row.hidden = !hit;
          if (hit) cardMatches++;
        });
        card.hidden = cardMatches === 0;
        paneMatches += cardMatches;
      });

      pane.querySelectorAll<HTMLElement>(':scope > .field, :scope > .info-card').forEach((block) => {
        const hit = bilingualTextOf(block).includes(q);
        block.hidden = !hit;
        if (hit) paneMatches++;
      });

      pane.classList.toggle('search-pane-empty', paneMatches === 0);
      totalMatches += paneMatches;
    });

    searchEmpty.hidden = totalMatches > 0;
  };

  searchInput.addEventListener('input', applySettingsSearch);

  const clearSearch = () => {
    if (!searchInput.value) return;
    searchInput.value = '';
    applySettingsSearch();
  };

  // Initialize active sub-tab
  showSubTab(activeSubTab, false);

  const ctrl: SettingsViewController = {
    applyLocale: () => {
      themesEditor.applyLocale();
      renderApplyCssBtn();
      renderStrengthLabel(Number(strengthInput.value) || getPolicy().shield.strength);
      renderTopicGrids();
      renderShield();
      renderCleanAudio();
      renderSecButtons();
      renderCodeState();
      renderMcpStatus();
      renderDiagnostics();
      renderResetSlots();
    },
    syncFromSettings: (nextSettings: UserSettings, forceInputs = false) => {
      settingCheckboxes.forEach((el) => {
        const key = el.dataset.setting as keyof UserSettings;
        el.checked = Boolean(nextSettings[key]);
      });
      platformCheckboxes.forEach((el) => {
        const key = el.dataset.platform as OtherPlatform;
        el.checked = nextSettings.platforms?.[key] ?? DEFAULT_SETTINGS.platforms[key];
      });

      themesEditor.syncFromSettings(nextSettings);
      if (forceInputs || document.activeElement !== textareaCss) {
        textareaCss.value = nextSettings.customCss || '';
      }

      const pol = getPolicy();
      policyCheckboxes.forEach((el) => {
        el.checked = Boolean(readPolicyPath(pol, el.dataset.policy || ''));
      });
      policyChoiceGroups.forEach(syncPolicyChoice);
      syncShieldExtras();
      if (forceInputs || document.activeElement !== sitesBox) {
        sitesBox.value = pol.shield.disabledSites.join('\n');
      }
      renderTopicGrids();
      listBoxes.forEach((box) => {
        if (forceInputs || document.activeElement !== box) {
          const key = box.dataset.policyList as ListKey;
          box.value = pol.feed[key].join('\n');
        }
      });

      const rad = getRadar();
      radarCheckboxes.forEach((el) => {
        const key = el.dataset.radar as
          | 'enabled'
          | 'autoScan'
          | 'manualButton'
          | 'autoHarvestComments'
          | 'useTrainedBank';
        el.checked = Boolean(rad[key]);
      });
      if (forceInputs || document.activeElement !== storyDelayInput) {
        storyDelayInput.value = String(rad.storyDelaySeconds ?? 2);
      }
      radarChoiceGroups.forEach(syncRadarChoice);

      const ext = getExtras();
      extraCheckboxes.forEach((el) => {
        const path = el.dataset.extra || el.dataset.extraPath || '';
        el.checked = Boolean(readExtra(ext, path));
      });
      extraChoiceGroups.forEach(syncExtraChoice);
      if (reelsCodeNotice !== 'too_short' || forceInputs) {
        reelsCodeNotice = ext.reelsLock.codeHash ? 'set' : 'unset';
      }
      renderCodeState();
      if (forceInputs || document.activeElement !== qhFrom) {
        qhFrom.value = ext.quietHours.from;
      }
      if (forceInputs || document.activeElement !== qhTo) {
        qhTo.value = ext.quietHours.to;
      }
    },
    setViewActive: (active: boolean) => {
      viewActive = active;
      updateDiagnosticsLifecycle();
    },
    showSubTab,
    clearSearch,
    exportSettingsJson,
    openStoryComposer,
    getAllThemes: () => themesEditor.getAllThemes(),
  };
  return ctrl;
}

/** Keeps only known keys whose value type matches the defaults. */
function sanitizeImportedSettings(raw: unknown): Partial<UserSettings> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  for (const [key, def] of Object.entries(DEFAULT_SETTINGS)) {
    if (!(key in src)) continue;
    const val = src[key];

    if (key === 'language') {
      if (val === 'ar' || val === 'en') out.language = val;
    } else if (key === 'theme') {
      if (
        typeof val === 'string' &&
        (VALID_BUILTIN_THEME_IDS.has(val) || /^user:[A-Za-z0-9_-]{2,48}$/.test(val))
      ) {
        out.theme = val;
      }
    } else if (key === 'themeSchedule') {
      if (val && typeof val === 'object') {
        const s = val as Record<string, unknown>;
        const sched: ThemeScheduleSettings = { ...DEFAULT_SETTINGS.themeSchedule };
        if (s.mode === 'off' || s.mode === 'system' || s.mode === 'time') sched.mode = s.mode;
        if (typeof s.light === 'string' && s.light.length <= 64) sched.light = s.light;
        if (typeof s.dark === 'string' && s.dark.length <= 64) sched.dark = s.dark;
        if (typeof s.from === 'string' && /^\d{2}:\d{2}$/.test(s.from)) sched.from = s.from;
        if (typeof s.to === 'string' && /^\d{2}:\d{2}$/.test(s.to)) sched.to = s.to;
        out.themeSchedule = sched;
      }
    } else if (key === 'themeExtras') {
      if (val && typeof val === 'object') {
        const x = val as Record<string, unknown>;
        const ex: ThemeExtrasSettings = { ...DEFAULT_SETTINGS.themeExtras };
        for (const k of Object.keys(ex) as Array<keyof ThemeExtrasSettings>) {
          if (typeof x[k] === 'boolean') ex[k] = x[k] as boolean;
        }
        out.themeExtras = ex;
      }
    } else if (key === 'platforms') {
      if (val && typeof val === 'object') {
        const p: Record<string, boolean> = { ...DEFAULT_SETTINGS.platforms };
        for (const k of Object.keys(p)) {
          const v = (val as Record<string, unknown>)[k];
          if (typeof v === 'boolean') p[k] = v;
        }
        out.platforms = p;
      }
    } else if (key === 'ai') {
      if (val && typeof val === 'object') {
        const a = val as Record<string, unknown>;
        const ai: AISettings = { ...DEFAULT_SETTINGS.ai };
        if (typeof a.provider === 'string' && AI_PROVIDERS.includes(a.provider as any)) {
          ai.provider = a.provider as AISettings['provider'];
        }
        if (typeof a.modelName === 'string') ai.modelName = a.modelName.slice(0, 200);
        if (typeof a.customBaseUrl === 'string') ai.customBaseUrl = a.customBaseUrl.slice(0, 500);
        if (typeof a.webSources === 'boolean') ai.webSources = a.webSources;
        if (typeof a.videoVision === 'boolean') ai.videoVision = a.videoVision;
        out.ai = ai;
      }
    } else if (key === 'radar') {
      if (val && typeof val === 'object') {
        const r = val as Record<string, unknown>;
        const radar: RadarSettings = { ...DEFAULT_SETTINGS.radar };
        if (typeof r.enabled === 'boolean') radar.enabled = r.enabled;
        if (typeof r.autoScan === 'boolean') radar.autoScan = r.autoScan;
        if (typeof r.dwellSeconds === 'number' && Number.isFinite(r.dwellSeconds)) {
          radar.dwellSeconds = Math.max(2, Math.min(15, Math.round(r.dwellSeconds)));
        }
        if (typeof r.manualButton === 'boolean') radar.manualButton = r.manualButton;
        if (r.commentMode === 'off' || r.commentMode === 'suggest' || r.commentMode === 'auto') {
          radar.commentMode = r.commentMode;
        }
        if (
          r.commentStyle === 'auto' ||
          r.commentStyle === 'info' ||
          r.commentStyle === 'funny' ||
          r.commentStyle === 'question'
        ) {
          radar.commentStyle = r.commentStyle;
        }
        if (typeof r.maxPerHour === 'number' && Number.isFinite(r.maxPerHour)) {
          radar.maxPerHour = Math.max(1, Math.min(20, Math.round(r.maxPerHour)));
        }
        if (typeof r.maxPerDay === 'number' && Number.isFinite(r.maxPerDay)) {
          radar.maxPerDay = Math.max(1, Math.min(60, Math.round(r.maxPerDay)));
        }
        if (typeof r.cooldownSeconds === 'number' && Number.isFinite(r.cooldownSeconds)) {
          radar.cooldownSeconds = Math.max(20, Math.min(600, Math.round(r.cooldownSeconds)));
        }
        if (typeof r.autoHarvestComments === 'boolean') radar.autoHarvestComments = r.autoHarvestComments;
        if (typeof r.useTrainedBank === 'boolean') radar.useTrainedBank = r.useTrainedBank;
        if (typeof r.storyMaxUsersPerPost === 'number' && Number.isFinite(r.storyMaxUsersPerPost)) {
          radar.storyMaxUsersPerPost = Math.max(5, Math.min(60, Math.round(r.storyMaxUsersPerPost)));
        }
        if (typeof r.storyMaxPerHour === 'number' && Number.isFinite(r.storyMaxPerHour)) {
          radar.storyMaxPerHour = Math.max(10, Math.min(200, Math.round(r.storyMaxPerHour)));
        }
        if (typeof r.storyMaxPerDay === 'number' && Number.isFinite(r.storyMaxPerDay)) {
          radar.storyMaxPerDay = Math.max(0, Math.min(10000, Math.round(r.storyMaxPerDay)));
        }
        if (typeof r.storyDelaySeconds === 'number' && Number.isFinite(r.storyDelaySeconds)) {
          radar.storyDelaySeconds = Math.max(0, Math.min(60, Math.round(r.storyDelaySeconds * 10) / 10));
        }
        if (r.storySpeed === 'normal' || r.storySpeed === 'turbo') radar.storySpeed = r.storySpeed;
        if (r.storySource === 'commenters' || r.storySource === 'likers' || r.storySource === 'both') {
          radar.storySource = r.storySource;
        }
        if (typeof r.storyAudienceLimit === 'number' && Number.isFinite(r.storyAudienceLimit)) {
          radar.storyAudienceLimit = Math.max(1, Math.min(3000, Math.round(r.storyAudienceLimit)));
        }
        if (typeof r.storySlidesPerAccount === 'number' && Number.isFinite(r.storySlidesPerAccount)) {
          radar.storySlidesPerAccount = Math.max(0, Math.min(100, Math.round(r.storySlidesPerAccount)));
        }
        if (r.storySlideOrder === 'oldest' || r.storySlideOrder === 'newest') radar.storySlideOrder = r.storySlideOrder;
        if (r.storyLikeMode === 'off' || r.storyLikeMode === 'one' || r.storyLikeMode === 'all') radar.storyLikeMode = r.storyLikeMode;
        if (typeof r.commentLikeLimit === 'number' && Number.isFinite(r.commentLikeLimit)) {
          radar.commentLikeLimit = Math.max(0, Math.round(r.commentLikeLimit));
        }
        if (typeof r.commentLikeDelaySeconds === 'number' && Number.isFinite(r.commentLikeDelaySeconds)) {
          radar.commentLikeDelaySeconds = Math.max(0.5, Math.min(120, Math.round(r.commentLikeDelaySeconds * 10) / 10));
        }
        out.radar = radar;
      }
    } else if (typeof val === typeof def) {
      if (typeof val === 'number' && !Number.isFinite(val)) continue;
      out[key] = typeof val === 'string' ? (val as string).slice(0, 20000) : val;
    }
  }
  return out as Partial<UserSettings>;
}
