import { localizeError } from '../../core/error-i18n';
import { SettingsManager } from '../../core/settings';
import {
  CommentLikerStatus,
  formatLikeNote,
  formatStoryNote,
  JobQueueEntry,
  seenMethodLabel,
  STORY_AUDIENCE_MAX,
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
  uiSegmented,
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

const DEFAULT_LIKE_STATUS: CommentLikerStatus = {
  phase: 'idle',
  targetLabel: '',
  commentsFetched: 0,
  eligible: 0,
  alreadyLiked: 0,
  liked: 0,
  failed: 0,
  limit: 100,
  delaySeconds: 3,
};

function isLikeRunning(phase: CommentLikerStatus['phase']): boolean {
  return phase === 'fetching' || phase === 'liking' || phase === 'paused';
}

type RadarPatch = Partial<UserSettings['radar']>;

function saveRadar(patch: RadarPatch): void {
  const cur = SettingsManager.get().radar;
  void SettingsManager.set({ radar: { ...cur, ...patch } });
}

/**
 * Chip presets + a custom number field. `0` means "All" when `allLabel` is given.
 * Returns a `sync` to reflect an outside change without stealing focus.
 */
function numberChooser(opts: {
  presets: number[];
  value: number;
  min: number;
  max?: number;
  allLabel?: string;
  customPlaceholder: string;
  format: (n: number) => string;
  onChange: (n: number) => void;
}): { root: HTMLElement; sync: (n: number) => void } {
  const root = document.createElement('div');
  root.className = 'radar-sub-block';
  const chips = document.createElement('div');
  chips.className = 'radar-chip-row';
  const input = document.createElement('input');
  input.type = 'number';
  input.className = 'input-ctrl ltr stories-delay-input';
  input.dir = 'ltr';
  input.min = String(opts.min);
  if (opts.max !== undefined) input.max = String(opts.max);
  input.step = '1';
  input.placeholder = opts.customPlaceholder;

  const values = opts.allLabel !== undefined ? [...opts.presets, 0] : opts.presets;
  const sync = (n: number) => {
    chips.querySelectorAll<HTMLButtonElement>('.topic-chip').forEach((b) => {
      b.classList.toggle('selected', Number(b.dataset.n) === n);
    });
    if (document.activeElement !== input) input.value = n > 0 && !opts.presets.includes(n) ? String(n) : '';
  };
  const commit = (n: number) => {
    sync(n);
    opts.onChange(n);
  };

  for (const n of values) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'topic-chip';
    chip.dataset.n = String(n);
    chip.textContent = n === 0 ? opts.allLabel || '' : opts.format(n);
    chip.addEventListener('click', () => commit(n));
    chips.appendChild(chip);
  }
  input.addEventListener('change', () => {
    const raw = Math.round(Number(input.value));
    if (!Number.isFinite(raw) || raw < opts.min) {
      sync(opts.value);
      return;
    }
    const val = opts.max !== undefined ? Math.min(opts.max, raw) : raw;
    commit(val);
    // Show the clamped value even though the field still has focus
    input.value = opts.presets.includes(val) ? '' : String(val);
  });

  const row = document.createElement('div');
  row.className = 'stories-delay-row';
  row.append(input);
  root.append(chips, row);
  sync(opts.value);
  return { root, sync };
}

function isStoryRunning(phase: StoryViewerStatus['phase']): boolean {
  return (
    phase === 'fetching_comments' ||
    phase === 'checking_stories' ||
    phase === 'verifying' ||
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

  const queueHost = document.createElement('div');
  queueHost.className = 'radar-slot';

  const accountsCard = document.createElement('div');
  accountsCard.className = 'info-card';

  const likesCard = document.createElement('div');
  likesCard.className = 'info-card';

  const likesProgressHost = document.createElement('div');
  likesProgressHost.className = 'radar-slot';

  const likesQueueHost = document.createElement('div');
  likesQueueHost.className = 'radar-slot';

  const logHost = document.createElement('div');
  logHost.className = 'radar-report-stack';

  container.append(
    statsRow,
    controlCard,
    progressHost,
    queueHost,
    accountsCard,
    likesCard,
    likesProgressHost,
    likesQueueHost,
    logHost
  );

  let status: StoryViewerStatus = { ...DEFAULT_STORY_STATUS };
  let likeStatus: CommentLikerStatus = { ...DEFAULT_LIKE_STATUS };
  let logEntries: ViewedStoryLogEntry[] = [];
  let resolvedTarget: BridgeFocusedMedia | null = null;
  let localError: string | null = null;
  let likesLocalError: string | null = null;

  let delayInputEl: HTMLInputElement | null = null;
  const targetLineEls: HTMLElement[] = [];
  let lastControlRunning: boolean | null = null;
  let lastControlLang: Language = getLang();
  let lastLikesRunning: boolean | null = null;
  let lastLikesLang: Language = getLang();
  let settingSyncers: Array<() => void> = [];

  const radar = () => SettingsManager.get().radar;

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

  const targetText = () =>
    resolvedTarget
      ? `@${resolvedTarget.ownerUsername}${resolvedTarget.shortcode ? ` · ${resolvedTarget.shortcode}` : ''}`
      : c('storiesNoTarget');

  const syncTargetDisplay = () => {
    for (const el of targetLineEls) {
      if (el.isConnected) el.textContent = targetText();
    }
    container.querySelectorAll<HTMLButtonElement>('[data-needs-target]').forEach((b) => {
      b.disabled = !resolvedTarget;
    });
  };

  const buildTargetBox = (): HTMLElement => {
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
    tLine.textContent = targetText();
    targetLineEls.push(tLine);
    targetBox.append(targetHead, tLine);
    return targetBox;
  };

  const fieldLabel = (key: CopyKey): HTMLElement => {
    const l = document.createElement('label');
    l.className = 'field-label';
    l.textContent = c(key);
    return l;
  };

  const hint = (key: CopyKey): HTMLElement => {
    const p = document.createElement('p');
    p.className = 'row-sub';
    p.textContent = c(key);
    return p;
  };

  const renderStats = () => {
    const lang = getLang();
    const dayCutoff = Date.now() - 86_400_000;
    const viewedToday = logEntries
      .filter((e) => e.at >= dayCutoff)
      .reduce((acc, e) => acc + (e.slidesViewed || 0), 0);
    const likedToday = logEntries.filter((e) => e.at >= dayCutoff).reduce((acc, e) => acc + (e.liked || 0), 0);
    const latestAt = logEntries[0]?.at;
    const lastRunText = latestAt ? formatClockTime(latestAt, lang) : c('storiesLastRunNever');

    statsRow.replaceChildren(
      uiStatTile({
        label: c('storiesStatToday'),
        value: formatCompactNum(viewedToday, lang),
      }),
      uiStatTile({
        label: c('storiesStatConfirmed'),
        value: formatCompactNum(likedToday, lang),
      }),
      uiStatTile({
        label: c('storiesStatLastRun'),
        value: lastRunText,
      })
    );
  };

  const startStoriesRun = async () => {
    localError = null;
    const fallbackDelay = radar()?.storyDelaySeconds ?? 2;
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

  const startLikesRun = async () => {
    likesLocalError = null;
    try {
      await bridge.call('likes.start', { limit: radar()?.commentLikeLimit ?? 100 });
    } catch (err: any) {
      likesLocalError = err?.message || String(err);
      renderLikesProgress();
    }
  };

  // ───────────── Stories: options + controls ─────────────

  const renderControlCard = (force = false) => {
    const lang = getLang();
    const running = isStoryRunning(status.phase);
    const paused = status.phase === 'paused';

    if (!force && lastControlRunning === running && lang === lastControlLang) {
      for (const sync of settingSyncers) sync();
      updateRunButtons(running, paused);
      syncTargetDisplay();
      return;
    }

    lastControlRunning = running;
    lastControlLang = lang;
    settingSyncers = [];
    controlCard.replaceChildren();
    const r = radar();

    const title = document.createElement('div');
    title.className = 'info-title';
    title.textContent = c('storiesTitle');
    const sub = document.createElement('p');
    sub.className = 'info-sub';
    sub.textContent = c('storiesSub');
    controlCard.append(title, sub, buildTargetBox());

    // Source: commenters / likers / both
    const srcBlock = document.createElement('div');
    srcBlock.className = 'radar-sub-block';
    srcBlock.append(
      fieldLabel('storiesSourceLbl'),
      uiSegmented({
        options: [
          { value: 'commenters', label: c('storiesSourceCommenters') },
          { value: 'likers', label: c('storiesSourceLikers') },
          { value: 'both', label: c('storiesSourceBoth') },
        ],
        value: r?.storySource ?? 'commenters',
        onChange: (v) => saveRadar({ storySource: v }),
      })
    );
    controlCard.appendChild(srcBlock);

    // How many accounts to check (presets 100–1000, custom up to 3000)
    const limitChooser = numberChooser({
      presets: [100, 200, 300, 500, 1000],
      value: r?.storyAudienceLimit ?? 1000,
      min: 1,
      max: STORY_AUDIENCE_MAX,
      customPlaceholder: c('storiesCustomPh'),
      format: (n) => formatNum(n, lang),
      onChange: (n) => saveRadar({ storyAudienceLimit: n }),
    });
    limitChooser.root.prepend(fieldLabel('storiesLimitLbl'));
    limitChooser.root.appendChild(hint('storiesLimitHint'));
    settingSyncers.push(() => limitChooser.sync(radar()?.storyAudienceLimit ?? 1000));
    controlCard.appendChild(limitChooser.root);

    // Stories per account: 1 / 2 / 3 / 5 / All / custom
    const perChooser = numberChooser({
      presets: [1, 2, 3, 5],
      value: r?.storySlidesPerAccount ?? 0,
      min: 1,
      max: 100,
      allLabel: c('storiesPerAccountAll'),
      customPlaceholder: c('storiesCustomPh'),
      format: (n) => formatNum(n, lang),
      onChange: (n) => saveRadar({ storySlidesPerAccount: n }),
    });
    perChooser.root.prepend(fieldLabel('storiesPerAccountLbl'));
    perChooser.root.appendChild(
      uiSegmented({
        options: [
          { value: 'oldest', label: c('storiesOrderOldest') },
          { value: 'newest', label: c('storiesOrderNewest') },
        ],
        value: r?.storySlideOrder ?? 'oldest',
        onChange: (v) => saveRadar({ storySlideOrder: v }),
      })
    );
    settingSyncers.push(() => perChooser.sync(radar()?.storySlidesPerAccount ?? 0));
    controlCard.appendChild(perChooser.root);

    // Story likes: off / first story of each account / every story
    const likeBlock = document.createElement('div');
    likeBlock.className = 'radar-sub-block';
    likeBlock.append(
      fieldLabel('storiesLikeLbl'),
      uiSegmented({
        options: [
          { value: 'off', label: c('storiesLikeOff') },
          { value: 'one', label: c('storiesLikeOne') },
          { value: 'all', label: c('storiesLikeAll') },
        ],
        value: r?.storyLikeMode ?? 'one',
        onChange: (v) => saveRadar({ storyLikeMode: v }),
      }),
      hint('storiesLikeHint')
    );
    controlCard.appendChild(likeBlock);

    // Speed: normal / turbo
    const speedBlock = document.createElement('div');
    speedBlock.className = 'radar-sub-block';
    const turboHint = hint('storiesTurboHint');
    const delayBlock = document.createElement('div');
    delayBlock.className = 'radar-sub-block';
    const applySpeedUi = (speed: 'normal' | 'turbo') => {
      turboHint.hidden = speed !== 'turbo';
      delayBlock.hidden = speed === 'turbo';
    };
    speedBlock.append(
      fieldLabel('storiesSpeedLbl'),
      uiSegmented({
        options: [
          { value: 'normal', label: c('storiesSpeedNormal') },
          { value: 'turbo', label: c('storiesSpeedTurbo') },
        ],
        value: r?.storySpeed ?? 'normal',
        onChange: (v) => {
          saveRadar({ storySpeed: v });
          applySpeedUi(v);
        },
      }),
      turboHint
    );
    controlCard.appendChild(speedBlock);

    // Delay (normal speed): 0–60 s, presets 0.5, 1, 2, 3, 5, 10
    const currentDelay = Math.max(0, Math.min(60, r?.storyDelaySeconds ?? 2));
    delayBlock.appendChild(fieldLabel('storiesDelayLbl'));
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
    const saveDelay = (val: number) => {
      const clamped = Math.max(0, Math.min(60, Math.round(val * 10) / 10));
      dInput.value = String(clamped);
      presetRow.querySelectorAll<HTMLButtonElement>('.topic-chip').forEach((btn) => {
        btn.classList.toggle('selected', Number(btn.dataset.sec) === clamped);
      });
      saveRadar({ storyDelaySeconds: clamped });
    };
    dInput.addEventListener('change', () => {
      const n = Number(dInput.value);
      saveDelay(Number.isFinite(n) ? n : 2);
    });
    for (const sec of [0.5, 1, 2, 3, 5, 10]) {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.dataset.sec = String(sec);
      pill.className = `topic-chip${currentDelay === sec ? ' selected' : ''}`;
      pill.textContent = `${formatNum(sec, lang)}${c('unitSecShort')}`;
      pill.addEventListener('click', () => saveDelay(sec));
      presetRow.appendChild(pill);
    }
    delayBlock.append(delayRow, presetRow);
    settingSyncers.push(() => {
      if (document.activeElement !== dInput) {
        dInput.value = String(Math.max(0, Math.min(60, radar()?.storyDelaySeconds ?? 2)));
      }
      applySpeedUi(radar()?.storySpeed ?? 'normal');
    });
    controlCard.appendChild(delayBlock);
    applySpeedUi(r?.storySpeed ?? 'normal');

    // Start (or add to queue) + run controls
    const ctrlRow = document.createElement('div');
    ctrlRow.className = 'btn-row';
    ctrlRow.dataset.role = 'story-controls';
    controlCard.appendChild(ctrlRow);
    updateRunButtons(running, paused, true);
    syncTargetDisplay();
  };

  let lastBtnState = '';
  const updateRunButtons = (running: boolean, paused: boolean, force = false) => {
    const row = controlCard.querySelector<HTMLElement>('[data-role="story-controls"]');
    if (!row) return;
    const key = `${running}|${paused}|${getLang()}|${status.queue?.length ?? 0}`;
    if (!force && key === lastBtnState) return;
    lastBtnState = key;
    row.replaceChildren();
    const startBtn = uiButton({
      label: running ? c('storiesAddQueue') : c('storiesStart'),
      iconSvg: Icons.eye,
      variant: running ? 'secondary' : 'primary',
      size: running ? 'sm' : 'md',
      onClick: () => void startStoriesRun(),
    });
    startBtn.dataset.needsTarget = '1';
    startBtn.disabled = !resolvedTarget;
    row.appendChild(startBtn);
    if (running) {
      row.append(
        uiButton({
          label: paused ? c('storiesResume') : c('storiesPause'),
          variant: 'primary',
          size: 'sm',
          onClick: () => void bridge.call(paused ? 'stories.resume' : 'stories.pause').catch(() => {}),
        }),
        uiButton({
          label: c('storiesStop'),
          variant: 'danger',
          size: 'sm',
          onClick: () => void bridge.call('stories.stop').catch(() => {}),
        })
      );
      if ((status.queue?.length ?? 0) > 0) {
        row.appendChild(
          uiButton({
            label: c('storiesStopAll'),
            variant: 'ghost',
            size: 'sm',
            onClick: () => void bridge.call('stories.stopAll').catch(() => {}),
          })
        );
      }
    }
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
      const head = document.createElement('div');
      head.className = 'ui-card-head';
      const tLbl = document.createElement('div');
      tLbl.className = 'field-label';
      tLbl.dir = 'auto';
      tLbl.textContent = status.targetLabel;
      head.appendChild(tLbl);
      if (isStoryRunning(status.phase) && status.speed) {
        head.appendChild(
          uiBadge(
            status.downshifted
              ? c('storiesDownshifted')
              : status.speed === 'turbo'
                ? c('storiesSpeedTurbo')
                : c('storiesSpeedNormal'),
            status.speed === 'turbo' && !status.downshifted ? 'accent' : 'neutral'
          )
        );
      }
      card.appendChild(head);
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
    if (status.queuedNote && isStoryRunning(status.phase)) {
      card.appendChild(uiBanner({ text: formatStoryNote(status.queuedNote, lang), tone: 'info' }));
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
    if (status.storiesLiked) {
      chips.appendChild(uiBadge(`${formatNum(status.storiesLiked, lang)} ${c('storiesLikedChip')}`, 'success'));
    }
    if (status.likesPaused) {
      chips.appendChild(uiBadge(c('storiesLikesPausedChip'), 'warning'));
    }
    if (status.commentersFailed > 0) {
      chips.appendChild(
        uiBadge(`${formatNum(status.commentersFailed, lang)} ${c('storiesFailed')}`, 'warning')
      );
    }
    card.appendChild(chips);

    if (status.calibration === 'confirmed' && status.seenMethod) {
      const mRow = document.createElement('div');
      mRow.className = 'radar-chip-row';
      mRow.appendChild(
        uiBadge(`${c('storiesMethodConfirmed')}: ${seenMethodLabel(status.seenMethod)} ✓`, 'success')
      );
      card.appendChild(mRow);
    }

    if (status.diagnosticReport) {
      const report = status.diagnosticReport;
      const dRow = document.createElement('div');
      dRow.className = 'btn-row';
      const copyBtn = uiButton({
        label: c('storiesCopyReport'),
        variant: 'secondary',
        size: 'sm',
        onClick: async () => {
          try {
            await navigator.clipboard.writeText(report);
            copyBtn.textContent = c('storiesReportCopied');
          } catch {
            copyBtn.textContent = c('storiesReportCopyFailed');
          }
        },
      });
      dRow.appendChild(copyBtn);
      card.appendChild(dRow);
    }

    // Instagram's own seen record, read back after the run
    if (status.verifyConfirmed !== undefined) {
      const vRow = document.createElement('div');
      vRow.className = 'radar-chip-row';
      vRow.appendChild(
        uiBadge(`${formatNum(status.verifyConfirmed, lang)} ${c('storiesVerifyConfirmed')}`, 'success')
      );
      if (status.verifyUnconfirmed) {
        vRow.appendChild(
          uiBadge(`${formatNum(status.verifyUnconfirmed, lang)} ${c('storiesVerifyUnconfirmed')}`, 'warning')
        );
      }
      if (status.verifyUnknown) {
        vRow.appendChild(
          uiBadge(`${formatNum(status.verifyUnknown, lang)} ${c('storiesVerifyUnknown')}`, 'neutral')
        );
      }
      card.appendChild(vRow);
    }

    if (status.ghostBypassed) {
      card.appendChild(uiBanner({ text: c('storiesGhostNote'), tone: 'warning' }));
    }

    progressHost.appendChild(card);
  };

  /** Waiting jobs, shared by stories and likes. */
  const renderQueue = (
    host: HTMLElement,
    items: JobQueueEntry[] | undefined,
    held: boolean | undefined,
    ns: 'stories' | 'likes'
  ) => {
    host.replaceChildren();
    const list = items || [];
    if (!list.length) {
      host.hidden = true;
      return;
    }
    host.hidden = false;
    const lang = getLang();
    const card = document.createElement('div');
    card.className = 'info-card';

    const head = document.createElement('div');
    head.className = 'ui-section-header';
    const hTitle = document.createElement('span');
    hTitle.className = 'field-label';
    hTitle.textContent = `${c('queueTitle')} (${formatNum(list.length, lang)})`;
    head.append(
      hTitle,
      uiButton({
        label: c('queueClear'),
        variant: 'ghost',
        size: 'sm',
        onClick: () => void bridge.call(ns === 'stories' ? 'stories.queueClear' : 'likes.queueClear').catch(() => {}),
      })
    );
    card.appendChild(head);

    if (held) {
      card.appendChild(uiBanner({ text: c('queueHeldNote'), tone: 'warning' }));
      const row = document.createElement('div');
      row.className = 'btn-row';
      row.appendChild(
        uiButton({
          label: c('queueResume'),
          variant: 'primary',
          size: 'sm',
          onClick: () => void bridge.call(ns === 'stories' ? 'stories.queueResume' : 'likes.queueResume').catch(() => {}),
        })
      );
      card.appendChild(row);
    }

    const stack = document.createElement('div');
    stack.className = 'radar-list-stack';
    list.forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = 'row';
      const left = document.createElement('div');
      left.className = 'row-text';
      const name = document.createElement('span');
      name.className = 'row-title';
      name.dir = 'auto';
      name.textContent = `${formatNum(idx + 1, lang)}. ${item.label}`;
      const when = document.createElement('span');
      when.className = 'row-sub';
      when.textContent = formatClockTime(item.addedAt, lang);
      left.append(name, when);
      row.append(
        left,
        uiIconButton({
          iconSvg: Icons.close,
          label: c('queueRemove'),
          onClick: () =>
            void bridge.call(ns === 'stories' ? 'stories.queueRemove' : 'likes.queueRemove', item.id).catch(() => {}),
        })
      );
      stack.appendChild(row);
    });
    card.appendChild(stack);
    host.appendChild(card);
  };

  // ───────────── Specific accounts + seen test ─────────────

  let accountsInputValue = '';
  const renderAccountsCard = () => {
    accountsCard.replaceChildren();
    const title = document.createElement('div');
    title.className = 'info-title';
    title.textContent = c('storiesAccountsTitle');
    const sub = document.createElement('p');
    sub.className = 'info-sub';
    sub.textContent = c('storiesAccountsSub');
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'input-ctrl ltr';
    input.dir = 'ltr';
    input.placeholder = c('storiesAccountsPh');
    input.value = accountsInputValue;
    input.addEventListener('input', () => {
      accountsInputValue = input.value;
    });
    const parse = () =>
      accountsInputValue
        .split(/[\s,،]+/)
        .map((u) => u.trim().replace(/^@/, ''))
        .filter(Boolean);
    const run = async (lab: boolean) => {
      const usernames = parse();
      if (!usernames.length) return;
      localError = null;
      try {
        await bridge.call('stories.startUsers', { usernames, lab });
      } catch (err: any) {
        localError = err?.message || String(err);
        renderProgress();
      }
    };
    const row = document.createElement('div');
    row.className = 'btn-row';
    row.append(
      uiButton({ label: c('storiesAccountsWatch'), iconSvg: Icons.eye, variant: 'secondary', size: 'sm', onClick: () => void run(false) }),
      uiButton({ label: c('storiesSeenTest'), variant: 'ghost', size: 'sm', onClick: () => void run(true) })
    );
    accountsCard.append(title, sub, input, row, hint('storiesSeenTestHint'));
  };

  // ───────────── Comment likes ─────────────

  const renderLikesCard = (force = false) => {
    const lang = getLang();
    const running = isLikeRunning(likeStatus.phase);
    const paused = likeStatus.phase === 'paused';
    const key = running;
    if (!force && lastLikesRunning === key && lang === lastLikesLang) {
      updateLikeButtons(running, paused);
      return;
    }
    lastLikesRunning = key;
    lastLikesLang = lang;
    likesCard.replaceChildren();
    const r = radar();

    const title = document.createElement('div');
    title.className = 'info-title';
    title.textContent = c('likesTitle');
    const sub = document.createElement('p');
    sub.className = 'info-sub';
    sub.textContent = c('likesSub');
    likesCard.append(title, sub, buildTargetBox());

    const limitChooser = numberChooser({
      presets: [50, 100, 200, 500],
      value: r?.commentLikeLimit ?? 100,
      min: 1,
      allLabel: c('likesAll'),
      customPlaceholder: c('storiesCustomPh'),
      format: (n) => formatNum(n, lang),
      onChange: (n) => saveRadar({ commentLikeLimit: n }),
    });
    limitChooser.root.prepend(fieldLabel('likesLimitLbl'));
    likesCard.appendChild(limitChooser.root);

    const delayChooser = document.createElement('div');
    delayChooser.className = 'radar-sub-block';
    delayChooser.appendChild(fieldLabel('likesDelayLbl'));
    const chips = document.createElement('div');
    chips.className = 'radar-chip-row';
    const current = r?.commentLikeDelaySeconds ?? 3;
    const input = document.createElement('input');
    input.type = 'number';
    input.className = 'input-ctrl ltr stories-delay-input';
    input.dir = 'ltr';
    input.min = '0.5';
    input.max = '120';
    input.step = '0.5';
    input.value = String(current);
    const saveLikeDelay = (v: number) => {
      const clamped = Math.max(0.5, Math.min(120, Math.round(v * 10) / 10));
      input.value = String(clamped);
      chips.querySelectorAll<HTMLButtonElement>('.topic-chip').forEach((b) => {
        b.classList.toggle('selected', Number(b.dataset.sec) === clamped);
      });
      saveRadar({ commentLikeDelaySeconds: clamped });
    };
    input.addEventListener('change', () => {
      const n = Number(input.value);
      saveLikeDelay(Number.isFinite(n) ? n : 3);
    });
    for (const sec of [1, 2, 3, 5, 10]) {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.dataset.sec = String(sec);
      pill.className = `topic-chip${current === sec ? ' selected' : ''}`;
      pill.textContent = `${formatNum(sec, lang)}${c('unitSecShort')}`;
      pill.addEventListener('click', () => saveLikeDelay(sec));
      chips.appendChild(pill);
    }
    const row = document.createElement('div');
    row.className = 'stories-delay-row';
    const unit = document.createElement('span');
    unit.className = 'row-sub';
    unit.textContent = c('storiesDelayUnit');
    row.append(input, unit);
    delayChooser.append(row, chips, hint('likesSafetyHint'));
    likesCard.appendChild(delayChooser);

    const ctrlRow = document.createElement('div');
    ctrlRow.className = 'btn-row';
    ctrlRow.dataset.role = 'like-controls';
    likesCard.appendChild(ctrlRow);
    updateLikeButtons(running, paused, true);
    syncTargetDisplay();
  };

  let lastLikeBtnState = '';
  const updateLikeButtons = (running: boolean, paused: boolean, force = false) => {
    const row = likesCard.querySelector<HTMLElement>('[data-role="like-controls"]');
    if (!row) return;
    const key = `${running}|${paused}|${getLang()}|${likeStatus.queue?.length ?? 0}`;
    if (!force && key === lastLikeBtnState) return;
    lastLikeBtnState = key;
    row.replaceChildren();
    const startBtn = uiButton({
      label: running ? c('storiesAddQueue') : c('likesStart'),
      iconSvg: Icons.heart,
      variant: running ? 'secondary' : 'primary',
      size: running ? 'sm' : 'md',
      onClick: () => void startLikesRun(),
    });
    startBtn.dataset.needsTarget = '1';
    startBtn.disabled = !resolvedTarget;
    row.appendChild(startBtn);
    if (running) {
      row.append(
        uiButton({
          label: paused ? c('storiesResume') : c('storiesPause'),
          variant: 'primary',
          size: 'sm',
          onClick: () => void bridge.call(paused ? 'likes.resume' : 'likes.pause').catch(() => {}),
        }),
        uiButton({
          label: c('storiesStop'),
          variant: 'danger',
          size: 'sm',
          onClick: () => void bridge.call('likes.stop').catch(() => {}),
        })
      );
      if ((likeStatus.queue?.length ?? 0) > 0) {
        row.appendChild(
          uiButton({
            label: c('storiesStopAll'),
            variant: 'ghost',
            size: 'sm',
            onClick: () => void bridge.call('likes.stopAll').catch(() => {}),
          })
        );
      }
    }
  };

  const renderLikesProgress = () => {
    likesProgressHost.replaceChildren();
    const lang = getLang();
    if (likesLocalError) {
      likesProgressHost.hidden = false;
      likesProgressHost.appendChild(uiBanner({ text: localizeError(likesLocalError, lang), tone: 'error' }));
      return;
    }
    if (likeStatus.phase === 'idle') {
      likesProgressHost.hidden = true;
      return;
    }
    likesProgressHost.hidden = false;
    const card = document.createElement('div');
    card.className = 'info-card';
    if (likeStatus.targetLabel) {
      const tLbl = document.createElement('div');
      tLbl.className = 'field-label';
      tLbl.dir = 'auto';
      tLbl.textContent = likeStatus.targetLabel;
      card.appendChild(tLbl);
    }
    if (likeStatus.errorNote) {
      card.appendChild(uiBanner({ text: formatLikeNote(likeStatus.errorNote, lang), tone: 'error' }));
    } else if (likeStatus.note) {
      card.appendChild(
        uiBanner({
          text: formatLikeNote(likeStatus.note, lang),
          tone: likeStatus.phase === 'paused' ? 'warning' : 'info',
        })
      );
    }
    if (likeStatus.queuedNote && isLikeRunning(likeStatus.phase)) {
      card.appendChild(uiBanner({ text: formatLikeNote(likeStatus.queuedNote, lang), tone: 'info' }));
    }
    if (likeStatus.currentUser) {
      const cur = document.createElement('b');
      cur.className = 'row-title';
      cur.textContent = `@${likeStatus.currentUser}`;
      card.appendChild(cur);
    }
    if (likeStatus.eligible > 0) {
      card.appendChild(uiProgressBar(Math.min(1, (likeStatus.liked + likeStatus.failed) / likeStatus.eligible)).root);
    }
    const chips = document.createElement('div');
    chips.className = 'radar-chip-row';
    chips.append(
      uiBadge(
        `${formatNum(likeStatus.liked, lang)}/${formatNum(likeStatus.eligible, lang)} ${c('likesLiked')}`,
        'accent'
      ),
      uiBadge(`${formatNum(likeStatus.commentsFetched, lang)} ${c('likesFetched')}`, 'neutral')
    );
    if (likeStatus.alreadyLiked > 0) {
      chips.appendChild(uiBadge(`${formatNum(likeStatus.alreadyLiked, lang)} ${c('likesAlready')}`, 'neutral'));
    }
    if (likeStatus.failed > 0) {
      chips.appendChild(uiBadge(`${formatNum(likeStatus.failed, lang)} ${c('storiesFailed')}`, 'warning'));
    }
    card.appendChild(chips);
    likesProgressHost.appendChild(card);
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
      const countBadge = uiBadge(`${formatNum(entry.slidesViewed, lang)} ${word}`, 'neutral');
      const badges = document.createElement('div');
      badges.className = 'radar-chip-row';
      badges.appendChild(countBadge);
      if (entry.liked) badges.appendChild(uiBadge(`♥ ${formatNum(entry.liked, lang)}`, 'success'));
      if (entry.verify === 'confirmed') badges.appendChild(uiBadge(c('logVerifyConfirmed'), 'success'));
      else if (entry.verify === 'unconfirmed') badges.appendChild(uiBadge(c('logVerifyUnconfirmed'), 'warning'));
      else if (entry.verify === 'unknown') badges.appendChild(uiBadge(c('logVerifyUnknown'), 'neutral'));

      row.append(left, badges);
      list.appendChild(row);
    }
    logHost.appendChild(list);
  };

  const renderTargets = () => {
    // Target boxes are rebuilt with their cards; drop references to detached ones
    for (let i = targetLineEls.length - 1; i >= 0; i--) {
      if (!targetLineEls[i].isConnected) targetLineEls.splice(i, 1);
    }
  };

  bridge.onEvent('stories.status', (next) => {
    status = next;
    localError = null;
    renderControlCard(false);
    renderTargets();
    renderProgress();
    renderQueue(queueHost, status.queue, status.queueHeld, 'stories');
  });

  bridge.onEvent('likes.status', (next) => {
    likeStatus = next;
    likesLocalError = null;
    renderLikesCard(false);
    renderTargets();
    renderLikesProgress();
    renderQueue(likesQueueHost, likeStatus.queue, likeStatus.queueHeld, 'likes');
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

  const renderAll = () => {
    targetLineEls.length = 0;
    renderStats();
    renderControlCard(true);
    renderProgress();
    renderQueue(queueHost, status.queue, status.queueHeld, 'stories');
    renderAccountsCard();
    renderLikesCard(true);
    renderLikesProgress();
    renderQueue(likesQueueHost, likeStatus.queue, likeStatus.queueHeld, 'likes');
    renderLog();
  };

  renderAll();

  return {
    applyLocale() {
      renderAll();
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
