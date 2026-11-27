import { I18n } from '../core/i18n';

/**
 * DOM helpers for policy enforcement. Overlays live inside the host page's own
 * nodes (they must keep the grid/feed layout), so they use namespaced classes
 * from one injected stylesheet instead of Shadow DOM.
 */
const STYLE_ID = 'instamod-policy-style';

export function ensurePolicyStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .imx-ph {
      position: absolute !important; inset: 0 !important; z-index: 3 !important;
      display: flex !important; flex-direction: column; align-items: center; justify-content: center; gap: 8px;
      background: #1c1c1f !important; color: #a1a1aa !important; text-align: center; padding: 10px;
      font: 500 12px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif !important;
      cursor: default; box-sizing: border-box;
    }
    .imx-ph-label { max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
    .imx-btn {
      appearance: none; border: 1px solid rgba(255,255,255,0.18); background: rgba(255,255,255,0.06);
      color: #f5f5f7; border-radius: 8px; padding: 5px 12px; cursor: pointer;
      font: 600 12px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
    }
    .imx-btn:hover { background: rgba(255,255,255,0.14); }
    .imx-btn:focus-visible { outline: 2px solid #0095f6; outline-offset: 2px; }
    .imx-bar {
      display: flex !important; align-items: center; justify-content: space-between; gap: 10px;
      padding: 10px 14px; margin: 6px 0; border-radius: 10px;
      background: rgba(127,127,127,0.10); border: 1px solid rgba(127,127,127,0.22); color: inherit;
      font: 500 12.5px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
    }
    .imx-bar .imx-btn { color: inherit; border-color: rgba(127,127,127,0.35); background: transparent; }
    .imx-blur img, .imx-blur video, img.imx-blur, video.imx-blur {
      filter: blur(26px) saturate(0.55) !important; transition: filter 160ms ease;
    }
    [data-imx-shield="blur"] { filter: blur(28px) saturate(0.5) !important; transition: filter 160ms ease; }
    .imx-pill {
      position: absolute !important; left: 50% !important; top: 50% !important; transform: translate(-50%, -50%);
      z-index: 3 !important; display: inline-flex !important; align-items: center; gap: 8px;
      padding: 6px 8px 6px 12px; border-radius: 999px; background: rgba(20,20,24,0.78); color: #f5f5f7;
      font: 500 12px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; white-space: nowrap;
      backdrop-filter: blur(8px);
    }
    @media (prefers-reduced-motion: reduce) {
      .imx-blur img, .imx-blur video, [data-imx-shield="blur"] { transition: none; }
    }
  `;
  (document.head || document.documentElement).appendChild(style);
}

export function removePolicyStyles(): void {
  document.getElementById(STYLE_ID)?.remove();
}

const showLabel = () => (I18n.isRtl() ? 'إظهار' : 'Show');
const hiddenPrefix = () => (I18n.isRtl() ? 'مخفي' : 'Hidden');

/** Swallow the event so the host page neither navigates nor opens the media. */
function swallow(e: Event): void {
  e.preventDefault();
  e.stopPropagation();
  e.stopImmediatePropagation();
}

function makeButton(onClick: () => void): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'imx-btn';
  btn.textContent = showLabel();
  btn.addEventListener('click', (e) => {
    swallow(e);
    onClick();
  });
  return btn;
}

/** Ensures an element can host absolutely positioned overlays; remembers the change. */
function ensurePositioned(el: HTMLElement): void {
  if (getComputedStyle(el).position === 'static') {
    el.style.position = 'relative';
    el.dataset.imxPos = '1';
  }
}

/** Full-tile placeholder (Explore grid): keeps the grid cell, hides the visual. */
export function addTilePlaceholder(tile: HTMLElement, label: string, onReveal: () => void): void {
  ensurePositioned(tile);
  const ph = document.createElement('div');
  ph.className = 'imx-ph';
  ph.dataset.imxOverlay = '1';
  const text = document.createElement('span');
  text.className = 'imx-ph-label';
  text.textContent = label;
  ph.append(text, makeButton(onReveal));
  ph.addEventListener('click', swallow);
  tile.appendChild(ph);
}

/** Small centred pill over blurred media. */
export function addBlurPill(container: HTMLElement, label: string, onReveal: () => void): void {
  ensurePositioned(container);
  const pill = document.createElement('div');
  pill.className = 'imx-pill';
  pill.dataset.imxOverlay = '1';
  const text = document.createElement('span');
  text.textContent = label;
  pill.append(text, makeButton(onReveal));
  pill.addEventListener('click', swallow);
  container.appendChild(pill);
}

/** Compact "Hidden: reason · Show" bar replacing a feed post's content. */
export function collapseWithBar(article: HTMLElement, label: string, onReveal: () => void): void {
  for (const child of Array.from(article.children) as HTMLElement[]) {
    if (child.dataset.imxOverlay) continue;
    child.dataset.imxPrevDisplay = child.style.display || '';
    child.dataset.imxCollapsed = '1';
    child.style.display = 'none';
  }
  const bar = document.createElement('div');
  bar.className = 'imx-bar';
  bar.dataset.imxOverlay = '1';
  const text = document.createElement('span');
  text.textContent = `${hiddenPrefix()}: ${label}`;
  bar.append(text, makeButton(onReveal));
  article.prepend(bar);
}

/** Removes every overlay/collapse/blur this module added under (and on) a root. */
export function clearEnforcement(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('[data-imx-overlay]').forEach((n) => {
    if (n.parentElement === root || root.contains(n)) n.remove();
  });
  root.querySelectorAll<HTMLElement>('[data-imx-collapsed]').forEach((c) => {
    c.style.display = c.dataset.imxPrevDisplay || '';
    delete c.dataset.imxCollapsed;
    delete c.dataset.imxPrevDisplay;
  });
  root.classList.remove('imx-blur');
  if (root.dataset.imxPos) {
    root.style.position = '';
    delete root.dataset.imxPos;
  }
}
