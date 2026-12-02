import { Diagnostics } from '../core/diagnostics';
import { IgCommentItem, IgRateLimitError, IgWeb } from '../core/ig/web';
import { SettingsManager } from '../core/settings';
import { JobOutcome, QueuedJob, SerialJobQueue } from './job-queue';
import type { CommentLikeTarget, CommentLikerStatus } from './story-note';

const QUEUE_KEY = 'socialmodCommentLikeQueue';

function isRateLimit(err: unknown): boolean {
  return err instanceof IgRateLimitError || Boolean((err as { rateLimited?: boolean } | null)?.rateLimited);
}

/**
 * Likes one comment per commenter on a post, up to a chosen count (0 = every commenter).
 * Already-liked comments and your own are skipped. Jobs queue up like the story viewer:
 * starting on another post while one runs makes it wait its turn.
 */
export class CommentLiker {
  private static status: CommentLikerStatus = {
    phase: 'idle',
    targetLabel: '',
    commentsFetched: 0,
    eligible: 0,
    alreadyLiked: 0,
    liked: 0,
    failed: 0,
    limit: 100,
    delaySeconds: 3,
    queue: [],
    queueHeld: false,
  };
  private static listeners: Array<(s: CommentLikerStatus) => void> = [];
  private static runToken = 0;
  private static cancelled = false;
  private static paused = false;
  private static resumeResolvers: Array<() => void> = [];
  private static sleepAbort: (() => void) | null = null;
  private static initialized = false;

  private static readonly queue = new SerialJobQueue<CommentLikeTarget>(
    QUEUE_KEY,
    (job) => CommentLiker.runJob(job),
    () => {
      const snap = CommentLiker.queue.snapshot();
      CommentLiker.updateStatus({ queue: snap.items, queueHeld: snap.held });
    }
  );

  public static init(): void {
    if (this.initialized) return;
    this.initialized = true;
    if (this.queue.restore() && IgWeb.myId()) {
      setTimeout(() => {
        if (!this.queue.snapshot().held) this.queue.resume();
      }, 3500);
    }
  }

  public static getStatus(): CommentLikerStatus {
    return this.status;
  }

  public static onStatus(cb: (s: CommentLikerStatus) => void): () => void {
    this.listeners.push(cb);
    cb(this.status);
    return () => {
      this.listeners = this.listeners.filter((fn) => fn !== cb);
    };
  }

  private static updateStatus(patch: Partial<CommentLikerStatus>): void {
    this.status = { ...this.status, ...patch };
    for (const cb of this.listeners) {
      try {
        cb(this.status);
      } catch {
        // Ignored
      }
    }
  }

  public static isRunning(): boolean {
    return this.status.phase === 'fetching' || this.status.phase === 'liking' || this.status.phase === 'paused';
  }

  private static delayMs(): number {
    const raw = SettingsManager.get().radar?.commentLikeDelaySeconds;
    const sec = typeof raw === 'number' && Number.isFinite(raw) ? Math.max(0.5, Math.min(120, raw)) : 3;
    return Math.round(sec * 1000);
  }

  // ───────────────────────── controls ─────────────────────────

  public static enqueue(target: CommentLikeTarget): { position: number; duplicate: boolean } {
    this.init();
    const limit = Math.max(0, Math.round(target.limit));
    const frozen: CommentLikeTarget = { ...target, limit };
    const label = target.ownerUsername
      ? `@${target.ownerUsername}${target.shortcode ? ` · ${target.shortcode}` : ''}`
      : target.shortcode || target.idOrCode;
    const res = this.queue.enqueue(`${target.shortcode || target.idOrCode}`, label, frozen);
    if (res.position > 0 && !res.duplicate && this.isRunning()) {
      this.updateStatus({ queuedNote: { code: 'queued', position: res.position } });
    }
    return res;
  }

  public static pause(): void {
    if (!this.isRunning() || this.paused) return;
    this.paused = true;
    this.updateStatus({ phase: 'paused' });
  }

  public static resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.updateStatus({ phase: 'liking' });
    this.wake();
  }

  public static stop(): void {
    if (!this.isRunning()) return;
    this.cancelled = true;
    this.paused = false;
    this.wake();
    this.updateStatus({ phase: 'stopped', currentUser: undefined });
  }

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

  private static wake(): void {
    const rs = this.resumeResolvers;
    this.resumeResolvers = [];
    for (const r of rs) r();
    this.sleepAbort?.();
  }

  private static async waitIfPaused(token: number): Promise<boolean> {
    while (this.paused && !this.cancelled && token === this.runToken) {
      await new Promise<void>((resolve) => this.resumeResolvers.push(resolve));
    }
    return !this.cancelled && token === this.runToken;
  }

  private static async waitDelay(ms: number, token: number): Promise<boolean> {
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

  // ───────────────────────── runner ─────────────────────────

  private static async runJob(job: QueuedJob<CommentLikeTarget>): Promise<JobOutcome> {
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
    const limit = target.limit > 0 ? target.limit : Infinity;

    this.updateStatus({
      phase: 'fetching',
      targetLabel: job.label,
      commentsFetched: 0,
      eligible: 0,
      alreadyLiked: 0,
      liked: 0,
      failed: 0,
      limit: target.limit,
      delaySeconds: this.delayMs() / 1000,
      currentUser: undefined,
      note: { code: 'fetching', fetched: 0 },
      errorNote: undefined,
      queuedNote: undefined,
    });

    // One comment per commenter: their first comment that you have not liked yet
    const pickTargets = (items: IgCommentItem[]) => {
      const perUser = new Map<string, IgCommentItem>();
      const likedUsers = new Set<string>();
      for (const c of items) {
        const uid = c.user?.id;
        if (!uid || uid === myId || !/^\d+$/.test(c.id)) continue;
        if (c.hasLiked) {
          likedUsers.add(uid);
          continue;
        }
        if (!perUser.has(uid)) perUser.set(uid, c);
      }
      for (const uid of likedUsers) perUser.delete(uid);
      return { picks: Array.from(perUser.values()), alreadyLiked: likedUsers.size };
    };

    let liked = 0;
    let failed = 0;
    try {
      const comments = await IgWeb.getComments(target.idOrCode, {
        maxPages: 0,
        maxComments: 0,
        pageDelayMs: 200,
        includeReplies: true,
        shouldCancel: isStopped,
        stopWhen: (items) => pickTargets(items).picks.length >= limit,
        onPage: (fetched) => {
          this.updateStatus({ commentsFetched: fetched, note: { code: 'fetching', fetched } });
        },
      });
      if (isStopped()) return 'next';

      const { picks, alreadyLiked } = pickTargets(comments);
      const queue = Number.isFinite(limit) ? picks.slice(0, limit) : picks;
      this.updateStatus({ eligible: queue.length, alreadyLiked });

      if (!queue.length) {
        this.updateStatus({ phase: 'done', note: { code: 'noneToLike', alreadyLiked } });
        return 'next';
      }

      this.updateStatus({ phase: 'liking', note: { code: 'liking', total: queue.length } });

      for (let i = 0; i < queue.length; i++) {
        if (!(await this.waitIfPaused(token))) break;
        const c = queue[i];
        this.updateStatus({ currentUser: c.user.username, delaySeconds: this.delayMs() / 1000 });
        try {
          await IgWeb.likeComment(c.id);
          liked++;
          Diagnostics.bump('commentsLiked');
          this.updateStatus({ liked });
        } catch (err: any) {
          if (isRateLimit(err)) {
            this.updateStatus({
              phase: 'error',
              currentUser: undefined,
              errorNote: { code: 'rateLimited', reason: err?.message || '', liked },
            });
            return 'hold';
          }
          failed++;
          this.updateStatus({ failed });
          Diagnostics.error('CommentLiker', err);
        }
        if (i + 1 < queue.length && !isStopped()) {
          // ±25% jitter so the rhythm does not look scripted
          const base = this.delayMs();
          const wait = Math.round(base * (0.75 + Math.random() * 0.5));
          if (!(await this.waitDelay(wait, token))) break;
        }
      }

      if (!isStopped()) {
        this.updateStatus({
          phase: 'done',
          currentUser: undefined,
          note: { code: 'completed', liked, failed },
        });
      }
      return 'next';
    } catch (err: any) {
      if (isStopped()) return 'next';
      if (isRateLimit(err)) {
        this.updateStatus({
          phase: 'error',
          currentUser: undefined,
          errorNote: { code: 'rateLimited', reason: err?.message || '', liked },
        });
        return 'hold';
      }
      this.updateStatus({
        phase: 'error',
        currentUser: undefined,
        errorNote: { code: 'raw', text: err?.message || String(err) },
      });
      return 'next';
    }
  }
}
