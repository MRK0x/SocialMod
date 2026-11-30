import { ExtractedMediaData } from '../types';
import { Platform } from './platform';

function shortcodeToPkSafe(code: string): string | null {
  if (!code || code.length < 5 || code.length > 16) return null;
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let n = 0n;
  for (const ch of code.slice(0, 11)) {
    const i = abc.indexOf(ch);
    if (i < 0) return null;
    n = n * 64n + BigInt(i);
  }
  return n > 0n ? n.toString() : null;
}

function mergeMedia(prev: ExtractedMediaData | undefined, next: ExtractedMediaData): ExtractedMediaData {
  if (!prev) return next;
  return {
    ...prev,
    ...next,
    shortcode: next.shortcode || prev.shortcode,
    code: next.code || prev.code || next.shortcode || prev.shortcode,
    videoUrl: next.videoUrl || prev.videoUrl,
    imageUrl: next.imageUrl || prev.imageUrl,
    carouselUrls: next.carouselUrls?.length ? next.carouselUrls : prev.carouselUrls,
    caption: next.caption || prev.caption,
    owner: next.owner?.username ? { ...prev.owner, ...next.owner } : prev.owner || next.owner,
    taggedUsers: next.taggedUsers?.length ? next.taggedUsers : prev.taggedUsers || [],
    hashtags: next.hashtags?.length ? next.hashtags : prev.hashtags || [],
    locations: next.locations?.length ? next.locations : prev.locations || [],
    audioTitle: next.audioTitle || prev.audioTitle,
    audioArtist: next.audioArtist || prev.audioArtist,
    audioUrl: next.audioUrl || prev.audioUrl,
    subtitlesUrl: next.subtitlesUrl || prev.subtitlesUrl,
    audioTrackUrl: next.audioTrackUrl || prev.audioTrackUrl,
    isSponsored: Boolean(prev.isSponsored || next.isSponsored) || undefined,
    extraCounts: next.extraCounts || prev.extraCounts ? { ...(prev.extraCounts || {}), ...(next.extraCounts || {}) } : undefined,
  };
}

export class MediaRegistry {
  private static byId = new Map<string, ExtractedMediaData>();
  private static byCode = new Map<string, ExtractedMediaData>();
  private static byUsername = new Map<string, ExtractedMediaData[]>();
  private static listeners: Array<() => void> = [];
  private static sponsoredCodes = new Set<string>();

  public static register(rawMedia: ExtractedMediaData): void {
    if (!rawMedia || typeof rawMedia.id !== 'string' || !rawMedia.id) return;

    const cleanId = rawMedia.id.split('_')[0];
    const prev =
      (rawMedia.shortcode ? this.byCode.get(rawMedia.shortcode) : undefined) ||
      this.byId.get(cleanId) ||
      this.byId.get(rawMedia.id);
    const media = mergeMedia(prev, rawMedia);

    this.byId.delete(media.id);
    this.byId.delete(cleanId);
    this.byId.set(media.id, media);
    this.byId.set(cleanId, media);

    if (media.shortcode) {
      this.byCode.delete(media.shortcode);
      this.byCode.set(media.shortcode, media);
      if (media.isSponsored) this.sponsoredCodes.add(media.shortcode);
    }

    if (media.owner?.username) {
      const uname = media.owner.username.toLowerCase();
      const existing = this.byUsername.get(uname) || [];
      const filtered = existing.filter((m) => m.id !== media.id && m.id.split('_')[0] !== cleanId);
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

  public static getByCode(code: string): ExtractedMediaData | undefined {
    return this.byCode.get(code);
  }

  public static getById(id: string): ExtractedMediaData | undefined {
    return this.byId.get(id.split('_')[0]) || this.byId.get(id);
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
   * Resolves ExtractedMediaData for any post container (<article>, modal, Reel card)
   * covering Photos, Carousels, and Videos alike.
   */
  public static resolveForElement(el: HTMLElement): ExtractedMediaData | null {
    if (!Platform.isInstagram()) {
      const v = el instanceof HTMLVideoElement ? el : el.querySelector('video');
      return v ? this.genericFromPage(v) : null;
    }

    const card = (el.closest('article') as HTMLElement | null) || el;
    const shortcode = this.extractShortcode(card);

    // 1. Exact intercepted match by shortcode
    if (shortcode && this.byCode.has(shortcode)) {
      const hit = this.byCode.get(shortcode)!;
      return this.enrichWithDomImages(hit, card);
    }

    // 2. Direct page URL shortcode (/p/{code}/ or /reel/{code}/ or /reels/{code}/)
    const pathMatch = location.pathname.match(/^\/(?:[^/]+\/)?(?:reels?|p)\/([A-Za-z0-9_-]+)/);
    const urlCode = pathMatch && pathMatch[1] !== 'videos' && pathMatch[1] !== 'audio' ? pathMatch[1] : undefined;
    if (urlCode && (!card.closest('main') || card.closest('[role="dialog"]') || /^\/(?:reels?|p)\//.test(location.pathname))) {
      if (this.byCode.has(urlCode)) {
        return this.enrichWithDomImages(this.byCode.get(urlCode)!, card);
      }
    }

    // 3. If it contains a video, use video resolver (and patch shortcode/pk if found)
    const video = el instanceof HTMLVideoElement ? el : card.querySelector('video');
    if (video) {
      const resolved = this.resolveForVideo(video);
      const effectiveCode = resolved.shortcode || shortcode || urlCode;
      if (effectiveCode && (!resolved.id || resolved.id.startsWith('dom_'))) {
        const pk = shortcodeToPkSafe(effectiveCode);
        if (pk) {
          return { ...resolved, id: pk, shortcode: effectiveCode, code: effectiveCode };
        }
      }
      return resolved;
    }

    // 4. Synthesize Photo / Carousel post directly from live DOM + shortcode PK
    const effectiveCode = shortcode || urlCode;
    const domSlides = this.collectCardImages(card);
    if (!effectiveCode && domSlides.length === 0) return null;

    const username = this.extractUsernameFromCard(card) || 'instagram_user';
    // Try matching intercepted non-video item by username if only 1 recent image/carousel matches
    if (!effectiveCode && username !== 'instagram_user') {
      const list = this.byUsername.get(username.toLowerCase());
      const imgHit = list?.find((item) => item.mediaType !== 'video');
      if (imgHit) return this.enrichWithDomImages(imgHit, card);
    }

    const caption = this.scrapeCaptionFromCard(card, username);
    const pk = (effectiveCode && shortcodeToPkSafe(effectiveCode)) || `dom_${effectiveCode || username}_${Date.now()}`;
    const hasCarouselControls =
      domSlides.length > 1 ||
      Boolean(card.querySelector('button[aria-label*="Next" i], button[aria-label*="التالي"], ul li img'));

    return {
      id: pk,
      shortcode: effectiveCode,
      code: effectiveCode,
      mediaType: hasCarouselControls ? 'carousel' : 'image',
      imageUrl: domSlides[0],
      ...(domSlides.length > 1 ? { carouselUrls: domSlides } : {}),
      caption,
      owner: { pk: '', username },
      taggedUsers: [],
      hashtags: (caption.match(/#[\p{L}\p{N}_]+/gu) || []).map((h) => h.slice(1).toLowerCase()),
      locations: [],
      isSponsored: this.hasDomSponsoredBadge(card) || undefined,
    };
  }

  /**
   * Resolves the most accurate ExtractedMediaData for a given <video> element,
   * falling back to live DOM scraping so features never break.
   */
  public static resolveForVideo(video: HTMLVideoElement): ExtractedMediaData {
    if (!Platform.isInstagram()) return this.genericFromPage(video);
    const path = location.pathname;

    // 1. Inspect closest card / article container first (prevents URL mismatch during scroll)
    const card = this.findCardRoot(video);
    if (card) {
      const code = this.extractShortcode(card);
      if (code && this.byCode.has(code)) {
        return this.byCode.get(code)!;
      }
    }

    // 2. Direct Story URL: /stories/{username}/{storyPk}/
    const storyMatch = path.match(/^\/stories\/([^/]+)(?:\/(\d+))?/);
    if (storyMatch) {
      const uname = storyMatch[1].toLowerCase();
      const storyId = storyMatch[2];
      if (storyId && this.byId.has(storyId)) {
        return this.byId.get(storyId)!;
      }
      const userItems = this.byUsername.get(uname);
      if (userItems && userItems.length > 0) {
        return userItems[userItems.length - 1];
      }
    }

    // 3. Direct Reel / Post URL: /reels/{code}/ or /reel/{code}/ or /p/{code}/
    const codeMatch = path.match(/^\/(?:[^/]+\/)?(?:reels?|p)\/([A-Za-z0-9_-]+)/);
    if (codeMatch && codeMatch[1] && codeMatch[1] !== 'videos' && codeMatch[1] !== 'audio') {
      const found = this.byCode.get(codeMatch[1]);
      if (found) return found;
    }

    // 4. Match by author username inside the card
    if (card) {
      const username = this.extractUsernameFromCard(card);
      if (username) {
        const list = this.byUsername.get(username.toLowerCase());
        if (list && list.length > 0) {
          const vidCandidate = list.find((item) => item.mediaType === 'video') || list[0];
          return vidCandidate;
        }
      }
    }

    // 5. Fallback: synthesize metadata directly from the live DOM
    return this.scrapeFallbackFromDom(video, card);
  }

  private static extractShortcode(card: HTMLElement): string | undefined {
    const links = card.querySelectorAll<HTMLAnchorElement>('a[href*="/reel/"], a[href*="/reels/"], a[href*="/p/"]');
    for (const link of links) {
      const m = link.getAttribute('href')?.match(/\/(?:reels?|p)\/([A-Za-z0-9_-]+)/);
      if (m && m[1] && m[1] !== 'videos' && m[1] !== 'audio') return m[1];
    }
    return undefined;
  }

  private static enrichWithDomImages(media: ExtractedMediaData, card: HTMLElement): ExtractedMediaData {
    if (media.mediaType === 'video' || (media.carouselUrls && media.carouselUrls.length > 0 && media.imageUrl)) {
      return media;
    }
    const domSlides = this.collectCardImages(card);
    if (!domSlides.length) return media;
    return {
      ...media,
      imageUrl: media.imageUrl || domSlides[0],
      carouselUrls: media.carouselUrls?.length ? media.carouselUrls : domSlides.length > 1 ? domSlides : undefined,
    };
  }

  public static collectCardImages(card: HTMLElement): string[] {
    const urls: string[] = [];
    const imgs = card.querySelectorAll<HTMLImageElement>('img');
    for (const img of imgs) {
      if (img.closest('header')) continue;
      const alt = (img.alt || '').toLowerCase();
      if (/profile picture|صورة الملف الشخصي|avatar/.test(alt)) continue;
      const w = img.naturalWidth || img.width || img.clientWidth;
      const h = img.naturalHeight || img.height || img.clientHeight;
      if (w > 0 && w < 120 && h > 0 && h < 120) continue;
      const src = img.currentSrc || img.src || '';
      if (src.startsWith('https://') && !urls.includes(src)) {
        urls.push(src);
        if (urls.length >= 6) break;
      }
    }
    return urls;
  }

  private static hasDomSponsoredBadge(card: HTMLElement): boolean {
    const header = card.querySelector('header') || card;
    const spans = header.querySelectorAll('span, div');
    for (let i = 0; i < Math.min(spans.length, 25); i++) {
      const t = (spans[i].textContent || '').trim();
      if (t === 'Sponsored' || t === 'مُموَّل' || t === 'ممول') return true;
    }
    return false;
  }

  private static scrapeCaptionFromCard(card: HTMLElement | null, username: string): string {
    if (!card) return '';
    let caption = '';
    const spans = card.querySelectorAll('h1, span[dir="auto"]');
    spans.forEach((s) => {
      if (s.closest('header')) return;
      const txt = s.textContent?.trim() || '';
      if (txt.length > caption.length && txt !== username && txt.length <= 2500) {
        caption = txt;
      }
    });
    return caption;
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

  public static findCardRoot(video: HTMLElement): HTMLElement | null {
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
    const reserved = new Set(['reels', 'reel', 'p', 'explore', 'stories', 'direct', 'accounts', 'audio', 'watch']);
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
    const caption = this.scrapeCaptionFromCard(card, username);
    const shortcode = card ? this.extractShortcode(card) : undefined;
    const pk = (shortcode && shortcodeToPkSafe(shortcode)) || `dom_${username}_${Math.round(video.duration || 0)}`;

    const src = video.currentSrc || video.src || '';
    const directVideoUrl = src.startsWith('https://') ? src : undefined;

    return {
      id: pk,
      shortcode,
      code: shortcode,
      mediaType: 'video',
      videoUrl: directVideoUrl,
      caption,
      owner: {
        pk: '',
        username,
      },
      taggedUsers: [],
      hashtags: (caption.match(/#[\p{L}\p{N}_]+/gu) || []).map((h) => h.slice(1).toLowerCase()),
      locations: [],
      isSponsored: (card && this.hasDomSponsoredBadge(card)) || undefined,
    };
  }
}
