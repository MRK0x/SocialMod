import { PlatformId } from '../types';

/**
 * What each site supports. Instagram gets everything; other platforms get the
 * generic layer (video HUD, AI analysis, image download, floating panel) with
 * adjustments where the site already has its own controls or shortcuts.
 */
export interface PlatformProfile {
  id: PlatformId;
  /** Our thin seek bar (off where the site has a good native one) */
  scrubber: boolean;
  /** Global keyboard shortcuts; 'hover' = only while the pointer is over a video */
  shortcuts: 'always' | 'hover' | 'off';
  /** Direct download from a progressive URL (blob/HLS-only sites cannot) */
  download: boolean;
  instagramOnly: boolean;
}

const PROFILES: Record<PlatformId, PlatformProfile> = {
  instagram: { id: 'instagram', scrubber: true, shortcuts: 'always', download: true, instagramOnly: true },
  // X and Facebook bind j/k/l/m themselves: ours only act while hovering a video
  twitter: { id: 'twitter', scrubber: true, shortcuts: 'hover', download: true, instagramOnly: false },
  facebook: { id: 'facebook', scrubber: true, shortcuts: 'hover', download: true, instagramOnly: false },
  // YouTube already has a full player and identical shortcuts
  youtube: { id: 'youtube', scrubber: false, shortcuts: 'off', download: false, instagramOnly: false },
  tiktok: { id: 'tiktok', scrubber: true, shortcuts: 'hover', download: true, instagramOnly: false },
};

export class Platform {
  private static cached: PlatformProfile | null = null;

  public static detect(hostname = location.hostname): PlatformId | null {
    const h = hostname.toLowerCase();
    const is = (d: string) => h === d || h.endsWith(`.${d}`);
    if (is('instagram.com')) return 'instagram';
    if (is('x.com') || is('twitter.com')) return 'twitter';
    if (is('facebook.com')) return 'facebook';
    if (is('youtube.com')) return 'youtube';
    if (is('tiktok.com')) return 'tiktok';
    return null;
  }

  public static current(): PlatformProfile {
    if (!this.cached) {
      this.cached = PROFILES[this.detect() || 'instagram'];
    }
    return this.cached;
  }

  public static isInstagram(): boolean {
    return this.current().id === 'instagram';
  }
}
