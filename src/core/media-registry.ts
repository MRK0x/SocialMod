import { ExtractedMediaData } from '../types';
import { Platform } from './platform';

export class MediaRegistry {
  private static byId = new Map<string, ExtractedMediaData>();
  private static byCode = new Map<string, ExtractedMediaData>();
  private static byUsername = new Map<string, ExtractedMediaData[]>();
  private static listeners: Array<() => void> = [];
  private static sponsoredCodes = new Set<string>();

  public static register(media: ExtractedMediaData): void {
    if (!media || !media.id) return;

    // Normalize numeric ID (strip _userPk suffix if present, e.g. "12345_6789")
    const cleanId = media.id.split('_')[0];
    this.byId.set(media.id, media);
    this.byId.set(cleanId, media);

    if (media.shortcode) {
      this.byCode.set(media.shortcode, media);
      if (media.isSponsored) this.sponsoredCodes.add(media.shortcode);
    }

    if (media.owner?.username) {
      const uname = media.owner.username.toLowerCase();
      const existing = this.byUsername.get(uname) || [];
      const filtered = existing.filter((m) => m.id !== media.id);
      filtered.unshift(media);
      if (filtered.length > 25) filtered.pop();
      this.byUsername.set(uname, filtered);
    }

    // Bound memory size (Maps iterate in insertion order: evict the oldest)
    this.trim(this.byId, 400);
    this.trim(this.byCode, 400);
    this.trim(this.byUsername, 150);
    if (this.sponsoredCodes.size > 400) {
      const oldest = this.sponsoredCodes.values().next().value;
      if (oldest) this.sponsoredCodes.delete(oldest);
    }

    for (const cb of this.listeners) {
      try {
        cb();
      } catch {
        // Ignore
      }
    }
  }

  /** True when the API payload marked this post as an ad (set by the interceptor). */
  public static isSponsoredShortcode(code: string): boolean {
    return this.sponsoredCodes.has(code);
  }

  private static trim<K, V>(map: Map<K, V>, max: number): void {
    while (map.size > max) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  }

  public static onUpdate(cb: () => void): () => void {
    this.listeners.push(cb);
    return () => {
      this.listeners = this.listeners.filter((fn) => fn !== cb);
    };
  }

  /**
   * Resolves the most accurate ExtractedMediaData for a given <video> element,
   * falling back to live DOM scraping so features never break.
   */
  public static resolveForVideo(video: HTMLVideoElement): ExtractedMediaData {
    if (!Platform.isInstagram()) return this.genericFromPage(video);
    const path = location.pathname;

    // 1. Direct Story URL: /stories/{username}/{storyPk}/
    const storyMatch = path.match(/^\/stories\/([^/]+)(?:\/(\d+))?/);
    if (storyMatch) {
      const uname = storyMatch[1].toLowerCase();
      const storyId = storyMatch[2];
      if (storyId && this.byId.has(storyId)) {
        return this.byId.get(storyId)!;
      }
      const userItems = this.byUsername.get(uname);
      if (userItems && userItems.length > 0) {
        return userItems[0];
      }
    }

    // 2. Direct Reel / Post URL: /reels/{code}/ or /reel/{code}/ or /p/{code}/
    const codeMatch = path.match(/^\/(?:reels?|p)\/([A-Za-z0-9_-]+)/);
    if (codeMatch && codeMatch[1] && codeMatch[1] !== 'videos' && codeMatch[1] !== 'audio') {
      const found = this.byCode.get(codeMatch[1]);
      if (found) return found;
    }

    // 3. Inspect closest card / article container for post links or @username
    const card = this.findCardRoot(video);
    if (card) {
      const postLink = card.querySelector<HTMLAnchorElement>('a[href*="/reel/"], a[href*="/p/"]');
      if (postLink) {
        const m = postLink.getAttribute('href')?.match(/\/(?:reel|p)\/([A-Za-z0-9_-]+)/);
        if (m && m[1] && this.byCode.has(m[1])) {
          return this.byCode.get(m[1])!;
        }
      }

      // Match by author username inside the card
      const username = this.extractUsernameFromCard(card);
      if (username) {
        const list = this.byUsername.get(username.toLowerCase());
        if (list && list.length > 0) {
          const vidCandidate = list.find((item) => item.mediaType === 'video') || list[0];
          return vidCandidate;
        }
      }
    }

    // 4. Fallback: synthesize metadata directly from the live DOM
    return this.scrapeFallbackFromDom(video, card);
  }

  /** Other platforms: no intercepted API data, so describe the video from the page itself. */
  private static genericFromPage(video: HTMLVideoElement): ExtractedMediaData {
    const meta = (name: string) =>
      document.querySelector<HTMLMetaElement>(`meta[property="${name}"], meta[name="${name}"]`)?.content || '';
    const container = video.closest('article, [data-testid="tweet"], [role="article"]') as HTMLElement | null;
    const localText = (container?.innerText || '').trim().slice(0, 1500);
    const caption = localText || meta('og:description') || meta('description') || document.title;
    const author =
      container?.querySelector<HTMLAnchorElement>('a[href^="/"][role="link"]')?.getAttribute('href')?.split('/')[1] ||
      meta('og:site_name') ||
      location.hostname.replace(/^www\./, '');
    const src = video.currentSrc || video.src || '';
    return {
      id: `page_${location.pathname}_${Math.round(video.duration || 0)}`,
      mediaType: 'video',
      videoUrl: /^https:\/\//.test(src) ? src : undefined,
      caption: `${meta('og:title') || document.title}\n${caption}`.trim(),
      owner: { pk: '', username: author },
      taggedUsers: [],
      hashtags: (caption.match(/#[\p{L}\p{N}_]+/gu) || []).map((h) => h.slice(1)),
      locations: [],
    };
  }

  private static findCardRoot(video: HTMLVideoElement): HTMLElement | null {
    const article = video.closest('article');
    if (article) return article;

    let curr: HTMLElement | null = video.parentElement;
    for (let i = 0; i < 9 && curr && curr !== document.body; i++) {
      if (curr.querySelector('a[href^="/"]')) {
        const rect = curr.getBoundingClientRect();
        if (rect.height >= video.clientHeight * 0.8 && rect.height <= window.innerHeight * 1.15) {
          return curr;
        }
      }
      curr = curr.parentElement;
    }
    return video.parentElement;
  }

  private static extractUsernameFromCard(card: HTMLElement): string | null {
    const reserved = new Set(['reels', 'reel', 'p', 'explore', 'stories', 'direct', 'accounts', 'audio']);
    const links = card.querySelectorAll<HTMLAnchorElement>('a[href^="/"]');
    for (const a of links) {
      const href = a.getAttribute('href') || '';
      const m = href.match(/^\/([A-Za-z0-9._]{1,30})\/?$/);
      if (m && m[1] && !reserved.has(m[1].toLowerCase())) {
        return m[1];
      }
    }
    return null;
  }

  private static scrapeFallbackFromDom(video: HTMLVideoElement, card: HTMLElement | null): ExtractedMediaData {
    const username = (card && this.extractUsernameFromCard(card)) || 'instagram_user';
    let caption = '';
    if (card) {
      const spans = card.querySelectorAll('span[dir="auto"], h1');
      spans.forEach((s) => {
        const txt = s.textContent?.trim() || '';
        if (txt.length > caption.length && txt !== username) {
          caption = txt;
        }
      });
    }

    const src = video.currentSrc || video.src || '';
    const directVideoUrl = src.startsWith('http') && !src.startsWith('blob:') ? src : undefined;

    return {
      id: `dom_${username}_${Math.round(video.duration || 0)}`,
      mediaType: 'video',
      videoUrl: directVideoUrl,
      caption,
      owner: {
        pk: '',
        username,
      },
      taggedUsers: [],
      hashtags: (caption.match(/#[\p{L}\p{N}_]+/gu) || []).map((h) => h.slice(1)),
      locations: [],
    };
  }
}
