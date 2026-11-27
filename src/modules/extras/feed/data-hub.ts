/**
 * Data the feed tools need from the MAIN-world interceptor: engagement counts
 * per post and story-tray expiry per username. Kept here (not in MediaRegistry)
 * so these tools own their state and never disturb other modules.
 */
export interface EngagementCounts {
  likes?: number;
  comments?: number;
  plays?: number;
  shares?: number;
  saves?: number;
}

export class DataHub {
  private static started = false;
  private static countsByCode = new Map<string, EngagementCounts>();
  private static countsById = new Map<string, EngagementCounts>();
  private static codeById = new Map<string, string>();
  private static expiry = new Map<string, number>(); // username(lowercase) -> expiring_at (s)
  private static listeners = new Set<() => void>();
  private static notifyScheduled = false;

  public static init(): void {
    if (this.started) return;
    this.started = true;
    window.addEventListener('message', (event) => {
      if (event.source !== window || !event.data || event.data.source !== 'INSTAMOD_MAIN') return;
      const { action, data } = event.data;
      if (action === 'MEDIA_DATA_CAPTURED' && data) this.addMedia(data);
      else if (action === 'STORY_TRAY' && Array.isArray(data)) this.addTray(data);
    });
  }

  private static addMedia(m: any): void {
    const counts = m.extraCounts as EngagementCounts | undefined;
    if (!counts) return;
    const id = String(m.id || '').split('_')[0];
    const merge = (prev: EngagementCounts | undefined): EngagementCounts => {
      const out: EngagementCounts = { ...(prev || {}) };
      for (const [k, v] of Object.entries(counts)) if (typeof v === 'number') (out as any)[k] = v;
      return out;
    };
    if (m.shortcode) {
      this.setBounded(this.countsByCode, m.shortcode, merge(this.countsByCode.get(m.shortcode)));
      if (id) this.setBounded(this.codeById, id, m.shortcode);
    }
    if (id) this.setBounded(this.countsById, id, merge(this.countsById.get(id)));
    this.notify();
  }

  private static addTray(list: Array<{ username: string; expiringAt: number }>): void {
    for (const r of list) {
      if (r && typeof r.username === 'string' && typeof r.expiringAt === 'number') {
        this.setBounded(this.expiry, r.username.toLowerCase(), r.expiringAt);
      }
    }
    this.notify();
  }

  public static countsFor(code?: string, id?: string): EngagementCounts | undefined {
    if (code && this.countsByCode.has(code)) return this.countsByCode.get(code);
    const clean = id ? String(id).split('_')[0] : '';
    if (clean) return this.countsById.get(clean);
    return undefined;
  }

  public static expiryFor(username: string): number | undefined {
    return this.expiry.get(username.toLowerCase());
  }

  public static trayUsernames(): string[] {
    return Array.from(this.expiry.keys());
  }

  public static onUpdate(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  private static notify(): void {
    if (this.notifyScheduled) return;
    this.notifyScheduled = true;
    setTimeout(() => {
      this.notifyScheduled = false;
      this.listeners.forEach((cb) => {
        try {
          cb();
        } catch {
          // ignore
        }
      });
    }, 250);
  }

  private static setBounded<K, V>(map: Map<K, V>, key: K, value: V, max = 1500): void {
    map.delete(key);
    map.set(key, value);
    while (map.size > max) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  }
}
