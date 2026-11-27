import { SettingsManager } from '../core/settings';
import { Diagnostics } from '../core/diagnostics';
import { MediaRegistry } from '../core/media-registry';
import { ReelNavigator } from '../core/reel-navigator';
import { VideoObserver } from '../core/video-observer';
import { VideoVisibility } from '../core/video-visibility';
import { OsdToast } from '../ui/osd-toast';
import { ItemIndex } from '../policy/item-index';
import { MusicCache } from '../policy/music-cache';
import { currentPolicy } from '../policy/settings';
import { describeDecision, evaluate, PolicyDecision, Surface } from '../policy/engine';
import {
  addBlurPill,
  addTilePlaceholder,
  clearEnforcement,
  collapseWithBar,
  ensurePolicyStyles,
} from '../policy/overlay';

const CODE_RE = /\/(?:p|reel|reels)\/([A-Za-z0-9_-]{5,})/;
const REDIRECT_LOG_KEY = '__instamod_following_redirects__';

/**
 * Instagram enforcement of the content policy:
 *  - Home → chronological "Following" feed
 *  - Explore grid tiles → placeholder / blur
 *  - Home feed posts → collapsed bar / blur
 *  - Reels → skip the reel the user is watching
 * Music for the playing video is handled by MusicFilter; here music only
 * matters for tiles/posts when its action is "hide".
 */
export class FeedControl {
  private static running = false;
  private static observer: MutationObserver | null = null;
  private static timer: number | null = null;
  private static urlTimer: number | null = null;
  private static reelsTimer: number | null = null;
  private static dirty = false;
  private static unsubIndex: (() => void) | null = null;
  private static unsubMusic: (() => void) | null = null;
  private static skippedFor = new WeakMap<HTMLVideoElement, string>();

  public static start(): void {
    if (this.running) return;
    this.running = true;
    ensurePolicyStyles();

    this.observer = new MutationObserver(() => this.schedule());
    this.observer.observe(document.body || document.documentElement, { childList: true, subtree: true });
    this.unsubIndex = ItemIndex.onUpdate(() => this.schedule());
    this.unsubMusic = MusicCache.onVerdict(() => this.schedule());
    this.urlTimer = window.setInterval(() => this.checkFollowingRedirect(), 500);
    this.reelsTimer = window.setInterval(() => this.processReels(), 500);
    this.checkFollowingRedirect();
    this.schedule();
  }

  public static stop(): void {
    if (!this.running) return;
    this.running = false;
    this.observer?.disconnect();
    this.observer = null;
    this.unsubIndex?.();
    this.unsubMusic?.();
    this.unsubIndex = this.unsubMusic = null;
    for (const t of [this.urlTimer, this.reelsTimer]) if (t !== null) clearInterval(t);
    this.urlTimer = this.reelsTimer = null;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.undoAll();
  }

  /** Settings changed: re-evaluate everything already on the page. */
  public static refresh(): void {
    if (!this.running) return;
    this.undoAll();
    this.schedule();
  }

  private static schedule(): void {
    this.dirty = true;
    if (this.timer !== null) return;
    this.timer = window.setTimeout(() => {
      this.timer = null;
      if (!this.dirty || !this.running) return;
      this.dirty = false;
      try {
        this.process();
      } catch (err) {
        Diagnostics.error('FeedControl', err);
      }
    }, 400);
  }

  private static lang(): 'ar' | 'en' {
    return SettingsManager.get().language === 'en' ? 'en' : 'ar';
  }

  // ── Following-only home ─────────────────────────────────────────────
  private static checkFollowingRedirect(): void {
    const p = currentPolicy();
    if (!p.feed.followingOnly) return;
    if (location.pathname !== '/' || new URLSearchParams(location.search).has('variant')) return;

    // Loop guard across reloads: at most 3 redirects per minute
    const now = Date.now();
    let log: number[] = [];
    try {
      log = JSON.parse(sessionStorage.getItem(REDIRECT_LOG_KEY) || '[]').filter((t: number) => now - t < 60000);
    } catch {
      log = [];
    }
    if (log.length >= 3) return;
    log.push(now);
    try {
      sessionStorage.setItem(REDIRECT_LOG_KEY, JSON.stringify(log));
    } catch {
      // ignored
    }
    location.replace('/?variant=following');
  }

  // ── Main pass ───────────────────────────────────────────────────────
  private static process(): void {
    const path = location.pathname;
    if (path.startsWith('/explore')) this.processExplore();
    if (path === '/') this.processFeed();
  }

  private static decide(code: string | null, surface: Surface): PolicyDecision | null {
    if (!code) return null;
    const item = ItemIndex.byShortcode(code);
    if (!item) return null; // not captured yet: re-run on the next index update
    const p = currentPolicy();
    const musicVerdict = item.mediaType === 'video' ? MusicCache.get(item.id) : undefined;
    // Music only matters for tiles/posts when it removes them; mutes happen on playback
    const decision = evaluate(item, p, { surface, musicVerdict });
    if (decision.action === 'mute') return null;
    return decision;
  }

  private static processExplore(): void {
    const tiles = document.querySelectorAll<HTMLAnchorElement>('main a[href*="/p/"], main a[href*="/reel/"]');
    tiles.forEach((tile) => {
      if (tile.dataset.imxPolicy === 'revealed') return;
      if (!tile.querySelector('img, video')) return;
      const r = tile.getBoundingClientRect();
      if (r.width < 80 || r.height < 80) return;

      const code = tile.getAttribute('href')?.match(CODE_RE)?.[1] || null;
      const decision = this.decide(code, 'explore');
      const want = decision && decision.action !== 'show' ? decision.action : 'show';
      if ((tile.dataset.imxPolicy || 'show') === want) return;

      clearEnforcement(tile);
      tile.dataset.imxPolicy = want;
      if (want === 'show' || !decision) return;

      const label = describeDecision(decision, this.lang());
      const reveal = () => {
        clearEnforcement(tile);
        tile.dataset.imxPolicy = 'revealed';
      };
      if (want === 'blur') {
        tile.classList.add('imx-blur');
        addBlurPill(tile, label, reveal);
      } else {
        addTilePlaceholder(tile, label, reveal);
      }
      Diagnostics.bump('policyHidden');
    });
  }

  private static processFeed(): void {
    document.querySelectorAll<HTMLElement>('main article').forEach((article) => {
      if (article.dataset.imxPolicy === 'revealed') return;
      const link = article.querySelector<HTMLAnchorElement>('a[href*="/p/"], a[href*="/reel/"]');
      const code = link?.getAttribute('href')?.match(CODE_RE)?.[1] || null;
      const decision = this.decide(code, 'feed');
      const want = decision && decision.action !== 'show' ? decision.action : 'show';
      if ((article.dataset.imxPolicy || 'show') === want) return;

      clearEnforcement(article);
      article.dataset.imxPolicy = want;
      if (want === 'show' || !decision) return;

      const label = describeDecision(decision, this.lang());
      const reveal = () => {
        clearEnforcement(article);
        article.dataset.imxPolicy = 'revealed';
      };
      if (want === 'blur') {
        const media = article.querySelector<HTMLElement>('img[srcset], video')?.parentElement || article;
        article.classList.add('imx-blur');
        addBlurPill(media, label, reveal);
      } else {
        collapseWithBar(article, label, reveal);
        // Never leave a hidden post playing sound in the background
        article.querySelectorAll('video').forEach((v) => {
          v.muted = true;
          v.pause();
        });
      }
      Diagnostics.bump('policyHidden');
    });
  }

  // ── Reels: skip what the rules exclude ─────────────────────────────
  private static processReels(): void {
    if (!ReelNavigator.isReelsContext()) return;
    const video = VideoObserver.getActiveController()?.getVideo();
    if (!video || !VideoVisibility.isUserVisible(video)) return;

    const item = MediaRegistry.resolveForVideo(video);
    if (!item || item.id.startsWith('dom_')) return; // no API data: never skip on guesses
    if (this.skippedFor.get(video) === item.id) return;

    const decision = evaluate(item, currentPolicy(), { surface: 'reels', parts: { content: true, music: false } });
    if (decision.action !== 'skip' && decision.action !== 'hide') return;

    this.skippedFor.set(video, item.id);
    const label = describeDecision(decision, this.lang());
    OsdToast.showOnVideo(video, `${this.lang() === 'ar' ? 'تم التخطي' : 'Skipped'}: ${label}`, 'forward');
    video.muted = true;
    if (ReelNavigator.goToNext(video)) Diagnostics.bump('policyHidden');
  }

  private static undoAll(): void {
    document.querySelectorAll<HTMLElement>('[data-imx-policy]').forEach((el) => {
      clearEnforcement(el);
      delete el.dataset.imxPolicy;
    });
  }
}
