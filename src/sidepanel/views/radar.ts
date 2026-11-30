import { localizeError } from '../../core/error-i18n';
import { SettingsManager } from '../../core/settings';
import { CommentBank } from '../../radar/comment-bank';
import { pickCommentForStyle } from '../../radar/comment-pick';
import type { RadarReport, RadarToolKind } from '../../radar/types';
import { RadarVault } from '../../radar/vault';
import type { Language, RadarCommentMode, RadarCommentStyle, UserSettings } from '../../types';
import { Icons } from '../../ui/icons';
import type { PanelBridge } from '../bridge-panel';
import type { BridgePendingAuto, BridgeRadarStatus } from '../bridge-types';
import { CopyKey, formatCompactNum, formatNum, UI_COPY } from '../copy';
import {
  setButtonLoading,
  uiBadge,
  uiBanner,
  uiButton,
  uiEmptyState,
  uiIconButton,
  uiProgressBar,
  uiSegmented,
  uiSelect,
  uiStatTile,
} from '../ui/components';
import type { ToastManager } from '../ui/toast';

export interface RadarViewDeps {
  container: HTMLElement;
  getLang: () => Language;
  bridge: PanelBridge;
  toast: ToastManager;
  navigateTo: (view: 'ai' | 'stories' | 'settings', subTab?: 'extras') => void;
}

export interface RadarViewController {
  applyLocale(): void;
  syncFromSettings(settings: UserSettings): void;
  openReport(reportKey: string, draftText?: string): void;
  scanCurrentFromCommand(): Promise<void>;
}

const DEFAULT_STATUS: BridgeRadarStatus = {
  phase: 'idle',
  dwellProgress: 0,
  activeReport: null,
  focusedMedia: null,
  lastNewTools: 0,
  aiConnected: true,
  pendingAuto: null,
};

function safeHref(raw?: string): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

const KIND_KEY_MAP: Record<RadarToolKind, CopyKey> = {
  tool: 'kindTool',
  ai_model: 'kindAiModel',
  website: 'kindWebsite',
  app: 'kindApp',
  repo: 'kindRepo',
  prompt: 'kindPrompt',
  product: 'kindProduct',
  trend: 'kindTrend',
};

export function initRadarView(deps: RadarViewDeps): RadarViewController {
  const { container, getLang, bridge, toast, navigateTo } = deps;
  const c = (k: CopyKey): string => UI_COPY[getLang()][k];

  container.replaceChildren();

  const statsRow = document.createElement('div');
  statsRow.className = 'stat-strip';

  const toolbarRow = document.createElement('div');
  toolbarRow.className = 'radar-toolbar';

  const countdownHost = document.createElement('div');
  countdownHost.className = 'radar-slot';

  const bannerHost = document.createElement('div');
  bannerHost.className = 'radar-slot';

  const reportHost = document.createElement('div');
  reportHost.className = 'radar-report-stack';

  container.append(statsRow, toolbarRow, countdownHost, bannerHost, reportHost);

  let status: BridgeRadarStatus = {
    ...DEFAULT_STATUS,
    activeReport: RadarVault.getReports()[0] || null,
  };
  let overrideReportKey: string | null = null;
  let selectedStyle: RadarCommentStyle = SettingsManager.get().radar.commentStyle || 'auto';
  const draftByPost = new Map<string, string>();
  let harvestBusyKey = '';
  let harvestFeedback:
    | { key: string; ok: true; added: number; total: number }
    | { key: string; ok: false; error: string }
    | null = null;
  let regenBusyKey = '';
  let postingBusy = false;
  let manualScanBusy = false;
  let localError: string | null = null;
  let commentFeedback:
    | { key: string; ok: true }
    | { key: string; ok: false; error: string }
    | null = null;

  let lastReportSig = '';
  let countdownForKey = '';
  let countdownTitleEl: HTMLElement | null = null;
  let countdownSetProgress: ((v: number) => void) | null = null;

  const getDisplayedReport = (): RadarReport | null => {
    if (overrideReportKey) {
      const fromVault = RadarVault.getReport(overrideReportKey);
      if (fromVault) return fromVault;
    }
    if (status.activeReport) {
      return RadarVault.getReport(status.activeReport.key) || status.activeReport;
    }
    return RadarVault.getReports()[0] || null;
  };

  const reportSignature = (rep: RadarReport | null): string => {
    const lang = getLang();
    const cfg = SettingsManager.get().radar;
    if (!rep) {
      return `empty:${lang}:${status.aiConnected}:${overrideReportKey || ''}`;
    }
    const starredSig = RadarVault.getTools()
      .filter((t) => t.starred)
      .map((t) => t.id)
      .join(',');
    const bankCount = CommentBank.getByNiche(rep.nicheId || 'general').length;
    const fbSig =
      (harvestFeedback && harvestFeedback.key === rep.key ? JSON.stringify(harvestFeedback) : '') +
      '|' +
      (commentFeedback && commentFeedback.key === rep.key ? JSON.stringify(commentFeedback) : '');
    return [
      lang,
      rep.key,
      rep.scannedAt,
      rep.nicheId || 'general',
      rep.trainedExamplesUsed || 0,
      rep.harvestedCount || 0,
      rep.commented?.at || 0,
      JSON.stringify(rep.comments),
      cfg.commentMode,
      selectedStyle,
      harvestBusyKey,
      regenBusyKey,
      String(postingBusy),
      starredSig,
      bankCount,
      fbSig,
      overrideReportKey || '',
    ].join('::');
  };

  const renderStats = () => {
    const lang = getLang();
    statsRow.replaceChildren(
      uiStatTile({
        label: c('radarStatScanned'),
        value: formatCompactNum(RadarVault.getReports().length, lang),
      }),
      uiStatTile({
        label: c('radarStatTools'),
        value: formatCompactNum(RadarVault.getTools().length, lang),
      }),
      uiStatTile({
        label: c('radarStatComments'),
        value: formatCompactNum(RadarVault.getComments().length, lang),
      })
    );
  };

  const triggerManualScan = async () => {
    if (manualScanBusy) return;
    manualScanBusy = true;
    localError = null;
    overrideReportKey = null;
    renderToolbar();
    renderBanner();
    try {
      await bridge.call('radar.scanCurrent');
    } catch (err: any) {
      localError = err?.message || String(err);
      renderBanner();
    } finally {
      manualScanBusy = false;
      renderToolbar();
    }
  };

  const renderToolbar = () => {
    toolbarRow.replaceChildren();
    const radarCfg = SettingsManager.get().radar;

    const leftGroup = document.createElement('div');
    leftGroup.className = 'radar-toolbar-group';

    const aiModeBtn = uiButton({
      label: radarCfg.autoScan ? c('radarAiAuto') : c('radarAiManual'),
      variant: radarCfg.autoScan ? 'secondary' : 'ghost',
      size: 'sm',
      onClick: () => {
        const cur = SettingsManager.get().radar;
        void SettingsManager.set({ radar: { ...cur, autoScan: !cur.autoScan } });
      },
    });
    leftGroup.appendChild(aiModeBtn);

    if (overrideReportKey && status.activeReport && overrideReportKey !== status.activeReport.key) {
      const backBtn = uiButton({
        label: c('radarBackToLive'),
        variant: 'ghost',
        size: 'sm',
        onClick: () => {
          overrideReportKey = null;
          renderToolbar();
          renderReport(true);
        },
      });
      leftGroup.appendChild(backBtn);
    }

    const scanBtn = uiButton({
      label: c('radarScanCurrent'),
      iconSvg: Icons.radar,
      variant: 'primary',
      size: 'sm',
      loading: manualScanBusy || status.phase === 'scanning',
      onClick: () => void triggerManualScan(),
    });

    toolbarRow.append(leftGroup, scanBtn);
  };

  const renderCountdown = (pending: BridgePendingAuto | null, forceRebuild = false) => {
    if (!pending) {
      countdownForKey = '';
      countdownTitleEl = null;
      countdownSetProgress = null;
      countdownHost.replaceChildren();
      countdownHost.hidden = true;
      return;
    }

    countdownHost.hidden = false;
    const lang = getLang();
    const secLeft = Math.max(1, Math.ceil(pending.remainingMs / 1000));
    const ratio = pending.totalMs > 0 ? Math.max(0, Math.min(1, pending.remainingMs / pending.totalMs)) : 0;
    const headerStr = `${c('radarAutoCountdown')} ${formatNum(secLeft, lang)}${c('unitSecShort')} · @${pending.report.ownerUsername}`;

    if (!forceRebuild && countdownForKey === pending.report.key && countdownTitleEl && countdownSetProgress) {
      countdownTitleEl.textContent = headerStr;
      countdownSetProgress(ratio);
      return;
    }

    countdownForKey = pending.report.key;
    countdownHost.replaceChildren();

    const card = document.createElement('div');
    card.className = 'info-card radar-countdown-card';

    const title = document.createElement('div');
    title.className = 'info-title';
    title.textContent = headerStr;
    countdownTitleEl = title;

    const preview = document.createElement('p');
    preview.className = 'radar-countdown-preview';
    preview.dir = 'auto';
    preview.textContent = pending.text;

    const prog = uiProgressBar(ratio);
    countdownSetProgress = prog.set;

    const actRow = document.createElement('div');
    actRow.className = 'btn-row';

    const sendNowBtn = uiButton({
      label: c('radarSendNow'),
      iconSvg: Icons.send,
      variant: 'primary',
      size: 'sm',
      onClick: async () => {
        setButtonLoading(sendNowBtn, true);
        try {
          await bridge.call('radar.sendPendingNow');
        } catch (err: any) {
          toast.showError(err?.message || String(err), 'error');
        } finally {
          setButtonLoading(sendNowBtn, false);
        }
      },
    });

    const editBtn = uiButton({
      label: c('radarEditBtn'),
      variant: 'secondary',
      size: 'sm',
      onClick: async () => {
        draftByPost.set(pending.report.key, pending.text);
        overrideReportKey = pending.report.key;
        await bridge.call('radar.cancelPendingAuto').catch(() => {});
        renderReport(true);
        const box = reportHost.querySelector<HTMLTextAreaElement>('.radar-comment-box');
        box?.focus();
      },
    });

    const cancelBtn = uiButton({
      label: c('radarCancelBtn'),
      variant: 'danger',
      size: 'sm',
      onClick: () => {
        void bridge.call('radar.cancelPendingAuto').catch(() => {});
      },
    });

    actRow.append(sendNowBtn, editBtn, cancelBtn);
    card.append(title, preview, prog.root, actRow);
    countdownHost.appendChild(card);
  };

  const renderBanner = () => {
    bannerHost.replaceChildren();
    const lang = getLang();
    const errRaw = localError || (status.phase === 'error' ? status.error : undefined);

    if (status.phase === 'scanning' || manualScanBusy) {
      bannerHost.hidden = false;
      bannerHost.appendChild(uiBanner({ text: c('radarScanning'), tone: 'info' }));
      return;
    }

    if (status.phase === 'dwelling' && status.dwellProgress > 0.15) {
      bannerHost.hidden = false;
      const pct = formatNum(Math.round(status.dwellProgress * 100), lang);
      bannerHost.appendChild(uiBanner({ text: `${c('radarDwelling')} ${pct}%`, tone: 'info' }));
      return;
    }

    if (errRaw) {
      bannerHost.hidden = false;
      bannerHost.appendChild(uiBanner({ text: localizeError(errRaw, lang), tone: 'error' }));
      return;
    }

    bannerHost.hidden = true;
  };

  const buildCommentSection = (rep: RadarReport): HTMLElement => {
    const lang = getLang();
    const radarCfg = SettingsManager.get().radar;
    const card = document.createElement('div');
    card.className = 'info-card radar-comment-card';

    const head = document.createElement('div');
    head.className = 'ui-card-head';
    const titleEl = document.createElement('span');
    titleEl.className = 'info-title';
    titleEl.textContent = c('radarSecComment');
    head.appendChild(titleEl);
    if (rep.commented) {
      head.appendChild(uiBadge(c('radarPostedBadge'), 'success'));
    }
    card.appendChild(head);

    const modeSeg = uiSegmented<RadarCommentMode>({
      options: [
        { value: 'suggest', label: c('radarModeSuggest') },
        { value: 'auto', label: c('radarModeAuto') },
        { value: 'off', label: c('radarModeOff') },
      ],
      value: radarCfg.commentMode,
      onChange: (nextMode) => {
        const cur = SettingsManager.get().radar;
        void SettingsManager.set({ radar: { ...cur, commentMode: nextMode } });
      },
    });
    card.appendChild(modeSeg);

    if (rep.comments.skipAuto && rep.comments.skipReason) {
      card.appendChild(
        uiBanner({
          text: `${c('radarSkipNotice')} ${rep.comments.skipReason}`,
          tone: 'warning',
        })
      );
    }

    const box = document.createElement('textarea');
    box.className = 'input-ctrl textarea radar-comment-box';
    box.rows = 3;
    box.dir = 'auto';
    box.placeholder = c('radarCommentPh');
    box.value = draftByPost.get(rep.key) ?? pickCommentForStyle(rep, selectedStyle);
    box.addEventListener('input', () => {
      draftByPost.set(rep.key, box.value);
    });

    const toneRow = document.createElement('div');
    toneRow.className = 'radar-chip-row';
    const styles: Array<[RadarCommentStyle, CopyKey]> = [
      ['auto', 'radarStyleAuto'],
      ['info', 'radarStyleInfo'],
      ['funny', 'radarStyleFunny'],
      ['question', 'radarStyleQuestion'],
    ];

    for (const [stKey, lblKey] of styles) {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = `topic-chip${selectedStyle === stKey ? ' selected' : ''}`;
      pill.textContent = c(lblKey);
      pill.addEventListener('click', () => {
        selectedStyle = stKey;
        const cur = SettingsManager.get().radar;
        void SettingsManager.set({ radar: { ...cur, commentStyle: stKey } });
        const picked = pickCommentForStyle(rep, stKey);
        draftByPost.set(rep.key, picked);
        box.value = picked;
        void bridge.call<string>('radar.pickComment', rep.key, stKey).catch(() => {});
        toneRow.querySelectorAll('.topic-chip.tone-opt').forEach((el) => el.classList.remove('selected'));
        pill.classList.add('selected');
      });
      pill.classList.add('tone-opt');
      toneRow.appendChild(pill);
    }

    const regenBtn = uiButton({
      label: regenBusyKey === rep.key ? c('radarRegenBusy') : c('radarRegen'),
      iconSvg: Icons.refresh,
      variant: 'ghost',
      size: 'sm',
      loading: regenBusyKey === rep.key,
      onClick: async () => {
        if (regenBusyKey) return;
        regenBusyKey = rep.key;
        commentFeedback = null;
        renderReport(true);
        try {
          const updated = await bridge.call<RadarReport>('radar.regenerateComments', rep.key, selectedStyle);
          if (updated) {
            const picked = pickCommentForStyle(updated, selectedStyle);
            draftByPost.set(rep.key, picked);
          }
        } catch (err: any) {
          commentFeedback = { key: rep.key, ok: false, error: err?.message || String(err) };
        } finally {
          regenBusyKey = '';
          renderReport(true);
        }
      },
    });
    toneRow.appendChild(regenBtn);
    card.append(toneRow, box);

    const actRow = document.createElement('div');
    actRow.className = 'btn-row radar-action-wrap';

    const postBtn = uiButton({
      label: postingBusy ? c('radarPosting') : c('radarPostBtn'),
      iconSvg: Icons.send,
      variant: 'primary',
      size: 'sm',
      loading: postingBusy,
      onClick: async () => {
        const text = box.value.trim();
        if (!text || postingBusy) return;
        postingBusy = true;
        commentFeedback = null;
        renderReport(true);
        try {
          await bridge.call('radar.sendComment', rep.key, text, selectedStyle);
          commentFeedback = { key: rep.key, ok: true };
        } catch (err: any) {
          commentFeedback = { key: rep.key, ok: false, error: err?.message || String(err) };
        } finally {
          postingBusy = false;
          renderReport(true);
        }
      },
    });

    const copyBtn = uiButton({
      label: c('radarCopyBtn'),
      iconSvg: Icons.copy,
      variant: 'secondary',
      size: 'sm',
      onClick: () => {
        const text = box.value.trim();
        if (!text) return;
        navigator.clipboard?.writeText(text).then(() => {
          const lbl = copyBtn.querySelector('.ui-btn-label');
          if (lbl) lbl.textContent = c('radarCopied');
          window.setTimeout(() => {
            if (lbl) lbl.textContent = c('radarCopyBtn');
          }, 1500);
        });
      },
    });

    const saveBankBtn = uiButton({
      label: c('radarSaveBankBtn'),
      variant: 'ghost',
      size: 'sm',
      onClick: async () => {
        const text = box.value.trim();
        if (!text) return;
        await CommentBank.addManualComment(rep.nicheId || 'general', text);
        toast.showKey('radarSavedBank', 'success');
      },
    });

    actRow.append(postBtn, copyBtn, saveBankBtn);
    card.appendChild(actRow);

    if (commentFeedback && commentFeedback.key === rep.key) {
      const fb = document.createElement('div');
      fb.className = `feedback${commentFeedback.ok ? '' : ' error'}`;
      fb.textContent = commentFeedback.ok
        ? c('radarPostedBadge')
        : localizeError(commentFeedback.error || c('radarErrorGeneric'), lang);
      card.appendChild(fb);
    }

    const nicheId = rep.nicheId || 'general';
    const samples = CommentBank.getTrainingSamples(nicheId, 6, lang);
    const tray = document.createElement('div');
    tray.className = 'radar-sub-block';
    const trayLbl = document.createElement('span');
    trayLbl.className = 'field-label';
    trayLbl.textContent = c('radarBankQuickTitle');
    tray.appendChild(trayLbl);

    if (samples.length === 0) {
      const emptyTxt = document.createElement('p');
      emptyTxt.className = 'info-sub';
      emptyTxt.textContent = c('radarBankQuickEmpty');
      tray.appendChild(emptyTxt);
    } else {
      const chips = document.createElement('div');
      chips.className = 'radar-bank-chips';
      for (const sample of samples) {
        const ch = document.createElement('button');
        ch.type = 'button';
        ch.className = `radar-bank-chip${sample.pinned ? ' pinned' : ''}`;
        ch.dir = 'auto';
        ch.textContent = sample.pinned ? `★ ${sample.text}` : sample.text;
        ch.title = sample.text;
        ch.addEventListener('click', () => {
          draftByPost.set(rep.key, sample.text);
          box.value = sample.text;
          box.focus();
        });
        chips.appendChild(ch);
      }
      tray.appendChild(chips);
    }
    card.appendChild(tray);

    return card;
  };

  const renderReport = (force = false) => {
    const rep = getDisplayedReport();
    const sig = reportSignature(rep);
    if (!force && sig === lastReportSig) return;
    lastReportSig = sig;

    reportHost.replaceChildren();
    const lang = getLang();
    const isAr = lang === 'ar';

    if (!status.aiConnected && !rep) {
      const goAiBtn = uiButton({
        label: c('radarGoAiBtn'),
        iconSvg: Icons.sparkles,
        variant: 'primary',
        size: 'sm',
        onClick: () => navigateTo('ai'),
      });
      reportHost.appendChild(
        uiEmptyState({
          iconSvg: Icons.sparkles,
          title: c('radarNoAiTitle'),
          description: c('radarNoAiSub'),
          action: goAiBtn,
        })
      );
      return;
    }

    if (!rep) {
      reportHost.appendChild(
        uiEmptyState({
          iconSvg: Icons.radar,
          title: c('radarIdleTitle'),
          description: c('radarIdleSub'),
        })
      );
      return;
    }

    // 1. Hero card (author, type/topic pills, rescan, viral score, metrics, niche, harvest + stories)
    const hero = document.createElement('div');
    hero.className = 'info-card radar-hero-card';

    const heroTop = document.createElement('div');
    heroTop.className = 'ui-card-head';

    const authorLink = document.createElement('a');
    authorLink.className = 'inline-link radar-author-link';
    authorLink.href =
      safeHref(rep.postUrl) || `https://www.instagram.com/${encodeURIComponent(rep.ownerUsername)}/`;
    authorLink.target = '_blank';
    authorLink.rel = 'noopener noreferrer';
    authorLink.textContent = `@${rep.ownerUsername}`;

    const headRight = document.createElement('div');
    headRight.className = 'radar-chip-row';
    const typeKey: CopyKey =
      rep.mediaType === 'carousel'
        ? 'radarTypeCarousel'
        : rep.mediaType === 'video'
          ? 'radarTypeVideo'
          : 'radarTypeImage';
    headRight.appendChild(uiBadge(c(typeKey), 'neutral'));
    if (rep.viral.topicTag) {
      headRight.appendChild(uiBadge(rep.viral.topicTag, 'info'));
    }

    const rescanBtn = uiIconButton({
      iconSvg: Icons.refresh,
      label: c('radarRescan'),
      onClick: async () => {
        localError = null;
        renderBanner();
        try {
          await bridge.call('radar.rescan', rep.key);
        } catch (err: any) {
          localError = err?.message || String(err);
          renderBanner();
        }
      },
    });
    headRight.appendChild(rescanBtn);
    heroTop.append(authorLink, headRight);
    hero.appendChild(heroTop);

    const scoreRow = document.createElement('div');
    scoreRow.className = 'radar-chip-row';
    const scoreTone =
      rep.viral.viralScore >= 75 ? 'success' : rep.viral.viralScore >= 55 ? 'warning' : 'neutral';
    scoreRow.appendChild(
      uiBadge(
        `${c('radarScoreLabel')}: ${formatNum(rep.viral.viralScore, lang)}/${formatNum(100, lang)}`,
        scoreTone
      )
    );
    if (rep.viral.isTrending) {
      scoreRow.appendChild(uiBadge(c('radarTrending'), 'accent'));
    }
    hero.appendChild(scoreRow);

    if (rep.metrics) {
      const m = rep.metrics;
      const metricsWrap = document.createElement('div');
      metricsWrap.className = 'radar-chip-row';
      if (m.plays !== undefined) {
        metricsWrap.appendChild(uiBadge(`${formatCompactNum(m.plays, lang)} ${c('radarViews')}`, 'neutral'));
      }
      if (m.viewsPerHour !== undefined) {
        metricsWrap.appendChild(uiBadge(`${formatCompactNum(m.viewsPerHour, lang)}${c('radarVph')}`, 'accent'));
      }
      if (m.engagementPct !== undefined) {
        metricsWrap.appendChild(uiBadge(`${formatNum(m.engagementPct, lang)}% ${c('radarEng')}`, 'accent'));
      }
      if (m.likes !== undefined) {
        metricsWrap.appendChild(uiBadge(`${formatCompactNum(m.likes, lang)} ${c('radarLikes')}`, 'neutral'));
      }
      if (m.comments !== undefined) {
        metricsWrap.appendChild(uiBadge(`${formatCompactNum(m.comments, lang)} ${c('radarComments')}`, 'neutral'));
      }
      if (m.shares !== undefined) {
        metricsWrap.appendChild(uiBadge(`${formatCompactNum(m.shares, lang)} ${c('radarShares')}`, 'neutral'));
      }
      if (metricsWrap.childElementCount > 0) {
        hero.appendChild(metricsWrap);
      }
    }

    const curNicheId = rep.nicheId || 'general';
    const nicheRow = document.createElement('div');
    nicheRow.className = 'radar-niche-row';
    const nicheLbl = document.createElement('span');
    nicheLbl.className = 'row-sub';
    nicheLbl.textContent = c('radarNicheLabel');

    const nicheSel = uiSelect({
      options: CommentBank.getNiches().map((n) => ({
        value: n.id,
        label: `${n.emoji} ${isAr ? n.labelAr : n.labelEn}`,
      })),
      value: curNicheId,
      ariaLabel: c('radarNicheLabel'),
      onChange: async (nextNicheId) => {
        try {
          if (bridge.getState() === 'connected') {
            await bridge.call('radar.changeNiche', rep.key, nextNicheId);
          } else {
            const niche = CommentBank.getNiche(nextNicheId);
            await RadarVault.saveReport({
              ...rep,
              nicheId: niche.id,
              nicheLabel: isAr ? niche.labelAr : niche.labelEn,
            });
          }
        } catch {
          const niche = CommentBank.getNiche(nextNicheId);
          await RadarVault.saveReport({
            ...rep,
            nicheId: niche.id,
            nicheLabel: isAr ? niche.labelAr : niche.labelEn,
          });
        }
        renderReport(true);
      },
    });
    nicheRow.append(nicheLbl, nicheSel);

    if (rep.trainedExamplesUsed && rep.trainedExamplesUsed > 0) {
      nicheRow.appendChild(
        uiBadge(`${c('radarTrainedBadge')} ${formatNum(rep.trainedExamplesUsed, lang)}`, 'success')
      );
    }
    if (rep.via) {
      nicheRow.appendChild(uiBadge(rep.via, 'neutral'));
    }
    hero.appendChild(nicheRow);

    const quickActs = document.createElement('div');
    quickActs.className = 'btn-row radar-action-wrap';

    const harvestBtn = uiButton({
      label: harvestBusyKey === rep.key ? c('radarHarvestBusy') : c('radarHarvestBtn'),
      iconSvg: Icons.download,
      variant: 'secondary',
      size: 'sm',
      loading: harvestBusyKey === rep.key,
      onClick: async () => {
        if (harvestBusyKey) return;
        harvestBusyKey = rep.key;
        harvestFeedback = null;
        renderReport(true);
        try {
          const res = await bridge.call<{ added: number; totalInNiche: number }>(
            'radar.harvest',
            rep.key,
            nicheSel.value
          );
          harvestFeedback = {
            key: rep.key,
            ok: true,
            added: res?.added ?? 0,
            total: res?.totalInNiche ?? 0,
          };
        } catch (err: any) {
          harvestFeedback = {
            key: rep.key,
            ok: false,
            error: err?.message || String(err),
          };
        } finally {
          harvestBusyKey = '';
          renderReport(true);
        }
      },
    });

    const watchStoriesBtn = uiButton({
      label: c('radarWatchStoriesBtn'),
      iconSvg: Icons.eye,
      variant: 'primary',
      size: 'sm',
      onClick: () => {
        const delaySeconds = SettingsManager.get().radar.storyDelaySeconds;
        void bridge.call('stories.start', { delaySeconds }).catch(() => {});
        navigateTo('stories');
      },
    });

    quickActs.append(harvestBtn, watchStoriesBtn);
    hero.appendChild(quickActs);

    if (harvestFeedback && harvestFeedback.key === rep.key) {
      const fb = document.createElement('div');
      fb.className = `feedback${harvestFeedback.ok ? '' : ' error'}`;
      fb.textContent = harvestFeedback.ok
        ? harvestFeedback.added > 0
          ? `${c('radarHarvestDone')} +${formatNum(harvestFeedback.added, lang)} (${formatNum(harvestFeedback.total, lang)})`
          : `${c('radarHarvestNone')} (${formatNum(harvestFeedback.total, lang)})`
        : localizeError(harvestFeedback.error || c('radarErrorGeneric'), lang);
      hero.appendChild(fb);
    }

    reportHost.appendChild(hero);

    // 2. Visual & Post Breakdown
    const contentCard = document.createElement('div');
    contentCard.className = 'info-card';
    const contentTitle = document.createElement('span');
    contentTitle.className = 'field-label';
    contentTitle.textContent = c('radarSecContent');
    contentCard.appendChild(contentTitle);

    const headlineEl = document.createElement('div');
    headlineEl.className = 'info-title';
    headlineEl.dir = 'auto';
    headlineEl.textContent = rep.headline;
    contentCard.appendChild(headlineEl);

    if (rep.visualSummary) {
      const sumEl = document.createElement('p');
      sumEl.className = 'info-sub';
      sumEl.dir = 'auto';
      sumEl.textContent = rep.visualSummary;
      contentCard.appendChild(sumEl);
    }

    if (rep.keyTakeaways.length > 0) {
      const ul = document.createElement('ul');
      ul.className = 'radar-bullet-list';
      for (const item of rep.keyTakeaways) {
        const li = document.createElement('li');
        li.dir = 'auto';
        li.textContent = item;
        ul.appendChild(li);
      }
      contentCard.appendChild(ul);
    }
    reportHost.appendChild(contentCard);

    // 3. Discovered Tools & Resources
    const toolsCard = document.createElement('div');
    toolsCard.className = 'info-card radar-tools-card';
    const toolsHead = document.createElement('span');
    toolsHead.className = 'field-label';
    toolsHead.textContent = rep.tools.length
      ? `${c('radarSecTools')} (${formatNum(rep.tools.length, lang)})`
      : c('radarSecTools');
    toolsCard.appendChild(toolsHead);

    if (rep.tools.length === 0) {
      const emptyP = document.createElement('p');
      emptyP.className = 'info-sub';
      emptyP.textContent = c('radarNoToolsInPost');
      toolsCard.appendChild(emptyP);
    } else {
      const savedMap = new Map(RadarVault.getTools().map((t) => [t.id, t]));
      for (const tool of rep.tools) {
        const toolId = tool.name.trim().toLowerCase();
        const saved = savedMap.get(toolId);
        const item = document.createElement('div');
        item.className = 'radar-tool-item';

        const itemTop = document.createElement('div');
        itemTop.className = 'ui-card-head';

        const nameRow = document.createElement('div');
        nameRow.className = 'radar-chip-row';
        const nameB = document.createElement('b');
        nameB.className = 'row-title';
        nameB.textContent = tool.name;
        const kindKey = KIND_KEY_MAP[tool.kind];
        nameRow.append(nameB, uiBadge(kindKey ? c(kindKey) : tool.kind, 'accent'));

        const starBtn = uiIconButton({
          iconSvg: saved?.starred ? Icons.starFilled : Icons.star,
          label: c('radarStarAria'),
          active: Boolean(saved?.starred),
          onClick: async () => {
            await RadarVault.toggleStarTool(toolId);
            renderReport(true);
          },
        });

        itemTop.append(nameRow, starBtn);
        item.appendChild(itemTop);

        if (tool.summary) {
          const desc = document.createElement('p');
          desc.className = 'info-sub';
          desc.dir = 'auto';
          desc.textContent = tool.summary;
          item.appendChild(desc);
        }

        const linkRow = document.createElement('div');
        linkRow.className = 'radar-chip-row';
        const validUrl = safeHref(tool.url);
        if (validUrl) {
          const openA = document.createElement('a');
          openA.className = 'ui-btn ui-btn-primary ui-btn-sm radar-ext-link';
          openA.href = validUrl;
          openA.target = '_blank';
          openA.rel = 'noopener noreferrer';
          const lbl = document.createElement('span');
          lbl.textContent = c('radarOpenLink');
          const ic = document.createElement('span');
          ic.className = 'ui-btn-icon';
          ic.innerHTML = Icons.external;
          openA.append(lbl, ic);
          linkRow.appendChild(openA);
        }

        const searchA = document.createElement('a');
        searchA.className = 'ui-btn ui-btn-secondary ui-btn-sm radar-ext-link';
        searchA.href = `https://www.google.com/search?q=${encodeURIComponent(tool.searchQuery || tool.name)}`;
        searchA.target = '_blank';
        searchA.rel = 'noopener noreferrer';
        const sIc = document.createElement('span');
        sIc.className = 'ui-btn-icon';
        sIc.innerHTML = Icons.search;
        const sLbl = document.createElement('span');
        sLbl.textContent = c('radarSearchWeb');
        searchA.append(sIc, sLbl);
        linkRow.appendChild(searchA);

        item.appendChild(linkRow);
        toolsCard.appendChild(item);
      }
    }
    reportHost.appendChild(toolsCard);

    // 4. Algorithm & Virality Breakdown
    const viralCard = document.createElement('div');
    viralCard.className = 'info-card';
    const viralHead = document.createElement('span');
    viralHead.className = 'field-label';
    viralHead.textContent = c('radarSecViral');
    viralCard.appendChild(viralHead);

    if (rep.viral.hook) {
      const hookBlock = document.createElement('div');
      hookBlock.className = 'radar-sub-block';
      const hLbl = document.createElement('span');
      hLbl.className = 'row-title';
      hLbl.textContent = c('radarHookLbl');
      const hTxt = document.createElement('p');
      hTxt.className = 'info-sub';
      hTxt.dir = 'auto';
      hTxt.textContent = rep.viral.hook;
      hookBlock.append(hLbl, hTxt);
      viralCard.appendChild(hookBlock);
    }

    if (rep.viral.whyItWorked.length > 0) {
      const whyBlock = document.createElement('div');
      whyBlock.className = 'radar-sub-block';
      const wLbl = document.createElement('span');
      wLbl.className = 'row-title';
      wLbl.textContent = c('radarWhyLbl');
      const ul = document.createElement('ul');
      ul.className = 'radar-bullet-list';
      for (const reason of rep.viral.whyItWorked) {
        const li = document.createElement('li');
        li.dir = 'auto';
        li.textContent = reason;
        ul.appendChild(li);
      }
      whyBlock.append(wLbl, ul);
      viralCard.appendChild(whyBlock);
    }

    if (rep.viral.formula) {
      const fBox = document.createElement('div');
      fBox.className = 'radar-formula-box';
      const fLbl = document.createElement('span');
      fLbl.className = 'row-title';
      fLbl.textContent = c('radarFormulaLbl');
      const fTxt = document.createElement('p');
      fTxt.className = 'radar-formula-txt';
      fTxt.dir = 'auto';
      fTxt.textContent = rep.viral.formula;
      const copyFormulaBtn = uiButton({
        label: c('radarCopyFormula'),
        iconSvg: Icons.copy,
        variant: 'secondary',
        size: 'sm',
        onClick: () => {
          navigator.clipboard?.writeText(rep.viral.formula).then(() => {
            const l = copyFormulaBtn.querySelector('.ui-btn-label');
            if (l) l.textContent = c('radarCopied');
            window.setTimeout(() => {
              if (l) l.textContent = c('radarCopyFormula');
            }, 1500);
          });
        },
      });
      fBox.append(fLbl, fTxt, copyFormulaBtn);
      viralCard.appendChild(fBox);
    }
    reportHost.appendChild(viralCard);

    // 5. Smart AI Comment Composer
    reportHost.appendChild(buildCommentSection(rep));

    // 6. Verified Web Sources
    if (rep.sources.length > 0) {
      const srcCard = document.createElement('div');
      srcCard.className = 'info-card';
      const srcHead = document.createElement('span');
      srcHead.className = 'field-label';
      srcHead.textContent = c('radarSourcesLbl');
      srcCard.appendChild(srcHead);

      const srcList = document.createElement('div');
      srcList.className = 'radar-sources-list';
      for (const s of rep.sources) {
        const href = safeHref(s.url);
        if (!href) continue;
        const a = document.createElement('a');
        a.className = 'inline-link radar-src-link';
        a.href = href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        const span = document.createElement('span');
        span.textContent = s.title || href;
        const ic = document.createElement('span');
        ic.className = 'ui-btn-icon';
        ic.innerHTML = Icons.external;
        a.append(span, ic);
        srcList.appendChild(a);
      }
      if (srcList.childElementCount > 0) {
        srcCard.appendChild(srcList);
        reportHost.appendChild(srcCard);
      }
    }
  };

  bridge.onEvent('radar.status', (next) => {
    const prevActiveKey = status.activeReport?.key;
    status = next;
    if (next.phase !== 'error') {
      localError = null;
    }
    // When a brand-new live post is scanned on the page, follow it automatically
    if (next.activeReport && next.activeReport.key !== prevActiveKey && next.phase === 'ready') {
      overrideReportKey = null;
    }
    renderToolbar();
    renderCountdown(next.pendingAuto);
    renderBanner();
    renderReport(false);
  });

  bridge.onStateChange(() => {
    renderToolbar();
    renderBanner();
  });

  RadarVault.onChange(() => {
    renderStats();
    renderReport(false);
  });

  CommentBank.onChange(() => {
    renderReport(false);
  });

  renderStats();
  renderToolbar();
  renderCountdown(status.pendingAuto, true);
  renderBanner();
  renderReport(true);

  return {
    applyLocale() {
      renderStats();
      renderToolbar();
      renderCountdown(status.pendingAuto, true);
      renderBanner();
      renderReport(true);
    },
    syncFromSettings(next) {
      selectedStyle = next.radar.commentStyle || selectedStyle;
      renderToolbar();
      renderReport(false);
    },
    openReport(reportKey: string, draftText?: string) {
      overrideReportKey = reportKey;
      if (typeof draftText === 'string') {
        draftByPost.set(reportKey, draftText);
      }
      renderToolbar();
      renderReport(true);
      if (typeof draftText === 'string') {
        const box = reportHost.querySelector<HTMLTextAreaElement>('.radar-comment-box');
        box?.focus();
      }
    },
    async scanCurrentFromCommand() {
      await triggerManualScan();
    },
  };
}
