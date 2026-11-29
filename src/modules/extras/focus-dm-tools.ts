import { SettingsManager } from '../../core/settings';
import { DEFAULT_SETTINGS, ExtrasSettings } from '../../types';
import { LockScreen } from './focus/lock-screen';
import { inWindow, sha256Hex } from './focus/time';
import { DmLayer, L } from './dm/layer';
import { VoiceDownload } from './dm/voice-download';
import { DmNicknames } from './dm/nicknames';
import { DmBackground } from './dm/background';
import { findHeaderName, findMessagesScroller, isDirect, threadId } from './dm/thread';

const UNLOCK_KEY = '__instamod_reels_unlock_until';
const UNLOCK_MS = 15 * 60_000;
const REELS_RE = /^\/reels?(\/|$)/;

/**
 * Focus tools (Reels passcode lock, quiet hours) and DM tools (voice download,
 * local nicknames, local chat background), ported from Beegram for Instagram web.
 * Everything is local to this browser; nothing is sent to Instagram.
 */
export class FocusDmTools {
  private static started = false;
  private static dirty = false;
  private static timer: number | null = null;
  private static lastHref = '';
  private static toolbarKey = 'toolbar:thread';

  /** SHA-256 hex of a passcode, for the popup to store in extras.reelsLock.codeHash. */
  public static hashCode(code: string): Promise<string> {
    return sha256Hex(String(code).trim());
  }

  public static init(): void {
    if (this.started) return;
    this.started = true;

    Promise.all([DmNicknames.load(), DmBackground.load()]).then(() => this.schedule());

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      const a = DmNicknames.onStorageChange(changes);
      const b = DmBackground.onStorageChange(changes);
      if (a || b) this.schedule();
    });
    SettingsManager.onChange(() => this.schedule());

    new MutationObserver(() => this.schedule()).observe(document.body || document.documentElement, {
      childList: true,
      subtree: true,
    });

    // SPA navigation: reset per-page state when the URL changes
    setInterval(() => {
      if (location.href !== this.lastHref) {
        this.lastHref = location.href;
        DmNicknames.restoreAll();
        DmLayer.hideAll();
        this.schedule(0);
      }
    }, 500);
    // Quiet hours start/end without any page activity
    setInterval(() => this.schedule(), 30_000);

    // Hide floating DM controls while scrolling; they are re-placed after
    let scrollTimer: number | null = null;
    window.addEventListener(
      'scroll',
      () => {
        DmLayer.hideAll();
        if (scrollTimer !== null) clearTimeout(scrollTimer);
        scrollTimer = window.setTimeout(() => this.schedule(0), 160);
      },
      { passive: true, capture: true }
    );
    window.addEventListener('resize', () => this.schedule(), { passive: true });

    // Clicking a Reels link while locked: block before Instagram starts playback
    document.addEventListener(
      'click',
      (e) => {
        const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
        if (!a) return;
        let path = '';
        try {
          path = new URL(a.href, location.href).pathname;
        } catch {
          return;
        }
        if (!REELS_RE.test(path)) return;
        const lock = this.lockFor(path);
        if (!lock) return;
        e.preventDefault();
        e.stopPropagation();
        this.showLock(lock, a.href, false);
      },
      true
    );

    this.lastHref = location.href;
    this.schedule(0);
  }

  private static extras(): ExtrasSettings {
    const e = (SettingsManager.get() as any).extras || {};
    const d = DEFAULT_SETTINGS.extras;
    return {
      ...d,
      ...e,
      reelsLock: { ...d.reelsLock, ...(e.reelsLock || {}) },
      quietHours: { ...d.quietHours, ...(e.quietHours || {}) },
    };
  }

  private static schedule(delay = 400): void {
    this.dirty = true;
    if (this.timer !== null) return;
    this.timer = window.setTimeout(() => {
      this.timer = null;
      if (!this.dirty) return;
      this.dirty = false;
      try {
        this.tick();
      } catch (err) {
        console.warn('[SocialMod] focus/DM tools:', err);
      }
    }, delay);
  }

  // ── Focus ─────────────────────────────────────────────────────────────

  private static unlocked(): boolean {
    return Number(sessionStorage.getItem(UNLOCK_KEY) || 0) > Date.now();
  }

  /** Which lock applies to this path right now (null = none). */
  private static lockFor(path: string): 'quiet_all' | 'quiet_reels' | 'code' | null {
    const ex = this.extras();
    const q = ex.quietHours;
    const quiet = q.enabled && inWindow(new Date(), q.from, q.to);
    if (quiet && q.mode === 'block_all' && !path.startsWith('/direct/')) return 'quiet_all';
    if (REELS_RE.test(path)) {
      if (quiet) return 'quiet_reels';
      if (ex.reelsLock.enabled && ex.reelsLock.codeHash && !this.unlocked()) return 'code';
    }
    return null;
  }

  /**
   * @param targetHref where to go after unlocking (click interception), or null when
   *                   already on the locked page
   * @param onPage true when the lock covers the current page
   */
  private static showLock(kind: 'quiet_all' | 'quiet_reels' | 'code', targetHref: string | null, onPage = true): void {
    const ex = this.extras();
    const until = ex.quietHours.to;
    if (kind === 'code') {
      LockScreen.show({
        id: `code:${onPage ? 'page' : targetHref}`,
        title: L('الريلز مقفلة', 'Reels are locked'),
        message: L('أدخل الرمز لفتح الريلز لمدة 15 دقيقة.', 'Enter your passcode to open Reels for 15 minutes.'),
        codeHash: ex.reelsLock.codeHash,
        onUnlock: () => {
          sessionStorage.setItem(UNLOCK_KEY, String(Date.now() + UNLOCK_MS));
          LockScreen.hide();
          if (targetHref) location.assign(targetHref);
        },
        backLabel: onPage ? L('رجوع للرئيسية', 'Back to Home') : L('إلغاء', 'Cancel'),
        onBack: () => (onPage ? location.assign('/') : LockScreen.hide()),
      });
      return;
    }
    const all = kind === 'quiet_all';
    LockScreen.show({
      id: `${kind}:${onPage ? 'page' : targetHref}`,
      title: L('ساعات الهدوء', 'Quiet hours'),
      message: L(`مقفل حتى ${until}.`, `Locked until ${until}.`),
      backLabel: all ? L('فتح الرسائل', 'Open messages') : onPage ? L('رجوع للرئيسية', 'Back to Home') : L('إغلاق', 'Close'),
      onBack: () => {
        if (all) location.assign('/direct/inbox/');
        else if (onPage) location.assign('/');
        else LockScreen.hide();
      },
    });
  }

  private static syncFocus(): void {
    const lock = this.lockFor(location.pathname);
    if (lock) this.showLock(lock, null, true);
    else if (LockScreen.shownId().endsWith(':page')) LockScreen.hide();
  }

  // ── DM ────────────────────────────────────────────────────────────────

  private static syncDm(): void {
    const ex = this.extras();
    const onDirect = isDirect();
    const inThread = onDirect && !!threadId();
    const scroller = inThread ? findMessagesScroller() : null;

    VoiceDownload.sync(onDirect && ex.dmVoiceDownload);
    DmNicknames.sync(onDirect && ex.dmNicknames, scroller);
    DmBackground.sync(inThread && ex.dmBackground, scroller);

    // Thread toolbar (nickname + background), only on an open thread with something to show
    const wantToolbar = !!scroller && (ex.dmNicknames || ex.dmBackground);
    if (!wantToolbar) {
      DmLayer.prune('toolbar:', new Set());
      return;
    }
    const key = `${this.toolbarKey}:${ex.dmNicknames ? 'n' : ''}${ex.dmBackground ? 'b' : ''}`;
    DmLayer.prune('toolbar:', new Set([key]));
    const ctl = DmLayer.control(key, (el) => {
      const bar = document.createElement('div');
      bar.className = 'bar';
      el.appendChild(bar);
      if (ex.dmNicknames) DmNicknames.buildEditor(bar, () => (findMessagesScroller() ? findHeaderName(findMessagesScroller()!) : null));
      if (ex.dmBackground) DmBackground.buildControls(bar, () => this.schedule(0));
    });
    DmBackground.refreshControls(ctl);
    const r = scroller!.getBoundingClientRect();
    const rtl = document.documentElement.dir === 'rtl';
    const width = ctl.getBoundingClientRect().width || 220;
    DmLayer.place(ctl, rtl ? r.left + 10 : r.right - width - 18, r.top + 10);
  }

  private static tick(): void {
    this.syncFocus();
    this.syncDm();
  }
}
