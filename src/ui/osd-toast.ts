import { Icons } from './icons';

export type ToastIconName = 'play' | 'pause' | 'forward' | 'backward' | 'volume' | 'mute' | 'bolt' | 'download';

export class OsdToast {
  private static host: HTMLElement | null = null;
  private static shadow: ShadowRoot | null = null;
  private static pillEl: HTMLElement | null = null;
  private static hideTimer: number | null = null;

  public static showOnVideo(video: HTMLVideoElement, message: string, iconName?: ToastIconName): void {
    this.ensureInit();
    if (!this.pillEl) return;

    const rect = video.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    this.pillEl.style.left = `${cx}px`;
    this.pillEl.style.top = `${cy}px`;

    const svg = this.resolveIcon(iconName);
    this.pillEl.innerHTML = `${svg ? `<span class="ico">${svg}</span>` : ''}<span></span>`;
    (this.pillEl.lastElementChild as HTMLElement).textContent = message;
    this.pillEl.classList.add('visible');

    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
    }
    this.hideTimer = window.setTimeout(() => {
      this.pillEl?.classList.remove('visible');
    }, 680);
  }

  private static resolveIcon(name?: ToastIconName): string {
    switch (name) {
      case 'play':
        return Icons.play;
      case 'pause':
        return Icons.pause;
      case 'forward':
        return Icons.forward;
      case 'backward':
        return Icons.backward;
      case 'volume':
        return Icons.volumeHigh;
      case 'mute':
        return Icons.volumeMute;
      case 'bolt':
        return Icons.bolt;
      case 'download':
        return Icons.download;
      default:
        return '';
    }
  }

  private static ensureInit(): void {
    if (this.host && this.host.isConnected) return;

    this.host = document.createElement('div');
    this.host.id = 'instamod-osd-root';
    this.shadow = this.host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      :host {
        position: fixed !important;
        inset: 0 !important;
        pointer-events: none !important;
        z-index: 2147483645 !important;
        direction: ltr !important;
      }
      .toast-pill {
        position: fixed;
        transform: translate(-50%, -50%) scale(0.92);
        background: rgba(16, 16, 18, 0.78);
        backdrop-filter: blur(18px) saturate(160%);
        -webkit-backdrop-filter: blur(18px) saturate(160%);
        color: #f5f5f7;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
        font-size: 13px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        padding: 8px 14px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45);
        display: inline-flex;
        align-items: center;
        gap: 7px;
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.16s ease, transform 0.16s cubic-bezier(0.2, 0, 0, 1);
      }
      .toast-pill.visible {
        opacity: 1;
        transform: translate(-50%, -50%) scale(1);
      }
      .ico {
        display: inline-flex;
        align-items: center;
      }
      .ico svg {
        width: 15px;
        height: 15px;
      }
    `;

    this.pillEl = document.createElement('div');
    this.pillEl.className = 'toast-pill';

    this.shadow.appendChild(style);
    this.shadow.appendChild(this.pillEl);
    (document.body || document.documentElement).appendChild(this.host);
  }
}
