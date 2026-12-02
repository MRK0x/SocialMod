/**
 * Serial job queue for long-running per-post tasks (story viewing, comment liking).
 *
 * Starting a task while another is running never cancels the running one: the new
 * task waits in line and starts by itself when the previous one ends. The queue is
 * kept in the tab's sessionStorage, so a page reload restores it (and re-queues the
 * job that was interrupted) without leaking into other Instagram tabs.
 */

export interface QueuedJob<T> {
  id: string;
  /** Dedupe key: the same post + mode is never queued twice */
  key: string;
  label: string;
  addedAt: number;
  target: T;
}

export interface QueueSnapshot {
  items: Array<{ id: string; label: string; addedAt: number }>;
  held: boolean;
}

/** `hold` keeps the remaining jobs waiting (e.g. after an Instagram rate limit). */
export type JobOutcome = 'next' | 'hold';

interface StoredQueue<T> {
  items: QueuedJob<T>[];
  active: QueuedJob<T> | null;
  held: boolean;
}

export class SerialJobQueue<T> {
  private items: QueuedJob<T>[] = [];
  private active: QueuedJob<T> | null = null;
  private held = false;
  private draining = false;

  constructor(
    private readonly storageKey: string,
    private readonly runner: (job: QueuedJob<T>) => Promise<JobOutcome>,
    private readonly onChange: () => void
  ) {}

  /** Restores a queue saved in this tab. Returns true when there is work to resume. */
  public restore(): boolean {
    try {
      const raw = sessionStorage.getItem(this.storageKey);
      if (!raw) return false;
      const parsed = JSON.parse(raw) as Partial<StoredQueue<T>>;
      const items = Array.isArray(parsed.items) ? parsed.items.filter((j) => j && j.key && j.target) : [];
      if (parsed.active && parsed.active.key && parsed.active.target) {
        items.unshift(parsed.active);
      }
      this.items = items;
      this.held = Boolean(parsed.held);
      this.persist();
      this.onChange();
      return this.items.length > 0;
    } catch {
      return false;
    }
  }

  public snapshot(): QueueSnapshot {
    return {
      items: this.items.map((j) => ({ id: j.id, label: j.label, addedAt: j.addedAt })),
      held: this.held,
    };
  }

  public hasActive(): boolean {
    return this.active !== null;
  }

  /**
   * Adds a job. Returns `position` 0 when it starts right away, otherwise its place in
   * line (1 = next). A job identical to the running or a waiting one is not added twice.
   */
  public enqueue(key: string, label: string, target: T): { position: number; duplicate: boolean } {
    if (this.active?.key === key) return { position: 0, duplicate: true };
    const existing = this.items.findIndex((j) => j.key === key);
    if (existing >= 0) return { position: existing + 1, duplicate: true };

    this.items.push({
      id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
      key,
      label,
      addedAt: Date.now(),
      target,
    });
    // An explicit new start is the user's go-ahead to continue a held queue
    this.held = false;
    const position = this.active || this.draining ? this.items.length : 0;
    this.persist();
    this.onChange();
    void this.drain();
    return { position, duplicate: false };
  }

  public remove(id: string): void {
    const before = this.items.length;
    this.items = this.items.filter((j) => j.id !== id);
    if (this.items.length !== before) {
      this.persist();
      this.onChange();
    }
  }

  public clear(): void {
    this.items = [];
    this.held = false;
    this.persist();
    this.onChange();
  }

  /** Continues a held queue (after a rate limit) or a restored one. */
  public resume(): void {
    this.held = false;
    this.persist();
    this.onChange();
    void this.drain();
  }

  private async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.items.length > 0 && !this.held) {
        const job = this.items.shift()!;
        this.active = job;
        this.persist();
        this.onChange();
        let outcome: JobOutcome = 'next';
        try {
          outcome = await this.runner(job);
        } catch {
          outcome = 'next';
        }
        this.active = null;
        if (outcome === 'hold') this.held = true;
        this.persist();
        this.onChange();
      }
    } finally {
      this.draining = false;
      this.onChange();
    }
  }

  private persist(): void {
    try {
      if (!this.items.length && !this.active) {
        sessionStorage.removeItem(this.storageKey);
        return;
      }
      const data: StoredQueue<T> = { items: this.items, active: this.active, held: this.held };
      sessionStorage.setItem(this.storageKey, JSON.stringify(data));
    } catch {
      // Storage full or blocked: the in-memory queue still works for this page
    }
  }
}
