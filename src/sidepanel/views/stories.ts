import { localizeError } from '../../core/error-i18n';
import { SettingsManager } from '../../core/settings';
import {
  formatStoryNote,
  StoryViewerStatus,
  ViewedStoryLogEntry,
} from '../../radar/story-note';
import type { Language, UserSettings } from '../../types';
import { Icons } from '../../ui/icons';
import type { PanelBridge } from '../bridge-panel';
import type { BridgeFocusedMedia } from '../bridge-types';
import { CopyKey, formatClockTime, formatCompactNum, formatNum, UI_COPY } from '../copy';
import {
  uiBadge,
  uiBanner,
  uiButton,
  uiEmptyState,
  uiIconButton,
  uiProgressBar,
  uiStatTile,
} from '../ui/components';

export interface StoriesViewDeps {
  container: HTMLElement;
  getLang: () => Language;
  bridge: PanelBridge;
}

export interface StoriesViewController {
  applyLocale(): void;
  syncFromSettings(settings: UserSettings): void;
  onViewShown(): void;
  startFromCommand(): Promise<void>;
}

const DEFAULT_STORY_STATUS: StoryViewerStatus = {
  phase: 'idle',
  targetLabel: '',
  commentsFetched: 0,
  commentersFound: 0,
  commentersChecked: 0,
  commentersFailed: 0,
  activeAccounts: 0,
  totalSlides: 0,
  accountsDone: 0,
  slidesViewed: 0,
  delaySeconds: 2,
  ghostBypassed: false,
};

function isStoryRunning(phase: StoryViewerStatus['phase']): boolean {
  return (
    phase === 'fetching_comments' ||
    phase === 'checking_stories' ||
    phase === 'viewing' ||
    phase === 'paused'
  );
}

export function initStoriesView(deps: StoriesViewDeps): StoriesViewController {
  const { container, getLang, bridge } = deps;
  const c = (k: CopyKey): string => UI_COPY[getLang()][k];

  container.replaceChildren();

  const statsRow = document.createElement('div');
  statsRow.className = 'stat-strip';

  const controlCard = document.createElement('div');
  controlCard.className = 'info-card';

  const progressHost = document.createElement('div');
  progressHost.className = 'radar-slot';

  const logHost = document.createElement('div');
  logHost.className = 'radar-report-stack';

  container.append(statsRow, controlCard, progressHost, logHost);

  let status: StoryViewerStatus = { ...DEFAULT_STORY_STATUS };
  let logEntries: ViewedStoryLogEntry[] = [];
  let resolvedTarget: BridgeFocusedMedia | null = null;
  let localError: string | null = null;

  let delayInputEl: HTMLInputElement | null = null;
  let targetLineEl: HTMLElement | null = null;
  let startBtnEl: HTMLButtonElement | null = null;
  let lastControlRunning = false;
  let lastControlPaused = false;
  let lastControlLang: Language = getLang();

  const refreshTarget = async () => {
    if (bridge.getState() !== 'connected') {
      resolvedTarget = null;
      syncTargetDisplay();
      return;
    }
    try {
      const target = await bridge.call<BridgeFocusedMedia | null>('stories.resolveTarget');
      resolvedTarget = target || null;
      localError = null;
    } catch {
      const radarSnap = bridge.getLatest('radar.status');
      resolvedTarget = radarSnap?.focusedMedia || null;
    }
    syncTargetDisplay();
  };

  const syncTargetDisplay = () => {
    if (targetLineEl) {
      targetLineEl.textContent = resolvedTarget
        ? `@${resolvedTarget.ownerUsername}${resolvedTarget.shortcode ? ` · ${resolvedTarget.shortcode}` : ''}`
        : c('storiesNoTarget');
    }
    if (startBtnEl) {
      startBtnEl.disabled = !resolvedTarget;
    }
  };

  const renderStats = () => {
    const lang = getLang();
    const dayCutoff = Date.now() - 86_400_000;
    const viewedToday = logEntries
      .filter((e) => e.at >= dayCutoff)
      .reduce((acc, e) => acc + (e.slidesViewed || 0), 0);
    const latestAt = logEntries[0]?.at;
    const lastRunText = latestAt ? formatClockTime(latestAt, lang) : c('storiesLastRunNever');

    statsRow.replaceChildren(
      uiStatTile({
        label: c('storiesStatToday'),
        value: formatCompactNum(viewedToday, lang),
      }),
      uiStatTile({
        label: c('storiesStatLastRun'),
        value: lastRunText,
      })
    );
  };

  const startStoriesRun = async () => {
    localError = null;
    const fallbackDelay = SettingsManager.get().radar?.storyDelaySeconds ?? 2;
    const rawNum = delayInputEl ? Number(delayInputEl.value) : fallbackDelay;
    const delaySeconds = Number.isFinite(rawNum)
      ? Math.max(0, Math.min(60, Math.round(rawNum * 10) / 10))
      : fallbackDelay;
    try {
      await bridge.call('stories.start', { delaySeconds });
    } catch (err: any) {
      localError = err?.message || String(err);
      renderProgress();
    }
  };

  const renderControlCard = (force = false) => {
    const lang = getLang();
    const running = isStoryRunning(status.phase);
    const paused = status.phase === 'paused';
    const currentDelay = Math.max(
      0,
      Math.min(60, SettingsManager.get().radar?.storyDelaySeconds ?? 2)
    );

    if (
      !force &&
      controlCard.childElementCount > 0 &&
      running === lastControlRunning &&
      paused === lastControlPaused &&
      lang === lastControlLang
    ) {
      if (delayInputEl && document.activeElement !== delayInputEl) {
        delayInputEl.value = String(currentDelay);
      }
      syncTargetDisplay();
      return;
    }

    lastControlRunning = running;
    lastControlPaused = paused;
    lastControlLang = lang;
    controlCard.replaceChildren();

    const title = document.createElement('div');
    title.className = 'info-title';
    title.textContent = c('storiesTitle');
    const sub = document.createElement('p');
    sub.className = 'info-sub';
    sub.textContent = c('storiesSub');
    controlCard.append(title, sub);

    // Target Post Box
    const targetBox = document.createElement('div');
    targetBox.className = 'radar-sub-block stories-target-box';
    const targetHead = document.createElement('div');
    targetHead.className = 'ui-card-head';
    const tLbl = document.createElement('span');
    tLbl.className = 'field-label';
    tLbl.textContent = c('storiesTargetLbl');
    const refreshBtn = uiIconButton({
      iconSvg: Icons.refresh,
      label: c('storiesRefreshTarget'),
      onClick: () => void refreshTarget(),
    });
    targetHead.append(tLbl, refreshBtn);

    const tLine = document.createElement('div');
    tLine.className = 'stories-target-line';
    tLine.dir = 'auto';
    targetLineEl = tLine;
    targetBox.append(targetHead, tLine);
    controlCard.appendChild(targetBox);

    // Delay input (0–60s step 0.5) + presets (0.5, 1, 2, 3, 5, 10)
    const delayBlock = document.createElement('div');
    delayBlock.className = 'radar-sub-block';
    const dLbl = document.createElement('label');
    dLbl.className = 'field-label';
    dLbl.textContent = c('storiesDelayLbl');
    delayBlock.appendChild(dLbl);

    const delayRow = document.createElement('div');
    delayRow.className = 'stories-delay-row';
    const dInput = document.createElement('input');
    dInput.type = 'number';
    dInput.className = 'input-ctrl ltr stories-delay-input';
    dInput.min = '0';
    dInput.max = '60';
    dInput.step = '0.5';
    dInput.dir = 'ltr';
    dInput.value = String(currentDelay);
    delayInputEl = dInput;

    const unitEl = document.createElement('span');
    unitEl.className = 'row-sub';
    unitEl.textContent = c('storiesDelayUnit');
    delayRow.append(dInput, unitEl);

    const presetRow = document.createElement('div');
    presetRow.className = 'radar-chip-row';
    const presets = [0.5, 1, 2, 3, 5, 10];

    const saveDelay = (val: number) => {
      const clamped = Math.max(0, Math.min(60, Math.round(val * 10) / 10));
      dInput.value = String(clamped);
      presetRow.querySelectorAll<HTMLButtonElement>('.topic-chip').forEach((btn) => {
        btn.classList.toggle('selected', Number(btn.dataset.sec) === clamped);
      });
      const cur = SettingsManager.get().radar;
      void SettingsManager.set({ radar: { ...cur, storyDelaySeconds: clamped } });
    };

    dInput.addEventListener('change', () => {
      const n = Number(dInput.value);
      saveDelay(Number.isFinite(n) ? n : 2);
    });

    for (const sec of presets) {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.dataset.sec = String(sec);
      pill.className = `topic-chip${currentDelay === sec ? ' selected' : ''}`;
      pill.textContent = `${formatNum(sec, lang)}${c('unitSecShort')}`;
      pill.addEventListener('click', () => saveDelay(sec));
      presetRow.appendChild(pill);
    }

    delayBlock.append(delayRow, presetRow);
    controlCard.appendChild(delayBlock);

    // Controls: Start / Pause / Resume / Stop
    const ctrlRow = document.createElement('div');
    ctrlRow.className = 'btn-row';
    if (!running) {
      const startBtn = uiButton({
        label: c('storiesStart'),
        iconSvg: Icons.eye,
        variant: 'primary',
        size: 'md',
        onClick: () => void startStoriesRun(),
      });
      startBtnEl = startBtn;
      ctrlRow.appendChild(startBtn);
    } else {
      startBtnEl = null;
      const pauseResumeBtn = uiButton({
        label: paused ? c('storiesResume') : c('storiesPause'),
        variant: 'primary',
        size: 'sm',
        onClick: () => {
          void bridge.call(paused ? 'stories.resume' : 'stories.pause').catch(() => {});
        },
      });
      const stopBtn = uiButton({
        label: c('storiesStop'),
        variant: 'danger',
        size: 'sm',
        onClick: () => {
          void bridge.call('stories.stop').catch(() => {});
        },
      });
      ctrlRow.append(pauseResumeBtn, stopBtn);
    }
    controlCard.appendChild(ctrlRow);
    syncTargetDisplay();
  };

  const renderProgress = () => {
    progressHost.replaceChildren();
    const lang = getLang();

    if (localError) {
      progressHost.hidden = false;
      progressHost.appendChild(uiBanner({ text: localizeError(localError, lang), tone: 'error' }));
      return;
    }

    if (status.phase === 'idle') {
      progressHost.hidden = true;
      return;
    }

    progressHost.hidden = false;
    const card = document.createElement('div');
    card.className = 'info-card';

    if (status.targetLabel) {
      const tLbl = document.createElement('div');
      tLbl.className = 'field-label';
      tLbl.dir = 'auto';
      tLbl.textContent = status.targetLabel;
      card.appendChild(tLbl);
    }

    if (status.errorNote) {
      card.appendChild(uiBanner({ text: formatStoryNote(status.errorNote, lang), tone: 'error' }));
    } else if (status.note) {
      card.appendChild(
        uiBanner({
          text: formatStoryNote(status.note, lang),
          tone: status.phase === 'paused' ? 'warning' : 'info',
        })
      );
    }

    if (status.currentUser) {
      const curRow = document.createElement('div');
      curRow.className = 'ui-card-head';
      const uName = document.createElement('b');
      uName.className = 'row-title';
      uName.textContent = `@${status.currentUser.username}`;
      const slideBadge = uiBadge(
        `${c('storiesSlideOf')} ${formatNum(status.currentUser.slideIndex, lang)} / ${formatNum(status.currentUser.slideTotal, lang)}`,
        'accent'
      );
      curRow.append(uName, slideBadge);
      card.appendChild(curRow);
    }

    if (status.totalSlides > 0) {
      const pct = Math.min(1, status.slidesViewed / status.totalSlides);
      card.appendChild(uiProgressBar(pct).root);
    }

    const chips = document.createElement('div');
    chips.className = 'radar-chip-row';
    chips.append(
      uiBadge(`${formatNum(status.commentersFound, lang)} ${c('storiesFound')}`, 'neutral'),
      uiBadge(
        `${formatNum(status.commentersChecked, lang)}/${formatNum(status.commentersFound, lang)} ${c('storiesChecked')}`,
        'neutral'
      ),
      uiBadge(`${formatNum(status.activeAccounts, lang)} ${c('storiesActive')}`, 'accent'),
      uiBadge(
        `${formatNum(status.slidesViewed, lang)}/${formatNum(status.totalSlides || 0, lang)} ${c('storiesViewed')}`,
        'accent'
      )
    );
    if (status.commentersFailed > 0) {
      chips.appendChild(
        uiBadge(`${formatNum(status.commentersFailed, lang)} ${c('storiesFailed')}`, 'warning')
      );
    }
    card.appendChild(chips);

    if (status.ghostBypassed) {
      card.appendChild(uiBanner({ text: c('storiesGhostNote'), tone: 'warning' }));
    }

    progressHost.appendChild(card);
  };

  const renderLog = () => {
    logHost.replaceChildren();
    const lang = getLang();

    const headRow = document.createElement('div');
    headRow.className = 'ui-section-header';
    const hTitle = document.createElement('span');
    hTitle.className = 'field-label';
    hTitle.textContent = `${c('storiesLogTitle')} (${formatNum(logEntries.length, lang)})`;
    headRow.appendChild(hTitle);

    if (logEntries.length > 0) {
      const clrBtn = uiButton({
        label: c('libClearBtn'),
        variant: 'ghost',
        size: 'sm',
        onClick: async () => {
          await bridge.call('stories.clearLog').catch(() => {});
          logEntries = [];
          renderStats();
          renderLog();
        },
      });
      headRow.appendChild(clrBtn);
    }
    logHost.appendChild(headRow);

    if (logEntries.length === 0) {
      logHost.appendChild(
        uiEmptyState({
          iconSvg: Icons.eye,
          title: c('storiesLogTitle'),
          description: c('storiesEmptyLog'),
        })
      );
      return;
    }

    const list = document.createElement('div');
    list.className = 'radar-list-stack';
    for (const entry of logEntries.slice(0, 40)) {
      const row = document.createElement('div');
      row.className = 'row';

      const left = document.createElement('div');
      left.className = 'row-text';
      const uLink = document.createElement('a');
      uLink.className = 'inline-link radar-author-link';
      uLink.href = `https://www.instagram.com/${encodeURIComponent(entry.username)}/`;
      uLink.target = '_blank';
      uLink.rel = 'noopener noreferrer';
      uLink.textContent = `@${entry.username}`;

      const timeSpan = document.createElement('span');
      timeSpan.className = 'row-sub';
      timeSpan.textContent = formatClockTime(entry.at, lang);
      left.append(uLink, timeSpan);

      const word = entry.slidesViewed === 1 ? c('storiesSlideWord') : c('storiesSlidesWord');
      const countBadge = uiBadge(`${formatNum(entry.slidesViewed, lang)} ${word}`, 'success');

      row.append(left, countBadge);
      list.appendChild(row);
    }
    logHost.appendChild(list);
  };

  bridge.onEvent('stories.status', (next) => {
    status = next;
    localError = null;
    renderControlCard(false);
    renderProgress();
  });

  bridge.onEvent('stories.log', (entries) => {
    logEntries = Array.isArray(entries) ? entries : [];
    renderStats();
    renderLog();
  });

  bridge.onEvent('radar.status', (radarSt) => {
    if (radarSt.focusedMedia) {
      resolvedTarget = radarSt.focusedMedia;
      syncTargetDisplay();
    } else if (!resolvedTarget && radarSt.activeReport) {
      resolvedTarget = {
        key: radarSt.activeReport.key,
        idOrCode: radarSt.activeReport.shortcode || radarSt.activeReport.mediaId,
        shortcode: radarSt.activeReport.shortcode,
        postUrl: radarSt.activeReport.postUrl,
        ownerUsername: radarSt.activeReport.ownerUsername,
        mediaType: radarSt.activeReport.mediaType,
      };
      syncTargetDisplay();
    }
  });

  bridge.onStateChange((st) => {
    if (st === 'connected') {
      void refreshTarget();
    } else {
      resolvedTarget = null;
      syncTargetDisplay();
    }
  });

  renderStats();
  renderControlCard(true);
  renderProgress();
  renderLog();

  return {
    applyLocale() {
      renderStats();
      renderControlCard(true);
      renderProgress();
      renderLog();
    },
    syncFromSettings() {
      renderControlCard(false);
    },
    onViewShown() {
      void refreshTarget();
    },
    async startFromCommand() {
      await refreshTarget();
      await startStoriesRun();
    },
  };
}
