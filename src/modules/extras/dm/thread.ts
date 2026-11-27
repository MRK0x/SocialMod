/**
 * Geometry helpers for Instagram web DMs (/direct/...). Instagram's DOM uses
 * generated class names, so everything here is structural: scrollable boxes,
 * positions on screen, and text. All functions are read-only.
 */

export function isDirect(path = location.pathname): boolean {
  return path.startsWith('/direct/');
}

/** Thread id from /direct/t/{id}/ (null on the inbox list). */
export function threadId(path = location.pathname): string | null {
  const m = /^\/direct\/t\/([^/]+)/.exec(path);
  return m ? m[1] : null;
}

/**
 * The messages scroller of the open thread: the largest vertically scrollable
 * element whose left edge is in the right part of the screen (the inbox list
 * and the nav rail are on the left).
 */
export function findMessagesScroller(): HTMLElement | null {
  const minLeft = window.innerWidth * 0.22;
  let best: HTMLElement | null = null;
  let bestArea = 0;
  const all = document.querySelectorAll<HTMLElement>('main div, [role="main"] div, div[role="grid"]');
  for (const el of all) {
    if (el.scrollHeight <= el.clientHeight + 40 || el.clientHeight < 200) continue;
    const r = el.getBoundingClientRect();
    if (r.left < minLeft || r.width < 260) continue;
    const oy = getComputedStyle(el).overflowY;
    if (oy !== 'auto' && oy !== 'scroll') continue;
    const area = r.width * r.height;
    if (area > bestArea) {
      bestArea = area;
      best = el;
    }
  }
  return best;
}

/**
 * The person/group name in the thread header: the first short text element
 * located between the top of the thread pane and the top of the scroller.
 */
export function findHeaderName(scroller: HTMLElement): HTMLElement | null {
  const sr = scroller.getBoundingClientRect();
  const candidates = document.querySelectorAll<HTMLElement>('main span[dir="auto"], main h1, main h2, [role="main"] span[dir="auto"]');
  let best: HTMLElement | null = null;
  let bestTop = Infinity;
  for (const el of candidates) {
    if (el.closest('#instamod-dm-tools')) continue;
    const text = (el.textContent || '').trim();
    if (!text || text.length > 60) continue;
    // Deepest element only (no element that wraps another candidate)
    if (el.querySelector('span[dir="auto"]')) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.bottom > sr.top + 4 || r.top < sr.top - 140) continue;
    if (r.left < sr.left - 20 || r.right > sr.right + 20) continue;
    if (r.top < bestTop) {
      bestTop = r.top;
      best = el;
    }
  }
  return best;
}

/** Inbox rows: anchors to threads, or list items inside the left inbox column. */
export function findInboxRows(): HTMLElement[] {
  const rows = new Set<HTMLElement>();
  document.querySelectorAll<HTMLElement>('a[href^="/direct/t/"]').forEach((a) => rows.add(a));
  if (rows.size === 0) {
    const limit = window.innerWidth * 0.5;
    document.querySelectorAll<HTMLElement>('[role="listitem"], div[role="button"][tabindex="0"]').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.right <= limit && r.height >= 48 && r.height <= 110 && el.querySelector('img')) rows.add(el);
    });
  }
  return Array.from(rows);
}

/** First visible name-like text element inside an inbox row. */
export function rowNameElement(row: HTMLElement): HTMLElement | null {
  for (const el of row.querySelectorAll<HTMLElement>('span[dir="auto"], span')) {
    if (el.querySelector('span')) continue;
    const text = (el.textContent || '').trim();
    if (text && text.length <= 60 && !/^\d+\s?[smhdwyث]|^·$/.test(text)) return el;
  }
  return null;
}
