import { I18n } from '../../../core/i18n';
import { SettingsManager } from '../../../core/settings';
import { DEFAULT_SETTINGS, ExtrasSettings } from '../../../types';

/** settings.extras merged with defaults (older synced data may lack fields). */
export function extras(): ExtrasSettings {
  const d = DEFAULT_SETTINGS.extras;
  const raw = (SettingsManager.get() as any).extras || {};
  return {
    ...d,
    ...raw,
    reelsLock: { ...d.reelsLock, ...(raw.reelsLock || {}) },
    quietHours: { ...d.quietHours, ...(raw.quietHours || {}) },
  };
}

export const isAr = (): boolean => I18n.isRtl();
export const tr = (ar: string, en: string): string => (isAr() ? ar : en);

export function esc(v: unknown): string {
  return String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!
  );
}

export function compact(n: number): string {
  try {
    return new Intl.NumberFormat(isAr() ? 'ar' : 'en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
  } catch {
    return String(n);
  }
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Human pace: base delay plus random jitter. */
export const humanPause = (base: number, jitter = 600) => sleep(base + Math.random() * jitter);

/**
 * Coalesces bursts of DOM mutations: mark() sets a dirty flag and the work runs
 * at most once per `ms`.
 */
export class Throttle {
  private dirty = false;
  private timer: number | null = null;
  private last = 0;
  constructor(private readonly fn: () => void, private readonly ms = 400) {}

  public mark(): void {
    this.dirty = true;
    if (this.timer !== null) return;
    const wait = Math.max(0, this.ms - (Date.now() - this.last));
    this.timer = window.setTimeout(() => {
      this.timer = null;
      if (!this.dirty) return;
      this.dirty = false;
      this.last = Date.now();
      try {
        this.fn();
      } catch (err) {
        console.warn('[SocialMod] feed tools:', err);
      }
    }, wait);
  }

  public cancel(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.dirty = false;
  }
}

/** One MutationObserver on <body> shared by all feed tools. */
export class DomWatch {
  private static observer: MutationObserver | null = null;
  private static subs = new Set<() => void>();

  public static subscribe(cb: () => void): () => void {
    this.subs.add(cb);
    if (!this.observer && document.body) {
      this.observer = new MutationObserver(() => this.subs.forEach((s) => s()));
      this.observer.observe(document.body, { childList: true, subtree: true });
    }
    return () => {
      this.subs.delete(cb);
      if (!this.subs.size && this.observer) {
        this.observer.disconnect();
        this.observer = null;
      }
    };
  }
}

export function csrfToken(): string {
  return document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/)?.[1] || '';
}

/** Headers instagram.com's own web client sends to /api/v1/*. */
export function igHeaders(): Record<string, string> {
  return {
    'X-IG-App-ID': '936619743392459',
    'X-CSRFToken': csrfToken(),
    'X-Requested-With': 'XMLHttpRequest',
    'X-ASBD-ID': '129477',
  };
}

export async function igGet(path: string): Promise<any> {
  const res = await fetch(path, { credentials: 'include', headers: igHeaders() });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON
  }
  if (!res.ok || !json) {
    const msg = json?.message || `HTTP ${res.status}`;
    throw Object.assign(new Error(msg), { status: res.status });
  }
  return json;
}

const svg = (body: string, size = 14) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  heart: svg('<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>', 12),
  comment: svg('<path d="M21 11.5a8.4 8.4 0 0 1-12.6 7.3L3 21l2.2-5.4A8.5 8.5 0 1 1 21 11.5z"/>', 12),
  play: svg('<polygon points="6 4 20 12 6 20 6 4"/>', 12),
  share: svg('<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>', 12),
  save: svg('<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>', 12),
  copy: svg('<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'),
  download: svg('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>'),
  search: svg('<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>'),
  up: svg('<polyline points="18 15 12 9 6 15"/>'),
  down: svg('<polyline points="6 9 12 15 18 9"/>'),
  more: svg('<polyline points="7 13 12 18 17 13"/><polyline points="7 6 12 11 17 6"/>'),
  close: svg('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>'),
};

/** Shared, quiet design tokens for every shadow UI the feed tools add. */
export const BASE_CSS = `
  :host { all: initial; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans Arabic", sans-serif; }
  * { box-sizing: border-box; }
  button { font: inherit; cursor: pointer; }
  button:focus-visible, input:focus-visible { outline: 2px solid #0095f6; outline-offset: 2px; }
`;

/** Creates a shadow host element; the caller places it in the DOM. */
export function makeHost(marker: string, css: string, html: string): { host: HTMLElement; root: ShadowRoot } {
  const host = document.createElement('div');
  host.setAttribute(marker, '');
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>${BASE_CSS}${css}</style>${html}`;
  return { host, root };
}
