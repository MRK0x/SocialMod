import type { Language } from '../../types';
import { Icons } from '../../ui/icons';
import { CopyKey, UI_COPY } from '../copy';

export type PaletteGroup = 'views' | 'settings' | 'actions';

export interface PaletteItem {
  id: string;
  group: PaletteGroup;
  titleAr: string;
  titleEn: string;
  subAr?: string;
  subEn?: string;
  keywords?: string;
  run: () => void;
}

function normalizeSearch(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .trim();
}

function fuzzyScore(queryNorm: string, haystackNorm: string): number {
  if (!queryNorm) return 1;
  if (haystackNorm === queryNorm) return 120;
  if (haystackNorm.startsWith(queryNorm)) return 95;
  if (haystackNorm.includes(queryNorm)) return 75;

  const tokens = queryNorm.split(/\s+/).filter(Boolean);
  if (tokens.length > 1 && tokens.every((t) => haystackNorm.includes(t))) {
    return 65;
  }

  // Ordered subsequence match for rapid typing
  let qi = 0;
  let streak = 0;
  let score = 0;
  for (let i = 0; i < haystackNorm.length && qi < queryNorm.length; i++) {
    if (haystackNorm[i] === queryNorm[qi]) {
      qi++;
      streak++;
      score += 2 + streak;
    } else {
      streak = 0;
    }
  }
  return qi === queryNorm.length ? Math.min(55, score) : 0;
}

/**
 * Command Palette (`Ctrl+K` / `⌘K`, Section 8.3).
 * Indexes views, every setting row in both Arabic & English, and registered actions.
 */
export class CommandPalette {
  private getLang: () => Language;
  private backdrop: HTMLElement;
  private input: HTMLInputElement;
  private listEl: HTMLElement;
  private hintNavEl: HTMLElement;
  private hintRunEl: HTMLElement;
  private hintCloseEl: HTMLElement;
  private staticItems: PaletteItem[] = [];
  private dynamicProviders: Array<() => PaletteItem[]> = [];
  private filtered: PaletteItem[] = [];
  private activeIdx = 0;

  constructor(getLang: () => Language) {
    this.getLang = getLang;

    this.backdrop = document.createElement('div');
    this.backdrop.className = 'cmd-backdrop';
    this.backdrop.hidden = true;

    const dialog = document.createElement('div');
    dialog.className = 'cmd-dialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');

    const head = document.createElement('div');
    head.className = 'cmd-head';
    const searchIcon = document.createElement('span');
    searchIcon.className = 'cmd-search-icon';
    searchIcon.innerHTML = Icons.search;

    this.input = document.createElement('input');
    this.input.type = 'text';
    this.input.className = 'cmd-input';
    this.input.autocomplete = 'off';
    this.input.spellcheck = false;

    const escKbd = document.createElement('kbd');
    escKbd.className = 'ui-kbd';
    escKbd.textContent = 'Esc';

    head.append(searchIcon, this.input, escKbd);

    this.listEl = document.createElement('div');
    this.listEl.className = 'cmd-list';
    this.listEl.setAttribute('role', 'listbox');

    const foot = document.createElement('div');
    foot.className = 'cmd-foot';
    this.hintNavEl = document.createElement('span');
    this.hintRunEl = document.createElement('span');
    this.hintCloseEl = document.createElement('span');
    foot.append(this.hintNavEl, this.hintRunEl, this.hintCloseEl);

    dialog.append(head, this.listEl, foot);
    this.backdrop.appendChild(dialog);
    document.body.appendChild(this.backdrop);

    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.close();
    });

    this.input.addEventListener('input', () => {
      this.activeIdx = 0;
      this.renderList();
    });

    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (this.filtered.length) {
          this.activeIdx = (this.activeIdx + 1) % this.filtered.length;
          this.renderSelection();
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (this.filtered.length) {
          this.activeIdx = (this.activeIdx - 1 + this.filtered.length) % this.filtered.length;
          this.renderSelection();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const chosen = this.filtered[this.activeIdx];
        if (chosen) {
          this.close();
          chosen.run();
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.close();
      }
    });

    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (this.backdrop.hidden) this.open();
        else this.close();
      }
    });

    this.applyLocale();
  }

  public setStaticItems(items: PaletteItem[]): void {
    this.staticItems = items;
  }

  public registerProvider(provider: () => PaletteItem[]): void {
    this.dynamicProviders.push(provider);
  }

  public open(): void {
    this.backdrop.hidden = false;
    this.input.value = '';
    this.activeIdx = 0;
    this.applyLocale();
    this.renderList();
    window.setTimeout(() => this.input.focus(), 10);
  }

  public close(): void {
    this.backdrop.hidden = true;
  }

  public applyLocale(): void {
    const lang = this.getLang();
    const c = (k: CopyKey): string => UI_COPY[lang][k];
    this.input.setAttribute('placeholder', c('cmdPlaceholder'));
    this.input.setAttribute('aria-label', c('cmdSearchAria'));
    this.hintNavEl.textContent = `↑↓ ${c('cmdHintNavigate')}`;
    this.hintRunEl.textContent = `↵ ${c('cmdHintRun')}`;
    this.hintCloseEl.textContent = `Esc ${c('cmdHintClose')}`;
    if (!this.backdrop.hidden) this.renderList();
  }

  private renderList(): void {
    const lang = this.getLang();
    const c = (k: CopyKey): string => UI_COPY[lang][k];
    const qNorm = normalizeSearch(this.input.value);

    const all = [
      ...this.staticItems,
      ...this.dynamicProviders.flatMap((fn) => fn()),
    ];

    const scored = all
      .map((item) => {
        const hay = normalizeSearch(
          `${item.titleAr} ${item.titleEn} ${item.subAr || ''} ${item.subEn || ''} ${item.keywords || ''}`
        );
        return { item, score: fuzzyScore(qNorm, hay) };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);

    this.filtered = scored.slice(0, 48).map((x) => x.item);
    if (this.activeIdx >= this.filtered.length) this.activeIdx = 0;

    if (this.filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'cmd-empty';
      empty.textContent = c('cmdEmpty');
      this.listEl.replaceChildren(empty);
      return;
    }

    const groupTitles: Record<PaletteGroup, CopyKey> = {
      views: 'cmdGroupViews',
      actions: 'cmdGroupActions',
      settings: 'cmdGroupSettings',
    };

    const nodes: HTMLElement[] = [];
    let lastGroup: PaletteGroup | null = null;

    this.filtered.forEach((item, idx) => {
      if (!qNorm && item.group !== lastGroup) {
        lastGroup = item.group;
        const gh = document.createElement('div');
        gh.className = 'cmd-group-label';
        gh.textContent = c(groupTitles[item.group]);
        nodes.push(gh);
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cmd-item${idx === this.activeIdx ? ' active' : ''}`;
      btn.dataset.cmdIdx = String(idx);
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', String(idx === this.activeIdx));

      const textCol = document.createElement('div');
      textCol.className = 'row-text';
      const title = document.createElement('span');
      title.className = 'cmd-item-title';
      title.textContent = lang === 'ar' ? item.titleAr : item.titleEn;
      textCol.appendChild(title);

      const subText = lang === 'ar' ? item.subAr : item.subEn;
      if (subText) {
        const sub = document.createElement('span');
        sub.className = 'cmd-item-sub';
        sub.textContent = subText;
        textCol.appendChild(sub);
      }

      const tag = document.createElement('span');
      tag.className = 'ui-badge ui-badge-neutral';
      tag.textContent = c(groupTitles[item.group]);

      btn.append(textCol, tag);
      btn.addEventListener('mouseenter', () => {
        this.activeIdx = idx;
        this.renderSelection();
      });
      btn.addEventListener('click', () => {
        this.close();
        item.run();
      });
      nodes.push(btn);
    });

    this.listEl.replaceChildren(...nodes);
  }

  private renderSelection(): void {
    const items = this.listEl.querySelectorAll<HTMLElement>('.cmd-item');
    items.forEach((el) => {
      const on = Number(el.dataset.cmdIdx) === this.activeIdx;
      el.classList.toggle('active', on);
      el.setAttribute('aria-selected', String(on));
      if (on) el.scrollIntoView({ block: 'nearest' });
    });
  }
}

export function highlightTargetRow(target: HTMLElement): void {
  const row = (target.closest('.row, .info-card, .field') as HTMLElement) || target;
  row.scrollIntoView({ behavior: 'smooth', block: 'center' });
  row.classList.remove('cmd-pulse-highlight');
  void row.offsetWidth;
  row.classList.add('cmd-pulse-highlight');
  window.setTimeout(() => row.classList.remove('cmd-pulse-highlight'), 1800);
}
