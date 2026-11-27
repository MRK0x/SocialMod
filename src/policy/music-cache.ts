import { MlClient } from '../core/ml-client';

export type MusicVerdict = 'music' | 'clean' | 'unknown' | 'pending';

/**
 * Per-media cache of on-device music classification, with a small queue so
 * at most 2 audio analyses run at once. Failures resolve to 'unknown' and are
 * not retried (the ML layer may be unavailable or the CDN URL expired).
 */
export class MusicCache {
  private static verdicts = new Map<string, MusicVerdict>();
  private static queue: Array<{ id: string; url: string; sensitivity: 'low' | 'medium' | 'high' }> = [];
  private static running = 0;
  private static listeners: Array<(id: string) => void> = [];
  private static readonly MAX_CONCURRENT = 2;
  private static readonly MAX_QUEUE = 8;

  public static get(id: string): MusicVerdict | undefined {
    return this.verdicts.get(id);
  }

  public static request(id: string, url: string | undefined, sensitivity: 'low' | 'medium' | 'high'): MusicVerdict {
    const known = this.verdicts.get(id);
    if (known) return known;
    if (!url || !/^https:\/\//.test(url)) {
      this.verdicts.set(id, 'unknown');
      return 'unknown';
    }
    this.verdicts.set(id, 'pending');
    this.queue.push({ id, url, sensitivity });
    // Prefer newest requests: drop the oldest pending ones beyond the cap
    while (this.queue.length > this.MAX_QUEUE) {
      const dropped = this.queue.shift();
      if (dropped) this.verdicts.delete(dropped.id);
    }
    this.pump();
    return 'pending';
  }

  public static onVerdict(cb: (id: string) => void): () => void {
    this.listeners.push(cb);
    return () => {
      this.listeners = this.listeners.filter((f) => f !== cb);
    };
  }

  private static pump(): void {
    while (this.running < this.MAX_CONCURRENT && this.queue.length) {
      const job = this.queue.pop()!; // newest first: the reel the user is about to see
      this.running++;
      MlClient.classifyAudio(job.url, job.sensitivity)
        .then((res) => this.finish(job.id, res.verdict))
        .catch(() => this.finish(job.id, 'unknown'));
    }
  }

  private static finish(id: string, verdict: MusicVerdict): void {
    this.running--;
    this.verdicts.set(id, verdict);
    if (this.verdicts.size > 600) {
      const oldest = this.verdicts.keys().next().value;
      if (oldest !== undefined) this.verdicts.delete(oldest);
    }
    for (const cb of this.listeners) {
      try {
        cb(id);
      } catch {
        // ignore
      }
    }
    this.pump();
  }
}
