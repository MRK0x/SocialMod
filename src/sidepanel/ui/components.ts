/**
 * Reusable SaaS UI Component Kit (Section 8.2).
 * Every helper takes already-localized text from `copy.ts` and uses pure CSS tokens.
 */

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md';

export function uiCard(opts: {
  title?: string;
  subtitle?: string;
  actions?: HTMLElement[];
  body?: Array<Node | string>;
  footer?: HTMLElement;
  muted?: boolean;
  className?: string;
}): HTMLElement {
  const card = document.createElement('div');
  card.className = `info-card${opts.muted ? ' muted' : ''}${opts.className ? ` ${opts.className}` : ''}`;

  if (opts.title || (opts.actions && opts.actions.length > 0)) {
    const head = document.createElement('div');
    head.className = 'ui-card-head';
    const textCol = document.createElement('div');
    textCol.className = 'row-text';
    if (opts.title) {
      const t = document.createElement('span');
      t.className = 'info-title';
      t.textContent = opts.title;
      textCol.appendChild(t);
    }
    if (opts.subtitle) {
      const s = document.createElement('span');
      s.className = 'info-sub';
      s.textContent = opts.subtitle;
      textCol.appendChild(s);
    }
    head.appendChild(textCol);

    if (opts.actions && opts.actions.length > 0) {
      const actWrap = document.createElement('div');
      actWrap.className = 'ui-card-actions';
      actWrap.append(...opts.actions);
      head.appendChild(actWrap);
    }
    card.appendChild(head);
  }

  if (opts.body && opts.body.length > 0) {
    const bodyEl = document.createElement('div');
    bodyEl.className = 'ui-card-body';
    bodyEl.append(...opts.body);
    card.appendChild(bodyEl);
  }

  if (opts.footer) {
    opts.footer.classList.add('ui-card-footer');
    card.appendChild(opts.footer);
  }

  return card;
}

export function uiStatTile(opts: {
  label: string;
  value: string;
  sub?: string;
  sparkline?: number[];
  valueId?: string;
}): HTMLElement {
  const tile = document.createElement('div');
  tile.className = 'stat-pill';

  const valEl = document.createElement('span');
  valEl.className = 'stat-pill-num';
  if (opts.valueId) valEl.id = opts.valueId;
  valEl.textContent = opts.value;

  const lblEl = document.createElement('span');
  lblEl.className = 'stat-pill-lbl';
  lblEl.textContent = opts.label;

  tile.append(valEl, lblEl);

  if (opts.sub) {
    const subEl = document.createElement('span');
    subEl.className = 'stat-pill-sub';
    subEl.textContent = opts.sub;
    tile.appendChild(subEl);
  }

  if (opts.sparkline && opts.sparkline.length >= 2) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 64 18');
    svg.setAttribute('class', 'stat-sparkline');
    svg.setAttribute('aria-hidden', 'true');
    const min = Math.min(...opts.sparkline);
    const max = Math.max(...opts.sparkline);
    const span = max - min || 1;
    const pts = opts.sparkline
      .map((v, i) => {
        const x = (i / (opts.sparkline!.length - 1)) * 62 + 1;
        const y = 16 - ((v - min) / span) * 14;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    const poly = document.createElementNS(ns, 'polyline');
    poly.setAttribute('fill', 'none');
    poly.setAttribute('stroke', 'currentColor');
    poly.setAttribute('stroke-width', '1.6');
    poly.setAttribute('stroke-linecap', 'round');
    poly.setAttribute('stroke-linejoin', 'round');
    poly.setAttribute('points', pts);
    svg.appendChild(poly);
    tile.appendChild(svg);
  }

  return tile;
}

export function uiSectionHeader(opts: {
  title: string;
  description?: string;
  actions?: HTMLElement[];
}): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'ui-section-header';

  const copy = document.createElement('div');
  copy.className = 'row-text';
  const h = document.createElement('span');
  h.className = 'field-label';
  h.textContent = opts.title;
  copy.appendChild(h);
  if (opts.description) {
    const d = document.createElement('span');
    d.className = 'row-sub';
    d.textContent = opts.description;
    copy.appendChild(d);
  }
  wrap.appendChild(copy);

  if (opts.actions && opts.actions.length > 0) {
    const acts = document.createElement('div');
    acts.className = 'ui-section-actions';
    acts.append(...opts.actions);
    wrap.appendChild(acts);
  }
  return wrap;
}

export function uiListRow(opts: {
  leading?: HTMLElement;
  title: string;
  meta?: string;
  trailing?: HTMLElement[];
  onClick?: () => void;
}): HTMLElement {
  const row = document.createElement(opts.onClick ? 'button' : 'div');
  if (row instanceof HTMLButtonElement) row.type = 'button';
  row.className = `row ui-list-row${opts.onClick ? ' interactive' : ''}`;
  if (opts.onClick) row.addEventListener('click', opts.onClick);

  const main = document.createElement('div');
  main.className = 'ui-list-main';
  if (opts.leading) main.appendChild(opts.leading);

  const textCol = document.createElement('div');
  textCol.className = 'row-text';
  const titleEl = document.createElement('span');
  titleEl.className = 'row-title';
  titleEl.textContent = opts.title;
  textCol.appendChild(titleEl);
  if (opts.meta) {
    const metaEl = document.createElement('span');
    metaEl.className = 'row-sub';
    metaEl.textContent = opts.meta;
    textCol.appendChild(metaEl);
  }
  main.appendChild(textCol);
  row.appendChild(main);

  if (opts.trailing && opts.trailing.length > 0) {
    const trail = document.createElement('div');
    trail.className = 'ui-list-trailing';
    trail.append(...opts.trailing);
    row.appendChild(trail);
  }

  return row;
}

export function uiToggleRow(opts: {
  title: string;
  sub?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}): { row: HTMLElement; input: HTMLInputElement } {
  const row = document.createElement('div');
  row.className = 'row';

  const textCol = document.createElement('div');
  textCol.className = 'row-text';
  const t = document.createElement('span');
  t.className = 'row-title';
  t.textContent = opts.title;
  textCol.appendChild(t);
  if (opts.sub) {
    const s = document.createElement('span');
    s.className = 'row-sub';
    s.textContent = opts.sub;
    textCol.appendChild(s);
  }

  const label = document.createElement('label');
  label.className = 'toggle';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = opts.checked;
  input.addEventListener('change', () => opts.onChange(input.checked));
  const track = document.createElement('span');
  track.className = 'track';
  label.append(input, track);

  row.append(textCol, label);
  return { row, input };
}

export function uiSegmented<T extends string>(opts: {
  options: Array<{ value: T; label: string }>;
  value: T;
  columns?: 2 | 3;
  onChange: (value: T) => void;
}): HTMLElement {
  const group = document.createElement('div');
  group.className = `seg${opts.columns === 2 ? ' seg-2x2' : opts.columns === 3 ? ' seg-3x2' : ''}`;
  group.setAttribute('role', 'radiogroup');

  const buttons: HTMLButtonElement[] = [];
  const sync = (current: T) => {
    buttons.forEach((b) => {
      const on = b.dataset.value === current;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1;
    });
  };

  opts.options.forEach((opt, idx) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'seg-opt';
    b.setAttribute('role', 'radio');
    b.dataset.value = opt.value;
    b.textContent = opt.label;
    b.addEventListener('click', () => {
      sync(opt.value);
      opts.onChange(opt.value);
    });
    b.addEventListener('keydown', (e) => {
      const rtl = document.documentElement.dir === 'rtl';
      let next = -1;
      if (e.key === 'ArrowDown' || e.key === (rtl ? 'ArrowLeft' : 'ArrowRight')) {
        next = (idx + 1) % buttons.length;
      } else if (e.key === 'ArrowUp' || e.key === (rtl ? 'ArrowRight' : 'ArrowLeft')) {
        next = (idx - 1 + buttons.length) % buttons.length;
      }
      if (next >= 0) {
        e.preventDefault();
        buttons[next].focus();
        buttons[next].click();
      }
    });
    buttons.push(b);
    group.appendChild(b);
  });

  sync(opts.value);
  return group;
}

export function uiSelect(opts: {
  options: Array<{ value: string; label: string }>;
  value: string;
  ariaLabel?: string;
  onChange: (value: string) => void;
}): HTMLSelectElement {
  const sel = document.createElement('select');
  sel.className = 'input-ctrl ui-select';
  if (opts.ariaLabel) sel.setAttribute('aria-label', opts.ariaLabel);
  for (const o of opts.options) {
    const opt = document.createElement('option');
    opt.value = o.value;
    opt.textContent = o.label;
    sel.appendChild(opt);
  }
  sel.value = opts.value;
  sel.addEventListener('change', () => opts.onChange(sel.value));
  return sel;
}

export function uiButton(opts: {
  label: string;
  iconSvg?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  onClick?: () => void;
}): HTMLButtonElement {
  const variant = opts.variant || 'secondary';
  const size = opts.size || 'md';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `ui-btn ui-btn-${variant} ui-btn-${size}`;
  if (opts.iconSvg) {
    const ic = document.createElement('span');
    ic.className = 'ui-btn-icon';
    ic.innerHTML = opts.iconSvg;
    btn.appendChild(ic);
  }
  const lbl = document.createElement('span');
  lbl.className = 'ui-btn-label';
  lbl.textContent = opts.label;
  btn.appendChild(lbl);
  if (opts.loading) setButtonLoading(btn, true);
  if (opts.onClick) btn.addEventListener('click', opts.onClick);
  return btn;
}

export function setButtonLoading(btn: HTMLButtonElement, loading: boolean): void {
  btn.disabled = loading;
  btn.classList.toggle('is-loading', loading);
}

export function uiIconButton(opts: {
  iconSvg: string;
  label: string;
  active?: boolean;
  onClick?: (e: MouseEvent) => void;
}): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `icon-btn${opts.active ? ' active' : ''}`;
  btn.innerHTML = opts.iconSvg;
  btn.setAttribute('aria-label', opts.label);
  btn.setAttribute('title', opts.label);
  if (opts.onClick) btn.addEventListener('click', opts.onClick);
  return btn;
}

export function uiBadge(text: string, tone: BadgeTone = 'neutral'): HTMLElement {
  const badge = document.createElement('span');
  badge.className = `ui-badge ui-badge-${tone}`;
  badge.textContent = text;
  return badge;
}

export function uiEmptyState(opts: {
  iconSvg?: string;
  title: string;
  description: string;
  action?: HTMLElement;
}): HTMLElement {
  const box = document.createElement('div');
  box.className = 'ui-empty-state';
  if (opts.iconSvg) {
    const ic = document.createElement('div');
    ic.className = 'ui-empty-icon';
    ic.innerHTML = opts.iconSvg;
    box.appendChild(ic);
  }
  const t = document.createElement('div');
  t.className = 'info-title';
  t.textContent = opts.title;
  const d = document.createElement('p');
  d.className = 'info-sub';
  d.textContent = opts.description;
  box.append(t, d);
  if (opts.action) box.appendChild(opts.action);
  return box;
}

export function uiSkeleton(lines = 3): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'ui-skeleton-group';
  wrap.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < lines; i++) {
    const bar = document.createElement('div');
    bar.className = `ui-skeleton-line${i === lines - 1 ? ' short' : ''}`;
    wrap.appendChild(bar);
  }
  return wrap;
}

export function uiProgressBar(value0to1 = 0): { root: HTMLElement; fill: HTMLElement; set: (v: number) => void } {
  const root = document.createElement('div');
  root.className = 'progress';
  const fill = document.createElement('div');
  fill.className = 'progress-fill';
  const set = (v: number) => {
    fill.style.width = `${Math.max(0, Math.min(100, Math.round(v * 100)))}%`;
  };
  set(value0to1);
  root.appendChild(fill);
  return { root, fill, set };
}

export function uiBanner(opts: {
  text: string;
  tone: 'info' | 'warning' | 'error';
  actions?: HTMLElement[];
}): HTMLElement {
  const banner = document.createElement('div');
  banner.className = `ui-banner ui-banner-${opts.tone}`;
  banner.setAttribute('role', opts.tone === 'error' ? 'alert' : 'status');
  const txt = document.createElement('span');
  txt.className = 'ui-banner-text';
  txt.textContent = opts.text;
  banner.appendChild(txt);
  if (opts.actions && opts.actions.length > 0) {
    const acts = document.createElement('div');
    acts.className = 'ui-banner-actions';
    acts.append(...opts.actions);
    banner.appendChild(acts);
  }
  return banner;
}

export function uiDisclosure(summaryText: string, children: Node[], open = false): HTMLDetailsElement {
  const details = document.createElement('details');
  details.className = 'disclosure';
  details.open = open;
  const sum = document.createElement('summary');
  sum.textContent = summaryText;
  const body = document.createElement('div');
  body.className = 'adv-body';
  body.append(...children);
  details.append(sum, body);
  return details;
}

export function uiAvatar(username: string, src?: string): HTMLElement {
  const av = document.createElement('div');
  av.className = 'ui-avatar';
  const initial = (username || '?').replace(/^@/, '').slice(0, 1).toUpperCase() || '?';
  if (src && /^https:\/\//i.test(src)) {
    const img = document.createElement('img');
    img.src = src;
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => {
      av.textContent = initial;
    });
    av.appendChild(img);
  } else {
    av.textContent = initial;
  }
  return av;
}

export function uiKbd(shortcut: string): HTMLElement {
  const kbd = document.createElement('kbd');
  kbd.className = 'ui-kbd';
  kbd.textContent = shortcut;
  return kbd;
}
