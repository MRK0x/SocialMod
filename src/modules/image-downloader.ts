import { SettingsManager } from '../core/settings';
import { Icons } from '../ui/icons';
import { I18n } from '../core/i18n';

/**
 * Hover download button for photos (posts, carousels, stories, tweets...).
 * Picks the largest candidate from srcset, which is the original CDN rendition.
 */
export class ImageDownloader {
  private static host: HTMLElement | null = null;
  private static btn: HTMLButtonElement | null = null;
  private static target: HTMLImageElement | null = null;
  private static hideTimer: number | null = null;
  private static readonly MIN_SIZE = 220;

  public static init(): void {
    this.mount();
    let scheduled = false;
    let last: PointerEvent | null = null;
    window.addEventListener(
      'pointermove',
      (e) => {
        last = e;
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(() => {
          scheduled = false;
          if (last) this.onPointer(last);
        });
      },
      { passive: true }
    );
    window.addEventListener('scroll', () => this.hide(), { passive: true, capture: true });
  }

  /** Used by the D shortcut when no video is active. */
  public static downloadHovered(): boolean {
    if (!this.target || !this.target.isConnected) return false;
    this.download(this.target);
    return true;
  }

  private static mount(): void {
    this.host = document.createElement('div');
    this.host.id = 'instamod-image-dl';
    const shadow = this.host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host { all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483600; }
        button {
          position: fixed; width: 34px; height: 34px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.18);
          background: rgba(20,20,24,0.72); color: #fff; display: none; align-items: center; justify-content: center;
          cursor: pointer; pointer-events: auto; backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
          transition: background 120ms ease, transform 120ms ease;
        }
        button:hover { background: rgba(0,149,246,0.92); }
        button:active { transform: scale(0.94); }
        button.show { display: inline-flex; }
        svg { width: 17px; height: 17px; }
      </style>
      <button type="button">${Icons.download}</button>`;
    this.btn = shadow.querySelector('button');
    this.btn!.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.target) this.download(this.target);
    });
    this.btn!.addEventListener('pointerenter', () => this.cancelHide());
    this.btn!.addEventListener('pointerleave', () => this.scheduleHide());
    const attach = () => {
      if (this.host && !this.host.isConnected && document.body) document.body.appendChild(this.host);
    };
    attach();
    setInterval(attach, 2000);
  }

  private static onPointer(e: PointerEvent): void {
    if (!SettingsManager.get().imageDownload || !this.btn) return this.hide();
    const path = e.composedPath();
    if (this.host && path.includes(this.host)) return;

    let img: HTMLImageElement | null = null;
    for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
      if (el instanceof HTMLVideoElement) break; // videos have their own HUD download
      if (el instanceof HTMLImageElement) {
        img = el;
        break;
      }
    }
    if (!img || !this.isEligible(img)) return this.scheduleHide();

    this.cancelHide();
    this.target = img;
    const r = img.getBoundingClientRect();
    this.btn.style.left = `${Math.min(window.innerWidth - 44, r.right - 44)}px`;
    this.btn.style.top = `${Math.max(8, r.top + 10)}px`;
    this.btn.title = I18n.isRtl() ? 'تنزيل الصورة بأعلى دقة' : 'Download full-resolution image';
    this.btn.classList.add('show');
  }

  private static isEligible(img: HTMLImageElement): boolean {
    const r = img.getBoundingClientRect();
    if (r.width < this.MIN_SIZE || r.height < this.MIN_SIZE) return false; // skips avatars & icons
    const src = img.currentSrc || img.src;
    return /^https:\/\//.test(src);
  }

  private static bestSource(img: HTMLImageElement): string {
    let best = img.currentSrc || img.src;
    let bestW = img.naturalWidth || 0;
    const srcset = img.getAttribute('srcset') || '';
    for (const part of srcset.split(',')) {
      const [url, size] = part.trim().split(/\s+/);
      const w = parseInt(size || '', 10);
      if (url && Number.isFinite(w) && w > bestW) {
        bestW = w;
        best = url;
      }
    }
    // X serves smaller renditions via ?name=small; ask for the original
    try {
      const u = new URL(best, location.href);
      if (u.hostname === 'pbs.twimg.com' && u.searchParams.has('name')) u.searchParams.set('name', 'orig');
      best = u.href;
    } catch {
      // keep as-is
    }
    return best;
  }

  private static download(img: HTMLImageElement): void {
    const url = this.bestSource(img);
    const ext = /\.png(\?|$)/i.test(url) ? 'png' : /\.webp(\?|$)/i.test(url) ? 'webp' : 'jpg';
    const story = location.pathname.match(/^\/stories\/([^/]+)/);
    const owner = story ? story[1] : location.hostname.replace(/^www\./, '').split('.')[0];
    chrome.runtime.sendMessage({ action: 'DOWNLOAD_MEDIA', url, filename: `${owner}_${Date.now()}.${ext}` });
  }

  private static scheduleHide(): void {
    if (this.hideTimer !== null) return;
    this.hideTimer = window.setTimeout(() => {
      this.hideTimer = null;
      this.hide();
    }, 450);
  }

  private static cancelHide(): void {
    if (this.hideTimer !== null) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  private static hide(): void {
    this.btn?.classList.remove('show');
  }
}
