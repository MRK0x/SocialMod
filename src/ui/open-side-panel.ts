import { I18n } from '../core/i18n';

const TOOLBAR_HINT_KEY = 'sidepanelToolbarHintShown';

export interface OpenSidePanelOptions {
  view?: 'now' | 'radar' | 'stories' | 'library' | 'create' | 'ai' | 'settings';
  subTab?: string;
  reportKey?: string;
  draftText?: string;
  onOpened?: () => void;
}

let hintInFlight = false;

async function showOneTimeToolbarHint(): Promise<void> {
  if (hintInFlight) return;
  hintInFlight = true;
  try {
    const stored = await chrome.storage.local.get(TOOLBAR_HINT_KEY);
    if (stored?.[TOOLBAR_HINT_KEY]) return;
    await chrome.storage.local.set({ [TOOLBAR_HINT_KEY]: true });

    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'closed' });
    const pill = document.createElement('div');
    const rtl = I18n.isRtl();
    pill.dir = rtl ? 'rtl' : 'ltr';
    pill.textContent = rtl
      ? 'افتح SocialMod من أيقونة شريط الأدوات في الأعلى'
      : 'Open SocialMod from the toolbar icon';
    const style = document.createElement('style');
    style.textContent = `
      div {
        position: fixed;
        top: 16px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 2147483647;
        padding: 8px 14px;
        border-radius: 999px;
        background: rgba(18, 19, 24, 0.94);
        border: 1px solid rgba(255, 255, 255, 0.16);
        color: #f4f5f8;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 12.5px;
        font-weight: 500;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
        pointer-events: none;
      }
    `;
    shadow.append(style, pill);
    (document.body || document.documentElement).appendChild(host);
    window.setTimeout(() => host.remove(), 4200);
  } catch {
    // Ignore storage/DOM race
  } finally {
    hintInFlight = false;
  }
}

/**
 * Requests the background worker to open Chrome's native Side Panel on the
 * given view. If Chrome rejects `sidePanel.open` (e.g. user-gesture policy or
 * older Chromium), runs `fallback()` and shows a one-time toolbar hint.
 */
export function requestSidePanel(opts: OpenSidePanelOptions, fallback: () => void): void {
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
    fallback();
    return;
  }

  chrome.runtime
    .sendMessage({
      action: 'OPEN_SIDE_PANEL',
      view: opts.view,
      subTab: opts.subTab,
      reportKey: opts.reportKey,
      draftText: opts.draftText,
    })
    .then((res) => {
      if (res?.ok) {
        opts.onOpened?.();
      } else {
        fallback();
        void showOneTimeToolbarHint();
      }
    })
    .catch(() => {
      fallback();
      void showOneTimeToolbarHint();
    });
}
