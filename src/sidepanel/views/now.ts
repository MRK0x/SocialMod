import { localizeError } from '../../core/error-i18n';
import { SettingsManager } from '../../core/settings';
import type {
  AiAction,
  AIProvider,
  AiSource,
  Language,
  PlatformId,
  UserSettings,
} from '../../types';
import { Icons } from '../../ui/icons';
import type { ActiveTabTracker } from '../active-tab';
import type { PanelBridge } from '../bridge-panel';
import type {
  BridgeAiRunStatus,
  BridgeContextPayload,
  BridgeDiagnosticsPayload,
  BridgeFocusedMedia,
  BridgeProfileToolsStatus,
} from '../bridge-types';
import {
  CopyKey,
  formatClockTime,
  formatCompactNum,
  formatNum,
  PLATFORM_NAMES,
  UI_COPY,
} from '../copy';
import {
  setButtonLoading,
  uiBadge,
  uiBanner,
  uiButton,
  uiDisclosure,
  uiEmptyState,
  uiStatTile,
} from '../ui/components';
import type { ToastManager } from '../ui/toast';
import type { SettingsSubTab } from './settings';

export interface NowViewDeps {
  container: HTMLElement;
  getLang: () => Language;
  bridge: PanelBridge;
  tabTracker: ActiveTabTracker;
  toast: ToastManager;
  navigateTo: (view: 'radar' | 'stories' | 'ai' | 'settings', subTab?: SettingsSubTab) => void;
  onRadarScanRequested: () => void;
  onWatchStoriesRequested: () => void;
}

export interface NowViewController {
  applyLocale(): void;
  syncFromSettings(settings: UserSettings): void;
  setViewActive(active: boolean): void;
  runAiFromCommand(action: AiAction): Promise<void>;
  downloadMediaFromCommand(): Promise<void>;
}

const DM_NICK_KEY = 'dmNicknames';
const DM_BG_KEY = 'dmBackground';
const MAX_BG_SIDE = 1600;

function safeHref(raw?: string): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

function appendInlineMarkdown(parent: HTMLElement, text: string): void {
  const tokenRe = /\*\*(.+?)\*\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIdx) {
      parent.appendChild(document.createTextNode(text.slice(lastIdx, match.index)));
    }
    if (match[1] !== undefined) {
      const strong = document.createElement('strong');
      strong.textContent = match[1];
      parent.appendChild(strong);
    } else if (match[2] !== undefined && match[3] !== undefined) {
      const href = safeHref(match[3]);
      if (href) {
        const a = document.createElement('a');
        a.className = 'inline-link';
        a.href = href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = match[2];
        parent.appendChild(a);
      } else {
        parent.appendChild(document.createTextNode(match[2]));
      }
    }
    lastIdx = tokenRe.lastIndex;
  }
  if (lastIdx < text.length) {
    parent.appendChild(document.createTextNode(text.slice(lastIdx)));
  }
}

function renderMarkdownDom(raw: string): HTMLElement {
  const root = document.createElement('div');
  root.className = 'now-ai-markdown';
  root.dir = 'auto';

  const lines = raw.split('\n');
  let listEl: HTMLUListElement | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      listEl = null;
      continue;
    }

    const bulletMatch = trimmed.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (bulletMatch) {
      if (!listEl) {
        listEl = document.createElement('ul');
        listEl.className = 'radar-bullet-list';
        root.appendChild(listEl);
      }
      const li = document.createElement('li');
      li.dir = 'auto';
      appendInlineMarkdown(li, bulletMatch[1]);
      listEl.appendChild(li);
      continue;
    }

    listEl = null;
    const p = document.createElement('p');
    p.dir = 'auto';
    const headingMatch = trimmed.match(/^#{1,4}\s+(.*)$/);
    if (headingMatch) {
      const strong = document.createElement('strong');
      appendInlineMarkdown(strong, headingMatch[1]);
      p.appendChild(strong);
    } else {
      appendInlineMarkdown(p, trimmed);
    }
    root.appendChild(p);
  }

  return root;
}

async function downscaleWallpaper(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, MAX_BG_SIDE / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bmp.width * scale));
  canvas.height = Math.max(1, Math.round(bmp.height * scale));
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return canvas.toDataURL('image/jpeg', 0.82);
}

export async function initNowView(deps: NowViewDeps): Promise<NowViewController> {
  const {
    container,
    getLang,
    bridge,
    tabTracker,
    toast,
    navigateTo,
    onRadarScanRequested,
    onWatchStoriesRequested,
  } = deps;
  const c = (k: CopyKey): string => UI_COPY[getLang()][k];

  container.replaceChildren();

  const statsHost = document.createElement('div');
  statsHost.className = 'stat-strip';

  const statusHost = document.createElement('div');
  statusHost.className = 'radar-slot';

  const contextHost = document.createElement('div');
  contextHost.className = 'radar-report-stack';

  const aiHost = document.createElement('div');
  aiHost.className = 'radar-slot';

  container.append(statsHost, statusHost, contextHost, aiHost);

  let viewActive = false;
  let diagSnap: BridgeDiagnosticsPayload | null = null;
  let profileStatus: BridgeProfileToolsStatus = { state: 'idle' };
  let aiStatus: BridgeAiRunStatus = { state: 'idle' };
  let selectedAiAction: AiAction | null = null;
  let askDraft = '';
  let lastRawCopyText = '';

  let dmNickMap: Record<string, string> = {};
  let dmWallpaper = '';
  try {
    const stored = await chrome.storage.local.get([DM_NICK_KEY, DM_BG_KEY]);
    dmNickMap = (stored[DM_NICK_KEY] as Record<string, string>) || {};
    dmWallpaper = typeof stored[DM_BG_KEY] === 'string' ? stored[DM_BG_KEY] : '';
  } catch {
    // Ignore storage read failure
  }

  let profileStatusLineEl: HTMLElement | null = null;
  let profileStopBtnEl: HTMLButtonElement | null = null;
  let profileExpFollowersBtn: HTMLButtonElement | null = null;
  let profileExpFollowingBtn: HTMLButtonElement | null = null;

  let aiAskInputEl: HTMLInputElement | null = null;
  let aiStatusEl: HTMLElement | null = null;
  let aiOutputEl: HTMLElement | null = null;
  let aiCopyBtnEl: HTMLButtonElement | null = null;
  let aiCancelBtnEl: HTMLButtonElement | null = null;
  let aiActionBtns: HTMLButtonElement[] = [];
  let aiAskSubmitBtn: HTMLButtonElement | null = null;
  let aiProviderBadgeEl: HTMLElement | null = null;

  let lastContextSig = '';

  const providerDisplayName = (prov: AIProvider): string => {
    switch (prov) {
      case 'auto':
        return c('optAuto');
      case 'builtin':
        return c('optOnDevice');
      case 'custom':
        return c('optCustom');
      case 'chatgpt':
        return 'ChatGPT';
      case 'openrouter':
        return 'OpenRouter';
      case 'gemini':
        return 'Gemini';
      case 'openai':
        return 'OpenAI';
      case 'claude':
        return 'Claude';
    }
  };

  const getEffectiveContext = (): {
    supported: boolean;
    isInstagram: boolean;
    platform?: PlatformId;
    bridgeCtx?: BridgeContextPayload;
  } => {
    const bridgeCtx = bridge.getContext();
    if (bridge.getState() === 'connected' && bridgeCtx) {
      return {
        supported: true,
        isInstagram: bridgeCtx.isInstagram,
        platform: bridgeCtx.platform,
        bridgeCtx,
      };
    }
    const snap = tabTracker.get();
    if (!snap.context.supported) {
      return { supported: false, isInstagram: false };
    }
    const plat: PlatformId = snap.context.isInstagram
      ? 'instagram'
      : (snap.context.kind as PlatformId);
    return {
      supported: true,
      isInstagram: snap.context.isInstagram,
      platform: plat,
    };
  };

  const getFocusedPost = (): BridgeFocusedMedia | null => {
    const rSt = bridge.getLatest('radar.status');
    if (rSt?.focusedMedia) return rSt.focusedMedia;
    if (rSt?.activeReport) {
      const rep = rSt.activeReport;
      return {
        key: rep.key,
        idOrCode: rep.shortcode || rep.mediaId,
        shortcode: rep.shortcode,
        postUrl: rep.postUrl,
        ownerUsername: rep.ownerUsername,
        mediaType: rep.mediaType,
      };
    }
    return null;
  };

  // ── 1. Overview Stat Tiles & Quick Status Strip ───────────────────────────
  const renderStatsAndStatus = () => {
    const lang = getLang();
    const eff = getEffectiveContext();

    if (!eff.supported) {
      statsHost.hidden = true;
      statusHost.hidden = true;
      return;
    }

    statsHost.hidden = false;
    statsHost.replaceChildren(
      uiStatTile({
        label: c('diagMedia'),
        value: diagSnap ? formatCompactNum(diagSnap.mediaCaptured, lang) : '0',
      }),
      uiStatTile({
        label: c('diagAds'),
        value: diagSnap ? formatCompactNum(diagSnap.adsHidden, lang) : '0',
      }),
      uiStatTile({
        label: c('diagStory'),
        value: diagSnap ? formatCompactNum(diagSnap.storySeenBlocked, lang) : '0',
      })
    );

    statusHost.replaceChildren();
    statusHost.hidden = false;

    const bar = document.createElement('div');
    bar.className = 'info-card now-status-strip';

    const row = document.createElement('div');
    row.className = 'ui-card-head';

    const left = document.createElement('div');
    left.className = 'radar-chip-row';
    const dot = document.createElement('span');
    const readerOk = eff.isInstagram ? Boolean(diagSnap?.interceptorAlive) : true;
    dot.className = `status-dot${diagSnap ? (readerOk ? ' on' : '') : ''}`;
    const platName = eff.platform ? PLATFORM_NAMES[eff.platform] : 'SocialMod';
    const platSpan = document.createElement('span');
    platSpan.className = 'row-title';
    platSpan.textContent = platName;
    left.append(dot, platSpan);

    const readerState = !eff.isInstagram
      ? c('notApplicable')
      : diagSnap?.interceptorAlive
        ? c('active')
        : c('inactive');
    const readerBadge = uiBadge(
      `${c('diagInterceptor')}: ${readerState}`,
      !eff.isInstagram ? 'neutral' : diagSnap?.interceptorAlive ? 'success' : 'warning'
    );
    row.append(left, readerBadge);
    bar.appendChild(row);

    if (diagSnap?.lastError) {
      bar.appendChild(
        uiBanner({
          text: `${c('diagError')}: ${localizeError(diagSnap.lastError, lang)}`,
          tone: 'warning',
        })
      );
    }

    statusHost.appendChild(bar);
  };

  // ── 2. Profile Tools Status Sync ──────────────────────────────────────────
  const syncProfileStatusUi = () => {
    const lang = getLang();
    const exporting = profileStatus.state === 'exporting';
    if (profileStopBtnEl) profileStopBtnEl.hidden = !exporting;
    if (profileExpFollowersBtn) profileExpFollowersBtn.disabled = exporting;
    if (profileExpFollowingBtn) profileExpFollowingBtn.disabled = exporting;
    if (!profileStatusLineEl) return;

    profileStatusLineEl.classList.remove('error', 'warn');
    if (profileStatus.state === 'idle') {
      profileStatusLineEl.textContent = '';
      return;
    }
    if (profileStatus.state === 'exporting') {
      profileStatusLineEl.textContent = `${c('nowExportFetching')} ${formatNum(profileStatus.count, lang)}…`;
      return;
    }
    if (profileStatus.state === 'done') {
      const warnPart = profileStatus.warning
        ? ` · ${localizeError(profileStatus.warning, lang)}`
        : '';
      profileStatusLineEl.textContent = `${c('nowExportDone')} ${formatNum(profileStatus.count, lang)}${warnPart}`;
      if (profileStatus.warning) profileStatusLineEl.classList.add('warn');
      return;
    }
    if (profileStatus.state === 'empty') {
      profileStatusLineEl.textContent = profileStatus.warning
        ? localizeError(profileStatus.warning, lang)
        : c('nowExportEmpty');
      profileStatusLineEl.classList.add('warn');
      return;
    }
    if (profileStatus.state === 'error') {
      profileStatusLineEl.textContent = localizeError(profileStatus.error, lang);
      profileStatusLineEl.classList.add('error');
    }
  };

  // ── 3. Context-Adaptive Cards (Post / Profile / DM / Other Sites) ─────────
  const downloadFocused = async () => {
    try {
      await bridge.call('media.downloadFocused');
      toast.showKey('nowDownloadStarted', 'success');
    } catch (err: any) {
      toast.showError(err?.message || String(err), 'error');
    }
  };

  const computeContextSig = (): string => {
    const lang = getLang();
    const eff = getEffectiveContext();
    const fp = getFocusedPost();
    const ctx = eff.bridgeCtx;
    return [
      lang,
      String(eff.supported),
      String(eff.isInstagram),
      eff.platform || '',
      ctx?.kind || '',
      ctx?.username || '',
      ctx?.threadId || '',
      ctx?.threadName || '',
      fp?.key || '',
      fp?.ownerUsername || '',
      fp?.mediaType || '',
      dmWallpaper ? 'bg:1' : 'bg:0',
      ctx?.threadId ? dmNickMap[`t:${ctx.threadId}`] || '' : '',
      ctx?.threadName ? dmNickMap[`n:${ctx.threadName.trim().toLowerCase()}`] || '' : '',
    ].join('||');
  };

  const renderContextCards = (force = false) => {
    const sig = computeContextSig();
    if (!force && sig === lastContextSig) return;
    lastContextSig = sig;

    contextHost.replaceChildren();
    profileStatusLineEl = null;
    profileStopBtnEl = null;
    profileExpFollowersBtn = null;
    profileExpFollowingBtn = null;

    const eff = getEffectiveContext();

    // Unsupported tab empty state
    if (!eff.supported) {
      aiHost.hidden = true;
      const actRow = document.createElement('div');
      actRow.className = 'btn-row';
      actRow.append(
        uiButton({
          label: c('viewNowGoSettings'),
          iconSvg: Icons.settings,
          variant: 'primary',
          size: 'sm',
          onClick: () => navigateTo('settings', 'player'),
        }),
        uiButton({
          label: c('viewNowGoAi'),
          iconSvg: Icons.sparkles,
          variant: 'secondary',
          size: 'sm',
          onClick: () => navigateTo('ai'),
        })
      );
      contextHost.appendChild(
        uiEmptyState({
          iconSvg: Icons.now,
          title: c('viewNowTitle'),
          description: c('viewNowDesc'),
          action: actRow,
        })
      );
      return;
    }

    aiHost.hidden = false;

    // Non-Instagram supported social platform (X, Facebook, YouTube, TikTok)
    if (!eff.isInstagram) {
      const noteCard = document.createElement('div');
      noteCard.className = 'info-card';
      const head = document.createElement('div');
      head.className = 'ui-card-head';
      const title = document.createElement('span');
      title.className = 'info-title';
      title.textContent = eff.platform ? PLATFORM_NAMES[eff.platform] : 'SocialMod';
      const dlBtn = uiButton({
        label: c('nowActDownload'),
        iconSvg: Icons.download,
        variant: 'secondary',
        size: 'sm',
        onClick: () => void downloadFocused(),
      });
      head.append(title, dlBtn);
      const noteP = document.createElement('p');
      noteP.className = 'info-sub';
      noteP.textContent = c('otherSitesNote');
      noteCard.append(head, noteP);
      contextHost.appendChild(noteCard);
      return;
    }

    const ctx = eff.bridgeCtx;
    const pageKind = ctx?.kind || 'feed';

    // Instagram Profile Page -> Profile Tools Card
    if (pageKind === 'profile') {
      const pCard = document.createElement('div');
      pCard.className = 'info-card';

      const head = document.createElement('div');
      head.className = 'ui-card-head';
      const t = document.createElement('span');
      t.className = 'info-title';
      t.textContent = c('nowProfileTitle');
      head.appendChild(t);
      if (ctx?.username) {
        const uLink = document.createElement('a');
        uLink.className = 'inline-link radar-author-link';
        uLink.href = `https://www.instagram.com/${encodeURIComponent(ctx.username)}/`;
        uLink.target = '_blank';
        uLink.rel = 'noopener noreferrer';
        uLink.textContent = `@${ctx.username}`;
        head.appendChild(uLink);
      }
      pCard.appendChild(head);

      const copyRow = document.createElement('div');
      copyRow.className = 'radar-chip-row';
      const copyFields: Array<['username' | 'name' | 'bio', CopyKey]> = [
        ['username', 'nowCopyUsername'],
        ['name', 'nowCopyName'],
        ['bio', 'nowCopyBio'],
      ];

      for (const [field, key] of copyFields) {
        const btn = uiButton({
          label: c(key),
          iconSvg: Icons.copy,
          variant: 'secondary',
          size: 'sm',
          onClick: async () => {
            setButtonLoading(btn, true);
            try {
              const res = await bridge.call<{ text: string }>('profile.copy', field);
              if (res?.text) {
                await navigator.clipboard?.writeText(res.text);
                toast.showKey('radarCopied', 'success');
              }
            } catch (err: any) {
              toast.showError(err?.message || String(err), 'error');
            } finally {
              setButtonLoading(btn, false);
            }
          },
        });
        copyRow.appendChild(btn);
      }
      pCard.appendChild(copyRow);

      const expRow = document.createElement('div');
      expRow.className = 'radar-chip-row';

      const btnFollowers = uiButton({
        label: c('nowExportFollowers'),
        iconSvg: Icons.download,
        variant: 'primary',
        size: 'sm',
        onClick: async () => {
          try {
            await bridge.call('profile.export', 'followers');
          } catch (err: any) {
            toast.showError(err?.message || String(err), 'error');
          }
        },
      });
      profileExpFollowersBtn = btnFollowers;

      const btnFollowing = uiButton({
        label: c('nowExportFollowing'),
        iconSvg: Icons.download,
        variant: 'secondary',
        size: 'sm',
        onClick: async () => {
          try {
            await bridge.call('profile.export', 'following');
          } catch (err: any) {
            toast.showError(err?.message || String(err), 'error');
          }
        },
      });
      profileExpFollowingBtn = btnFollowing;

      const btnStop = uiButton({
        label: c('nowStopExport'),
        variant: 'danger',
        size: 'sm',
        onClick: () => {
          void bridge.call('profile.stopExport').catch(() => {});
        },
      });
      btnStop.hidden = profileStatus.state !== 'exporting';
      profileStopBtnEl = btnStop;

      expRow.append(btnFollowers, btnFollowing, btnStop);
      pCard.appendChild(expRow);

      const statusLine = document.createElement('div');
      statusLine.className = 'feedback';
      statusLine.setAttribute('role', 'status');
      profileStatusLineEl = statusLine;
      pCard.appendChild(statusLine);
      syncProfileStatusUi();

      contextHost.appendChild(pCard);
    }

    // Instagram Direct Messages -> DM Nickname + Chat Background Editors
    if (pageKind === 'dm') {
      const dmCard = document.createElement('div');
      dmCard.className = 'info-card';

      const dmHead = document.createElement('div');
      dmHead.className = 'ui-card-head';
      const dmTitle = document.createElement('span');
      dmTitle.className = 'info-title';
      dmTitle.textContent = c('nowDmTitle');
      dmHead.appendChild(dmTitle);
      if (ctx?.threadName) {
        dmHead.appendChild(uiBadge(ctx.threadName, 'accent'));
      }
      dmCard.appendChild(dmHead);

      // Nickname editor
      const nickBlock = document.createElement('div');
      nickBlock.className = 'radar-sub-block';
      const nickLbl = document.createElement('span');
      nickLbl.className = 'row-title';
      nickLbl.textContent = c('nowDmNickLabel');
      const nickSub = document.createElement('span');
      nickSub.className = 'info-sub';
      nickSub.textContent = c('nowDmNickSub');
      nickBlock.append(nickLbl, nickSub);

      if (!ctx?.threadId && !ctx?.threadName) {
        const hintP = document.createElement('p');
        hintP.className = 'info-sub';
        hintP.textContent = c('nowDmOpenThreadHint');
        nickBlock.appendChild(hintP);
      } else {
        const tid = ctx.threadId || '';
        const origName = (ctx.threadName || '').trim();
        const nameKey = origName ? `n:${origName.toLowerCase()}` : '';
        const currentNick =
          (tid && dmNickMap[`t:${tid}`]) || (nameKey && dmNickMap[nameKey]) || '';

        const nickInput = document.createElement('input');
        nickInput.type = 'text';
        nickInput.className = 'input-ctrl';
        nickInput.maxLength = 40;
        nickInput.dir = 'auto';
        nickInput.placeholder = c('nowDmNickPh');
        nickInput.value = currentNick;

        const saveNickname = async (val: string) => {
          const trimmed = val.trim().slice(0, 40);
          const next = { ...dmNickMap };
          const keysToWrite: string[] = [];
          if (nameKey) keysToWrite.push(nameKey);
          if (tid) keysToWrite.push(`t:${tid}`);
          for (const k of keysToWrite) {
            if (trimmed) next[k] = trimmed;
            else delete next[k];
          }
          dmNickMap = next;
          await chrome.storage.local.set({ [DM_NICK_KEY]: next });
          if (trimmed && !SettingsManager.get().extras.dmNicknames) {
            const curExt = SettingsManager.get().extras;
            await SettingsManager.set({ extras: { ...curExt, dmNicknames: true } });
          }
          toast.showKey(trimmed ? 'nowDmNickSaved' : 'nowDmNickRemoved', 'success');
        };

        nickInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            void saveNickname(nickInput.value);
          }
        });

        const nickBtns = document.createElement('div');
        nickBtns.className = 'btn-row';
        nickBtns.append(
          uiButton({
            label: c('nowDmNickSave'),
            variant: 'primary',
            size: 'sm',
            onClick: () => void saveNickname(nickInput.value),
          }),
          uiButton({
            label: c('nowDmNickRemove'),
            variant: 'ghost',
            size: 'sm',
            onClick: () => {
              nickInput.value = '';
              void saveNickname('');
            },
          })
        );
        nickBlock.append(nickInput, nickBtns);
      }
      dmCard.appendChild(nickBlock);

      // Chat Background editor
      const bgBlock = document.createElement('div');
      bgBlock.className = 'radar-sub-block';
      const bgTitle = document.createElement('span');
      bgTitle.className = 'row-title';
      bgTitle.textContent = c('nowDmBgTitle');
      const bgSub = document.createElement('span');
      bgSub.className = 'info-sub';
      bgSub.textContent = c('nowDmBgSub');
      bgBlock.append(bgTitle, bgSub);

      if (dmWallpaper && /^data:image\/jpeg;base64,/.test(dmWallpaper)) {
        const preview = document.createElement('div');
        preview.className = 'now-dm-bg-preview';
        preview.style.backgroundImage = `url("${dmWallpaper}")`;
        bgBlock.appendChild(preview);
      }

      const fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.accept = 'image/*';
      fileInput.hidden = true;
      fileInput.addEventListener('change', async () => {
        const f = fileInput.files?.[0];
        fileInput.value = '';
        if (!f) return;
        try {
          const dataUrl = await downscaleWallpaper(f);
          dmWallpaper = dataUrl;
          await chrome.storage.local.set({ [DM_BG_KEY]: dataUrl });
          if (!SettingsManager.get().extras.dmBackground) {
            const curExt = SettingsManager.get().extras;
            await SettingsManager.set({ extras: { ...curExt, dmBackground: true } });
          }
          toast.showKey('nowDmBgSaved', 'success');
          renderContextCards(true);
        } catch (err: any) {
          toast.showError(err?.message || String(err), 'error');
        }
      });

      const bgBtns = document.createElement('div');
      bgBtns.className = 'btn-row';
      bgBtns.appendChild(
        uiButton({
          label: c('nowDmBgPick'),
          iconSvg: Icons.upload,
          variant: 'secondary',
          size: 'sm',
          onClick: () => fileInput.click(),
        })
      );
      if (dmWallpaper) {
        bgBtns.appendChild(
          uiButton({
            label: c('nowDmBgRemove'),
            iconSvg: Icons.trash,
            variant: 'ghost',
            size: 'sm',
            onClick: async () => {
              dmWallpaper = '';
              await chrome.storage.local.remove(DM_BG_KEY);
              toast.showKey('nowDmBgRemoved', 'info');
              renderContextCards(true);
            },
          })
        );
      }
      bgBlock.append(bgBtns, fileInput);
      dmCard.appendChild(bgBlock);

      contextHost.appendChild(dmCard);
    }

    // Focused Post Card (shown on feed / post / reel / explore, or whenever a post is focused)
    const focused = getFocusedPost();
    if (pageKind !== 'dm' && (pageKind !== 'profile' || focused)) {
      const postCard = document.createElement('div');
      postCard.className = 'info-card';

      const head = document.createElement('div');
      head.className = 'ui-card-head';
      const title = document.createElement('span');
      title.className = 'info-title';
      title.textContent = c('nowFocusedPostTitle');
      head.appendChild(title);

      if (focused) {
        const typeKey: CopyKey =
          focused.mediaType === 'carousel'
            ? 'radarTypeCarousel'
            : focused.mediaType === 'video'
              ? 'radarTypeVideo'
              : 'radarTypeImage';
        head.appendChild(uiBadge(c(typeKey), 'accent'));
      }
      postCard.appendChild(head);

      if (focused) {
        const metaRow = document.createElement('div');
        metaRow.className = 'radar-chip-row';
        const link = document.createElement('a');
        link.className = 'inline-link radar-author-link';
        link.href =
          safeHref(focused.postUrl) ||
          `https://www.instagram.com/${encodeURIComponent(focused.ownerUsername)}/`;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = `@${focused.ownerUsername}`;
        metaRow.appendChild(link);
        if (focused.shortcode) {
          metaRow.appendChild(uiBadge(focused.shortcode, 'neutral'));
        }
        postCard.appendChild(metaRow);
      } else {
        const sub = document.createElement('p');
        sub.className = 'info-sub';
        sub.textContent = c('nowNoFocusedPost');
        postCard.appendChild(sub);
      }

      const quickGrid = document.createElement('div');
      quickGrid.className = 'now-quick-grid';
      quickGrid.append(
        uiButton({
          label: c('nowActRadarScan'),
          iconSvg: Icons.radar,
          variant: 'primary',
          size: 'sm',
          onClick: () => {
            navigateTo('radar');
            onRadarScanRequested();
          },
        }),
        uiButton({
          label: c('nowActStories'),
          iconSvg: Icons.eye,
          variant: 'secondary',
          size: 'sm',
          onClick: () => {
            navigateTo('stories');
            onWatchStoriesRequested();
          },
        }),
        uiButton({
          label: c('nowActAiInsights'),
          iconSvg: Icons.sparkles,
          variant: 'secondary',
          size: 'sm',
          onClick: () => {
            aiHost.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            aiAskInputEl?.focus();
          },
        }),
        uiButton({
          label: c('nowActDownload'),
          iconSvg: Icons.download,
          variant: 'ghost',
          size: 'sm',
          onClick: () => void downloadFocused(),
        })
      );
      postCard.appendChild(quickGrid);
      contextHost.appendChild(postCard);
    }
  };

  // ── 4. AI Insights Card (runs in page via bridge, renders in panel) ───────
  const isAiBusy = (): boolean =>
    aiStatus.state === 'sampling_frames' ||
    aiStatus.state === 'extracting_audio' ||
    aiStatus.state === 'transcribing' ||
    aiStatus.state === 'thinking';

  const triggerAiRun = async (action: AiAction, question?: string) => {
    if (isAiBusy()) return;
    selectedAiAction = action;
    syncAiControlsState();
    try {
      await bridge.call('ai.run', action, question);
    } catch (err: any) {
      aiStatus = { state: 'error', error: err?.message || String(err) };
      syncAiOutput();
      syncAiControlsState();
    }
  };

  const syncAiControlsState = () => {
    const busy = isAiBusy();
    aiActionBtns.forEach((btn) => {
      btn.disabled = busy;
      btn.classList.toggle('selected', btn.dataset.aiAct === selectedAiAction);
    });
    if (aiAskSubmitBtn) aiAskSubmitBtn.disabled = busy;
    if (aiCancelBtnEl) aiCancelBtnEl.hidden = !busy;
    if (aiProviderBadgeEl) {
      const aiCfg = SettingsManager.get().ai;
      aiProviderBadgeEl.textContent = aiCfg.modelName
        ? `${providerDisplayName(aiCfg.provider)} · ${aiCfg.modelName}`
        : providerDisplayName(aiCfg.provider);
    }
  };

  const syncAiOutput = () => {
    if (!aiStatusEl || !aiOutputEl || !aiCopyBtnEl) return;
    const lang = getLang();

    if (aiStatus.state === 'idle') {
      aiStatusEl.textContent = '';
      aiCopyBtnEl.hidden = true;
      aiOutputEl.replaceChildren();
      const empty = document.createElement('p');
      empty.className = 'info-sub now-ai-empty';
      empty.textContent = c('nowAiEmpty');
      aiOutputEl.appendChild(empty);
      return;
    }

    if (aiStatus.state === 'sampling_frames') {
      const done = aiStatus.done ?? 0;
      const total = aiStatus.total ?? 10;
      aiStatusEl.textContent = `${c('nowAiStatusSampling')} ${formatNum(done, lang)}/${formatNum(total, lang)}…`;
      aiCopyBtnEl.hidden = true;
      return;
    }

    if (aiStatus.state === 'extracting_audio') {
      aiStatusEl.textContent = c('nowAiStatusAudio');
      aiCopyBtnEl.hidden = true;
      return;
    }

    if (aiStatus.state === 'transcribing') {
      aiStatusEl.textContent = c('nowAiStatusTranscribing');
      aiCopyBtnEl.hidden = true;
      return;
    }

    if (aiStatus.state === 'thinking') {
      aiStatusEl.textContent = c('nowAiStatusThinking');
      aiCopyBtnEl.hidden = true;
      return;
    }

    if (aiStatus.state === 'error') {
      aiStatusEl.textContent = '';
      aiCopyBtnEl.hidden = true;
      aiOutputEl.replaceChildren(
        uiBanner({ text: localizeError(aiStatus.error, lang), tone: 'error' })
      );
      const hint = document.createElement('p');
      hint.className = 'info-sub';
      hint.textContent = c('nowAiErrorHint');
      aiOutputEl.appendChild(hint);
      return;
    }

    // state === 'done'
    const inputLabel =
      aiStatus.input === 'video'
        ? c('nowAiInputVideo')
        : aiStatus.input === 'frames'
          ? `${formatNum(aiStatus.framesCount || 0, lang)} ${c('nowAiInputFrames')}`
          : c('nowAiInputText');
    aiStatusEl.textContent = `${aiStatus.via} · ${aiStatus.reason || inputLabel} · ${formatClockTime(aiStatus.at, lang)}`;

    const srcLines = aiStatus.sources.length
      ? '\n\n' + aiStatus.sources.map((s, idx) => `${idx + 1}. ${s.title} - ${s.url}`).join('\n')
      : '';
    lastRawCopyText =
      (aiStatus.transcript ? `${c('nowAiTranscriptTitle')}:\n${aiStatus.transcript}\n\n` : '') +
      aiStatus.text +
      srcLines;
    aiCopyBtnEl.hidden = !lastRawCopyText;

    aiOutputEl.replaceChildren();

    if (aiStatus.transcript) {
      const pre = document.createElement('pre');
      pre.className = 'now-ai-transcript-pre';
      pre.dir = 'auto';
      pre.textContent = aiStatus.transcript;
      const summary = aiStatus.transcriptVia
        ? `${c('nowAiTranscriptTitle')} · ${aiStatus.transcriptVia}`
        : c('nowAiTranscriptTitle');
      aiOutputEl.appendChild(uiDisclosure(summary, [pre], false));
    }

    aiOutputEl.appendChild(renderMarkdownDom(aiStatus.text));

    if (aiStatus.sources.length > 0) {
      const srcWrap = document.createElement('div');
      srcWrap.className = 'radar-sub-block';
      const srcTitle = document.createElement('span');
      srcTitle.className = 'field-label';
      srcTitle.textContent = c('nowAiSourcesTitle');
      srcWrap.appendChild(srcTitle);

      const ol = document.createElement('ol');
      ol.className = 'now-ai-sources-list';
      for (const s of aiStatus.sources as AiSource[]) {
        const href = safeHref(s.url);
        if (!href) continue;
        let host = '';
        try {
          host = new URL(href).hostname.replace(/^www\./, '');
        } catch {
          host = href;
        }
        const li = document.createElement('li');
        const a = document.createElement('a');
        a.className = 'inline-link';
        a.href = href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = s.title || host;
        const hostSpan = document.createElement('span');
        hostSpan.className = 'row-sub now-ai-host';
        hostSpan.textContent = ` (${host})`;
        li.append(a, hostSpan);
        ol.appendChild(li);
      }
      if (ol.childElementCount > 0) {
        srcWrap.appendChild(ol);
        aiOutputEl.appendChild(srcWrap);
      }
    }
  };

  const renderAiCard = () => {
    aiHost.replaceChildren();
    aiActionBtns = [];

    const card = document.createElement('div');
    card.className = 'info-card now-ai-card';

    const head = document.createElement('div');
    head.className = 'ui-card-head';
    const titleWrap = document.createElement('div');
    titleWrap.className = 'radar-chip-row';
    const title = document.createElement('span');
    title.className = 'info-title';
    title.textContent = c('nowAiTitle');
    const provBadge = uiBadge('', 'neutral');
    aiProviderBadgeEl = provBadge;
    titleWrap.append(title, provBadge);
    head.appendChild(titleWrap);
    card.appendChild(head);

    const actionsGrid = document.createElement('div');
    actionsGrid.className = 'now-ai-actions-grid';
    const actionDefs: Array<[AiAction, CopyKey]> = [
      ['video_deep', 'nowAiActVideoDeep'],
      ['transcript_sources', 'nowAiActTranscript'],
      ['find_sources', 'nowAiActSources'],
      ['analyze_ad', 'nowAiActAd'],
      ['summarize', 'nowAiActSummarize'],
      ['deception_audit', 'nowAiActDeception'],
      ['suggest_comments', 'nowAiActComments'],
    ];

    for (const [actId, lblKey] of actionDefs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.aiAct = actId;
      btn.className = 'prov-chip now-ai-chip';
      btn.textContent = c(lblKey);
      btn.addEventListener('click', () => void triggerAiRun(actId));
      aiActionBtns.push(btn);
      actionsGrid.appendChild(btn);
    }
    card.appendChild(actionsGrid);

    const askForm = document.createElement('form');
    askForm.className = 'key-row';
    const askInput = document.createElement('input');
    askInput.type = 'text';
    askInput.className = 'input-ctrl';
    askInput.maxLength = 500;
    askInput.dir = 'auto';
    askInput.placeholder = c('nowAiAskPh');
    askInput.value = askDraft;
    askInput.addEventListener('input', () => {
      askDraft = askInput.value;
    });
    aiAskInputEl = askInput;

    const askBtn = uiButton({
      label: c('nowAiAskBtn'),
      variant: 'primary',
      size: 'sm',
      onClick: () => {
        const q = askInput.value.trim();
        if (!q) return;
        void triggerAiRun('ask', q);
      },
    });
    aiAskSubmitBtn = askBtn;

    const cancelBtn = uiButton({
      label: c('nowAiCancelBtn'),
      variant: 'danger',
      size: 'sm',
      onClick: () => {
        void bridge.call('ai.cancel').catch(() => {});
      },
    });
    cancelBtn.hidden = true;
    aiCancelBtnEl = cancelBtn;

    askForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = askInput.value.trim();
      if (!q) return;
      void triggerAiRun('ask', q);
    });

    askForm.append(askInput, askBtn, cancelBtn);
    card.appendChild(askForm);

    const statusBar = document.createElement('div');
    statusBar.className = 'ui-card-head now-ai-status-row';
    const stSpan = document.createElement('span');
    stSpan.className = 'row-sub';
    aiStatusEl = stSpan;

    const copyBtn = uiButton({
      label: c('radarCopyBtn'),
      iconSvg: Icons.copy,
      variant: 'ghost',
      size: 'sm',
      onClick: () => {
        if (!lastRawCopyText) return;
        navigator.clipboard?.writeText(lastRawCopyText).then(() => {
          toast.showKey('radarCopied', 'success');
        });
      },
    });
    copyBtn.hidden = true;
    aiCopyBtnEl = copyBtn;
    statusBar.append(stSpan, copyBtn);
    card.appendChild(statusBar);

    const outBox = document.createElement('div');
    outBox.className = 'now-ai-output';
    aiOutputEl = outBox;
    card.appendChild(outBox);

    aiHost.appendChild(card);
    syncAiControlsState();
    syncAiOutput();
  };

  // ── Subscriptions ─────────────────────────────────────────────────────────
  bridge.onEvent('diagnostics', (snap) => {
    diagSnap = snap;
    renderStatsAndStatus();
  });

  bridge.onEvent('context', () => {
    renderStatsAndStatus();
    renderContextCards(false);
  });

  bridge.onEvent('radar.status', () => {
    renderContextCards(false);
  });

  bridge.onEvent('profileTools.status', (st) => {
    profileStatus = st;
    syncProfileStatusUi();
  });

  bridge.onEvent('ai.run', (st) => {
    aiStatus = st;
    if ('action' in st) {
      selectedAiAction = st.action;
    }
    syncAiControlsState();
    syncAiOutput();
  });

  bridge.onStateChange((st) => {
    if (st !== 'connected') {
      diagSnap = null;
      profileStatus = { state: 'idle' };
      aiStatus = { state: 'idle' };
      syncAiControlsState();
      syncAiOutput();
    } else if (viewActive) {
      bridge.setDiagnosticsSubscribed(true, 'now');
    }
    renderStatsAndStatus();
    renderContextCards(false);
  });

  tabTracker.onChange(() => {
    diagSnap = null;
    renderStatsAndStatus();
    renderContextCards(false);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[DM_NICK_KEY]) {
      dmNickMap = (changes[DM_NICK_KEY].newValue as Record<string, string>) || {};
      renderContextCards(false);
    }
    if (changes[DM_BG_KEY]) {
      dmWallpaper = typeof changes[DM_BG_KEY].newValue === 'string' ? changes[DM_BG_KEY].newValue : '';
      renderContextCards(false);
    }
  });

  renderAiCard();
  renderStatsAndStatus();
  renderContextCards(true);

  return {
    applyLocale() {
      renderAiCard();
      renderStatsAndStatus();
      renderContextCards(true);
    },
    syncFromSettings() {
      syncAiControlsState();
    },
    setViewActive(active: boolean) {
      viewActive = active;
      bridge.setDiagnosticsSubscribed(active, 'now');
    },
    async runAiFromCommand(action: AiAction) {
      await triggerAiRun(action);
    },
    async downloadMediaFromCommand() {
      await downloadFocused();
    },
  };
}
