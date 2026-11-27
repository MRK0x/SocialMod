import { DmLayer, ICONS, L } from './layer';
import { findHeaderName, findInboxRows, rowNameElement, threadId } from './thread';

const STORE_KEY = 'dmNicknames';
const ORIG_ATTR = 'data-instamod-nick-orig';

/**
 * Local-only nicknames for DM threads. Stored in chrome.storage.local, keyed by
 * thread id ("t:<id>") and by the person's displayed name ("n:<name>") so the
 * inbox list (which often has no thread id in the DOM) can show them too.
 * Nothing is ever sent to Instagram.
 */
export class DmNicknames {
  private static map: Record<string, string> = {};
  private static loaded = false;

  public static async load(): Promise<void> {
    const st = await chrome.storage.local.get(STORE_KEY);
    this.map = (st[STORE_KEY] as Record<string, string>) || {};
    this.loaded = true;
  }

  public static onStorageChange(changes: Record<string, chrome.storage.StorageChange>): boolean {
    if (!changes[STORE_KEY]) return false;
    this.map = (changes[STORE_KEY].newValue as Record<string, string>) || {};
    return true;
  }

  private static nameKey(name: string): string {
    return `n:${name.trim().toLowerCase()}`;
  }

  private static async save(threadKey: string | null, originalName: string, nick: string): Promise<void> {
    const next = { ...this.map };
    const keys = [this.nameKey(originalName), ...(threadKey ? [`t:${threadKey}`] : [])];
    for (const k of keys) {
      if (nick) next[k] = nick.slice(0, 40);
      else delete next[k];
    }
    this.map = next;
    await chrome.storage.local.set({ [STORE_KEY]: next });
  }

  /** Apply nicknames to the header + inbox, and place the pencil in the thread toolbar slot. */
  public static sync(active: boolean, scroller: HTMLElement | null): void {
    if (!active || !this.loaded) {
      this.restoreAll();
      DmLayer.prune('nick:', new Set());
      return;
    }
    const tid = threadId();

    // Thread header
    const header = scroller ? findHeaderName(scroller) : null;
    if (header) {
      const orig = header.getAttribute(ORIG_ATTR) ?? (header.textContent || '').trim();
      const nick = (tid && this.map[`t:${tid}`]) || this.map[this.nameKey(orig)] || '';
      this.applyTo(header, orig, nick);
    }

    // Inbox list
    for (const row of findInboxRows()) {
      const el = rowNameElement(row);
      if (!el) continue;
      const orig = el.getAttribute(ORIG_ATTR) ?? (el.textContent || '').trim();
      const rowThread = /\/direct\/t\/([^/]+)/.exec(row.getAttribute('href') || '')?.[1];
      const nick = (rowThread && this.map[`t:${rowThread}`]) || this.map[this.nameKey(orig)] || '';
      this.applyTo(el, orig, nick);
    }
  }

  /** Pencil button + editor for the open thread (placed by the toolbar). */
  public static buildEditor(container: HTMLElement, getHeader: () => HTMLElement | null): void {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn';
    btn.innerHTML = ICONS.pencil;
    const label = document.createElement('span');
    label.textContent = L('اسم مستعار', 'Nickname');
    btn.appendChild(label);

    const pop = document.createElement('div');
    pop.className = 'pop';
    pop.hidden = true;
    const lab = document.createElement('label');
    lab.textContent = L('اسم مستعار يظهر لك فقط', 'Nickname (only you see it)');
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 40;
    const row = document.createElement('div');
    row.className = 'row';
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'btn';
    save.textContent = L('حفظ', 'Save');
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'btn';
    clear.textContent = L('إزالة', 'Remove');
    row.append(save, clear);
    pop.append(lab, input, row);

    const current = () => {
      const h = getHeader();
      const orig = h ? h.getAttribute(ORIG_ATTR) ?? (h.textContent || '').trim() : '';
      const tid = threadId();
      return { h, orig, tid, nick: (tid && this.map[`t:${tid}`]) || (orig ? this.map[this.nameKey(orig)] : '') || '' };
    };
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      pop.hidden = !pop.hidden;
      if (!pop.hidden) {
        input.value = current().nick;
        setTimeout(() => input.focus(), 0);
      }
    });
    const commit = async (value: string) => {
      const { orig, tid } = current();
      if (!orig) return;
      await this.save(tid, orig, value.trim());
      pop.hidden = true;
    };
    save.addEventListener('click', () => commit(input.value));
    clear.addEventListener('click', () => commit(''));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') commit(input.value);
      if (e.key === 'Escape') pop.hidden = true;
    });
    container.append(btn, pop);
  }

  private static applyTo(el: HTMLElement, orig: string, nick: string): void {
    if (!orig) return;
    if (nick) {
      const wanted = `${nick} (${orig})`;
      if (!el.hasAttribute(ORIG_ATTR)) el.setAttribute(ORIG_ATTR, orig);
      if (el.textContent !== wanted) el.textContent = wanted;
    } else if (el.hasAttribute(ORIG_ATTR)) {
      el.textContent = el.getAttribute(ORIG_ATTR);
      el.removeAttribute(ORIG_ATTR);
    }
  }

  public static restoreAll(): void {
    document.querySelectorAll<HTMLElement>(`[${ORIG_ATTR}]`).forEach((el) => {
      el.textContent = el.getAttribute(ORIG_ATTR);
      el.removeAttribute(ORIG_ATTR);
    });
  }
}
