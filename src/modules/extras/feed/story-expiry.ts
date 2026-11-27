import { DataHub } from './data-hub';
import { DomWatch, isAr, Throttle } from './common';

const MARK = 'data-instamod-expiry';
const WINDOW_MS = 3 * 3600_000;

/**
 * A small badge on story-tray avatars whose story expires within 3 hours,
 * from the tray payload the interceptor captured (expiring_at).
 */
export class StoryExpiry {
  private static active = false;
  private static unwatch: (() => void) | null = null;
  private static unData: (() => void) | null = null;
  private static tick: number | null = null;
  private static throttle = new Throttle(() => this.scan(), 500);

  public static start(): void {
    if (this.active) return;
    this.active = true;
    this.unwatch = DomWatch.subscribe(() => this.throttle.mark());
    this.unData = DataHub.onUpdate(() => this.throttle.mark());
    this.tick = window.setInterval(() => this.throttle.mark(), 60_000);
    this.throttle.mark();
  }

  public static stop(): void {
    if (!this.active) return;
    this.active = false;
    this.unwatch?.();
    this.unData?.();
    if (this.tick !== null) clearInterval(this.tick);
    this.throttle.cancel();
    document.querySelectorAll(`[${MARK}]`).forEach((el) => el.remove());
  }

  private static label(ms: number): string {
    const h = Math.floor(ms / 3600_000);
    const m = Math.max(1, Math.round((ms % 3600_000) / 60_000));
    if (isAr()) {
      if (h >= 3) return '٣ ساعات';
      if (h === 2) return 'ساعتان';
      if (h === 1) return 'ساعة';
      return `${m} د`;
    }
    return h >= 1 ? `${h}h` : `${m}m`;
  }

  /** Username shown under a tray item (Instagram truncates long names with an ellipsis). */
  private static usernameOf(item: Element): string {
    const href = item.closest('a')?.getAttribute('href') || item.querySelector('a[href^="/stories/"]')?.getAttribute('href') || '';
    const fromHref = href.match(/^\/stories\/([^/]+)/)?.[1];
    if (fromHref) return fromHref;
    const spans = Array.from(item.querySelectorAll('span'))
      .map((s) => (s.textContent || '').trim())
      .filter((t) => t && t.length <= 32 && !/\s/.test(t));
    return spans[0] || '';
  }

  private static scan(): void {
    if (!this.active) return;
    const now = Date.now();
    const known = DataHub.trayUsernames();
    if (!known.length) return;

    // Tray candidates: avatar buttons near the top of the home feed (story ring = canvas + img)
    const items = Array.from(document.querySelectorAll<HTMLElement>('main [role="button"], main li, main a[href^="/stories/"]')).filter(
      (el) => {
        if (!el.querySelector('img') || !el.querySelector('canvas, img')) return false;
        const r = el.getBoundingClientRect();
        return r.top < 320 && r.width >= 50 && r.width <= 140 && r.height <= 160;
      }
    );

    for (const item of items) {
      const shown = this.usernameOf(item).replace(/[….]+$/, '').toLowerCase();
      if (!shown) continue;
      const user = known.find((u) => u === shown || (shown.length >= 6 && u.startsWith(shown)));
      const existing = item.querySelector<HTMLElement>(`:scope [${MARK}]`);
      const exp = user ? DataHub.expiryFor(user) : undefined;
      const left = exp ? exp * 1000 - now : -1;
      if (!(left > 0 && left <= WINDOW_MS)) {
        existing?.remove();
        continue;
      }
      const avatar = item.querySelector('img');
      const anchor = avatar?.parentElement;
      if (!anchor) continue;
      let badge = existing;
      if (!badge) {
        badge = document.createElement('span');
        badge.setAttribute(MARK, '');
        badge.style.cssText =
          'position:absolute;bottom:-2px;left:50%;transform:translateX(-50%);z-index:2;pointer-events:none;' +
          'padding:1px 6px;border-radius:999px;background:#ff3b30;color:#fff;border:2px solid var(--ig-primary-background, #000);' +
          'font:700 10px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;white-space:nowrap;';
        if (getComputedStyle(anchor).position === 'static') anchor.style.position = 'relative';
        anchor.appendChild(badge);
      }
      badge.textContent = this.label(left);
      badge.title = isAr() ? 'تنتهي القصة قريباً' : 'Story expires soon';
    }
  }
}
