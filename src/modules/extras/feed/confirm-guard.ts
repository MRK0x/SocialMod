import { extras, tr } from './common';
import { FeedUi } from './ui';

type Kind = 'like' | 'follow' | 'call';

// Labels Instagram uses (English + Arabic UI). Unlike/Unfollow are never guarded.
const LIKE = new Set(['like', 'أعجبني', 'إعجاب']);
const FOLLOW = new Set(['follow', 'follow back', 'متابعة', 'متابعة بالمثل', 'تابع']);
const CALL_RE = /^(audio call|video call|start (an )?audio call|start (a )?video call|مكالمة صوتية|مكالمة فيديو|اتصال صوتي|اتصال فيديو)$/i;

/**
 * Asks before liking, following or calling. The click is stopped in the
 * capture phase and replayed on confirm with a one-shot bypass.
 */
export class ConfirmGuard {
  private static active = false;
  private static bypass: Element | null = null;
  private static lastMediaClick: { el: Element; t: number } | null = null;

  public static start(): void {
    if (this.active) return;
    this.active = true;
    document.addEventListener('click', this.onClick, true);
    document.addEventListener('dblclick', this.onDblClick, true);
  }

  public static stop(): void {
    if (!this.active) return;
    this.active = false;
    document.removeEventListener('click', this.onClick, true);
    document.removeEventListener('dblclick', this.onDblClick, true);
    this.bypass = null;
    this.lastMediaClick = null;
  }

  private static labelOf(el: Element): string {
    const own = el.getAttribute('aria-label') || '';
    const svgLabel = el.querySelector('svg[aria-label]')?.getAttribute('aria-label') || '';
    return (own || svgLabel).trim();
  }

  /** The clickable control and what it does, or null when it is not guarded. */
  private static classify(target: EventTarget | null): { el: HTMLElement; kind: Kind } | null {
    if (!(target instanceof Element)) return null;
    const el = target.closest<HTMLElement>('button, [role="button"], a[role="link"], a');
    if (!el) return null;
    const x = extras();

    const label = this.labelOf(el).toLowerCase();
    if (x.confirmLike && LIKE.has(label)) {
      // Post/reel/story hearts are ≥ 20 px; comment hearts are tiny and left alone
      const icon = el.querySelector('svg') || el;
      const r = icon.getBoundingClientRect();
      if (r.width >= 20 || r.height >= 20) return { el, kind: 'like' };
    }
    if (x.confirmCall && location.pathname.startsWith('/direct/') && CALL_RE.test(this.labelOf(el))) {
      return { el, kind: 'call' };
    }
    if (x.confirmFollow) {
      const text = (el.textContent || '').trim().toLowerCase();
      if (text && text.length <= 20 && FOLLOW.has(text)) return { el, kind: 'follow' };
    }
    return null;
  }

  private static title(kind: Kind): string {
    if (kind === 'like') return tr('تأكيد الإعجاب؟', 'Like this?');
    if (kind === 'follow') return tr('تأكيد المتابعة؟', 'Follow this account?');
    return tr('بدء الاتصال؟', 'Start the call?');
  }

  private static async ask(el: HTMLElement, kind: Kind): Promise<void> {
    if (!(await FeedUi.confirm(this.title(kind)))) return;
    if (!el.isConnected) return;
    this.bypass = el;
    el.click(); // replay once; onClick lets it through
    setTimeout(() => {
      if (this.bypass === el) this.bypass = null;
    }, 1500);
  }

  private static onClick = (e: MouseEvent): void => {
    if (e.button !== 0) return;
    const hit = this.classify(e.target);
    if (hit) {
      if (this.bypass && (this.bypass === hit.el || this.bypass.contains(hit.el))) {
        this.bypass = null;
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      void this.ask(hit.el, hit.kind);
      return;
    }

    // Double-tap like: Instagram may count two quick clicks on the media itself
    if (!extras().confirmLike) return;
    const media = this.mediaOf(e.target);
    if (!media) return;
    const now = performance.now();
    if (this.lastMediaClick && this.lastMediaClick.el === media && now - this.lastMediaClick.t < 320) {
      this.lastMediaClick = null;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.confirmMediaLike(media);
      return;
    }
    this.lastMediaClick = { el: media, t: now };
  };

  private static onDblClick = (e: MouseEvent): void => {
    if (!extras().confirmLike) return;
    const media = this.mediaOf(e.target);
    if (!media) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    this.confirmMediaLike(media);
  };

  /** The post/reel media surface under a click (inside an article or the reels viewer). */
  private static mediaOf(target: EventTarget | null): Element | null {
    if (!(target instanceof Element)) return null;
    if (target.closest('button, [role="button"], a, input, textarea, [contenteditable="true"]')) return null;
    const container = target.closest('article') || (location.pathname.startsWith('/reels') ? document.querySelector('main') : null);
    if (!container) return null;
    const media = target.closest('img, video') || target.closest('div')?.querySelector('img, video');
    if (!media) return null;
    const r = media.getBoundingClientRect();
    return r.width >= 200 && r.height >= 200 ? container : null;
  }

  private static async confirmMediaLike(container: Element): Promise<void> {
    // Already liked (Unlike visible): double-tap does nothing on Instagram either
    const buttons = Array.from(container.querySelectorAll<HTMLElement>('[role="button"], button'));
    const likeBtn = buttons.find((b) => LIKE.has(this.labelOf(b).toLowerCase()) && b.getBoundingClientRect().width >= 20);
    if (!likeBtn) return;
    if (!(await FeedUi.confirm(this.title('like')))) return;
    this.bypass = likeBtn;
    likeBtn.click();
  }
}
