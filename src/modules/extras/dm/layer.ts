import { I18n } from '../../../core/i18n';

/**
 * One fixed, pointer-transparent Shadow-DOM layer for all DM tool controls.
 * Controls are positioned over Instagram's elements by their screen rects, so
 * nothing is inserted into Instagram's React tree (which would break or be
 * wiped on re-render).
 */
export class DmLayer {
  private static host: HTMLElement | null = null;
  private static root: HTMLElement | null = null;

  public static ensure(): HTMLElement {
    if (this.root && this.host?.isConnected) return this.root;
    this.host = document.createElement('div');
    this.host.id = 'instamod-dm-tools';
    const shadow = this.host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        .root { position: fixed; inset: 0; pointer-events: none; z-index: 2147483600;
          font: 13px/1.4 system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif; color: #f5f5f7; }
        .ctl { position: fixed; pointer-events: auto; }
        .btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 30px; min-width: 30px;
          padding: 0 10px; border-radius: 15px; border: 1px solid rgba(255,255,255,0.16); cursor: pointer;
          background: rgba(22,22,26,0.82); color: #f5f5f7; font: inherit; font-size: 12.5px;
          backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); box-shadow: 0 4px 14px rgba(0,0,0,0.3); }
        .btn.icon { padding: 0; width: 30px; }
        .btn:hover { background: rgba(0,149,246,0.9); }
        .btn:focus-visible, input:focus-visible { outline: 2px solid #4cb5f9; outline-offset: 2px; }
        .btn svg { width: 15px; height: 15px; flex: none; }
        .bar { display: flex; gap: 6px; }
        .pop { padding: 12px; border-radius: 14px; width: 250px; box-sizing: border-box;
          background: rgba(24,24,28,0.97); border: 1px solid rgba(255,255,255,0.14); box-shadow: 0 16px 40px rgba(0,0,0,0.45); }
        .pop label { display: block; font-size: 12px; color: #c7c7cc; margin-bottom: 6px; }
        .pop input { width: 100%; box-sizing: border-box; padding: 8px 10px; border-radius: 9px; border: 1px solid rgba(255,255,255,0.16);
          background: rgba(255,255,255,0.06); color: #fff; font: inherit; outline: none; margin-bottom: 8px; }
        .pop .row { display: flex; gap: 6px; }
        .pop .row .btn { flex: 1; }
        [hidden] { display: none !important; }
      </style>
      <div class="root" dir="${I18n.isRtl() ? 'rtl' : 'ltr'}"></div>`;
    this.root = shadow.querySelector('.root');
    // Typing in our inputs must not reach Instagram / SocialMod shortcuts
    shadow.addEventListener('keydown', (e) => e.stopPropagation());
    (document.body || document.documentElement).appendChild(this.host);
    return this.root!;
  }

  /** Get or create a control element by key. */
  public static control(key: string, build: (el: HTMLElement) => void): HTMLElement {
    const root = this.ensure();
    let el = root.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
    if (!el) {
      el = document.createElement('div');
      el.className = 'ctl';
      el.dataset.key = key;
      build(el);
      root.appendChild(el);
    }
    return el;
  }

  public static place(el: HTMLElement, left: number, top: number): void {
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
    el.hidden = false;
  }

  /** Remove controls with this key prefix that were not touched in the current pass. */
  public static prune(prefix: string, keep: Set<string>): void {
    if (!this.root) return;
    this.root.querySelectorAll<HTMLElement>('.ctl').forEach((el) => {
      const k = el.dataset.key || '';
      if (k.startsWith(prefix) && !keep.has(k)) el.remove();
    });
  }

  public static hideAll(): void {
    this.root?.querySelectorAll<HTMLElement>('.ctl').forEach((el) => (el.hidden = true));
  }

  public static destroy(): void {
    this.host?.remove();
    this.host = null;
    this.root = null;
  }
}

export const L = (ar: string, en: string) => (I18n.isRtl() ? ar : en);

export const ICONS = {
  download:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/></svg>',
  pencil:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="m13.5 6.5 4 4"/></svg>',
  image:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/></svg>',
};
