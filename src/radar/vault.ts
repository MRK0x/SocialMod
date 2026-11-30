import { RadarCommentStyle, RadarSettings } from '../types';
import { CommentLogEntry, RadarReport, SavedRadarTool } from './types';

const STORAGE_KEY = 'socialmodRadarVault';
const MAX_REPORTS = 120;
const MAX_TOOLS = 300;
const MAX_COMMENTS = 250;
const CIRCUIT_BREAKER_MS = 4 * 3600 * 1000; // 4 hours cool-off on Instagram 429/spam warning

interface VaultData {
  reports: RadarReport[];
  tools: SavedRadarTool[];
  comments: CommentLogEntry[];
  circuitBrokenUntil: number;
}

const EMPTY_VAULT: VaultData = {
  reports: [],
  tools: [],
  comments: [],
  circuitBrokenUntil: 0,
};

function csvCell(v: unknown): string {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

export interface AutoCommentCheck {
  ok: boolean;
  reason?:
    | 'circuit_breaker'
    | 'already_commented'
    | 'skip_sensitive_or_ad'
    | 'missing_post_id'
    | 'cooldown'
    | 'hourly_cap'
    | 'daily_cap';
  waitSec?: number;
}

export interface QuotaStats {
  hourUsed: number;
  hourMax: number;
  dayUsed: number;
  dayMax: number;
  cooldownLeftSec: number;
  circuitBrokenUntil: number;
}

export class RadarVault {
  private static data: VaultData = { ...EMPTY_VAULT };
  private static loaded = false;
  private static loadPromise: Promise<void> | null = null;
  private static writeQueue: Promise<void> = Promise.resolve();
  private static listeners: Array<() => void> = [];

  public static async init(): Promise<void> {
    if (this.loaded) return;
    if (this.loadPromise) return this.loadPromise;

    this.loadPromise = (async () => {
      try {
        const stored = await chrome.storage.local.get(STORAGE_KEY);
        this.applyRaw(stored[STORAGE_KEY]);
      } catch {
        this.data = { ...EMPTY_VAULT };
      }
      this.loaded = true;

      chrome.storage?.onChanged?.addListener((changes, area) => {
        if (area === 'local' && changes[STORAGE_KEY]?.newValue) {
          this.applyRaw(changes[STORAGE_KEY].newValue);
          this.notify();
        }
      });
    })();

    return this.loadPromise;
  }

  private static applyRaw(raw: any): void {
    if (!raw || typeof raw !== 'object') {
      this.data = { ...EMPTY_VAULT };
      return;
    }
    this.data = {
      reports: Array.isArray(raw.reports) ? raw.reports.slice(0, MAX_REPORTS) : [],
      tools: Array.isArray(raw.tools) ? raw.tools.slice(0, MAX_TOOLS) : [],
      comments: Array.isArray(raw.comments) ? raw.comments.slice(0, MAX_COMMENTS) : [],
      circuitBrokenUntil: Number(raw.circuitBrokenUntil) || 0,
    };
  }

  private static persist(): Promise<void> {
    this.writeQueue = this.writeQueue
      .then(async () => {
        await chrome.storage.local.set({ [STORAGE_KEY]: this.data });
      })
      .catch((err) => {
        console.warn('[SocialMod Radar] vault persist failed:', err);
      });
    return this.writeQueue;
  }

  public static onChange(cb: () => void): () => void {
    this.listeners.push(cb);
    return () => {
      this.listeners = this.listeners.filter((fn) => fn !== cb);
    };
  }

  private static notify(): void {
    for (const cb of this.listeners) {
      try {
        cb();
      } catch {
        // Ignore listener error
      }
    }
  }

  public static getReport(keyOrMediaId: string): RadarReport | undefined {
    const clean = String(keyOrMediaId || '').split('_')[0];
    return this.data.reports.find(
      (r) => r.key === keyOrMediaId || r.key === clean || r.mediaId === clean || (r.shortcode && r.shortcode === keyOrMediaId)
    );
  }

  public static getReports(): RadarReport[] {
    return this.data.reports;
  }

  public static getTools(): SavedRadarTool[] {
    return this.data.tools;
  }

  public static getComments(): CommentLogEntry[] {
    return this.data.comments;
  }

  public static async saveReport(report: RadarReport): Promise<{ newToolsCount: number }> {
    await this.init();
    const existing = this.getReport(report.key);
    const merged: RadarReport = existing?.commented && !report.commented
      ? { ...report, commented: existing.commented }
      : report;

    this.data.reports = [
      merged,
      ...this.data.reports.filter((r) => r.key !== merged.key && r.mediaId !== merged.mediaId),
    ].slice(0, MAX_REPORTS);

    let newToolsCount = 0;
    for (const t of merged.tools) {
      const toolId = t.name.trim().toLowerCase();
      if (!toolId) continue;
      const prevIdx = this.data.tools.findIndex((x) => x.id === toolId);
      if (prevIdx >= 0) {
        const prev = this.data.tools[prevIdx];
        this.data.tools[prevIdx] = {
          ...prev,
          ...t,
          url: t.url || prev.url,
          starred: prev.starred,
        };
      } else {
        newToolsCount++;
        this.data.tools.unshift({
          ...t,
          id: toolId,
          postKey: merged.key,
          postUrl: merged.postUrl,
          ownerUsername: merged.ownerUsername,
          savedAt: Date.now(),
        });
      }
    }
    if (this.data.tools.length > MAX_TOOLS) {
      // Keep starred tools first when trimming
      const starred = this.data.tools.filter((t) => t.starred);
      const rest = this.data.tools.filter((t) => !t.starred);
      this.data.tools = [...starred, ...rest].slice(0, MAX_TOOLS);
    }

    await this.persist();
    this.notify();
    return { newToolsCount };
  }

  public static async toggleStarTool(id: string): Promise<void> {
    await this.init();
    const item = this.data.tools.find((t) => t.id === id);
    if (!item) return;
    item.starred = !item.starred;
    await this.persist();
    this.notify();
  }

  public static async deleteTool(id: string): Promise<void> {
    await this.init();
    this.data.tools = this.data.tools.filter((t) => t.id !== id);
    await this.persist();
    this.notify();
  }

  public static async clearHistory(): Promise<void> {
    await this.init();
    this.data.reports = [];
    await this.persist();
    this.notify();
  }

  public static hasCommented(key: string, mediaId?: string): boolean {
    const cleanId = mediaId ? mediaId.split('_')[0] : '';
    return this.data.comments.some(
      (c) => c.key === key || (cleanId && (c.mediaId === cleanId || c.key === cleanId))
    );
  }

  public static checkAutoCommentEligibility(report: RadarReport, cfg: RadarSettings): AutoCommentCheck {
    const now = Date.now();
    if (this.data.circuitBrokenUntil > now) {
      return {
        ok: false,
        reason: 'circuit_breaker',
        waitSec: Math.ceil((this.data.circuitBrokenUntil - now) / 1000),
      };
    }
    if (this.hasCommented(report.key, report.mediaId) || report.commented) {
      return { ok: false, reason: 'already_commented' };
    }
    if (report.comments.skipAuto) {
      return { ok: false, reason: 'skip_sensitive_or_ad' };
    }
    const canResolvePk = /^\d{8,}$/.test(report.mediaId) || Boolean(report.shortcode);
    if (!canResolvePk) {
      return { ok: false, reason: 'missing_post_id' };
    }

    const autoHistory = this.data.comments.filter((c) => c.mode === 'auto');
    const lastAuto = autoHistory[0];
    const cooldownMs = Math.max(20, cfg.cooldownSeconds || 90) * 1000;
    if (lastAuto && now - lastAuto.at < cooldownMs) {
      return {
        ok: false,
        reason: 'cooldown',
        waitSec: Math.ceil((cooldownMs - (now - lastAuto.at)) / 1000),
      };
    }

    const hourUsed = autoHistory.filter((c) => now - c.at < 3600_000).length;
    if (hourUsed >= Math.max(1, cfg.maxPerHour || 6)) {
      return { ok: false, reason: 'hourly_cap' };
    }

    const dayUsed = autoHistory.filter((c) => now - c.at < 86_400_000).length;
    if (dayUsed >= Math.max(1, cfg.maxPerDay || 20)) {
      return { ok: false, reason: 'daily_cap' };
    }

    return { ok: true };
  }

  public static quotaStats(cfg: RadarSettings): QuotaStats {
    const now = Date.now();
    const autoHistory = this.data.comments.filter((c) => c.mode === 'auto');
    const lastAuto = autoHistory[0];
    const cooldownMs = Math.max(20, cfg.cooldownSeconds || 90) * 1000;
    const cooldownLeftSec =
      lastAuto && now - lastAuto.at < cooldownMs ? Math.ceil((cooldownMs - (now - lastAuto.at)) / 1000) : 0;

    return {
      hourUsed: autoHistory.filter((c) => now - c.at < 3600_000).length,
      hourMax: Math.max(1, cfg.maxPerHour || 6),
      dayUsed: autoHistory.filter((c) => now - c.at < 86_400_000).length,
      dayMax: Math.max(1, cfg.maxPerDay || 20),
      cooldownLeftSec,
      circuitBrokenUntil: this.data.circuitBrokenUntil > now ? this.data.circuitBrokenUntil : 0,
    };
  }

  public static async recordComment(
    report: RadarReport,
    text: string,
    style: RadarCommentStyle,
    mode: 'manual' | 'auto'
  ): Promise<void> {
    await this.init();
    const at = Date.now();
    const entry: CommentLogEntry = {
      key: report.key,
      mediaId: report.mediaId,
      postUrl: report.postUrl,
      ownerUsername: report.ownerUsername,
      text,
      style,
      mode,
      at,
    };
    this.data.comments = [entry, ...this.data.comments.filter((c) => c.key !== report.key)].slice(0, MAX_COMMENTS);

    const rep = this.getReport(report.key);
    if (rep) {
      rep.commented = { text, at, mode, style };
    }
    report.commented = { text, at, mode, style };

    await this.persist();
    this.notify();
  }

  public static async tripCircuitBreaker(): Promise<void> {
    await this.init();
    this.data.circuitBrokenUntil = Date.now() + CIRCUIT_BREAKER_MS;
    await this.persist();
    this.notify();
  }

  public static exportToolsCsv(): string {
    const rows = [
      ['name', 'kind', 'summary', 'url', 'search_query', 'author', 'post_url', 'saved_at'],
      ...this.data.tools.map((t) => [
        t.name,
        t.kind,
        t.summary,
        t.url || '',
        t.searchQuery,
        `@${t.ownerUsername}`,
        t.postUrl,
        new Date(t.savedAt).toISOString(),
      ]),
    ];
    return '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\n');
  }
}
