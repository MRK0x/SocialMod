import { SettingsManager } from '../core/settings';
import { CommentBank } from '../radar/comment-bank';
import { RadarVault } from '../radar/vault';
import type { Language, ThemePreset, UserSettings } from '../types';
import { ActiveTabTracker } from './active-tab';
import { PanelBridge } from './bridge-panel';
import {
  CopyKey,
  formatBridgeContext,
  formatCompactNum,
  formatNum,
  formatTabContext,
  UI_COPY,
} from './copy';
import { FlashController } from './flash';
import { PanelAppearanceController } from './ui/appearance';
import { CommandPalette, highlightTargetRow, PaletteItem } from './ui/command-palette';
import { ToastManager } from './ui/toast';
import { initAiView } from './views/ai';
import { initCreateView } from './views/create';
import { initLibraryView } from './views/library';
import { initNowView } from './views/now';
import { initRadarView } from './views/radar';
import { initSettingsView, SettingsSubTab } from './views/settings';
import { initStoriesView } from './views/stories';

export type PanelViewId = 'now' | 'radar' | 'stories' | 'library' | 'create' | 'ai' | 'settings';
export type LibrarySubTab = 'tools' | 'bank' | 'history';

const PANEL_VIEWS: PanelViewId[] = ['now', 'radar', 'stories', 'library', 'create', 'ai', 'settings'];
const LIBRARY_SUBTABS: LibrarySubTab[] = ['tools', 'bank', 'history'];
const VIEW_STORAGE_KEY = 'sidepanelView';
const LIBRARY_TAB_STORAGE_KEY = 'sidepanelLibraryTab';
const RADAR_FOCUS_STORAGE_KEY = 'sidepanelRadarFocus';

if (window.top !== window) {
  document.documentElement.classList.add('embedded');
}

document.addEventListener('DOMContentLoaded', async () => {
  const initialSettings = await SettingsManager.init();
  let lang: Language = initialSettings.language === 'en' ? 'en' : 'ar';
  const getLang = (): Language => lang;
  const c = (key: CopyKey): string => UI_COPY[lang][key];

  const flash = new FlashController(getLang);
  const toast = new ToastManager(getLang);
  const tabTracker = new ActiveTabTracker();
  const bridge = new PanelBridge(tabTracker);
  const appearanceCtrl = new PanelAppearanceController(getLang);
  const palette = new CommandPalette(getLang);

  const langBtn = document.getElementById('lang-toggle-btn') as HTMLButtonElement;
  const cmdTriggerBtn = document.getElementById('btn-cmd-palette') as HTMLButtonElement;
  const appearanceBtn = document.getElementById('btn-panel-appearance') as HTMLButtonElement;
  const appearancePopover = document.getElementById('panel-appearance-popover') as HTMLElement;
  const contextChip = document.getElementById('context-chip') as HTMLElement;
  const contextText = document.getElementById('context-text') as HTMLElement;
  const reloadBanner = document.getElementById('bridge-reload-banner') as HTMLElement;
  const reloadBtn = document.getElementById('btn-bridge-reload') as HTMLButtonElement;
  const railDotStories = document.getElementById('rail-dot-stories') as HTMLElement;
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

  let activeView: PanelViewId = 'now';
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

  // Initialize appearance, tab tracker, bridge, and storage vaults
  await Promise.all([
    appearanceCtrl.init(appearanceBtn, appearancePopover),
    tabTracker.init(),
    RadarVault.init(),
    CommentBank.init(),
  ]);
  bridge.init();
  reloadBtn.addEventListener('click', () => bridge.reloadActiveTab());

  const aiCtrl = await initAiView(getLang, flash);

  const nowViewEl = document.getElementById('view-now') as HTMLElement;
  const radarViewEl = document.getElementById('view-radar') as HTMLElement;
  const storiesViewEl = document.getElementById('view-stories') as HTMLElement;
  const createViewEl = document.getElementById('view-create') as HTMLElement;

  let settingsCtrl!: Awaited<ReturnType<typeof initSettingsView>>;
  let nowCtrl!: Awaited<ReturnType<typeof initNowView>>;

  const navigateTo = (
    view: PanelViewId,
    subTab?: LibrarySubTab | SettingsSubTab,
    persist = true
  ) => {
    if (!PANEL_VIEWS.includes(view)) return;
    activeView = view;
    appearanceCtrl.closePopover();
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
      settingsCtrl?.showSubTab(subTab as SettingsSubTab, persist);
    }
    if (view === 'stories') {
      storiesCtrl.onViewShown();
    }
    nowCtrl?.setViewActive(view === 'now');
    settingsCtrl?.setViewActive(view === 'settings');

    if (persist) {
      chrome.storage.local.set({ [VIEW_STORAGE_KEY]: view }).catch(() => {});
    }
  };

  const radarCtrl = initRadarView({
    container: radarViewEl,
    getLang,
    bridge,
    toast,
    navigateTo: (view, subTab) => navigateTo(view, subTab, true),
  });

  const storiesCtrl = initStoriesView({
    container: storiesViewEl,
    getLang,
    bridge,
  });

  nowCtrl = await initNowView({
    container: nowViewEl,
    getLang,
    bridge,
    tabTracker,
    toast,
    navigateTo: (view, subTab) => navigateTo(view, subTab, true),
    onRadarScanRequested: () => void radarCtrl.scanCurrentFromCommand(),
    onWatchStoriesRequested: () => void storiesCtrl.startFromCommand(),
  });

  const libraryCtrl = initLibraryView({
    toolsPane: libPanes.tools,
    bankPane: libPanes.bank,
    historyPane: libPanes.history,
    getLang,
    toast,
    onOpenReport: (reportKey) => {
      navigateTo('radar', undefined, true);
      radarCtrl.openReport(reportKey);
    },
  });

  const createCtrl = initCreateView({
    container: createViewEl,
    getLang,
    bridge,
    tabTracker,
    flash,
  });

  settingsCtrl = await initSettingsView({
    getLang,
    flash,
    toast,
    tabTracker,
    bridge,
    navigateTo: (view, subTab) => navigateTo(view, subTab, true),
    onSettingsImported: () => {
      const imported = SettingsManager.get();
      lang = imported.language === 'en' ? 'en' : 'ar';
      aiCtrl.syncFromSettings(imported, true);
      settingsCtrl.syncFromSettings(imported, true);
      radarCtrl.syncFromSettings(imported);
      storiesCtrl.syncFromSettings(imported);
      libraryCtrl.syncFromSettings(imported);
      nowCtrl.syncFromSettings(imported);
      applyLocale();
    },
  });

  // Apply any pending Radar report focus requested when opening the Side Panel
  const pendingFocus = (
    await chrome.storage.local
      .get(RADAR_FOCUS_STORAGE_KEY)
      .catch(() => ({} as Record<string, unknown>))
  )[RADAR_FOCUS_STORAGE_KEY] as { reportKey?: string; draftText?: string; at?: number } | undefined;
  if (pendingFocus?.reportKey && Date.now() - (pendingFocus.at || 0) < 30_000) {
    radarCtrl.openReport(pendingFocus.reportKey, pendingFocus.draftText);
    void chrome.storage.local.remove(RADAR_FOCUS_STORAGE_KEY).catch(() => {});
  }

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

  cmdTriggerBtn.addEventListener('click', () => palette.open());

  // ── Command Palette Indexing (Views, Settings in AR+EN, Quick Actions) ───
  const buildCommandIndex = (): PaletteItem[] => {
    const items: PaletteItem[] = [];

    const viewEntries: Array<{ id: PanelViewId; sub?: LibrarySubTab | SettingsSubTab; key: CopyKey; parentKey?: CopyKey }> = [
      { id: 'now', key: 'navNow' },
      { id: 'radar', key: 'navRadar' },
      { id: 'stories', key: 'navStories' },
      { id: 'library', sub: 'tools', key: 'subToolsVault', parentKey: 'navLibrary' },
      { id: 'library', sub: 'bank', key: 'subCommentBank', parentKey: 'navLibrary' },
      { id: 'library', sub: 'history', key: 'subHistory', parentKey: 'navLibrary' },
      { id: 'create', key: 'navCreate' },
      { id: 'ai', key: 'navAi' },
      { id: 'settings', sub: 'player', key: 'subPlayer', parentKey: 'navSettings' },
      { id: 'settings', sub: 'privacy', key: 'subPrivacy', parentKey: 'navSettings' },
      { id: 'settings', sub: 'look', key: 'subLook', parentKey: 'navSettings' },
      { id: 'settings', sub: 'filters', key: 'subFilters', parentKey: 'navSettings' },
      { id: 'settings', sub: 'extras', key: 'subExtras', parentKey: 'navSettings' },
      { id: 'settings', sub: 'status', key: 'subStatus', parentKey: 'navSettings' },
    ];

    for (const v of viewEntries) {
      items.push({
        id: `view:${v.id}:${v.sub || 'root'}`,
        group: 'views',
        titleAr: v.parentKey ? `${UI_COPY.ar[v.parentKey]} · ${UI_COPY.ar[v.key]}` : UI_COPY.ar[v.key],
        titleEn: v.parentKey ? `${UI_COPY.en[v.parentKey]} · ${UI_COPY.en[v.key]}` : UI_COPY.en[v.key],
        run: () => navigateTo(v.id, v.sub),
      });
    }

    // Index all Settings rows by their bilingual [data-i18n] keys
    const subTabMeta: Array<[SettingsSubTab, CopyKey]> = [
      ['player', 'subPlayer'],
      ['privacy', 'subPrivacy'],
      ['look', 'subLook'],
      ['filters', 'subFilters'],
      ['extras', 'subExtras'],
    ];
    for (const [subId, subKey] of subTabMeta) {
      const pane = document.getElementById(`set-pane-${subId}`);
      if (!pane) continue;
      pane.querySelectorAll<HTMLElement>('.row, .info-card, :scope > .field').forEach((row, rIdx) => {
        const titleEl = row.querySelector<HTMLElement>('.row-title[data-i18n], .info-title[data-i18n], .field-label[data-i18n]');
        if (!titleEl?.dataset.i18n) return;
        const tKey = titleEl.dataset.i18n as CopyKey;
        if (!(tKey in UI_COPY.ar)) return;
        const subEl = row.querySelector<HTMLElement>('.row-sub[data-i18n], .info-sub[data-i18n]');
        const sKey = subEl?.dataset.i18n as CopyKey | undefined;
        items.push({
          id: `setting:${subId}:${tKey}:${rIdx}`,
          group: 'settings',
          titleAr: UI_COPY.ar[tKey],
          titleEn: UI_COPY.en[tKey],
          subAr: sKey && sKey in UI_COPY.ar ? UI_COPY.ar[sKey] : UI_COPY.ar[subKey],
          subEn: sKey && sKey in UI_COPY.en ? UI_COPY.en[sKey] : UI_COPY.en[subKey],
          run: () => {
            settingsCtrl.clearSearch();
            navigateTo('settings', subId);
            window.setTimeout(() => highlightTargetRow(row), 40);
          },
        });
      });
    }

    // Index AI view controls
    const aiView = document.getElementById('view-ai');
    aiView?.querySelectorAll<HTMLElement>('.info-card, .row, :scope > .field').forEach((row, rIdx) => {
      const i18nNode = row.querySelector<HTMLElement>('.row-title[data-i18n], .info-title[data-i18n], .field-label[data-i18n]');
      const plainTitle = row.querySelector<HTMLElement>('.info-title')?.textContent?.trim() || '';
      const tKey = i18nNode?.dataset.i18n as CopyKey | undefined;
      if (!tKey && !plainTitle) return;
      const titleAr = tKey && tKey in UI_COPY.ar ? UI_COPY.ar[tKey] : plainTitle;
      const titleEn = tKey && tKey in UI_COPY.en ? UI_COPY.en[tKey] : plainTitle;
      items.push({
        id: `ai:${rIdx}`,
        group: 'settings',
        titleAr,
        titleEn,
        subAr: UI_COPY.ar.navAi,
        subEn: UI_COPY.en.navAi,
        run: () => {
          navigateTo('ai');
          window.setTimeout(() => highlightTargetRow(row), 40);
        },
      });
    });

    // Quick actions
    const toggleLanguage = async () => {
      lang = lang === 'ar' ? 'en' : 'ar';
      applyLocale();
      await SettingsManager.set({ language: lang });
    };

    items.push(
      {
        id: 'act:ai-deep-video',
        group: 'actions',
        titleAr: UI_COPY.ar.cmdActAiDeepVideo,
        titleEn: UI_COPY.en.cmdActAiDeepVideo,
        run: () => {
          navigateTo('now');
          void nowCtrl.runAiFromCommand('video_deep');
        },
      },
      {
        id: 'act:ai-summarize',
        group: 'actions',
        titleAr: UI_COPY.ar.cmdActAiSummarize,
        titleEn: UI_COPY.en.cmdActAiSummarize,
        run: () => {
          navigateTo('now');
          void nowCtrl.runAiFromCommand('summarize');
        },
      },
      {
        id: 'act:download-media',
        group: 'actions',
        titleAr: UI_COPY.ar.cmdActDownloadMedia,
        titleEn: UI_COPY.en.cmdActDownloadMedia,
        run: () => void nowCtrl.downloadMediaFromCommand(),
      },
      {
        id: 'act:scan-post',
        group: 'actions',
        titleAr: UI_COPY.ar.cmdActScanPost,
        titleEn: UI_COPY.en.cmdActScanPost,
        run: () => {
          navigateTo('radar');
          void radarCtrl.scanCurrentFromCommand();
        },
      },
      {
        id: 'act:watch-stories',
        group: 'actions',
        titleAr: UI_COPY.ar.cmdActWatchStories,
        titleEn: UI_COPY.en.cmdActWatchStories,
        run: () => {
          navigateTo('stories');
          void storiesCtrl.startFromCommand();
        },
      },
      {
        id: 'act:export-tools-csv',
        group: 'actions',
        titleAr: UI_COPY.ar.cmdActExportToolsCsv,
        titleEn: UI_COPY.en.cmdActExportToolsCsv,
        run: () => libraryCtrl.exportToolsCsv(),
      },
      {
        id: 'act:export-bank-json',
        group: 'actions',
        titleAr: UI_COPY.ar.cmdActExportBankJson,
        titleEn: UI_COPY.en.cmdActExportBankJson,
        run: () => libraryCtrl.exportBankJson(),
      },
      {
        id: 'act:story',
        group: 'actions',
        titleAr: UI_COPY.ar.cmdActStory,
        titleEn: UI_COPY.en.cmdActStory,
        run: () => {
          navigateTo('create');
          void createCtrl.openStory();
        },
      },
      {
        id: 'act:create-post',
        group: 'actions',
        titleAr: UI_COPY.ar.cmdActCreatePost,
        titleEn: UI_COPY.en.cmdActCreatePost,
        run: () => {
          navigateTo('create');
          void createCtrl.openStudio('post');
        },
      },
      {
        id: 'act:create-reel',
        group: 'actions',
        titleAr: UI_COPY.ar.cmdActCreateReel,
        titleEn: UI_COPY.en.cmdActCreateReel,
        run: () => {
          navigateTo('create');
          void createCtrl.openStudio('reel');
        },
      },
      {
        id: 'act:story-viewers',
        group: 'actions',
        titleAr: UI_COPY.ar.cmdActStoryViewers,
        titleEn: UI_COPY.en.cmdActStoryViewers,
        run: () => {
          navigateTo('create');
          void createCtrl.openStudio('viewers');
        },
      },
      {
        id: 'act:export-settings',
        group: 'actions',
        titleAr: UI_COPY.ar.cmdActExportSettings,
        titleEn: UI_COPY.en.cmdActExportSettings,
        run: () => settingsCtrl.exportSettingsJson(),
      },
      {
        id: 'act:panel-dark',
        group: 'actions',
        titleAr: UI_COPY.ar.cmdActPanelDark,
        titleEn: UI_COPY.en.cmdActPanelDark,
        run: () => void appearanceCtrl.setPatch({ mode: 'dark' }),
      },
      {
        id: 'act:panel-light',
        group: 'actions',
        titleAr: UI_COPY.ar.cmdActPanelLight,
        titleEn: UI_COPY.en.cmdActPanelLight,
        run: () => void appearanceCtrl.setPatch({ mode: 'light' }),
      },
      {
        id: 'act:panel-system',
        group: 'actions',
        titleAr: UI_COPY.ar.cmdActPanelSystem,
        titleEn: UI_COPY.en.cmdActPanelSystem,
        run: () => void appearanceCtrl.setPatch({ mode: 'system' }),
      },
      {
        id: 'act:density-comfort',
        group: 'actions',
        titleAr: UI_COPY.ar.cmdActDensityComfort,
        titleEn: UI_COPY.en.cmdActDensityComfort,
        run: () => void appearanceCtrl.setPatch({ density: 'comfortable' }),
      },
      {
        id: 'act:density-compact',
        group: 'actions',
        titleAr: UI_COPY.ar.cmdActDensityCompact,
        titleEn: UI_COPY.en.cmdActDensityCompact,
        run: () => void appearanceCtrl.setPatch({ density: 'compact' }),
      },
      {
        id: 'act:switch-lang',
        group: 'actions',
        titleAr: UI_COPY.ar.cmdActSwitchLang,
        titleEn: UI_COPY.en.cmdActSwitchLang,
        run: () => void toggleLanguage(),
      }
    );

    const themePresets: Array<[ThemePreset, CopyKey]> = [
      ['default', 'thDefault'],
      ['amoled', 'thAmoled'],
      ['tokyo_night', 'thTokyo'],
      ['cyberpunk', 'thMidnight'],
      ['sunset', 'thDusk'],
      ['sakura', 'thRose'],
    ];
    for (const [preset, labelKey] of themePresets) {
      items.push({
        id: `act:theme:${preset}`,
        group: 'actions',
        titleAr: `${UI_COPY.ar.cmdActThemePrefix} ${UI_COPY.ar[labelKey]}`,
        titleEn: `${UI_COPY.en.cmdActThemePrefix} ${UI_COPY.en[labelKey]}`,
        run: () => {
          void SettingsManager.set({ theme: preset });
          toast.showKey('appliedCss', 'success');
        },
      });
    }

    return items;
  };
  palette.setStaticItems(buildCommandIndex());

  // Context chip & bridge reload state rendering
  const renderContextChip = () => {
    const bridgeState = bridge.getState();
    reloadBanner.hidden = bridgeState !== 'needs_reload';

    const bridgeCtx = bridge.getContext();
    if (bridgeState === 'connected' && bridgeCtx) {
      contextChip.classList.add('supported');
      contextText.textContent = formatBridgeContext(bridgeCtx, lang);
      return;
    }

    const snap = tabTracker.get();
    contextChip.classList.toggle('supported', snap.context.supported && bridgeState === 'connected');
    contextText.textContent = formatTabContext(snap.context, lang);
  };
  tabTracker.onChange(renderContextChip);
  bridge.onStateChange(renderContextChip);
  bridge.onEvent('context', renderContextChip);
  bridge.onEvent('stories.status', (st) => {
    const running =
      st.phase === 'fetching_comments' ||
      st.phase === 'checking_stories' ||
      st.phase === 'viewing' ||
      st.phase === 'paused';
    railDotStories.hidden = !running;
  });

  // Rail badges & Library stat strip
  const renderStorageCounts = () => {
    const toolsCount = RadarVault.getTools().length;
    const bankCount = CommentBank.getTotalCount();
    const reportsCount = RadarVault.getReports().length;
    const badgeTotal = toolsCount + bankCount;

    libStatTools.textContent = formatCompactNum(toolsCount, lang);
    libStatBank.textContent = formatCompactNum(bankCount, lang);
    libStatReports.textContent = formatCompactNum(reportsCount, lang);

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
    appearanceCtrl.applyLocale();
    palette.applyLocale();
    toast.applyLocale();
    aiCtrl.applyLocale();
    settingsCtrl.applyLocale();
    radarCtrl.applyLocale();
    storiesCtrl.applyLocale();
    libraryCtrl.applyLocale();
    createCtrl.applyLocale();
    nowCtrl.applyLocale();
    flash.rerenderAll();
  }

  langBtn.addEventListener('click', async () => {
    lang = lang === 'ar' ? 'en' : 'ar';
    applyLocale();
    await SettingsManager.set({ language: lang });
  });

  SettingsManager.onChange((nextSettings: UserSettings) => {
    const nextLang: Language = nextSettings.language === 'en' ? 'en' : 'ar';
    const langChanged = nextLang !== lang;
    lang = nextLang;
    aiCtrl.syncFromSettings(nextSettings, false);
    settingsCtrl.syncFromSettings(nextSettings, false);
    radarCtrl.syncFromSettings(nextSettings);
    storiesCtrl.syncFromSettings(nextSettings);
    libraryCtrl.syncFromSettings(nextSettings);
    nowCtrl.syncFromSettings(nextSettings);
    if (langChanged) {
      applyLocale();
    }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.action === 'SIDE_PANEL_SHOW') {
      if (typeof msg.view === 'string') {
        navigateTo(msg.view as PanelViewId, msg.subTab, true);
      }
      if (typeof msg.reportKey === 'string' && msg.reportKey) {
        radarCtrl.openReport(
          msg.reportKey,
          typeof msg.draftText === 'string' ? msg.draftText : undefined
        );
      }
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[VIEW_STORAGE_KEY]?.newValue && changes[VIEW_STORAGE_KEY].newValue !== activeView) {
      const nextV = changes[VIEW_STORAGE_KEY].newValue as PanelViewId;
      if (PANEL_VIEWS.includes(nextV)) {
        navigateTo(nextV, undefined, false);
      }
    }
    const focusVal = changes[RADAR_FOCUS_STORAGE_KEY]?.newValue as
      | { reportKey?: string; draftText?: string }
      | undefined;
    if (focusVal?.reportKey) {
      radarCtrl.openReport(focusVal.reportKey, focusVal.draftText);
      void chrome.storage.local.remove(RADAR_FOCUS_STORAGE_KEY).catch(() => {});
    }
  });

  showLibrarySubTab(activeLibraryTab, false);
  navigateTo(activeView, undefined, false);
  applyLocale();
});
