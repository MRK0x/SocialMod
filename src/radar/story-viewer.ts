import { Diagnostics } from '../core/diagnostics';
import { IgUserStoryReel, IgWeb } from '../core/ig/web';
import { SettingsManager } from '../core/settings';
import { localizeError } from '../core/error-i18n';
import type { Language } from '../types';

export interface ViewedStoryLogEntry {
  userId: string;
  username: string;
  picUrl?: string;
  slidesViewed: number;
  postShortcode?: string;
  postUrl?: string;
  via: 'graphql' | 'rest';
  at: number;
}

export interface StoryViewerTarget {
  idOrCode: string;
  shortcode?: string;
  postUrl?: string;
  ownerUsername?: string;
  /** Optional override for delay in seconds between each story view */
  delaySeconds?: number;
}

export interface StoryViewerStatus {
  phase: 'idle' | 'fetching_comments' | 'checking_stories' | 'viewing' | 'paused' | 'done' | 'stopped' | 'error';
  targetLabel: string;
  commentsFetched: number;
  commentersFound: number;
  commentersChecked: number;
  /** Commenters whose story check failed (unknown, NOT "no story") */
  commentersFailed: number;
  activeAccounts: number;
  totalSlides: number;
  accountsDone: number;
  slidesViewed: number;
  delaySeconds: number;
  currentUser?: {
    id: string;
    username: string;
    picUrl?: string;
    slideIndex: number;
    slideTotal: number;
  };
  ghostBypassed: boolean;
  /** Progress/result note, rendered in the CURRENT UI language by `formatStoryNote` */
  note?: StoryNote;
  /** Failure note (phase 'error'), also rendered at display time */
  errorNote?: StoryNote;
}

/**
 * Status text is stored as a code + numbers, never as a finished sentence, so switching
 * the UI language re-renders it correctly (a stored Arabic sentence would leak into the
 * English UI and vice versa).
 */
export type StoryNote =
  | { code: 'signIn' }
  | { code: 'fetchingComments' }
  | { code: 'fetchingCommentsProgress'; fetched: number; page: number }
  | { code: 'foundCommenters'; count: number }
  | { code: 'noCommenters' }
  | { code: 'checking'; done: number; total: number; found: number; failed: number }
  | { code: 'checkFailed'; reason: string }
  | { code: 'allSeen'; checked: number; seenAccounts: number }
  | { code: 'noneActive'; checked: number; total: number; failed: number }
  | { code: 'viewing'; slides: number; accounts: number }
  | { code: 'completed'; slides: number; accounts: number }
  | { code: 'raw'; text: string };

export function formatStoryNote(note: StoryNote | undefined, lang: Language): string {
  if (!note) return '';
  const ar = lang === 'ar';
  switch (note.code) {
    case 'signIn':
      return ar ? 'سجّل الدخول إلى إنستقرام أولاً.' : 'Please sign in to Instagram first.';
    case 'fetchingComments':
      return ar ? 'جاري سحب كل المعلّقين على المنشور…' : 'Fetching all post commenters…';
    case 'fetchingCommentsProgress':
      return ar
        ? `جاري سحب كل المعلّقين… (${note.fetched} تعليق · دفعة ${note.page})`
        : `Fetching all commenters… (${note.fetched} comments · batch ${note.page})`;
    case 'foundCommenters':
      return ar
        ? `تم العثور على ${note.count} معلّق — جاري فحص الستوريات النشطة…`
        : `Found ${note.count} commenters — checking active stories…`;
    case 'noCommenters':
      return ar ? 'لم يتم العثور على معلّقين في هذا المنشور.' : 'No commenters found on this post.';
    case 'checking':
      return ar
        ? `فحص الستوريات: ${note.done} / ${note.total} معلّق · ${note.found} لديهم ستوري${note.failed ? ` · فشل ${note.failed}` : ''}`
        : `Checking stories: ${note.done} / ${note.total} commenters · ${note.found} with stories${note.failed ? ` · ${note.failed} failed` : ''}`;
    case 'checkFailed': {
      const reason = localizeError(note.reason, lang) || (ar ? 'خطأ غير معروف' : 'unknown error');
      return ar
        ? `تعذّر فحص الستوريات (${reason}). حدّث صفحة إنستقرام وحاول مرة ثانية.`
        : `Could not check stories (${reason}). Reload Instagram and try again.`;
    }
    case 'allSeen':
      return ar
        ? `تم فحص ${note.checked} معلّق · ${note.seenAccounts} لديهم ستوري لكنها مشاهدة مسبقاً (اضغط مسح السجل لإعادة المشاهدة).`
        : `Checked ${note.checked} commenters · ${note.seenAccounts} have stories you already viewed (press Clear to view again).`;
    case 'noneActive':
      return ar
        ? `تم فحص ${note.checked} من ${note.total} معلّق — لا أحد منهم لديه ستوري ظاهر لك حالياً${note.failed ? ` (فشل فحص ${note.failed})` : ''}.`
        : `Checked ${note.checked} of ${note.total} commenters — none has a story visible to you right now${note.failed ? ` (${note.failed} failed)` : ''}.`;
    case 'viewing':
      return ar
        ? `جاري مشاهدة ${note.slides} ستوري لـ ${note.accounts} معلّق…`
        : `Viewing ${note.slides} stories across ${note.accounts} commenters…`;
    case 'completed':
      return ar
        ? `اكتملت المشاهدة: ${note.slides} ستوري لـ ${note.accounts} معلّق ✓`
        : `Completed: viewed ${note.slides} stories across ${note.accounts} commenters ✓`;
    case 'raw':
      return localizeError(note.text, lang);
  }
}

interface StoredStoryLedger {
  version: number;
  /** storyPk -> timestamp ms (pruned after 36h so already-viewed slides aren't duplicated) */
  viewedSlides: Record<string, number>;
  log: ViewedStoryLogEntry[];
}

const STORAGE_KEY = 'socialmodStoryViewerLedger';
const SLIDE_TTL_MS = 36 * 60 * 60 * 1000;
const MAX_LOG = 200;

export class CommenterStoryViewer {
  private static ledger: StoredStoryLedger = {
    version: 1,
    viewedSlides: {},
    log: [],
  };
  private static loaded = false;
  private static initPromise: Promise<void> | null = null;
  private static status: StoryViewerStatus = {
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
  private static listeners: Array<(s: StoryViewerStatus) => void> = [];
  private static logListeners: Array<() => void> = [];

  private static runToken = 0;
  private static cancelled = false;
  private static paused = false;
  private static resumeResolver: (() => void) | null = null;
  private static sleepAbort: (() => void) | null = null;
  private static bypassActive = false;

  public static async init(): Promise<void> {
    if (this.loaded) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        const stored = await chrome.storage.local.get(STORAGE_KEY);
        const raw = stored?.[STORAGE_KEY] as Partial<StoredStoryLedger> | undefined;
        if (raw && typeof raw === 'object') {
          this.ledger = {
            version: 1,
            viewedSlides: raw.viewedSlides && typeof raw.viewedSlides === 'object' ? { ...raw.viewedSlides } : {},
            log: Array.isArray(raw.log) ? raw.log.slice(0, MAX_LOG) : [],
          };
          this.pruneLedger();
        }
      } catch {
        // Keep defaults
      }

      const d = SettingsManager.get().radar?.storyDelaySeconds;
      if (typeof d === 'number' && Number.isFinite(d)) {
        this.status.delaySeconds = Math.max(0, Math.min(60, d));
      }

      // Always restore Ghost Story bypass if the tab closes mid-run
      window.addEventListener('beforeunload', () => {
        if (this.bypassActive) {
          void this.setGhostBypass(false);
        }
      });

      this.loaded = true;
      this.emitLog();
    })();

    return this.initPromise;
  }

  public static getStatus(): StoryViewerStatus {
    return this.status;
  }

  public static getLog(): ViewedStoryLogEntry[] {
    return this.ledger.log;
  }

  public static isRunning(): boolean {
    return (
      this.status.phase === 'fetching_comments' ||
      this.status.phase === 'checking_stories' ||
      this.status.phase === 'viewing' ||
      this.status.phase === 'paused'
    );
  }

  public static onStatus(cb: (s: StoryViewerStatus) => void): () => void {
    this.listeners.push(cb);
    cb(this.status);
    return () => {
      this.listeners = this.listeners.filter((fn) => fn !== cb);
    };
  }

  public static onLogChange(cb: () => void): () => void {
    this.logListeners.push(cb);
    return () => {
      this.logListeners = this.logListeners.filter((fn) => fn !== cb);
    };
  }

  private static updateStatus(patch: Partial<StoryViewerStatus>): void {
    this.status = { ...this.status, ...patch };
    for (const cb of this.listeners) {
      try {
        cb(this.status);
      } catch {
        // Ignored
      }
    }
  }

  private static emitLog(): void {
    for (const cb of this.logListeners) {
      try {
        cb();
      } catch {
        // Ignored
      }
    }
  }

  private static pruneLedger(): void {
    const now = Date.now();
    for (const [pk, at] of Object.entries(this.ledger.viewedSlides)) {
      if (now - at > SLIDE_TTL_MS) delete this.ledger.viewedSlides[pk];
    }
  }

  private static async persist(): Promise<void> {
    this.pruneLedger();
    try {
      await chrome.storage.local.set({ [STORAGE_KEY]: this.ledger });
    } catch {
      // Ignored
    }
    this.emitLog();
  }

  public static async clearLog(): Promise<void> {
    await this.init();
    this.ledger.log = [];
    this.ledger.viewedSlides = {};
    await this.persist();
  }

  /** Live delay getter so changing seconds in the UI takes effect immediately mid-run. */
  private static currentDelayMs(): number {
    const raw = SettingsManager.get().radar?.storyDelaySeconds;
    const sec = typeof raw === 'number' && Number.isFinite(raw) ? Math.max(0, Math.min(60, raw)) : this.status.delaySeconds;
    return Math.round(sec * 1000);
  }

  // ───────────────────────── controls ─────────────────────────

  public static pause(): void {
    if (!this.isRunning() || this.paused) return;
    this.paused = true;
    this.updateStatus({ phase: 'paused' });
  }

  public static resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.updateStatus({ phase: 'viewing' });
    this.resumeResolver?.();
    this.resumeResolver = null;
  }

  public static stop(): void {
    if (!this.isRunning()) return;
    this.cancelled = true;
    this.paused = false;
    this.resumeResolver?.();
    this.resumeResolver = null;
    this.sleepAbort?.();
    this.sleepAbort = null;
    this.updateStatus({ phase: 'stopped', currentUser: undefined });
  }

  private static async waitIfPaused(token: number): Promise<boolean> {
    while (this.paused && !this.cancelled && token === this.runToken) {
      await new Promise<void>((resolve) => {
        this.resumeResolver = resolve;
      });
    }
    return !this.cancelled && token === this.runToken;
  }

  private static async waitDelay(ms: number, token: number): Promise<boolean> {
    if (ms <= 0) {
      return !this.cancelled && token === this.runToken && (await this.waitIfPaused(token));
    }
    await new Promise<void>((resolve) => {
      const id = setTimeout(() => {
        this.sleepAbort = null;
        resolve();
      }, ms);
      this.sleepAbort = () => {
        clearTimeout(id);
        this.sleepAbort = null;
        resolve();
      };
    });
    if (this.cancelled || token !== this.runToken) return false;
    return this.waitIfPaused(token);
  }

  private static async setGhostBypass(active: boolean): Promise<void> {
    if (this.bypassActive === active) return;
    this.bypassActive = active;
    try {
      await chrome.runtime.sendMessage({ action: 'STORY_SEEN_BYPASS', active });
    } catch {
      // Ignored
    }
    this.updateStatus({ ghostBypassed: active });
  }

  // ───────────────────────── main unlimited runner ─────────────────────────

  /**
   * Manually triggered directly on any post the user stops on (no AI scan required).
   * Pulls ALL commenters, finds ALL active unseen stories, and views every slide
   * using the user's exact configured delay in seconds — no artificial limits.
   */
  public static async startForPost(target: StoryViewerTarget): Promise<void> {
    await this.init();
    if (this.isRunning()) {
      this.stop();
    }

    const myId = IgWeb.myId();
    if (!myId) {
      this.updateStatus({
        phase: 'error',
        errorNote: { code: 'signIn' },
      });
      return;
    }

    const token = ++this.runToken;
    this.cancelled = false;
    this.paused = false;

    const configuredDelay =
      target.delaySeconds !== undefined
        ? Math.max(0, Math.min(60, target.delaySeconds))
        : Math.max(0, Math.min(60, SettingsManager.get().radar?.storyDelaySeconds ?? 2));

    const label = target.ownerUsername
      ? `@${target.ownerUsername}${target.shortcode ? ` · ${target.shortcode}` : ''}`
      : target.shortcode || target.idOrCode;

    this.updateStatus({
      phase: 'fetching_comments',
      targetLabel: label,
      commentsFetched: 0,
      commentersFound: 0,
      commentersChecked: 0,
      commentersFailed: 0,
      activeAccounts: 0,
      totalSlides: 0,
      accountsDone: 0,
      slidesViewed: 0,
      delaySeconds: configuredDelay,
      currentUser: undefined,
      ghostBypassed: false,
      note: { code: 'fetchingComments' },
      errorNote: undefined,
    });

    const isStopped = () => this.cancelled || token !== this.runToken;

    try {
      // 1. Pull ALL comments + threaded replies (no artificial cap)
      const comments = await IgWeb.getComments(target.idOrCode, {
        maxPages: 0,
        maxComments: 0,
        pageDelayMs: 160,
        includeReplies: true,
        shouldCancel: isStopped,
        onPage: (fetched, page) => {
          this.updateStatus({
            commentsFetched: fetched,
            note: { code: 'fetchingCommentsProgress', fetched, page },
          });
        },
      });

      if (isStopped()) return;

      // Deduplicate ALL unique commenters (skip self), putting users with active-story hints first
      const userMap = new Map<string, { id: string; username: string; hasHint: boolean }>();
      for (const c of comments) {
        const uid = c.user?.id;
        if (!uid || uid === myId || !/^\d+$/.test(uid)) continue;
        if (userMap.has(uid)) continue;
        userMap.set(uid, {
          id: uid,
          username: c.user.username,
          hasHint: Boolean(c.user.latestReelMedia && c.user.latestReelMedia > 0),
        });
      }

      const uniqueUsers = Array.from(userMap.values()).sort((a, b) => Number(b.hasHint) - Number(a.hasHint));

      this.updateStatus({
        phase: 'checking_stories',
        commentersFound: uniqueUsers.length,
        commentersChecked: 0,
        commentersFailed: 0,
        note: { code: 'foundCommenters', count: uniqueUsers.length },
      });

      if (!uniqueUsers.length) {
        this.updateStatus({
          phase: 'done',
          note: { code: 'noCommenters' },
        });
        return;
      }

      // 2. Who has an active story: GraphQL Standalone query, 10 commenters per request.
      //    Every commenter ends up checked (story / no story) or failed — never silently "no story".
      const discovery = await IgWeb.discoverStories(
        uniqueUsers.map((u) => ({ id: u.id, username: u.username })),
        {
          shouldCancel: isStopped,
          onProgress: ({ checked, failed, total, found }) => {
            this.updateStatus({
              commentersChecked: checked,
              commentersFailed: failed,
              activeAccounts: found,
              note: { code: 'checking', done: checked + failed, total, found, failed },
            });
          },
        }
      );
      const reels = discovery.reels;

      if (!isStopped() && discovery.checked === 0 && discovery.failed > 0) {
        this.updateStatus({
          phase: 'error',
          errorNote: { code: 'checkFailed', reason: discovery.error || '' },
        });
        return;
      }

      if (isStopped()) return;

      // Queue ALL unseen active slides per commenter (chronological order)
      const queue: Array<{ reel: IgUserStoryReel; slides: IgUserStoryReel['slides'] }> = [];
      let totalSlides = 0;
      let alreadySeenAccounts = 0;
      for (const reel of reels) {
        if (reel.ownerId === myId) continue;
        const unseen = [...reel.slides]
          .filter((s) => !s.isSeen && !this.ledger.viewedSlides[s.pk])
          .sort((a, b) => a.takenAt - b.takenAt);
        if (!unseen.length) {
          alreadySeenAccounts++;
          continue;
        }
        queue.push({ reel, slides: unseen });
        totalSlides += unseen.length;
      }

      this.updateStatus({
        activeAccounts: queue.length,
        totalSlides,
      });

      if (!queue.length) {
        this.updateStatus({
          phase: 'done',
          note:
            alreadySeenAccounts > 0
              ? { code: 'allSeen', checked: discovery.checked, seenAccounts: alreadySeenAccounts }
              : { code: 'noneActive', checked: discovery.checked, total: uniqueUsers.length, failed: discovery.failed },
        });
        return;
      }

      // Coordinate with Ghost Story if enabled
      await IgWeb.loadStorySeenMeta();
      const needsBypass = Boolean(SettingsManager.get().ghostModeStory) && !IgWeb.hasCapturedStorySeenMeta();
      if (needsBypass) {
        await this.setGhostBypass(true);
      }

      this.updateStatus({
        phase: 'viewing',
        note: { code: 'viewing', slides: totalSlides, accounts: queue.length },
      });

      let accountsDone = 0;
      let slidesViewed = 0;

      // 3. View EVERY active story slide for EVERY commenter using the user's exact delay
      for (let accIdx = 0; accIdx < queue.length; accIdx++) {
        if (!(await this.waitIfPaused(token))) break;
        const { reel, slides } = queue[accIdx];
        let viewedForUser = 0;
        let lastVia: 'graphql' | 'rest' = 'rest';

        for (let sIdx = 0; sIdx < slides.length; sIdx++) {
          if (!(await this.waitIfPaused(token))) break;

          const slide = slides[sIdx];
          this.updateStatus({
            delaySeconds: this.currentDelayMs() / 1000,
            currentUser: {
              id: reel.ownerId,
              username: reel.username || reel.ownerId,
              picUrl: reel.picUrl,
              slideIndex: sIdx + 1,
              slideTotal: slides.length,
            },
          });

          try {
            const res = await IgWeb.markStorySeen(reel.ownerId, slide.pk, slide.takenAt, reel.reelId);
            lastVia = res.via;
            const now = Date.now();
            this.ledger.viewedSlides[slide.pk] = now;
            viewedForUser++;
            slidesViewed++;
            Diagnostics.bump('storiesViewed');
            this.updateStatus({ slidesViewed });
            await this.persist();
          } catch (err: any) {
            // Log error on single slide and continue unless Instagram actively rejects session
            Diagnostics.error('StoryViewerSlide', err);
          }

          const hasMoreSlides = sIdx + 1 < slides.length || accIdx + 1 < queue.length;
          if (hasMoreSlides && !isStopped()) {
            const waitMs = this.currentDelayMs();
            if (!(await this.waitDelay(waitMs, token))) break;
          }
        }

        if (viewedForUser > 0) {
          accountsDone++;
          this.ledger.log = [
            {
              userId: reel.ownerId,
              username: reel.username || reel.ownerId,
              picUrl: reel.picUrl,
              slidesViewed: viewedForUser,
              postShortcode: target.shortcode,
              postUrl: target.postUrl,
              via: lastVia,
              at: Date.now(),
            },
            ...this.ledger.log,
          ].slice(0, MAX_LOG);
          this.updateStatus({ accountsDone });
          await this.persist();
        }
      }

      if (!isStopped()) {
        this.updateStatus({
          phase: 'done',
          currentUser: undefined,
          note: { code: 'completed', slides: slidesViewed, accounts: accountsDone },
        });
      }
    } catch (err: any) {
      if (!isStopped()) {
        this.updateStatus({
          phase: 'error',
          currentUser: undefined,
          errorNote: { code: 'raw', text: err?.message || String(err) },
        });
      }
    } finally {
      if (this.bypassActive) {
        await this.setGhostBypass(false);
      }
    }
  }
}
