import { DiagnosticsSnapshot } from '../types';

/**
 * Per-tab live counters. The popup's Status tab reads them so the user can see
 * whether each feature actually fired, instead of guessing after an Instagram update.
 */
export class Diagnostics {
  private static state: DiagnosticsSnapshot = {
    interceptorAlive: false,
    mediaCaptured: 0,
    storySeenBlocked: 0,
    dmSeenBlocked: 0,
    adsHidden: 0,
    suggestedHidden: 0,
    autoAdvanced: 0,
    videosTracked: 0,
    musicFiltered: 0,
    imagesShielded: 0,
    policyHidden: 0,
    radarScanned: 0,
    commentsPosted: 0,
    commentsHarvested: 0,
    storiesViewed: 0,
    commentsLiked: 0,
    lastError: '',
  };

  public static bump(key: Exclude<keyof DiagnosticsSnapshot, 'interceptorAlive' | 'lastError'>, by = 1): void {
    this.state[key] += by;
  }

  public static set<K extends keyof DiagnosticsSnapshot>(key: K, value: DiagnosticsSnapshot[K]): void {
    this.state[key] = value;
  }

  public static error(scope: string, err: unknown): void {
    const msg = err instanceof Error ? err.message : String(err);
    this.state.lastError = `${scope}: ${msg}`.slice(0, 240);
    console.error(`[SocialMod] ${scope}:`, err);
  }

  public static snapshot(): DiagnosticsSnapshot {
    return { ...this.state, videosTracked: document.querySelectorAll('video').length };
  }
}
