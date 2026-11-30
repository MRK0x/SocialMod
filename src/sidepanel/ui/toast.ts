import { localizeError } from '../../core/error-i18n';
import type { Language } from '../../types';
import { CopyKey, UI_COPY } from '../copy';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

interface ActiveToast {
  source: { kind: 'key'; key: CopyKey } | { kind: 'error'; raw: unknown };
  tone: ToastTone;
  timer: number;
}

/**
 * Bottom auto-dismissing toast rendered with localized copy (Section 8.2).
 * Re-renders in place if the interface language changes while visible.
 */
export class ToastManager {
  private container: HTMLElement;
  private getLang: () => Language;
  private current: { el: HTMLElement; state: ActiveToast } | null = null;

  constructor(getLang: () => Language) {
    this.getLang = getLang;
    let host = document.getElementById('sp-toast-host');
    if (!host) {
      host = document.createElement('div');
      host.id = 'sp-toast-host';
      host.className = 'sp-toast-host';
      host.setAttribute('aria-live', 'polite');
      document.body.appendChild(host);
    }
    this.container = host;
  }

  public showKey(key: CopyKey, tone: ToastTone = 'success', ms = 2600): void {
    this.present({ kind: 'key', key }, tone, ms);
  }

  public showError(raw: unknown, tone: ToastTone = 'error', ms = 4500): void {
    this.present({ kind: 'error', raw }, tone, ms);
  }

  public applyLocale(): void {
    if (!this.current) return;
    this.paint(this.current.el, this.current.state, this.getLang());
  }

  private present(source: ActiveToast['source'], tone: ToastTone, ms: number): void {
    if (this.current) {
      window.clearTimeout(this.current.state.timer);
      this.current.el.remove();
      this.current = null;
    }

    const el = document.createElement('div');
    el.className = `sp-toast sp-toast-${tone}`;
    el.setAttribute('role', 'status');

    const timer = window.setTimeout(() => {
      if (this.current?.el === el) {
        el.remove();
        this.current = null;
      }
    }, ms);

    const state: ActiveToast = { source, tone, timer };
    this.current = { el, state };
    this.paint(el, state, this.getLang());
    this.container.replaceChildren(el);
  }

  private paint(el: HTMLElement, state: ActiveToast, lang: Language): void {
    el.textContent =
      state.source.kind === 'key'
        ? UI_COPY[lang][state.source.key]
        : localizeError(state.source.raw, lang);
  }
}
