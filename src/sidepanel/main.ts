import { SettingsManager } from '../core/settings';
import { CommentBank } from '../radar/comment-bank';
import { RadarVault } from '../radar/vault';
import type { Language, UserSettings } from '../types';
import { ActiveTabTracker } from './active-tab';
import { CopyKey, formatNum, formatTabContext, UI_COPY } from './copy';
import { FlashController } from './flash';
import { initAiView } from './views/ai';
import { initSettingsView, SettingsSubTab } from './views/settings';

export type PanelViewId = 'now' | 'radar' | 'stories' | 'library' | 'create' | 'ai' | 'settings';
export type LibrarySubTab = 'tools' | 'bank' | 'history';

const PANEL_VIEWS: PanelViewId[] = ['now', 'radar', 'stories', 'library', 'create', 'ai', 'settings'];
const LIBRARY_SUBTABS: LibrarySubTab[] = ['tools', 'bank', 'history'];
const VIEW_STORAGE_KEY = 'sidepanelView';
const LIBRARY_TAB_STORAGE_KEY = 'sidepanelLibraryTab';

if (window.top !== window) {
  document.documentElement.classList.add('embedded');
}

document.addEventListener('DOMContentLoaded', async () => {
  const initialSettings = await SettingsManager.init();
  let lang: Language = initialSettings.language === 'en' ? 'en' : 'ar';
  const getLang = (): Language => lang;
  const c = (key: CopyKey): string => UI_COPY[lang][key];

  const flash = new FlashController(getLang);
  const tabTracker = new ActiveTabTracker();

  const langBtn = document.getElementById('lang-toggle-btn') as HTMLButtonElement;
  const contextChip = document.getElementById('context-chip') as HTMLElement;
  const contextText = document.getElementById('context-text') as HTMLElement;
  const railBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('.rail-btn'));
  const views = Array.from(document.querySelectorAll<HTMLElement>('.sp-view'));
  const spMain = document.getElementById('sp-main') as HTMLElement;

  // Library sub-tabs & live stats
  const libTabBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-lib-tab]'));
  const libPanes: Record<LibrarySubTab, HTMLElement> = {
    tools: document.getElementById('lib-pane-tools') as HTMLElement,
    bank: document.getElementById('lib-pane-bank') as HTMLElement,
    history: document.getElementById('lib-pane-history') as HTMLElement,
  };
  const railBadgeLibrary = document.getElementById('rail-badge-library') as HTMLElement;
  const libStatTools = document.getElementById('lib-stat-tools') as HTMLElement;
  const libStatBank = document.getElementById('lib-stat-bank') as HTMLElement;
  const libStatReports = document.getElementById('lib-stat-reports') as HTMLElement;

  let activeView: PanelViewId = 'settings';
  let activeLibraryTab: LibrarySubTab = 'tools';

  const storedNav = await chrome.storage.local
    .get([VIEW_STORAGE_KEY, LIBRARY_TAB_STORAGE_KEY])
    .catch(() => ({} as Record<string, unknown>));
  if (
    typeof storedNav[VIEW_STORAGE_KEY] === 'string' &&
    PANEL_VIEWS.includes(storedNav[VIEW_STORAGE_KEY] as PanelViewId)
  ) {
    activeView = storedNav[VIEW_STORAGE_KEY] as PanelViewId;
  }
  if (
    typeof storedNav[LIBRARY_TAB_STORAGE_KEY] === 'string' &&
    LIBRARY_SUBTABS.includes(storedNav[LIBRARY_TAB_STORAGE_KEY] as LibrarySubTab)
  ) {
    activeLibraryTab = storedNav[LIBRARY_TAB_STORAGE_KEY] as LibrarySubTab;
  }

  const showLibrarySubTab = (subTab: LibrarySubTab, persist = true) => {
    if (!LIBRARY_SUBTABS.includes(subTab)) return;
    activeLibraryTab = subTab;
    libTabBtns.forEach((btn) => {
      const on = btn.dataset.libTab === subTab;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', String(on));
      btn.tabIndex = on ? 0 : -1;
    });
    (Object.keys(libPanes) as LibrarySubTab[]).forEach((k) => {
      libPanes[k].classList.toggle('active', k === subTab);
    });
    if (persist) {
      chrome.storage.local.set({ [LIBRARY_TAB_STORAGE_KEY]: subTab }).catch(() => {});
    }
  };

  libTabBtns.forEach((btn, idx) => {
    btn.addEventListener('click', () => {
      showLibrarySubTab((btn.dataset.libTab || 'tools') as LibrarySubTab);
    });
    btn.addEventListener('keydown', (e) => {
      const rtl = document.documentElement.dir === 'rtl';
      let nextIdx = -1;
      if (e.key === 'ArrowDown' || e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) {
        nextIdx = (idx + 1) % libTabBtns.length;
      } else if (e.key === 'ArrowUp' || e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) {
        nextIdx = (idx - 1 + libTabBtns.length) % libTabBtns.length;
      } else if (e.key === 'Home') {
        nextIdx = 0;
      } else if (e.key === 'End') {
        nextIdx = libTabBtns.length - 1;
      }
      if (nextIdx >= 0) {
        e.preventDefault();
        libTabBtns[nextIdx].focus();
        showLibrarySubTab((libTabBtns[nextIdx].dataset.libTab || 'tools') as LibrarySubTab);
      }
    });
  });

  // Initialize views
  await Promise.all([tabTracker.init(), RadarVault.init(), CommentBank.init()]);

  const aiCtrl = await initAiView(getLang, flash);

  const navigateTo = (
    view: PanelViewId,
    subTab?: LibrarySubTab | SettingsSubTab,
    persist = true
  ) => {
    if (!PANEL_VIEWS.includes(view)) return;
    activeView = view;
    railBtns.forEach((btn) => {
      const on = btn.dataset.view === view;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', String(on));
      btn.tabIndex = on ? 0 : -1;
    });
    views.forEach((v) => {
      v.classList.toggle('active', v.id === `view-${view}`);
    });
    spMain.scrollTop = 0;

    if (view === 'library' && subTab && LIBRARY_SUBTABS.includes(subTab as LibrarySubTab)) {
      showLibrarySubTab(subTab as LibrarySubTab, persist);
    }
    if (view === 'settings' && subTab) {
      settingsCtrl.showSubTab(subTab as SettingsSubTab, persist);
    }
    settingsCtrl.setViewActive(view === 'settings');

    if (persist) {
      chrome.storage.local.set({ [VIEW_STORAGE_KEY]: view }).catch(() => {});
    }
  };

  const settingsCtrl = await initSettingsView({
    getLang,
    flash,
    tabTracker,
    navigateTo: (view, subTab) => navigateTo(view, subTab, true),
    onSettingsImported: () => {
      const imported = SettingsManager.get();
      lang = imported.language === 'en' ? 'en' : 'ar';
      aiCtrl.syncFromSettings(imported, true);
      settingsCtrl.syncFromSettings(imported, true);
      applyLocale();
    },
  });

  // Rail clicks & keyboard arrow navigation
  railBtns.forEach((btn, idx) => {
    btn.addEventListener('click', () => {
      navigateTo((btn.dataset.view || 'settings') as PanelViewId);
    });
    btn.addEventListener('keydown', (e) => {
      const isNarrow = window.matchMedia('(max-width: 379px)').matches;
      const rtl = document.documentElement.dir === 'rtl';
      let nextIdx = -1;
      if (isNarrow) {
        if (e.key === (rtl ? 'ArrowLeft' : 'ArrowRight') || e.key === 'ArrowDown') {
          nextIdx = (idx + 1) % railBtns.length;
        } else if (e.key === (rtl ? 'ArrowRight' : 'ArrowLeft') || e.key === 'ArrowUp') {
          nextIdx = (idx - 1 + railBtns.length) % railBtns.length;
        }
      } else {
        if (e.key === 'ArrowDown' || e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) {
          nextIdx = (idx + 1) % railBtns.length;
        } else if (e.key === 'ArrowUp' || e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) {
          nextIdx = (idx - 1 + railBtns.length) % railBtns.length;
        }
      }
      if (e.key === 'Home') nextIdx = 0;
      if (e.key === 'End') nextIdx = railBtns.length - 1;
      if (nextIdx >= 0) {
        e.preventDefault();
        const target = railBtns[nextIdx];
        target.focus();
        navigateTo((target.dataset.view || 'settings') as PanelViewId);
      }
    });
  });

  // Phase 1 quick-jump buttons on Now / Radar / Stories / Create
  document.getElementById('btn-now-settings')?.addEventListener('click', () => navigateTo('settings', 'player'));
  document.getElementById('btn-now-ai')?.addEventListener('click', () => navigateTo('ai'));
  document.getElementById('btn-radar-settings')?.addEventListener('click', () => navigateTo('settings', 'extras'));
  document.getElementById('btn-stories-settings')?.addEventListener('click', () => navigateTo('settings', 'extras'));

  const createMsg = document.getElementById('create-msg') as HTMLElement;
  document.getElementById('btn-create-story')?.addEventListener('click', () => {
    void settingsCtrl.openStoryComposer(createMsg);
  });

  // Context chip rendering
  const renderContextChip = () => {
    const snap = tabTracker.get();
    contextChip.classList.toggle('supported', snap.context.supported);
    contextText.textContent = formatTabContext(snap.context, lang);
  };
  tabTracker.onChange(renderContextChip);

  // Rail badges & Library stat strip (storage-backed RadarVault + CommentBank)
  const renderStorageCounts = () => {
    const toolsCount = RadarVault.getTools().length;
    const bankCount = CommentBank.getTotalCount();
    const reportsCount = RadarVault.getReports().length;
    const badgeTotal = toolsCount + bankCount;

    libStatTools.textContent = formatNum(toolsCount, lang);
    libStatBank.textContent = formatNum(bankCount, lang);
    libStatReports.textContent = formatNum(reportsCount, lang);

    if (badgeTotal > 0) {
      railBadgeLibrary.hidden = false;
      railBadgeLibrary.textContent = badgeTotal > 99 ? `${formatNum(99, lang)}+` : formatNum(badgeTotal, lang);
    } else {
      railBadgeLibrary.hidden = true;
      railBadgeLibrary.textContent = '';
    }
  };
  RadarVault.onChange(renderStorageCounts);
  CommentBank.onChange(renderStorageCounts);

  // Full-surface locale re-renderer (zero baked strings)
  function applyLocale() {
    const isAr = lang === 'ar';
    document.documentElement.lang = lang;
    document.documentElement.dir = isAr ? 'rtl' : 'ltr';
    langBtn.textContent = isAr ? 'EN' : 'عربي';

    document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
      const key = el.dataset.i18n as CopyKey;
      if (key in UI_COPY[lang]) el.textContent = c(key);
    });
    document.querySelectorAll<HTMLElement>('[data-i18n-placeholder]').forEach((el) => {
      const key = el.dataset.i18nPlaceholder as CopyKey;
      if (key in UI_COPY[lang]) el.setAttribute('placeholder', c(key));
    });
    document.querySelectorAll<HTMLElement>('[data-i18n-aria]').forEach((el) => {
      const key = el.dataset.i18nAria as CopyKey;
      if (key in UI_COPY[lang]) el.setAttribute('aria-label', c(key));
    });
    document.querySelectorAll<HTMLElement>('[data-i18n-title]').forEach((el) => {
      const key = el.dataset.i18nTitle as CopyKey;
      if (key in UI_COPY[lang]) el.setAttribute('title', c(key));
    });

    renderContextChip();
    renderStorageCounts();
    aiCtrl.applyLocale();
    settingsCtrl.applyLocale();
    flash.rerenderAll();
  }

  langBtn.addEventListener('click', async () => {
    lang = lang === 'ar' ? 'en' : 'ar';
    applyLocale();
    await SettingsManager.set({ language: lang });
  });

  // Live sync whenever settings change in another context (content script, popup, etc.)
  SettingsManager.onChange((nextSettings: UserSettings) => {
    const nextLang: Language = nextSettings.language === 'en' ? 'en' : 'ar';
    const langChanged = nextLang !== lang;
    lang = nextLang;
    aiCtrl.syncFromSettings(nextSettings, false);
    settingsCtrl.syncFromSettings(nextSettings, false);
    if (langChanged) {
      applyLocale();
    }
  });

  // Listen to background `SIDE_PANEL_SHOW` requests
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.action === 'SIDE_PANEL_SHOW' && typeof msg.view === 'string') {
      navigateTo(msg.view as PanelViewId, msg.subTab, true);
    }
  });

  showLibrarySubTab(activeLibraryTab, false);
  navigateTo(activeView, undefined, false);
  applyLocale();
});
