import { tr, isAr } from './common';

/**
 * Page-level confirm sheet and toast (one shadow host, reused).
 */
export class FeedUi {
  private static host: HTMLElement | null = null;
  private static root: ShadowRoot | null = null;
  private static toastTimer: number | null = null;
  private static pending: ((ok: boolean) => void) | null = null;

  private static ensure(): ShadowRoot {
    if (this.root && this.host?.isConnected) return this.root;
    this.host = document.createElement('div');
    this.host.id = 'instamod-feed-ui';
    this.root = this.host.attachShadow({ mode: 'open' });
    this.root.innerHTML = `
      <style>
        :host { all: initial; position: fixed; inset: 0; z-index: 2147483644; pointer-events: none;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans Arabic", sans-serif; }
        .scrim { position: fixed; inset: 0; background: rgba(0,0,0,0.45); opacity: 0; transition: opacity 140ms ease; pointer-events: none; }
        .scrim.open { opacity: 1; pointer-events: auto; }
        .sheet { position: fixed; left: 50%; top: 50%; width: min(320px, calc(100vw - 32px));
          transform: translate(-50%, -46%) scale(0.98); opacity: 0; pointer-events: none;
          transition: opacity 140ms ease, transform 160ms ease;
          background: #1c1c21; color: #f5f5f7; border: 1px solid rgba(255,255,255,0.12); border-radius: 16px;
          box-shadow: 0 24px 60px rgba(0,0,0,0.5); padding: 18px 16px 14px; text-align: center; }
        .sheet.open { opacity: 1; transform: translate(-50%, -50%); pointer-events: auto; }
        .title { font-size: 15px; font-weight: 600; margin: 0 0 6px; }
        .msg { font-size: 13px; color: #a1a1aa; margin: 0 0 14px; line-height: 1.5; }
        .row { display: flex; gap: 8px; }
        button { flex: 1; font: inherit; font-size: 14px; font-weight: 600; border-radius: 10px; padding: 9px 12px; cursor: pointer; border: 0; }
        .ok { background: #0095f6; color: #fff; }
        .no { background: rgba(255,255,255,0.08); color: #f5f5f7; }
        button:focus-visible { outline: 2px solid #4cb5f9; outline-offset: 2px; }
        .toast { position: fixed; left: 50%; bottom: 28px; transform: translate(-50%, 8px); opacity: 0;
          background: rgba(28,28,33,0.96); color: #f5f5f7; border: 1px solid rgba(255,255,255,0.12);
          padding: 9px 14px; border-radius: 12px; font-size: 13px; max-width: calc(100vw - 32px);
          transition: opacity 140ms ease, transform 160ms ease; pointer-events: none; }
        .toast.show { opacity: 1; transform: translate(-50%, 0); }
        @media (prefers-reduced-motion: reduce) { .scrim, .sheet, .toast { transition: none; } }
      </style>
      <div class="scrim"></div>
      <div class="sheet" role="alertdialog" aria-modal="true">
        <p class="title"></p>
        <p class="msg"></p>
        <div class="row"><button class="no" type="button"></button><button class="ok" type="button"></button></div>
      </div>
      <div class="toast" role="status"></div>`;
    const finish = (ok: boolean) => {
      this.root!.querySelector('.scrim')!.classList.remove('open');
      this.root!.querySelector('.sheet')!.classList.remove('open');
      const p = this.pending;
      this.pending = null;
      p?.(ok);
    };
    this.root.querySelector('.ok')!.addEventListener('click', () => finish(true));
    this.root.querySelector('.no')!.addEventListener('click', () => finish(false));
    this.root.querySelector('.scrim')!.addEventListener('click', () => finish(false));
    this.root.querySelector('.sheet')!.addEventListener('keydown', (e: Event) => {
      const k = (e as KeyboardEvent).key;
      if (k === 'Escape') finish(false);
      e.stopPropagation(); // keep Instagram / video shortcuts out while the sheet is open
    });
    (document.body || document.documentElement).appendChild(this.host);
    return this.root;
  }

  /** Resolves true when the user confirms. A second request while open cancels the first. */
  public static confirm(title: string, message = ''): Promise<boolean> {
    const root = this.ensure();
    this.pending?.(false);
    const sheet = root.querySelector('.sheet') as HTMLElement;
    sheet.dir = isAr() ? 'rtl' : 'ltr';
    (root.querySelector('.title') as HTMLElement).textContent = title;
    const msg = root.querySelector('.msg') as HTMLElement;
    msg.textContent = message;
    msg.hidden = !message;
    (root.querySelector('.ok') as HTMLElement).textContent = tr('تأكيد', 'Confirm');
    (root.querySelector('.no') as HTMLElement).textContent = tr('إلغاء', 'Cancel');
    root.querySelector('.scrim')!.classList.add('open');
    sheet.classList.add('open');
    requestAnimationFrame(() => (root.querySelector('.ok') as HTMLButtonElement).focus());
    return new Promise((resolve) => (this.pending = resolve));
  }

  public static toast(text: string, ms = 2200): void {
    const root = this.ensure();
    const el = root.querySelector('.toast') as HTMLElement;
    el.dir = isAr() ? 'rtl' : 'ltr';
    el.textContent = text;
    el.classList.add('show');
    if (this.toastTimer !== null) clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => el.classList.remove('show'), ms);
  }
}
