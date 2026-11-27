import { DomWatch, humanPause, ICONS, makeHost, Throttle, tr } from './common';
import { FeedUi } from './ui';

const MARK = 'data-instamod-comment-tools';
const HIDDEN = 'data-instamod-comment-hidden';
const MATCH = 'data-instamod-comment-match';
const LOAD_MORE_RE = /^(load more comments|view more comments|view all \d+ comments|عرض المزيد من التعليقات|تحميل المزيد من التعليقات|عرض كل التعليقات)$/i;

const CSS = `
  .bar { display: flex; gap: 6px; align-items: center; padding: 8px 4px; }
  .search { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; padding: 6px 10px; border-radius: 10px;
    border: 1px solid rgba(127,127,127,0.3); background: rgba(127,127,127,0.08); color: inherit; }
  input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: inherit; font: inherit; font-size: 13px; }
  button { display: inline-flex; align-items: center; justify-content: center; gap: 4px; border: 1px solid rgba(127,127,127,0.3);
    background: rgba(127,127,127,0.08); color: inherit; border-radius: 8px; padding: 6px 8px; font-size: 12px; font-weight: 600; }
  button[disabled] { opacity: 0.45; cursor: default; }
  .count { font-size: 12px; opacity: 0.75; white-space: nowrap; }
`;

/**
 * On a post page or modal: search inside loaded comments, load all comments,
 * and jump between matches.
 */
export class CommentTools {
  private static active = false;
  private static unwatch: (() => void) | null = null;
  private static throttle = new Throttle(() => this.scan(), 450);
  private static query = '';
  private static matches: HTMLElement[] = [];
  private static cursor = -1;
  private static loading: { cancel: boolean } | null = null;

  public static start(): void {
    if (this.active) return;
    this.active = true;
    this.unwatch = DomWatch.subscribe(() => this.throttle.mark());
    this.throttle.mark();
  }

  public static stop(): void {
    if (!this.active) return;
    this.active = false;
    this.unwatch?.();
    this.throttle.cancel();
    if (this.loading) this.loading.cancel = true;
    this.clearMarks();
    document.querySelectorAll(`[${MARK}]`).forEach((el) => el.remove());
  }

  private static onPostView(): boolean {
    return /^\/(?:[^/]+\/)?(?:p|reel)\/[A-Za-z0-9_-]+/.test(location.pathname);
  }

  /** The scrollable element that holds the comments (several profile links, overflow auto). */
  private static scroller(): HTMLElement | null {
    const scope = document.querySelector('[role="dialog"] article') || document.querySelector('main article') || document.querySelector('[role="dialog"]');
    if (!scope) return null;
    const candidates = Array.from(scope.querySelectorAll<HTMLElement>('div, ul')).filter((el) => {
      const cs = getComputedStyle(el);
      return /(auto|scroll)/.test(cs.overflowY) && el.querySelectorAll('a[href^="/"]').length >= 2;
    });
    // Innermost scroller wins (the comment list, not the whole dialog)
    return candidates.sort((a, b) => b.querySelectorAll('*').length - a.querySelectorAll('*').length).pop() || null;
  }

  /** One element per comment: the ancestor of a username link whose siblings also hold comments. */
  private static blocks(scroller: HTMLElement): HTMLElement[] {
    const out = new Set<HTMLElement>();
    scroller.querySelectorAll<HTMLAnchorElement>('a[href^="/"]').forEach((a) => {
      if (!/^\/[A-Za-z0-9._]{1,30}\/?$/.test(a.getAttribute('href') || '')) return;
      let el: HTMLElement | null = a;
      while (el && el.parentElement && el.parentElement !== scroller) {
        const parent: HTMLElement = el.parentElement;
        const siblingsWithLinks = Array.from(parent.children).filter((c) => c !== el && c.querySelector('a[href^="/"]')).length;
        if (siblingsWithLinks >= 1 && parent.children.length >= 2) break;
        el = parent;
      }
      if (el && el !== scroller) out.add(el);
    });
    return Array.from(out);
  }

  private static scan(): void {
    if (!this.active) return;
    const existing = document.querySelector<HTMLElement>(`[${MARK}]`);
    if (!this.onPostView()) {
      existing?.remove();
      this.clearMarks();
      return;
    }
    const scroller = this.scroller();
    if (!scroller) return;
    if (existing && existing.isConnected && existing.nextElementSibling === scroller) {
      if (this.query) this.applyFilter(existing.shadowRoot!);
      return;
    }
    existing?.remove();

    const { host, root } = makeHost(
      MARK,
      CSS,
      `<div class="bar">
        <label class="search">${ICONS.search}<input type="search" autocomplete="off" spellcheck="false"></label>
        <span class="count" role="status"></span>
        <button type="button" data-act="prev">${ICONS.up}</button>
        <button type="button" data-act="next">${ICONS.down}</button>
        <button type="button" data-act="all">${ICONS.more}<span></span></button>
      </div>`
    );
    const input = root.querySelector('input') as HTMLInputElement;
    input.placeholder = tr('ابحث في التعليقات...', 'Search comments...');
    input.value = this.query;
    (root.querySelector('[data-act="prev"]') as HTMLElement).title = tr('السابق', 'Previous');
    (root.querySelector('[data-act="next"]') as HTMLElement).title = tr('التالي', 'Next');
    (root.querySelector('[data-act="all"] span') as HTMLElement).textContent = tr('تحميل الكل', 'Load all');
    (root.querySelector('.bar') as HTMLElement).dir = document.documentElement.dir || 'auto';

    // Keep Instagram's and our own shortcuts out of the search field
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') this.jump(root, e.shiftKey ? -1 : 1);
    });
    input.addEventListener('input', () => {
      this.query = input.value.trim();
      this.cursor = -1;
      this.applyFilter(root);
    });
    root.querySelector('[data-act="prev"]')!.addEventListener('click', () => this.jump(root, -1));
    root.querySelector('[data-act="next"]')!.addEventListener('click', () => this.jump(root, 1));
    root.querySelector('[data-act="all"]')!.addEventListener('click', () => void this.loadAll(root));
    scroller.before(host);
    this.applyFilter(root);
  }

  private static clearMarks(): void {
    document.querySelectorAll<HTMLElement>(`[${HIDDEN}]`).forEach((el) => {
      el.style.display = '';
      el.removeAttribute(HIDDEN);
    });
    document.querySelectorAll<HTMLElement>(`[${MATCH}]`).forEach((el) => {
      el.style.outline = '';
      el.style.background = '';
      el.removeAttribute(MATCH);
    });
    this.matches = [];
  }

  private static applyFilter(root: ShadowRoot): void {
    const scroller = this.scroller();
    const count = root.querySelector('.count') as HTMLElement;
    this.clearMarks();
    if (!scroller || !this.query) {
      count.textContent = '';
      return;
    }
    const q = this.query.toLowerCase();
    for (const block of this.blocks(scroller)) {
      const text = (block.textContent || '').toLowerCase();
      if (text.includes(q)) {
        block.setAttribute(MATCH, '');
        block.style.background = 'rgba(0,149,246,0.10)';
        this.matches.push(block);
      } else {
        block.setAttribute(HIDDEN, '');
        block.style.display = 'none';
      }
    }
    count.textContent = tr(`${this.matches.length} نتيجة`, `${this.matches.length} found`);
  }

  private static jump(root: ShadowRoot, dir: number): void {
    if (!this.matches.length) return;
    this.cursor = (this.cursor + dir + this.matches.length) % this.matches.length;
    const el = this.matches[this.cursor];
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.style.outline = '2px solid #0095f6';
    setTimeout(() => (el.style.outline = ''), 1400);
    (root.querySelector('.count') as HTMLElement).textContent = `${this.cursor + 1} / ${this.matches.length}`;
  }

  private static findLoadMore(): HTMLElement | null {
    const scope = document.querySelector('[role="dialog"]') || document.querySelector('main');
    if (!scope) return null;
    for (const el of Array.from(scope.querySelectorAll<HTMLElement>('button, [role="button"]'))) {
      const label = (el.getAttribute('aria-label') || el.querySelector('svg[aria-label]')?.getAttribute('aria-label') || el.textContent || '').trim();
      if (LOAD_MORE_RE.test(label) && el.getBoundingClientRect().width > 0) return el;
    }
    return null;
  }

  private static async loadAll(root: ShadowRoot): Promise<void> {
    const btn = root.querySelector('[data-act="all"]') as HTMLButtonElement;
    const label = btn.querySelector('span') as HTMLElement;
    if (this.loading) {
      this.loading.cancel = true;
      return;
    }
    const job = { cancel: false };
    this.loading = job;
    label.textContent = tr('إيقاف', 'Stop');
    let clicks = 0;
    let misses = 0;
    try {
      while (!job.cancel && clicks < 200 && misses < 3) {
        const more = this.findLoadMore();
        if (!more) {
          misses++;
          await humanPause(900, 400);
          continue;
        }
        misses = 0;
        more.click();
        clicks++;
        await humanPause(1000, 600);
      }
    } finally {
      this.loading = null;
      label.textContent = tr('تحميل الكل', 'Load all');
      if (this.query) this.applyFilter(root);
      FeedUi.toast(tr('اكتمل تحميل التعليقات', 'Comments loaded'));
    }
  }
}
