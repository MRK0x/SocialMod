import { ExtractedMediaData } from '../types';

/**
 * Shortcode/id → media index fed by the MAIN-world interceptor messages.
 * The policy layer keeps its own index so it can look up Explore tiles and
 * feed articles by shortcode without touching MediaRegistry internals.
 */
export class ItemIndex {
  private static byCode = new Map<string, ExtractedMediaData>();
  private static byId = new Map<string, ExtractedMediaData>();
  private static listeners: Array<() => void> = [];
  private static started = false;
  private static notifyScheduled = false;
  private static readonly MAX = 800;

  public static init(): void {
    if (this.started) return;
    this.started = true;
    window.addEventListener('message', (event) => {
      if (event.source !== window || !event.data || event.data.source !== 'INSTAMOD_MAIN') return;
      if (event.data.action === 'MEDIA_DATA_CAPTURED' && event.data.data) {
        this.add(event.data.data as ExtractedMediaData);
      }
    });
  }

  public static add(item: ExtractedMediaData): void {
    if (!item?.id) return;
    const prev = item.shortcode ? this.byCode.get(item.shortcode) : undefined;
    // Re-emits may lack fields an earlier payload had (e.g. ad flags, following)
    const merged: ExtractedMediaData = prev
      ? {
          ...prev,
          ...item,
          isSponsored: item.isSponsored || prev.isSponsored,
          ownerFollowed: item.ownerFollowed ?? prev.ownerFollowed,
          audioType: item.audioType && item.audioType !== 'none' ? item.audioType : prev.audioType || item.audioType,
          videoUrl: item.videoUrl || prev.videoUrl,
          audioTrackUrl: item.audioTrackUrl || prev.audioTrackUrl,
          subtitlesUrl: item.subtitlesUrl || prev.subtitlesUrl,
        }
      : item;
    if (merged.shortcode) this.setBounded(this.byCode, merged.shortcode, merged);
    this.setBounded(this.byId, merged.id.split('_')[0], merged);
    this.scheduleNotify();
  }

  public static byShortcode(code: string): ExtractedMediaData | undefined {
    return this.byCode.get(code);
  }

  public static get(id: string): ExtractedMediaData | undefined {
    return this.byId.get(id.split('_')[0]);
  }

  /** Most recently captured video items (newest first), for pre-classification. */
  public static recentVideos(limit: number): ExtractedMediaData[] {
    const out: ExtractedMediaData[] = [];
    const all = Array.from(this.byId.values());
    for (let i = all.length - 1; i >= 0 && out.length < limit; i--) {
      const it = all[i];
      if (it.mediaType === 'video' && it.videoUrl && !out.includes(it)) out.push(it);
    }
    return out;
  }

  public static onUpdate(cb: () => void): () => void {
    this.listeners.push(cb);
    return () => {
      this.listeners = this.listeners.filter((f) => f !== cb);
    };
  }

  private static setBounded<V>(map: Map<string, V>, key: string, value: V): void {
    map.delete(key); // refresh insertion order
    map.set(key, value);
    while (map.size > this.MAX) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  }

  private static scheduleNotify(): void {
    if (this.notifyScheduled) return;
    this.notifyScheduled = true;
    setTimeout(() => {
      this.notifyScheduled = false;
      for (const cb of this.listeners) {
        try {
          cb();
        } catch {
          // ignore listener errors
        }
      }
    }, 120);
  }
}
