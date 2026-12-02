import { Diagnostics } from '../core/diagnostics';
import { IgRateLimitError, IgUserStoryReel, IgWeb } from '../core/ig/web';
import { SettingsManager } from '../core/settings';
import { JobOutcome, QueuedJob, SerialJobQueue } from './job-queue';
import {
  formatStoryNote,
  STORY_AUDIENCE_MAX,
  StoryAudienceSource,
  StoryNote,
  StorySeenMethod,
  StoryViewerStatus,
  StoryViewerTarget,
  ViewedStoryLogEntry,
} from './story-note';

export { formatStoryNote };
export type {
  StoryNote,
  StoryViewerStatus,
  StoryViewerTarget,
  ViewedStoryLogEntry,
};

interface StoredStoryLedger {
  version: number;
  /** storyPk -> timestamp ms (pruned after 36h so already-viewed slides aren't duplicated) */
  viewedSlides: Record<string, number>;
  log: ViewedStoryLogEntry[];
}

const STORAGE_KEY = 'socialmodStoryViewerLedger';
const SLIDE_TTL_MS = 36 * 60 * 60 * 1000;
const MAX_LOG = 200;
const QUEUE_KEY = 'socialmodStoryQueue';
/** Parallel story views in Turbo */
const TURBO_WORKERS = 4;
/** Pause after Instagram slows Turbo down, before continuing at normal speed */
const DOWNSHIFT_PAUSE_MS = 30_000;

interface AudienceUser {
  id: string;
  username: string;
  hasHint: boolean;
}

interface AccountRun {
  reel: IgUserStoryReel;
  slides: IgUserStoryReel['slides'];
  done: number;
  viewed: number;
  lastVia: SeenMethod;
  /** Slides Instagram accepted, kept for the post-run verification */
  viewedSlides: IgUserStoryReel['slides'];
  logEntry?: ViewedStoryLogEntry;
  liked: number;
  /** Set before the like request so parallel Turbo workers never like twice in 'one' mode */
  likeClaimed?: boolean;
}

/** Wait before reading Instagram's seen record back, so the write has landed */
const VERIFY_SETTLE_MS = 2500;
const METHOD_KEY = 'socialmodStorySeenMethod';
/** Accounts tried when a test story vanishes before it can be checked */
const CALIBRATION_ACCOUNTS = 3;
/** Late re-read when Instagram took a view but its seen record had not moved yet */
const LATE_RECHECK_MS = 20_000;
/** Story likes: minimum gap plus random jitter, independent of Normal/Turbo */
const LIKE_MIN_GAP_MS = 4000;
const LIKE_JITTER_MS = 3000;

type SeenMethod = StorySeenMethod;

interface CalibrationResult {
  outcome: 'confirmed' | 'failed' | 'unverifiable' | 'stopped';
  method?: SeenMethod;
  /** Slides spent on the test: counted as processed for their account */
  used: Array<{ acc: AccountRun; slideIdx: number; accepted: boolean; via?: SeenMethod }>;
  report: Record<string, unknown>;
  rateLimitReason?: string;
}

interface SlideTask {
  acc: AccountRun;
  slideIdx: number;
}

function isRateLimit(err: unknown): boolean {
  return err instanceof IgRateLimitError || Boolean((err as { rateLimited?: boolean } | null)?.rateLimited);
}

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
    queue: [],
    queueHeld: false,
  };
  private static listeners: Array<(s: StoryViewerStatus) => void> = [];
  private static logListeners: Array<() => void> = [];

  private static runToken = 0;
  private static cancelled = false;
  private static paused = false;
  private static resumeResolvers: Array<() => void> = [];
  private static sleepAborts = new Set<() => void>();
  private static bypassActive = false;
  private static persistTimer: ReturnType<typeof setTimeout> | null = null;
  /** Last seen method Instagram confirmed; tried first in the next calibration */
  private static preferredMethod: SeenMethod = 'graphql';
  /** Settle time before the end-of-run verification (raised when Instagram is seen to lag) */
  private static verifySettleMs = VERIFY_SETTLE_MS;

  private static readonly queue = new SerialJobQueue<StoryViewerTarget>(
    QUEUE_KEY,
    (job) => CommenterStoryViewer.runJob(job),
    () => CommenterStoryViewer.syncQueueStatus()
  );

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

      try {
        const m = (await chrome.storage.local.get(METHOD_KEY))?.[METHOD_KEY];
        if (IgWeb.SEEN_METHODS.includes(m)) this.preferredMethod = m;
      } catch {
        // Keep default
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
        this.flushPersist();
      });

      this.loaded = true;
      this.emitLog();

      // A reload mid-run must not lose work: resume this tab's saved queue
      if (this.queue.restore() && IgWeb.myId()) {
        setTimeout(() => {
          if (!this.queue.snapshot().held) this.queue.resume();
        }, 3000);
      }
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
      this.status.phase === 'verifying' ||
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

  private static syncQueueStatus(): void {
    const snap = this.queue.snapshot();
    this.updateStatus({ queue: snap.items, queueHeld: snap.held });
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
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.pruneLedger();
    try {
      await chrome.storage.local.set({ [STORAGE_KEY]: this.ledger });
    } catch {
      // Ignored
    }
    this.emitLog();
  }

  /** Batches ledger writes (Turbo marks several slides per second). */
  private static schedulePersist(): void {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      void this.persist();
    }, 800);
  }

  private static flushPersist(): void {
    if (this.persistTimer) void this.persist();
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

  /** Live speed: switching Normal/Turbo in the panel applies to the running job. */
  private static turboWanted(): boolean {
    return SettingsManager.get().radar?.storySpeed === 'turbo';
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
    this.wakeAll();
  }

  /** Stops the current job; the next queued job (if any) starts by itself. */
  public static stop(): void {
    if (!this.isRunning()) return;
    this.cancelled = true;
    this.paused = false;
    this.wakeAll();
    this.updateStatus({ phase: 'stopped', currentUser: undefined });
  }

  /** Stops the current job and drops everything waiting in the queue. */
  public static stopAll(): void {
    this.queue.clear();
    this.stop();
  }

  public static queueRemove(id: string): void {
    this.queue.remove(id);
  }

  public static queueClear(): void {
    this.queue.clear();
  }

  public static queueResume(): void {
    this.queue.resume();
  }

  private static wakeAll(): void {
    const resolvers = this.resumeResolvers;
    this.resumeResolvers = [];
    for (const r of resolvers) r();
    for (const abort of Array.from(this.sleepAborts)) abort();
  }

  private static async waitIfPaused(token: number): Promise<boolean> {
    while (this.paused && !this.cancelled && token === this.runToken) {
      await new Promise<void>((resolve) => {
        this.resumeResolvers.push(resolve);
      });
    }
    return !this.cancelled && token === this.runToken;
  }

  private static async waitDelay(ms: number, token: number): Promise<boolean> {
    if (ms <= 0) {
      return !this.cancelled && token === this.runToken && (await this.waitIfPaused(token));
    }
    await new Promise<void>((resolve) => {
      let abort: () => void = () => {};
      const id = setTimeout(() => {
        this.sleepAborts.delete(abort);
        resolve();
      }, ms);
      abort = () => {
        clearTimeout(id);
        this.sleepAborts.delete(abort);
        resolve();
      };
      this.sleepAborts.add(abort);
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

  // ───────────────────────── queue entry points ─────────────────────────

  /**
   * Queues a story job for a post. If nothing runs it starts now; otherwise it waits
   * for the running job (and any earlier ones) to finish. Options not given on the
   * target are frozen from the current settings so a queued job keeps what you chose.
   */
  public static async enqueue(target: StoryViewerTarget): Promise<{ position: number; duplicate: boolean }> {
    await this.init();
    const r = SettingsManager.get().radar;
    const frozen: StoryViewerTarget = {
      ...target,
      source: target.source ?? r?.storySource ?? 'commenters',
      audienceLimit: Math.max(1, Math.min(STORY_AUDIENCE_MAX, Math.round(target.audienceLimit ?? r?.storyAudienceLimit ?? 1000))),
      slidesPerAccount: Math.max(0, Math.round(target.slidesPerAccount ?? r?.storySlidesPerAccount ?? 0)),
      slideOrder: target.slideOrder ?? r?.storySlideOrder ?? 'oldest',
      likeMode: target.likeMode ?? r?.storyLikeMode ?? 'one',
    };
    const key = target.usernames?.length
      ? `users:${target.usernames.join(',').toLowerCase()}|${target.lab ? 'lab' : 'watch'}`
      : `${String(target.shortcode || target.idOrCode)}|${frozen.source}`;
    const label = this.labelFor(frozen);
    const res = this.queue.enqueue(key, label, frozen);
    if (res.position > 0 && !res.duplicate && this.isRunning()) {
      // Show the confirmation without disturbing the running job's own note
      this.updateStatus({ queuedNote: { code: 'queued', position: res.position } });
    }
    return res;
  }

  /** Back-compat name used by in-page entry points: never cancels a running job. */
  public static async startForPost(target: StoryViewerTarget): Promise<void> {
    await this.enqueue(target);
  }

  private static labelFor(target: StoryViewerTarget): string {
    if (target.usernames?.length) return target.usernames.map((u) => `@${u}`).join(', ');
    return target.ownerUsername
      ? `@${target.ownerUsername}${target.shortcode ? ` · ${target.shortcode}` : ''}`
      : target.shortcode || target.idOrCode;
  }

  // ───────────────────────── audience ─────────────────────────

  private static async collectAudience(
    target: StoryViewerTarget,
    myId: string,
    turbo: boolean,
    isStopped: () => boolean
  ): Promise<{ users: AudienceUser[]; commenters: number; likers: number }> {
    const limit = Math.max(1, Math.min(STORY_AUDIENCE_MAX, target.audienceLimit ?? 1000));
    const source: StoryAudienceSource = target.source ?? 'commenters';

    // Specific accounts typed by the user (e.g. their own second account for a test)
    if (target.usernames?.length) {
      const users: AudienceUser[] = [];
      const names = target.usernames.slice(0, 50);
      for (let i = 0; i < names.length; i++) {
        if (isStopped()) break;
        this.updateStatus({ note: { code: 'resolvingUsers', done: i, total: names.length } });
        try {
          const u = await IgWeb.userByName(names[i]);
          if (u.id !== myId && !users.some((x) => x.id === u.id)) users.push({ id: u.id, username: u.username, hasHint: true });
        } catch (err) {
          if (isRateLimit(err)) throw err;
        }
        if (i + 1 < names.length) await new Promise((r) => setTimeout(r, 300));
      }
      return { users, commenters: 0, likers: 0 };
    }

    const commenters = new Map<string, AudienceUser>();
    if (source !== 'likers') {
      const comments = await IgWeb.getComments(target.idOrCode, {
        maxPages: 0,
        maxComments: 0,
        pageDelayMs: turbo ? 40 : 160,
        includeReplies: true,
        shouldCancel: isStopped,
        stopWhen: (items) => {
          const ids = new Set<string>();
          for (const c of items) {
            if (c.user?.id && c.user.id !== myId) ids.add(c.user.id);
          }
          return ids.size >= limit;
        },
        onPage: (fetched, page) => {
          this.updateStatus({
            commentsFetched: fetched,
            note: { code: 'fetchingCommentsProgress', fetched, page },
          });
        },
      });
      for (const c of comments) {
        const uid = c.user?.id;
        if (!uid || uid === myId || !/^\d+$/.test(uid) || commenters.has(uid)) continue;
        commenters.set(uid, {
          id: uid,
          username: c.user.username,
          hasHint: Boolean(c.user.latestReelMedia && c.user.latestReelMedia > 0),
        });
      }
    }

    const likers = new Map<string, AudienceUser>();
    if (source !== 'commenters' && !isStopped()) {
      this.updateStatus({ note: { code: 'fetchingLikers', fetched: 0 } });
      try {
        const list = await IgWeb.getLikers(target.idOrCode, {
          max: limit + 1,
          pageDelayMs: turbo ? 60 : 250,
          shouldCancel: isStopped,
          onPage: (fetched) => {
            this.updateStatus({ likersFetched: fetched, note: { code: 'fetchingLikers', fetched } });
          },
        });
        for (const u of list) {
          if (u.id === myId || likers.has(u.id)) continue;
          likers.set(u.id, {
            id: u.id,
            username: u.username,
            hasHint: Boolean(u.latestReelMedia && u.latestReelMedia > 0),
          });
        }
      } catch (err) {
        // With "both", commenters alone still make a useful run
        if (source === 'likers' || isRateLimit(err)) throw err;
        Diagnostics.error('StoryViewerLikers', err);
      }
    }

    // Merge: alternate commenters and likers so both are represented within the limit
    const merged: AudienceUser[] = [];
    const seen = new Set<string>();
    const a = Array.from(commenters.values());
    const b = Array.from(likers.values());
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      for (const u of [a[i], b[i]]) {
        if (u && !seen.has(u.id)) {
          seen.add(u.id);
          merged.push(u);
        }
      }
    }
    // Accounts that advertise an active story go first, then keep the limit
    const ordered = merged
      .map((u, i) => ({ u, i }))
      .sort((x, y) => Number(y.u.hasHint) - Number(x.u.hasHint) || x.i - y.i)
      .map((x) => x.u)
      .slice(0, limit);

    return {
      users: ordered,
      commenters: ordered.filter((u) => commenters.has(u.id)).length,
      likers: ordered.filter((u) => !commenters.has(u.id)).length,
    };
  }

  // ───────────────────────── job runner ─────────────────────────

  private static async runJob(job: QueuedJob<StoryViewerTarget>): Promise<JobOutcome> {
    const target = job.target;
    const myId = IgWeb.myId();
    if (!myId) {
      this.updateStatus({ phase: 'error', errorNote: { code: 'signIn' } });
      return 'hold';
    }

    const token = ++this.runToken;
    this.cancelled = false;
    this.paused = false;
    const isStopped = () => this.cancelled || token !== this.runToken;

    const configuredDelay =
      target.delaySeconds !== undefined
        ? Math.max(0, Math.min(60, target.delaySeconds))
        : Math.max(0, Math.min(60, SettingsManager.get().radar?.storyDelaySeconds ?? 2));
    const turboAtStart = this.turboWanted();

    this.updateStatus({
      phase: 'fetching_comments',
      targetLabel: job.label,
      commentsFetched: 0,
      likersFetched: 0,
      commentersFound: 0,
      commentersChecked: 0,
      commentersFailed: 0,
      activeAccounts: 0,
      totalSlides: 0,
      accountsDone: 0,
      slidesViewed: 0,
      verifyConfirmed: undefined,
      verifyUnconfirmed: undefined,
      verifyUnknown: undefined,
      storiesLiked: 0,
      likesPaused: false,
      seenMethod: undefined,
      calibration: undefined,
      diagnosticReport: undefined,
      delaySeconds: configuredDelay,
      source: target.source,
      speed: turboAtStart ? 'turbo' : 'normal',
      downshifted: false,
      currentUser: undefined,
      ghostBypassed: false,
      note: target.source === 'likers' ? { code: 'fetchingLikers', fetched: 0 } : { code: 'fetchingComments' },
      errorNote: undefined,
      queuedNote: undefined,
    });

    let outcome: JobOutcome = 'next';
    try {
      // 1. Audience: commenters and/or likers, up to the chosen limit
      const audience = await this.collectAudience(target, myId, turboAtStart, isStopped);
      if (isStopped()) return 'next';

      const uniqueUsers = audience.users;
      this.updateStatus({
        phase: 'checking_stories',
        commentersFound: uniqueUsers.length,
        note: {
          code: 'foundAudience',
          count: uniqueUsers.length,
          commenters: audience.commenters,
          likers: audience.likers,
        },
      });

      if (!uniqueUsers.length) {
        this.updateStatus({ phase: 'done', note: { code: 'noCommenters' } });
        return 'next';
      }

      // 2. Who has an active story (10 accounts per request). Failures are counted, never hidden.
      const discovery = await IgWeb.discoverStories(
        uniqueUsers.map((u) => ({ id: u.id, username: u.username })),
        {
          shouldCancel: isStopped,
          batchDelayMs: this.turboWanted() ? 60 : 350,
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

      if (!isStopped() && discovery.checked === 0 && discovery.failed > 0) {
        this.updateStatus({
          phase: 'error',
          errorNote: { code: 'checkFailed', reason: discovery.error || '' },
        });
        return 'next';
      }
      if (isStopped()) return 'next';

      // 3. Slides to watch per account: unseen only, ordered, trimmed to the per-account count
      const perAccount = Math.max(0, target.slidesPerAccount ?? 0);
      const newestFirst = target.slideOrder === 'newest';
      const accounts: AccountRun[] = [];
      let totalSlides = 0;
      let alreadySeenAccounts = 0;
      for (const reel of discovery.reels) {
        if (reel.ownerId === myId) continue;
        let unseen = reel.slides
          .filter((s) => target.lab || (!s.isSeen && !this.ledger.viewedSlides[s.pk]))
          .sort((x, y) => (newestFirst ? y.takenAt - x.takenAt : x.takenAt - y.takenAt));
        if (perAccount > 0) unseen = unseen.slice(0, perAccount);
        if (!unseen.length) {
          alreadySeenAccounts++;
          continue;
        }
        accounts.push({ reel, slides: unseen, done: 0, viewed: 0, lastVia: 'graphql', viewedSlides: [], liked: 0 });
        totalSlides += unseen.length;
      }

      this.updateStatus({ activeAccounts: accounts.length, totalSlides });

      if (!accounts.length) {
        this.updateStatus({
          phase: 'done',
          note:
            alreadySeenAccounts > 0
              ? { code: 'allSeen', checked: discovery.checked, seenAccounts: alreadySeenAccounts }
              : { code: 'noneActive', checked: discovery.checked, total: uniqueUsers.length, failed: discovery.failed },
        });
        return 'next';
      }

      // Ghost Story blocks the REST seen beacon with a network rule: lift it for the run so
      // both methods can be tested. The page's own seen requests stay blocked in the MAIN world.
      await IgWeb.loadStorySeenMeta();
      if (SettingsManager.get().ghostModeStory) {
        await this.setGhostBypass(true);
      }

      this.updateStatus({
        phase: 'viewing',
        note: { code: 'viewing', slides: totalSlides, accounts: accounts.length },
      });

      if (target.lab) {
        await this.runLab(accounts, token);
        return 'next';
      }

      const result = await this.viewAll(accounts, target, token, isStopped);
      if (result.calibrationFailed) {
        this.updateStatus({ phase: 'error', currentUser: undefined, errorNote: { code: 'calibrationFailed' } });
        outcome = 'hold';
      } else if (result.rateLimitReason !== undefined) {
        this.updateStatus({
          phase: 'error',
          currentUser: undefined,
          errorNote: { code: 'rateLimited', reason: result.rateLimitReason },
        });
        outcome = 'hold';
      } else if (!isStopped()) {
        // No post-run seen verification: Instagram's readable seen fields do not reflect
        // views in real time (they stayed 0 after native views), so it would only mislead.
        this.updateStatus({
          phase: 'done',
          currentUser: undefined,
          note: result.liked
            ? { code: 'completedLiked', slides: result.slidesViewed, accounts: result.accountsDone, liked: result.liked }
            : { code: 'completed', slides: result.slidesViewed, accounts: result.accountsDone },
        });
      }
    } catch (err: any) {
      if (!isStopped()) {
        if (isRateLimit(err)) {
          this.updateStatus({
            phase: 'error',
            currentUser: undefined,
            errorNote: { code: 'rateLimited', reason: err?.message || '' },
          });
          outcome = 'hold';
        } else {
          this.updateStatus({
            phase: 'error',
            currentUser: undefined,
            errorNote: { code: 'raw', text: err?.message || String(err) },
          });
        }
      }
    } finally {
      if (this.bypassActive) {
        await this.setGhostBypass(false);
      }
      await this.persist();
    }
    return outcome;
  }

  /**
   * Views every queued slide. Normal: one worker, your delay between views.
   * Turbo: several workers with a short random gap; if Instagram rate-limits, Turbo
   * drops to normal speed once (after a pause) and only a second limit ends the job.
   */
  private static async viewAll(
    accounts: AccountRun[],
    target: StoryViewerTarget,
    token: number,
    isStopped: () => boolean
  ): Promise<{ slidesViewed: number; accountsDone: number; rateLimitReason?: string; calibrationFailed?: boolean; liked?: number }> {
    let slidesViewed = 0;
    let accountsDone = 0;

    // 0. Test which seen method Instagram actually records, on the first story(ies)
    // Instagram exposes no instant read of a viewer's seen state (live tests on 2026-12-03:
    // every reader stayed 0 even after a native view), so normal runs send the web app's
    // exact seen mutation without a calibration gate; likes are the instantly visible proof.
    const cal: CalibrationResult = { outcome: 'unverifiable', used: [], report: {} };
    const usedKeys = new Set<string>();
    for (const u of cal.used) {
      usedKeys.add(`${u.acc.reel.ownerId}:${u.slideIdx}`);
      u.acc.done++;
      if (u.accepted) {
        const slide = u.acc.slides[u.slideIdx];
        this.ledger.viewedSlides[slide.pk] = Date.now();
        u.acc.viewed++;
        u.acc.viewedSlides.push(slide);
        if (u.via) u.acc.lastVia = u.via;
        slidesViewed++;
        Diagnostics.bump('storiesViewed');
      }
    }
    this.updateStatus({
      slidesViewed,
      seenMethod: cal.method,
      calibration: cal.outcome === 'stopped' ? undefined : cal.outcome,
      diagnosticReport:
        cal.outcome === 'confirmed' || !Object.keys(cal.report).length ? undefined : JSON.stringify(cal.report, null, 1),
    });
    if (cal.rateLimitReason !== undefined) return { slidesViewed, accountsDone, rateLimitReason: cal.rateLimitReason };
    if (cal.outcome === 'stopped') return { slidesViewed, accountsDone };
    if (cal.outcome === 'failed') {
      for (const u of cal.used) delete this.ledger.viewedSlides[u.acc.slides[u.slideIdx].pk];
      this.schedulePersist();
      return { slidesViewed, accountsDone, calibrationFailed: true };
    }
    const jobMethod: 'auto' | SeenMethod = cal.outcome === 'confirmed' && cal.method ? cal.method : 'graphql';
    const likeMode = target.likeMode ?? 'off';
    let likedTotal = 0;
    // Likes are limited far more strictly than views: they run one at a time with their own
    // human-paced gap whatever the speed, and an Instagram limit on likes only switches likes
    // off for the rest of the job while viewing continues.
    let likesPaused = false;
    let likeChain: Promise<void> = Promise.resolve();
    let lastLikeAt = 0;
    const likeGapMs = () => LIKE_MIN_GAP_MS + Math.floor(Math.random() * LIKE_JITTER_MS);
    const sendLike = (pk: string): Promise<boolean> => {
      const run = likeChain.then(async () => {
        if (likesPaused || isStopped()) return false;
        const wait = lastLikeAt + likeGapMs() - Date.now();
        if (wait > 0 && !(await this.waitDelay(wait, token))) return false;
        if (likesPaused) return false;
        try {
          await IgWeb.likeStory(pk);
          return true;
        } catch (err: any) {
          if (isRateLimit(err)) {
            likesPaused = true;
            this.updateStatus({ likesPaused: true, note: { code: 'likesPaused' } });
          } else {
            Diagnostics.error('StoryViewerLike', err);
          }
          return false;
        } finally {
          lastLikeAt = Date.now();
        }
      });
      likeChain = run.then(
        () => undefined,
        () => undefined
      );
      return run;
    };

    const tasks: SlideTask[] = [];
    for (const acc of accounts) {
      acc.slides.forEach((_, slideIdx) => {
        if (!usedKeys.has(`${acc.reel.ownerId}:${slideIdx}`)) tasks.push({ acc, slideIdx });
      });
    }

    let next = 0;
    let downshifted = false;
    let downshiftAt = 0;
    let halted = false;
    let rateLimitReason: string | undefined;

    const turboNow = () => this.turboWanted() && !downshifted;

    const finishAccount = (acc: AccountRun) => {
      if (acc.done < acc.slides.length || acc.logEntry) return;
      if (acc.viewed > 0) {
        accountsDone++;
        acc.logEntry = {
          liked: acc.liked || undefined,
          userId: acc.reel.ownerId,
          username: acc.reel.username || acc.reel.ownerId,
          picUrl: acc.reel.picUrl,
          slidesViewed: acc.viewed,
          postShortcode: target.shortcode,
          postUrl: target.postUrl,
          via: acc.lastVia,
          at: Date.now(),
        };
        this.ledger.log = [acc.logEntry, ...this.ledger.log].slice(0, MAX_LOG);
        this.updateStatus({ accountsDone });
        this.schedulePersist();
      }
    };

    const worker = async (wi: number): Promise<void> => {
      while (!halted) {
        if (!(await this.waitIfPaused(token))) return;
        if (wi > 0 && !turboNow()) return; // extra workers only live while Turbo is on
        const i = next++;
        if (i >= tasks.length) return;
        const task = tasks[i];
        const { acc } = task;
        const slide = acc.slides[task.slideIdx];

        this.updateStatus({
          speed: turboNow() ? 'turbo' : 'normal',
          delaySeconds: this.currentDelayMs() / 1000,
          currentUser: {
            id: acc.reel.ownerId,
            username: acc.reel.username || acc.reel.ownerId,
            picUrl: acc.reel.picUrl,
            slideIndex: task.slideIdx + 1,
            slideTotal: acc.slides.length,
          },
        });

        try {
          const res = await IgWeb.markStorySeen(acc.reel.ownerId, slide.pk, slide.takenAt, acc.reel.reelId, {
            method: jobMethod,
          });
          acc.lastVia = res.via;
          this.ledger.viewedSlides[slide.pk] = Date.now();
          acc.viewed++;
          acc.viewedSlides.push(slide);
          slidesViewed++;
          Diagnostics.bump('storiesViewed');
          this.updateStatus({ slidesViewed });
          this.schedulePersist();

          if (!likesPaused && (likeMode === 'all' || (likeMode === 'one' && !acc.likeClaimed))) {
            acc.likeClaimed = true;
            // Not awaited: views keep their own pace while likes trickle out on theirs
            void sendLike(slide.pk).then((ok) => {
              if (!ok) return;
              acc.liked++;
              likedTotal++;
              if (acc.logEntry) acc.logEntry.liked = acc.liked;
              this.updateStatus({ storiesLiked: likedTotal });
              this.schedulePersist();
            });
          }
        } catch (err: any) {
          if (isRateLimit(err)) {
            const withinDownshift = downshifted && Date.now() - downshiftAt < DOWNSHIFT_PAUSE_MS + 5000;
            if (!downshifted && this.turboWanted()) {
              downshifted = true;
              downshiftAt = Date.now();
              this.updateStatus({ downshifted: true, speed: 'normal', note: { code: 'turboDownshift' } });
            }
            if (downshifted && (withinDownshift || Date.now() - downshiftAt < 1000)) {
              tasks.push(task); // retry this slide later at normal speed
              if (wi > 0) return;
              if (!(await this.waitDelay(DOWNSHIFT_PAUSE_MS, token))) return;
              this.updateStatus({ note: { code: 'viewing', slides: tasks.length - next, accounts: accounts.length } });
              continue;
            }
            halted = true;
            rateLimitReason = err?.message || '';
            return;
          }
          Diagnostics.error('StoryViewerSlide', err);
        }

        acc.done++;
        finishAccount(acc);

        if (next < tasks.length && !isStopped()) {
          const gap = turboNow() ? 120 + Math.floor(Math.random() * 180) : this.currentDelayMs();
          if (!(await this.waitDelay(gap, token))) return;
        }
      }
    };

    const workers = this.turboWanted() ? TURBO_WORKERS : 1;
    await Promise.all(Array.from({ length: workers }, (_, wi) => worker(wi)));
    // Slides re-queued by a Turbo worker that already exited are finished here at normal speed
    while (next < tasks.length && !halted && !isStopped()) {
      await worker(0);
    }
    // Let queued likes finish (each one still respects the like gap)
    if (likeMode !== 'off') {
      this.updateStatus({ currentUser: undefined });
      await likeChain;
    }

    // Accounts whose only slide went to the test still get their log line
    for (const acc of accounts) {
      if (acc.done >= acc.slides.length && acc.viewed > 0 && !acc.logEntry) finishAccount(acc);
    }
    // Accounts cut short by a stop still get their log line
    for (const acc of accounts) {
      if (acc.done < acc.slides.length && acc.viewed > 0) {
        acc.done = acc.slides.length;
        finishAccount(acc);
      }
    }
    return { slidesViewed, accountsDone, rateLimitReason, liked: likedTotal };
  }

  /**
   * Reads Instagram's own seen record back for every account viewed in this run.
   * Accounts Instagram did not record are viewed once more and checked again, so the
   * final numbers are what Instagram itself reports, not what our requests assumed.
   */
  private static async verifyRun(
    accounts: AccountRun[],
    token: number,
    isStopped: () => boolean
  ): Promise<{ confirmed: number; unconfirmed: number; unknown: number } | null> {
    const viewed = accounts.filter((a) => a.viewedSlides.length > 0);
    if (!viewed.length) return null;

    const check = async (list: AccountRun[]) => {
      this.updateStatus({ phase: 'verifying', currentUser: undefined, note: { code: 'verifying', done: 0, total: list.length } });
      if (!(await this.waitDelay(this.verifySettleMs, token))) return null;
      return IgWeb.verifyStoriesSeen(
        list.map((a) => ({ ownerId: a.reel.ownerId, takenAt: Math.max(...a.viewedSlides.map((s) => s.takenAt)) })),
        {
          shouldCancel: isStopped,
          onProgress: (done, total) => this.updateStatus({ note: { code: 'verifying', done, total } }),
        }
      );
    };

    let verdicts = await check(viewed);
    if (!verdicts || isStopped()) return null;

    // One more view for accounts Instagram answered about but did not record
    const retry = viewed.filter((a) => verdicts!.get(a.reel.ownerId) === 'unconfirmed');
    if (retry.length) {
      this.updateStatus({ phase: 'viewing', note: { code: 'retryingUnconfirmed', accounts: retry.length } });
      for (const acc of retry) {
        for (const slide of acc.viewedSlides) {
          if (!(await this.waitIfPaused(token))) return null;
          this.updateStatus({
            currentUser: {
              id: acc.reel.ownerId,
              username: acc.reel.username || acc.reel.ownerId,
              picUrl: acc.reel.picUrl,
              slideIndex: acc.viewedSlides.indexOf(slide) + 1,
              slideTotal: acc.viewedSlides.length,
            },
          });
          try {
            await IgWeb.markStorySeen(acc.reel.ownerId, slide.pk, slide.takenAt, acc.reel.reelId, {
              method: this.status.seenMethod || 'auto',
            });
          } catch (err) {
            if (isRateLimit(err)) break;
            Diagnostics.error('StoryViewerRetry', err);
          }
          if (!(await this.waitDelay(Math.max(1000, this.currentDelayMs()), token))) return null;
        }
      }
      const again = await check(retry);
      if (!again || isStopped()) return null;
      for (const [id, v] of again) verdicts.set(id, v);
    }

    let confirmed = 0;
    let unconfirmed = 0;
    let unknown = 0;
    for (const acc of viewed) {
      const v = verdicts.get(acc.reel.ownerId) || 'unknown';
      if (v === 'confirmed') confirmed++;
      else if (v === 'unconfirmed') {
        unconfirmed++;
        // Instagram did not record it: forget these slides so the next run tries them again
        for (const slide of acc.viewedSlides) delete this.ledger.viewedSlides[slide.pk];
      } else unknown++;
      if (acc.logEntry) acc.logEntry.verify = v;
    }
    this.updateStatus({ verifyConfirmed: confirmed, verifyUnconfirmed: unconfirmed, verifyUnknown: unknown });
    await this.persist();
    return { confirmed, unconfirmed, unknown };
  }

  /**
   * Views one story and asks Instagram whether it was recorded, trying each seen method in
   * turn (the one that worked last time first) until Instagram's seen record moves. The
   * record is read from every source (web GraphQL, www REST, user story feed, app host), so
   * a single broken reader cannot hide a working method. If nothing moved but a request was
   * accepted, one late re-read (Instagram can lag) decides before giving up. If a test story
   * vanishes, the next account is tried, up to CALIBRATION_ACCOUNTS.
   */
  private static async calibrate(accounts: AccountRun[], token: number): Promise<CalibrationResult> {
    const report: Record<string, unknown> = {
      at: new Date().toISOString(),
      extension: chrome.runtime.getManifest?.().version,
      ghostStory: Boolean(SettingsManager.get().ghostModeStory),
      ghostBypassed: this.bypassActive,
      preferredBefore: this.preferredMethod,
      tests: [] as unknown[],
    };
    const used: CalibrationResult['used'] = [];
    const order: SeenMethod[] = [this.preferredMethod, ...IgWeb.SEEN_METHODS.filter((m) => m !== this.preferredMethod)];
    let sawDefinitiveNo = false;

    const confirmedBy = (after: Awaited<ReturnType<typeof IgWeb.readSeenAll>>, takenAt: number) =>
      Object.values(after).some((x) => x.known && (x.seen ?? 0) >= takenAt);
    const anyKnownIn = (after: Awaited<ReturnType<typeof IgWeb.readSeenAll>>) => Object.values(after).some((x) => x.known);

    const remember = async (m: SeenMethod) => {
      this.preferredMethod = m;
      try {
        await chrome.storage.local.set({ [METHOD_KEY]: m });
      } catch {
        // Ignored
      }
    };

    for (const acc of accounts.slice(0, CALIBRATION_ACCOUNTS)) {
      const slideIdx = 0;
      const slide = acc.slides[slideIdx];
      const test: Record<string, unknown> = {
        ownerId: acc.reel.ownerId,
        slidePk: slide.pk,
        takenAt: slide.takenAt,
        seenBefore: { watermark: acc.reel.seenWatermark, known: acc.reel.seenKnown },
        attempts: [] as unknown[],
      };
      (report.tests as unknown[]).push(test);
      let accepted = false;
      let acceptedVia: SeenMethod | undefined;
      let anyKnown = false;

      for (const m of order) {
        if (!(await this.waitIfPaused(token))) return { outcome: 'stopped', used, report };
        this.updateStatus({
          note: { code: 'calibrating', method: m },
          currentUser: {
            id: acc.reel.ownerId,
            username: acc.reel.username || acc.reel.ownerId,
            picUrl: acc.reel.picUrl,
            slideIndex: 1,
            slideTotal: acc.slides.length,
          },
        });
        const attempt: Record<string, unknown> = { method: m };
        (test.attempts as unknown[]).push(attempt);
        IgWeb.lastSeenDebug = null;
        try {
          await IgWeb.markStorySeen(acc.reel.ownerId, slide.pk, slide.takenAt, acc.reel.reelId, { method: m });
          attempt.accepted = true;
          accepted = true;
          acceptedVia = acceptedVia || m;
        } catch (err: any) {
          attempt.accepted = false;
          attempt.error = String(err?.message || err).slice(0, 300);
          if (isRateLimit(err)) {
            used.push({ acc, slideIdx, accepted, via: acceptedVia });
            return { outcome: 'failed', used, report, rateLimitReason: err?.message || '' };
          }
        }
        // Read through a widened type: TS narrowed it to null after the reset above
        const dbg = (IgWeb as { lastSeenDebug: unknown }).lastSeenDebug;
        attempt.response = dbg ? JSON.parse(JSON.stringify(dbg)) : null;
        if (!attempt.accepted) continue; // nothing was sent that Instagram took: no need to wait

        if (!(await this.waitDelay(VERIFY_SETTLE_MS, token))) {
          used.push({ acc, slideIdx, accepted, via: acceptedVia });
          return { outcome: 'stopped', used, report };
        }
        const after = await IgWeb.readSeenAll(acc.reel.ownerId);
        attempt.seenAfter = after;
        if (anyKnownIn(after)) anyKnown = true;
        if (confirmedBy(after, slide.takenAt)) {
          attempt.confirmed = true;
          used.push({ acc, slideIdx, accepted: true, via: m });
          report.result = `confirmed:${m}`;
          await remember(m);
          return { outcome: 'confirmed', method: m, used, report };
        }
        attempt.confirmed = false;
      }

      // Instagram may record views with a delay: one late look before deciding
      if (accepted) {
        this.updateStatus({ note: { code: 'verifying', done: 0, total: 1 } });
        if (!(await this.waitDelay(LATE_RECHECK_MS, token))) {
          used.push({ acc, slideIdx, accepted, via: acceptedVia });
          return { outcome: 'stopped', used, report };
        }
        const late = await IgWeb.readSeenAll(acc.reel.ownerId);
        test.lateRecheck = { afterMs: LATE_RECHECK_MS, readings: late };
        if (anyKnownIn(late)) anyKnown = true;
        if (confirmedBy(late, slide.takenAt) && acceptedVia) {
          used.push({ acc, slideIdx, accepted: true, via: acceptedVia });
          report.result = `confirmed-late:${acceptedVia}`;
          this.verifySettleMs = LATE_RECHECK_MS;
          await remember(acceptedVia);
          return { outcome: 'confirmed', method: acceptedVia, used, report };
        }
      }

      used.push({ acc, slideIdx, accepted, via: acceptedVia });
      if (anyKnown) {
        // Instagram answered with a seen record and no method moved it
        sawDefinitiveNo = true;
        break;
      }
    }

    report.result = sawDefinitiveNo ? 'failed' : 'unverifiable';
    return { outcome: sawDefinitiveNo ? 'failed' : 'unverifiable', used, report };
  }

  /**
   * Seen test for the user's own second account: every story gets a different seen method
   * (in posting order), then Instagram's seen record is read from every source. The user
   * then opens each story's viewers list on that account: the stories that list them show
   * which methods Instagram really counts. Nothing is assumed; the report holds the raw data.
   */
  private static async runLab(accounts: AccountRun[], token: number): Promise<void> {
    const methods = IgWeb.SEEN_METHODS;
    const report: Record<string, unknown> = {
      kind: 'seen-test',
      at: new Date().toISOString(),
      extension: chrome.runtime.getManifest?.().version,
      ghostStory: Boolean(SettingsManager.get().ghostModeStory),
      accounts: [] as unknown[],
    };
    let slidesDone = 0;
    let lastUsername = '';
    for (const acc of accounts) {
      lastUsername = acc.reel.username || acc.reel.ownerId;
      const slides = [...acc.slides].sort((a, b) => a.takenAt - b.takenAt);
      const entry: Record<string, unknown> = {
        username: lastUsername,
        ownerId: acc.reel.ownerId,
        seenBefore: { watermark: acc.reel.seenWatermark, known: acc.reel.seenKnown },
        stories: [] as unknown[],
      };
      (report.accounts as unknown[]).push(entry);
      for (let i = 0; i < slides.length; i++) {
        if (!(await this.waitIfPaused(token))) return;
        const slide = slides[i];
        const m = methods[i % methods.length];
        this.updateStatus({
          phase: 'viewing',
          note: { code: 'calibrating', method: m },
          currentUser: {
            id: acc.reel.ownerId,
            username: lastUsername,
            picUrl: acc.reel.picUrl,
            slideIndex: i + 1,
            slideTotal: slides.length,
          },
        });
        const row: Record<string, unknown> = {
          story: i + 1,
          postedAt: new Date(slide.takenAt * 1000).toLocaleTimeString(),
          takenAt: slide.takenAt,
          method: m,
        };
        IgWeb.lastSeenDebug = null;
        try {
          await IgWeb.markStorySeen(acc.reel.ownerId, slide.pk, slide.takenAt, acc.reel.reelId, { method: m });
          row.accepted = true;
          slidesDone++;
        } catch (err: any) {
          row.accepted = false;
          row.error = String(err?.message || err).slice(0, 200);
          if (isRateLimit(err)) {
            (entry.stories as unknown[]).push(row);
            break;
          }
        }
        const dbg = (IgWeb as { lastSeenDebug: unknown }).lastSeenDebug as { status?: number; body?: string } | null;
        row.http = dbg?.status ?? 0;
        row.reply = String(dbg?.body || '').slice(0, 240);
        (entry.stories as unknown[]).push(row);
        this.updateStatus({ slidesViewed: slidesDone });
        if (!(await this.waitDelay(1500, token))) return;
      }
      if (!(await this.waitDelay(VERIFY_SETTLE_MS, token))) return;
      entry.seenAfter = await IgWeb.readSeenAll(acc.reel.ownerId);
      if (!(await this.waitDelay(LATE_RECHECK_MS, token))) return;
      entry.seenAfterLate = await IgWeb.readSeenAll(acc.reel.ownerId);
    }
    this.updateStatus({
      phase: 'done',
      currentUser: undefined,
      diagnosticReport: JSON.stringify(report, null, 1),
      note: { code: 'labDone', slides: slidesDone, username: lastUsername },
    });
  }
}
