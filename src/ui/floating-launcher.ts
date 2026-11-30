import { SettingsManager } from '../core/settings';
import { I18n } from '../core/i18n';
import { requestSidePanel } from './open-side-panel';

/**
 * Floating side handle that opens the SocialMod Chrome Side Panel on the
 * current tab. If Chrome rejects `sidePanel.open` (e.g. user-gesture policy),
 * falls back to an embedded iframe pointing at `sidepanel/index.html`.
 */
export class FloatingLauncher {
  private static host: HTMLElement | null = null;
  private static shadow: ShadowRoot | null = null;
  private static handle: HTMLButtonElement | null = null;
  private static panel: HTMLElement | null = null;
  private static iframe: HTMLIFrameElement | null = null;
  private static isOpen = false;
  private static readonly POS_KEY = '__instamod_launcher_y__';

  public static init(): void {
    this.mount();
    this.applyEnabled();
    SettingsManager.onChange(() => this.applyEnabled());
  }

  public static close(): void {
    this.isOpen = false;
    this.panel?.classList.remove('open');
    this.handle?.classList.remove('active');
  }

  private static toggle(): void {
    if (this.isOpen) return this.close();
    requestSidePanel(
      { onOpened: () => this.close() },
      () => this.openEmbeddedFallback()
    );
  }

  public static openEmbeddedFallback(
    view?: 'now' | 'radar' | 'stories' | 'library' | 'create' | 'ai' | 'settings',
    subTab?: string
  ): void {
    if (view && typeof chrome !== 'undefined' && chrome.storage?.local) {
      const patch: Record<string, string> = { sidepanelView: view };
      if (view === 'library' && subTab) patch.sidepanelLibraryTab = subTab;
      if (view === 'settings' && subTab) patch.sidepanelSettingsTab = subTab;
      chrome.storage.local.set(patch).catch(() => {});
      chrome.runtime?.sendMessage?.({ action: 'SIDE_PANEL_SHOW', view, subTab }).catch(() => {});
    }
    this.isOpen = true;
    // Fallback embeds the Side Panel page itself in embedded mode (Section 5)
    if (this.iframe && !this.iframe.src) {
      this.iframe.src = chrome.runtime.getURL('sidepanel/index.html');
    }
    this.positionPanel();
    this.panel?.classList.add('open');
    this.handle?.classList.add('active');
  }

  private static applyEnabled(): void {
    if (!this.host) return;
    const on = SettingsManager.get().floatingLauncher;
    this.host.style.display = on ? '' : 'none';
    if (!on) this.close();
    if (this.handle) {
      this.handle.title = I18n.isRtl() ? 'إعدادات SocialMod' : 'SocialMod settings';
    }
  }

  private static mount(): void {
    this.host = document.createElement('div');
    this.host.id = 'instamod-launcher';
    this.shadow = this.host.attachShadow({ mode: 'open' });
    this.shadow.innerHTML = `
      <style>
        :host { all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483645; }
        .handle {
          position: fixed; right: 0; width: 34px; height: 44px; border: none; padding: 0;
          border-radius: 12px 0 0 12px; cursor: pointer; pointer-events: auto;
          background: rgba(22, 22, 26, 0.82); border: 1px solid rgba(255,255,255,0.12); border-right: none;
          backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
          display: flex; align-items: center; justify-content: center;
          box-shadow: 0 6px 22px rgba(0,0,0,0.35);
          transform: translateX(10px); transition: transform 160ms ease, background 160ms ease;
          touch-action: none;
        }
        .handle:hover, .handle.active { transform: translateX(0); background: rgba(30, 30, 36, 0.95); }
        .mark {
          width: 20px; height: 20px; border-radius: 6px;
          background: linear-gradient(135deg, #f58529 0%, #dd2a7b 52%, #8134af 100%);
          display: flex; align-items: center; justify-content: center;
        }
        .mark svg { width: 12px; height: 12px; color: #fff; }
        .panel {
          position: fixed; right: 44px; width: 372px; max-width: calc(100vw - 60px);
          height: min(640px, calc(100vh - 32px));
          border-radius: 16px; overflow: hidden; pointer-events: auto;
          background: #0c0c0e; border: 1px solid rgba(255,255,255,0.12);
          box-shadow: 0 24px 70px rgba(0,0,0,0.55);
          opacity: 0; transform: translateX(12px) scale(0.98); visibility: hidden;
          transition: opacity 160ms ease, transform 180ms ease, visibility 0s linear 180ms;
        }
        .panel.open { opacity: 1; transform: none; visibility: visible; transition: opacity 160ms ease, transform 180ms ease; }
        iframe { width: 100%; height: 100%; border: 0; display: block; background: #0c0c0e; color-scheme: dark; }
        @media (prefers-reduced-motion: reduce) { .handle, .panel { transition: none; } }
      </style>
      <button class="handle" type="button" aria-label="SocialMod">
        <span class="mark">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l10.5-6.5L8 5.5z"/></svg>
        </span>
      </button>
      <div class="panel" role="dialog" aria-label="SocialMod">
        <iframe title="SocialMod" allow="clipboard-write"></iframe>
      </div>
    `;
    this.handle = this.shadow.querySelector('.handle');
    this.panel = this.shadow.querySelector('.panel');
    this.iframe = this.shadow.querySelector('iframe');

    this.restorePosition();
    this.bindDrag();

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen) this.close();
    });
    // Click anywhere outside the panel closes it
    document.addEventListener(
      'pointerdown',
      (e) => {
        if (this.isOpen && this.host && !e.composedPath().includes(this.host)) this.close();
      },
      true
    );
    window.addEventListener('resize', () => {
      this.restorePosition();
      this.positionPanel();
    });

    const attach = () => {
      if (this.host && !this.host.isConnected && document.body) document.body.appendChild(this.host);
    };
    attach();
    setInterval(attach, 2000);
  }

  /** Vertical drag; a press without movement counts as a click. */
  private static bindDrag(): void {
    const h = this.handle!;
    let startY = 0;
    let startTop = 0;
    let moved = false;
    h.addEventListener('pointerdown', (e) => {
      startY = e.clientY;
      startTop = h.getBoundingClientRect().top;
      moved = false;
      h.setPointerCapture(e.pointerId);
    });
    h.addEventListener('pointermove', (e) => {
      if (!h.hasPointerCapture(e.pointerId)) return;
      const dy = e.clientY - startY;
      if (Math.abs(dy) > 4) moved = true;
      if (moved) this.setTop(startTop + dy);
    });
    h.addEventListener('pointerup', (e) => {
      if (h.hasPointerCapture(e.pointerId)) h.releasePointerCapture(e.pointerId);
      if (moved) {
        try {
          localStorage.setItem(this.POS_KEY, String(h.getBoundingClientRect().top / window.innerHeight));
        } catch {
          // ignored
        }
        this.positionPanel();
      } else {
        this.toggle();
      }
    });
  }

  private static setTop(px: number): void {
    if (!this.handle) return;
    const clamped = Math.max(12, Math.min(window.innerHeight - 56, px));
    this.handle.style.top = `${clamped}px`;
  }

  private static restorePosition(): void {
    let ratio = 0.42;
    try {
      const saved = parseFloat(localStorage.getItem(this.POS_KEY) || '');
      if (Number.isFinite(saved)) ratio = saved;
    } catch {
      // ignored
    }
    this.setTop(ratio * window.innerHeight);
  }

  /** Keep the panel vertically near the handle but fully on screen. */
  private static positionPanel(): void {
    if (!this.panel || !this.handle) return;
    const panelH = Math.min(640, window.innerHeight - 32);
    const handleMid = this.handle.getBoundingClientRect().top + 22;
    const top = Math.max(16, Math.min(window.innerHeight - panelH - 16, handleMid - panelH / 2));
    this.panel.style.top = `${top}px`;
  }
}
