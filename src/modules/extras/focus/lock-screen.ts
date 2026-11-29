import { I18n } from '../../../core/i18n';
import { sha256Hex } from './time';

export interface LockOptions {
  /** Stable id so repeated show() calls with the same lock do not rebuild the UI */
  id: string;
  title: string;
  message: string;
  /** When set, a passcode field is shown and checked against this SHA-256 hex */
  codeHash?: string;
  onUnlock?: () => void;
  /** Primary escape button */
  backLabel: string;
  onBack: () => void;
}

const L = (ar: string, en: string) => (I18n.isRtl() ? ar : en);

/**
 * Full-page lock (blurred backdrop) in a closed Shadow DOM. While shown it keeps
 * every video on the page paused and muted, and swallows keyboard input so
 * Instagram shortcuts (and ours) cannot start playback behind it.
 */
export class LockScreen {
  private static host: HTMLElement | null = null;
  private static currentId = '';
  private static muteTimer: number | null = null;
  /** Media we muted, so hide() can give the user's sound back */
  private static mutedByUs = new Set<HTMLMediaElement>();

  public static isShown(): boolean {
    return !!this.host?.isConnected;
  }

  public static shownId(): string {
    return this.isShown() ? this.currentId : '';
  }

  public static show(opts: LockOptions): void {
    if (this.isShown() && this.currentId === opts.id) return;
    this.hide();
    this.currentId = opts.id;

    const host = document.createElement('div');
    host.id = 'instamod-focus-lock';
    const shadow = host.attachShadow({ mode: 'closed' });
    const rtl = I18n.isRtl();
    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        .backdrop {
          position: fixed; inset: 0; z-index: 2147483640;
          background: rgba(8, 8, 10, 0.72);
          backdrop-filter: blur(22px) saturate(0.8); -webkit-backdrop-filter: blur(22px) saturate(0.8);
          display: flex; align-items: center; justify-content: center;
          font: 14px/1.5 system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif; color: #f5f5f7;
        }
        .card {
          width: min(360px, calc(100vw - 40px)); box-sizing: border-box;
          padding: 24px 22px 20px; border-radius: 18px;
          background: rgba(24, 24, 28, 0.92); border: 1px solid rgba(255, 255, 255, 0.12);
          box-shadow: 0 24px 70px rgba(0, 0, 0, 0.5); text-align: center;
        }
        .icon { width: 44px; height: 44px; margin: 0 auto 12px; border-radius: 12px;
          background: rgba(255, 255, 255, 0.08); display: flex; align-items: center; justify-content: center; }
        .icon svg { width: 22px; height: 22px; }
        h2 { margin: 0 0 6px; font-size: 17px; font-weight: 600; }
        p { margin: 0 0 16px; color: #c7c7cc; font-size: 13.5px; }
        input {
          width: 100%; box-sizing: border-box; padding: 10px 12px; margin-bottom: 8px;
          border-radius: 10px; border: 1px solid rgba(255, 255, 255, 0.16); background: rgba(255, 255, 255, 0.06);
          color: #fff; font: inherit; font-size: 16px; text-align: center; letter-spacing: 0.2em; outline: none;
        }
        input:focus { border-color: #0095f6; }
        .err { min-height: 18px; margin: 0 0 8px; color: #ff6b6b; font-size: 12.5px; }
        .row { display: flex; gap: 8px; }
        button { flex: 1; border: 0; border-radius: 10px; padding: 10px 12px; font: inherit; font-weight: 600; cursor: pointer; }
        .primary { background: #0095f6; color: #fff; }
        .ghost { background: rgba(255, 255, 255, 0.08); color: #f5f5f7; border: 1px solid rgba(255, 255, 255, 0.14); }
        button:focus-visible, input:focus-visible { outline: 2px solid #4cb5f9; outline-offset: 2px; }
        [hidden] { display: none !important; }
      </style>
      <div class="backdrop" role="dialog" aria-modal="true" dir="${rtl ? 'rtl' : 'ltr'}">
        <div class="card">
          <div class="icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <rect x="5" y="11" width="14" height="10" rx="2.5"></rect><path d="M8 11V8a4 4 0 0 1 8 0v3"></path>
            </svg>
          </div>
          <h2 class="title"></h2>
          <p class="msg"></p>
          <form class="code-form" hidden>
            <input type="password" inputmode="numeric" autocomplete="off" />
            <div class="err" aria-live="polite"></div>
          </form>
          <div class="row">
            <button type="button" class="primary unlock" hidden></button>
            <button type="button" class="ghost back"></button>
          </div>
        </div>
      </div>`;

    const $ = <T extends Element>(sel: string) => shadow.querySelector(sel) as T;
    $<HTMLElement>('.title').textContent = opts.title;
    $<HTMLElement>('.msg').textContent = opts.message;
    const back = $<HTMLButtonElement>('.back');
    back.textContent = opts.backLabel;
    back.addEventListener('click', () => opts.onBack());

    const form = $<HTMLFormElement>('.code-form');
    const input = form.querySelector('input') as HTMLInputElement;
    const err = form.querySelector('.err') as HTMLElement;
    const unlock = $<HTMLButtonElement>('.unlock');
    if (opts.codeHash) {
      form.hidden = false;
      unlock.hidden = false;
      unlock.textContent = L('فتح', 'Unlock');
      input.placeholder = L('الرمز', 'Passcode');
      const tryUnlock = async () => {
        const code = input.value.trim();
        if (!code) return;
        if ((await sha256Hex(code)) === opts.codeHash) {
          err.textContent = '';
          opts.onUnlock?.();
        } else {
          err.textContent = L('الرمز غير صحيح', 'Wrong passcode');
          input.select();
        }
      };
      unlock.addEventListener('click', tryUnlock);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        tryUnlock();
      });
    }

    // Keep keyboard input inside the lock (Instagram and SocialMod shortcuts listen on window)
    const swallow = (e: Event) => e.stopPropagation();
    shadow.addEventListener('keydown', swallow);
    shadow.addEventListener('keyup', swallow);
    shadow.addEventListener('keypress', swallow);

    (document.body || document.documentElement).appendChild(host);
    this.host = host;
    if (opts.codeHash) setTimeout(() => input.focus(), 50);

    // Videos behind the lock must not play or be heard
    const silence = () => {
      document.querySelectorAll('video, audio').forEach((m) => {
        const media = m as HTMLMediaElement;
        if (!media.paused) media.pause();
        if (!media.muted) {
          media.muted = true;
          this.mutedByUs.add(media);
        }
      });
    };
    silence();
    this.muteTimer = window.setInterval(silence, 500);
  }

  public static hide(): void {
    if (this.muteTimer !== null) {
      clearInterval(this.muteTimer);
      this.muteTimer = null;
    }
    this.host?.remove();
    this.host = null;
    this.currentId = '';
    this.mutedByUs.forEach((m) => {
      if (m.isConnected) m.muted = false;
    });
    this.mutedByUs.clear();
  }
}
