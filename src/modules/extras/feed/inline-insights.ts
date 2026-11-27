import { MediaRegistry } from '../../../core/media-registry';
import { VideoVisibility } from '../../../core/video-visibility';
import { DataHub, EngagementCounts } from './data-hub';
import { compact, DomWatch, ICONS, makeHost, Throttle, tr } from './common';

const MARK = 'data-instamod-insights';
const CODE_RE = /\/(?:p|reel|reels)\/([A-Za-z0-9_-]{5,})/;

const CSS = `
  .line { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; padding: 4px 4px 6px;
    font-size: 12px; color: #a8a8b3; }
  .line.float { padding: 4px 9px; border-radius: 999px; background: rgba(0,0,0,0.5); color: #f5f5f7;
    backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); }
  .it { display: inline-flex; gap: 4px; align-items: center; white-space: nowrap; }
  svg { flex: none; opacity: 0.85; }
`;

/**
 * A compact engagement line under feed posts and on reels, from the counts the
 * interceptor captured (likes, comments, plays, shares, saves).
 */
export class InlineInsights {
  private static active = false;
  private static unwatch: (() => void) | null = null;
  private static unData: (() => void) | null = null;
  private static throttle = new Throttle(() => this.scan(), 400);

  public static start(): void {
    if (this.active) return;
    this.active = true;
    this.unwatch = DomWatch.subscribe(() => this.throttle.mark());
    this.unData = DataHub.onUpdate(() => this.throttle.mark());
    window.addEventListener('scroll', this.onScroll, { passive: true, capture: true });
    this.throttle.mark();
  }

  public static stop(): void {
    if (!this.active) return;
    this.active = false;
    this.unwatch?.();
    this.unData?.();
    this.throttle.cancel();
    window.removeEventListener('scroll', this.onScroll, { capture: true } as any);
    document.querySelectorAll(`[${MARK}]`).forEach((el) => el.remove());
  }

  private static onScroll = (): void => this.throttle.mark();

  private static render(counts: EngagementCounts): string {
    const parts: Array<[string, number | undefined, string]> = [
      [ICONS.heart, counts.likes, tr('إعجاب', 'likes')],
      [ICONS.comment, counts.comments, tr('تعليق', 'comments')],
      [ICONS.play, counts.plays, tr('مشاهدة', 'plays')],
      [ICONS.share, counts.shares, tr('مشاركة', 'shares')],
      [ICONS.save, counts.saves, tr('حفظ', 'saves')],
    ];
    return parts
      .filter(([, n]) => typeof n === 'number')
      .map(([icon, n, label]) => `<span class="it" title="${label}">${icon}<span>${compact(n as number)}</span></span>`)
      .join('');
  }

  /** Writes (or refreshes) a line into a host; numbers only, no page text. */
  private static fill(host: HTMLElement, counts: EngagementCounts, float: boolean): void {
    const html = this.render(counts);
    const sig = html.length + '|' + JSON.stringify(counts);
    if (host.dataset.sig === sig) return;
    host.dataset.sig = sig;
    const line = host.shadowRoot!.querySelector('.line') as HTMLElement;
    line.classList.toggle('float', float);
    line.innerHTML = html; // built only from icons + formatted numbers
    host.style.display = html ? '' : 'none';
  }

  private static scan(): void {
    if (!this.active) return;
    // 1. Feed posts and the post page / modal
    document.querySelectorAll<HTMLElement>('main article, [role="dialog"] article').forEach((article) => {
      const link = Array.from(article.querySelectorAll<HTMLAnchorElement>('a[href]')).find((a) => CODE_RE.test(a.getAttribute('href') || ''));
      const code = link?.getAttribute('href')?.match(CODE_RE)?.[1] || location.pathname.match(CODE_RE)?.[1];
      const counts = code ? DataHub.countsFor(code) : undefined;
      let host = article.querySelector<HTMLElement>(`:scope > [${MARK}], [${MARK}][data-for="${code}"]`);
      if (!counts) return;
      if (!host) {
        host = makeHost(MARK, CSS, '<div class="line"></div>').host;
        host.dataset.for = code || '';
        // Right under Instagram's action bar (the section holding the like button)
        const likeIcon = article.querySelector('svg[aria-label="Like"], svg[aria-label="Unlike"], svg[aria-label="أعجبني"], svg[aria-label="إلغاء الإعجاب"]');
        const bar = likeIcon?.closest('section');
        if (bar?.parentElement) bar.after(host);
        else article.appendChild(host);
      }
      this.fill(host, counts, false);
    });

    // 2. Reels viewer: a small floating line on each visible reel
    if (location.pathname.startsWith('/reels') || location.pathname.startsWith('/reel/')) {
      document.querySelectorAll('video').forEach((video) => {
        if (!VideoVisibility.isUserVisible(video, 0.5)) return;
        const media = MediaRegistry.resolveForVideo(video);
        const counts = DataHub.countsFor(media.shortcode, media.id);
        const parent = video.parentElement;
        if (!counts || !parent) return;
        let host = parent.querySelector<HTMLElement>(`:scope > [${MARK}]`);
        if (!host) {
          host = makeHost(MARK, CSS, '<div class="line"></div>').host;
          host.style.cssText = 'position:absolute;top:12px;inset-inline-end:12px;z-index:3;pointer-events:none;';
          if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
          parent.appendChild(host);
        }
        this.fill(host, counts, true);
      });
    }
  }
}
