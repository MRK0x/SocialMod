import { DomWatch, humanPause, ICONS, igGet, isAr, makeHost, Throttle, tr } from './common';
import { FeedUi } from './ui';
import { localizeError } from '../../../core/error-i18n';

const MARK = 'data-instamod-profile-tools';
const RESERVED = new Set([
  'explore', 'reels', 'reel', 'p', 'stories', 'direct', 'accounts', 'about', 'legal', 'developer', 'web', 'api', 'emails', 'challenge', 'tv',
]);
const MAX_USERS = 10_000;

const CSS = `
  .row { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0 4px; }
  button { display: inline-flex; align-items: center; gap: 6px; border: 1px solid rgba(127,127,127,0.28);
    background: rgba(127,127,127,0.10); color: inherit; border-radius: 8px; padding: 6px 10px; font-size: 12.5px; font-weight: 600; }
  button:hover { background: rgba(127,127,127,0.18); }
  button[disabled] { opacity: 0.5; cursor: default; }
  .status { font-size: 12px; opacity: 0.8; align-self: center; }
  .stop { border-color: rgba(255,59,48,0.5); color: #ff6b61; }
  [hidden] { display: none !important; }
`;

interface ProfileInfo {
  id: string;
  username: string;
  fullName: string;
  bio: string;
}

/**
 * On profile pages: copy username / name / bio, and export followers or
 * following as a .txt (paginated at a human pace with the web session).
 */
export class ProfileTools {
  private static active = false;
  private static unwatch: (() => void) | null = null;
  private static throttle = new Throttle(() => this.scan(), 400);
  private static cache = new Map<string, ProfileInfo>();
  private static exporting: { cancel: boolean } | null = null;

  public static start(): void {
    if (this.active) return;
    this.active = true;
    this.unwatch = DomWatch.subscribe(() => this.throttle.mark());
    this.throttle.mark();
  }

  public static stop(): void {
    if (!this.active) return;
    this.active = false;
    this.unwatch?.();
    this.throttle.cancel();
    if (this.exporting) this.exporting.cancel = true;
    document.querySelectorAll(`[${MARK}]`).forEach((el) => el.remove());
  }

  private static profileUsername(): string | null {
    const m = location.pathname.match(/^\/([A-Za-z0-9._]{1,30})\/?$/);
    if (!m || RESERVED.has(m[1].toLowerCase())) return null;
    return m[1];
  }

  private static scan(): void {
    if (!this.active) return;
    const username = this.profileUsername();
    const header = document.querySelector('main header');
    const existing = document.querySelector<HTMLElement>(`[${MARK}]`);
    if (!username || !header) {
      if (existing && !this.exporting) existing.remove();
      return;
    }
    if (existing && existing.dataset.user === username) return;
    existing?.remove();

    const { host, root } = makeHost(
      MARK,
      CSS,
      `<div class="row">
        <button type="button" data-act="user">${ICONS.copy}<span></span></button>
        <button type="button" data-act="name">${ICONS.copy}<span></span></button>
        <button type="button" data-act="bio">${ICONS.copy}<span></span></button>
        <button type="button" data-act="followers">${ICONS.download}<span></span></button>
        <button type="button" data-act="following">${ICONS.download}<span></span></button>
        <button type="button" class="stop" data-act="stop" hidden><span></span></button>
        <span class="status" role="status"></span>
      </div>`
    );
    host.dataset.user = username;
    const labels: Record<string, string> = {
      user: tr('نسخ اسم المستخدم', 'Copy username'),
      name: tr('نسخ الاسم', 'Copy name'),
      bio: tr('نسخ البايو', 'Copy bio'),
      followers: tr('تصدير المتابعين', 'Export followers'),
      following: tr('تصدير المتابَعين', 'Export following'),
      stop: tr('إيقاف', 'Stop'),
    };
    root.querySelectorAll<HTMLButtonElement>('button[data-act]').forEach((b) => {
      (b.querySelector('span') as HTMLElement).textContent = labels[b.dataset.act!];
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        void this.act(b.dataset.act!, username, root);
      });
    });
    (root.querySelector('.row') as HTMLElement).dir = document.documentElement.dir || 'auto';
    header.after(host);
  }

  private static async info(username: string): Promise<ProfileInfo> {
    const hit = this.cache.get(username.toLowerCase());
    if (hit) return hit;
    const json = await igGet(`/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`);
    const u = json?.data?.user;
    if (!u?.id) throw new Error(tr('تعذر جلب بيانات الحساب', 'Could not load the profile'));
    const info: ProfileInfo = { id: String(u.id), username: u.username || username, fullName: u.full_name || '', bio: u.biography || '' };
    this.cache.set(username.toLowerCase(), info);
    return info;
  }

  private static async copy(text: string): Promise<void> {
    if (!text) return FeedUi.toast(tr('لا يوجد نص لنسخه', 'Nothing to copy'));
    await navigator.clipboard.writeText(text);
    FeedUi.toast(tr('تم النسخ', 'Copied'));
  }

  private static async act(act: string, username: string, root: ShadowRoot): Promise<void> {
    try {
      if (act === 'stop') {
        if (this.exporting) this.exporting.cancel = true;
        return;
      }
      if (act === 'user') return this.copy(username);
      const info = await this.info(username);
      if (act === 'name') return this.copy(info.fullName);
      if (act === 'bio') return this.copy(info.bio);
      if (act === 'followers' || act === 'following') return this.export(info, act, root);
    } catch (err: any) {
      FeedUi.toast(localizeError(err?.message || err, isAr() ? 'ar' : 'en'), 4000);
    }
  }

  private static async export(info: ProfileInfo, kind: 'followers' | 'following', root: ShadowRoot): Promise<void> {
    if (this.exporting) return;
    const job = { cancel: false };
    this.exporting = job;
    const status = root.querySelector('.status') as HTMLElement;
    const stopBtn = root.querySelector('[data-act="stop"]') as HTMLButtonElement;
    const exportBtns = root.querySelectorAll<HTMLButtonElement>('[data-act="followers"], [data-act="following"]');
    exportBtns.forEach((b) => (b.disabled = true));
    stopBtn.hidden = false;

    const names: string[] = [];
    let maxId = '';
    let note = '';
    try {
      for (let page = 0; page < 1000 && !job.cancel; page++) {
        const qs = new URLSearchParams({ count: '50' });
        if (maxId) qs.set('max_id', maxId);
        if (kind === 'followers') qs.set('search_surface', 'follow_list_page');
        let json: any;
        try {
          json = await igGet(`/api/v1/friendships/${info.id}/${kind}/?${qs}`);
        } catch (err: any) {
          // Rate limit or private account: keep what we have
          note = err?.status === 429 ? tr('توقف مؤقتاً بسبب حد إنستقرام', 'Paused by Instagram rate limit') : localizeError(err?.message || err, isAr() ? 'ar' : 'en');
          break;
        }
        for (const u of json.users || []) if (u?.username) names.push(u.username);
        status.textContent = tr(`تم جلب ${names.length}...`, `Fetched ${names.length}...`);
        maxId = json.next_max_id ? String(json.next_max_id) : '';
        if (!maxId || names.length >= MAX_USERS) break;
        await humanPause(900, 700);
      }
    } finally {
      this.exporting = null;
      exportBtns.forEach((b) => (b.disabled = false));
      stopBtn.hidden = true;
    }

    const unique = Array.from(new Set(names)).slice(0, MAX_USERS);
    if (!unique.length) {
      status.textContent = note || tr('لا توجد نتائج', 'Nothing found');
      return;
    }
    this.download(`${info.username}_${kind}_${unique.length}.txt`, unique.join('\n') + '\n');
    status.textContent = `${tr(`تم تصدير ${unique.length}`, `Exported ${unique.length}`)}${note ? ` · ${note}` : ''}`;
  }

  /** chrome.downloads accepts data: URLs; fall back to an in-page link. */
  private static download(filename: string, text: string): void {
    const url = `data:text/plain;charset=utf-8,${encodeURIComponent(text)}`;
    chrome.runtime
      .sendMessage({ action: 'DOWNLOAD_MEDIA', url, filename })
      .then((res: any) => {
        if (!res?.success) throw new Error(res?.error || 'download failed');
      })
      .catch(() => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
          URL.revokeObjectURL(a.href);
          a.remove();
        }, 1000);
      });
  }
}
