import { SettingsManager } from '../core/settings';
import { MediaRegistry } from '../core/media-registry';
import { Diagnostics } from '../core/diagnostics';

type HiddenKind = 'ad' | 'suggested';

const HIDDEN_ATTR = 'data-instamod-hidden';
const SPONSORED_LABELS = new Set(['Sponsored', 'ممول', 'إعلان ممول']);
const SUGGESTED_LABELS = ['Suggested for you', 'مقترحة لك', 'Suggested posts', 'Reels you might like'];
const THROTTLE_MS = 400;

/**
 * Hides ads and "suggested" blocks.
 * - Ads come first from API payload flags (MediaRegistry), then from an exact
 *   "Sponsored" label in the post header. Captions are never inspected, so a
 *   post that merely mentions the word is never hidden.
 * - The MutationObserver only marks the page dirty; work runs at most every 400 ms.
 */
export class FeedFilter {
  private static dirty = false;
  private static timer: ReturnType<typeof setTimeout> | null = null;
  private static lastAds = false;
  private static lastSuggested = false;

  public static init(): void {
    const observer = new MutationObserver(() => this.schedule());
    observer.observe(document.body || document.documentElement, { childList: true, subtree: true });

    MediaRegistry.onUpdate(() => this.schedule());

    SettingsManager.onChange((s) => {
      if (s.blockAds !== this.lastAds || s.blockSuggestedPosts !== this.lastSuggested) {
        if (!s.blockAds) this.restore('ad');
        if (!s.blockSuggestedPosts) this.restore('suggested');
        this.schedule();
      }
    });

    this.schedule();
  }

  private static schedule(): void {
    this.dirty = true;
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.dirty) return;
      this.dirty = false;
      const run = () => this.process();
      if ('requestIdleCallback' in window) {
        (window as any).requestIdleCallback(run, { timeout: 300 });
      } else {
        run();
      }
    }, THROTTLE_MS);
  }

  private static process(): void {
    const settings = SettingsManager.get();
    this.lastAds = settings.blockAds;
    this.lastSuggested = settings.blockSuggestedPosts;
    try {
      if (settings.blockAds) this.hideAds();
      if (settings.blockSuggestedPosts) this.hideSuggested();
    } catch (err) {
      Diagnostics.error('FeedFilter', err);
    }
  }

  private static hide(el: HTMLElement, kind: HiddenKind): void {
    if (el.hasAttribute(HIDDEN_ATTR)) return;
    el.setAttribute(HIDDEN_ATTR, kind);
    el.style.setProperty('display', 'none', 'important');
    Diagnostics.bump(kind === 'ad' ? 'adsHidden' : 'suggestedHidden');
  }

  private static restore(kind: HiddenKind): void {
    document.querySelectorAll<HTMLElement>(`[${HIDDEN_ATTR}="${kind}"]`).forEach((el) => {
      el.removeAttribute(HIDDEN_ATTR);
      el.style.removeProperty('display');
    });
  }

  // ── Ads ──────────────────────────────────────────────────────────────

  private static hideAds(): void {
    document.querySelectorAll<HTMLElement>(`article:not([${HIDDEN_ATTR}])`).forEach((art) => {
      if (this.isSponsoredByPayload(art) || this.hasSponsoredHeaderLabel(art)) {
        this.hide(art, 'ad');
      }
    });
  }

  private static isSponsoredByPayload(art: HTMLElement): boolean {
    const links = art.querySelectorAll<HTMLAnchorElement>('a[href*="/p/"], a[href*="/reel/"]');
    for (const a of links) {
      const m = (a.getAttribute('href') || '').match(/\/(?:p|reel)\/([A-Za-z0-9_-]+)/);
      if (m && MediaRegistry.isSponsoredShortcode(m[1])) return true;
    }
    return false;
  }

  /**
   * Looks only at leaf elements that come before the first image/video in the
   * article (the author header). "Paid partnership" is branded creator content,
   * not an ad, so it is not in the label set.
   */
  private static hasSponsoredHeaderLabel(art: HTMLElement): boolean {
    const firstMedia = art.querySelector('img:not([alt*="profile" i]):not([alt*="الملف الشخصي"]), video');
    const leaves = art.querySelectorAll<HTMLElement>('span, a, div');
    for (const el of leaves) {
      if (firstMedia && el.compareDocumentPosition(firstMedia) & Node.DOCUMENT_POSITION_PRECEDING) {
        break; // reached content after the media: captions live there
      }
      if (el.childElementCount > 0) continue;
      const text = (el.textContent || '').trim();
      if (text && SPONSORED_LABELS.has(text)) return true;
    }
    return false;
  }

  // ── Suggested ────────────────────────────────────────────────────────

  private static hideSuggested(): void {
    const conditions = SUGGESTED_LABELS.map((l) => `normalize-space(text())=${this.xpathLiteral(l)}`).join(' or ');
    const result = document.evaluate(
      `//*[self::span or self::div or self::h2 or self::h3 or self::h4][${conditions}]`,
      document.body,
      null,
      XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,
      null
    );
    for (let i = 0; i < result.snapshotLength; i++) {
      const label = result.snapshotItem(i) as HTMLElement | null;
      if (!label || label.closest(`[${HIDDEN_ATTR}]`)) continue;
      const container = this.findSuggestedContainer(label);
      if (container) this.hide(container, 'suggested');
    }
  }

  /** The nearest block that holds the label plus its carousel/list, without swallowing the feed. */
  private static findSuggestedContainer(label: HTMLElement): HTMLElement | null {
    const article = label.closest('article');
    if (article) return article;

    const feedRoot = document.querySelector('main') || document.body;
    const maxHeight = window.innerHeight * 1.2;
    let curr: HTMLElement | null = label.parentElement;
    let best: HTMLElement | null = null;
    for (let depth = 0; curr && curr !== feedRoot && depth < 8; depth++) {
      const rect = curr.getBoundingClientRect();
      if (rect.height > maxHeight) break;
      if (curr.querySelector('a[href^="/"]') && rect.height > 120) best = curr;
      curr = curr.parentElement;
    }
    return best;
  }

  private static xpathLiteral(s: string): string {
    return s.includes("'") ? `"${s}"` : `'${s}'`;
  }
}
