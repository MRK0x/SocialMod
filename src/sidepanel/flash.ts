import { localizeError } from '../core/error-i18n';
import type { Language } from '../types';
import { CopyKey, UI_COPY } from './copy';

type FlashTone = 'ok' | 'error' | 'warn';

interface FlashEntry {
  source: { kind: 'key'; key: CopyKey } | { kind: 'error'; raw: unknown };
  tone: FlashTone;
  stamp: number;
}

/**
 * Renders transient or persistent feedback lines without baking a single language.
 * If the user toggles Arabic/English while a message is visible, `rerenderAll`
 * updates every active feedback element in place.
 */
export class FlashController {
  private active = new Map<HTMLElement, FlashEntry>();
  private getLang: () => Language;

  constructor(getLang: () => Language) {
    this.getLang = getLang;
  }

  public showKey(el: HTMLElement | null, key: CopyKey, tone: FlashTone = 'ok', ms = 2200): void {
    if (!el) return;
    this.set(el, { kind: 'key', key }, tone, ms);
  }

  public showError(el: HTMLElement | null, rawError: unknown, tone: FlashTone = 'error', ms = 6000): void {
    if (!el) return;
    this.set(el, { kind: 'error', raw: rawError }, tone, ms);
  }

  public clear(el: HTMLElement | null): void {
    if (!el) return;
    this.active.delete(el);
    el.textContent = '';
    el.classList.remove('error', 'warn');
  }

  public hasError(el: HTMLElement | null): boolean {
    if (!el) return false;
    return this.active.get(el)?.tone === 'error';
  }

  public rerenderAll(): void {
    const lang = this.getLang();
    for (const [el, entry] of this.active.entries()) {
      this.paint(el, entry, lang);
    }
  }

  private set(
    el: HTMLElement,
    source: FlashEntry['source'],
    tone: FlashTone,
    ms: number
  ): void {
    const stamp = Date.now() + Math.random();
    const entry: FlashEntry = { source, tone, stamp };
    this.active.set(el, entry);
    this.paint(el, entry, this.getLang());

    if (ms > 0) {
      window.setTimeout(() => {
        if (this.active.get(el)?.stamp === stamp) {
          this.clear(el);
        }
      }, ms);
    }
  }

  private paint(el: HTMLElement, entry: FlashEntry, lang: Language): void {
    const text =
      entry.source.kind === 'key'
        ? UI_COPY[lang][entry.source.key]
        : localizeError(entry.source.raw, lang);
    el.textContent = text;
    el.classList.toggle('error', entry.tone === 'error');
    el.classList.toggle('warn', entry.tone === 'warn');
  }
}
