import { ExtractedMediaData, RadarCommentStyle } from '../types';
import { SettingsManager } from '../core/settings';
import { MediaRegistry } from '../core/media-registry';
import { VideoObserver } from '../core/video-observer';
import { Diagnostics } from '../core/diagnostics';
import { FrameCapture } from '../core/frame-capture';
import { IgRateLimitError, IgWeb } from '../core/ig/web';
import { CreatorStudio } from '../ui/creator-studio';
import { RadarAnalyzer } from './analyzer';
import { CommentBank } from './comment-bank';
import { RadarReport } from './types';
import { RadarVault } from './vault';

export interface PendingAutoComment {
  report: RadarReport;
  text: string;
  style: RadarCommentStyle;
  totalMs: number;
  remainingMs: number;
}

export interface RadarLiveStatus {
  phase: 'idle' | 'dwelling' | 'scanning' | 'ready' | 'error';
  dwellProgress: number; // 0..1
  scanningKey?: string;
  activeReport: RadarReport | null;
  /** Currently focused visible Instagram post right on screen (even before any AI scan) */
  focusedMedia?: {
    key: string;
    idOrCode: string;
    shortcode?: string;
    postUrl: string;
    ownerUsername: string;
    mediaType: 'image' | 'video' | 'carousel';
  } | null;
  lastNewTools: number;
  lastHarvest?: { key: string; added: number; nicheId: string; at: number };
  error?: string;
  aiConnected: boolean;
  pendingAuto: PendingAutoComment | null;
}

export class RadarRuntime {
  private static started = false;
  private static status: RadarLiveStatus = {
    phase: 'idle',
    dwellProgress: 0,
    activeReport: null,
    lastNewTools: 0,
    aiConnected: true,
    pendingAuto: null,
  };
  private static statusListeners: Array<(s: RadarLiveStatus) => void> = [];

  // Passive frame sampler (never pauses or seeks playing videos)
  private static scratchCanvas: HTMLCanvasElement | null = null;
  private static frameRing = new Map<string, string[]>();

  // Dwell tracking
  private static visibleRatios = new Map<HTMLElement, number>();
  private static intersection: IntersectionObserver | null = null;
  private static mutation: MutationObserver | null = null;
  private static focusedKey = '';
  private static dwellMs = 0;
  private static lastTickAt = 0;

  // Scan & connection guards
  private static inFlight = new Set<string>();
  private static failedKeys = new Set<string>();
  private static autoHarvestedKeys = new Set<string>();
  private static connCheckedAt = 0;
  private static autoTimer: ReturnType<typeof setInterval> | null = null;
  private static autoLastAt = 0;

  public static init(): void {
    if (this.started) return;
    this.started = true;

    void CommentBank.init();
    void RadarVault.init().then(() => {
      const latest = RadarVault.getReports()[0] || null;
      if (latest && !this.status.activeReport) {
        this.updateStatus({ activeReport: latest, phase: 'ready' });
      }
    });

    void this.refreshAiConnection();
    this.setupObservers();
    setInterval(() => this.onTick(), 300);

    SettingsManager.onChange((next) => {
      if (!next.radar.enabled || next.radar.commentMode !== 'auto') {
        this.cancelPendingAuto();
      }
      if (!next.radar.enabled) {
        this.dwellMs = 0;
        this.updateStatus({ phase: this.status.activeReport ? 'ready' : 'idle', dwellProgress: 0 });
      }
    });
  }

  public static getStatus(): RadarLiveStatus {
    return this.status;
  }

  public static onStatus(cb: (s: RadarLiveStatus) => void): () => void {
    this.statusListeners.push(cb);
    cb(this.status);
    return () => {
      this.statusListeners = this.statusListeners.filter((fn) => fn !== cb);
    };
  }

  private static updateStatus(patch: Partial<RadarLiveStatus>): void {
    this.status = { ...this.status, ...patch };
    for (const cb of this.statusListeners) {
      try {
        cb(this.status);
      } catch {
        // Ignore
      }
    }
  }

  private static async refreshAiConnection(): Promise<boolean> {
    if (Date.now() - this.connCheckedAt < 35_000) return this.status.aiConnected;
    this.connCheckedAt = Date.now();
    try {
      const res = await chrome.runtime.sendMessage({ action: 'AI_CONNECTIONS' });
      if (res?.ok && res.conn) {
        const c = res.conn;
        const anyConnected = Boolean(
          c.chatgpt || c.openrouter || c.gemini || c.openai || c.claude || c.builtin || c.custom
        );
        this.updateStatus({ aiConnected: anyConnected });
        return anyConnected;
      }
    } catch {
      // Ignore transient SW wake error
    }
    return this.status.aiConnected;
  }

  private static setupObservers(): void {
    this.intersection = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          if (entry.isIntersecting && entry.intersectionRatio >= 0.35) {
            this.visibleRatios.set(el, entry.intersectionRatio);
          } else {
            this.visibleRatios.delete(el);
          }
        }
      },
      { threshold: [0, 0.35, 0.55, 0.75, 0.9] }
    );

    const observeArticles = () => {
      document.querySelectorAll<HTMLElement>('article').forEach((art) => {
        this.intersection?.observe(art);
      });
    };
    observeArticles();

    let mutQueued = false;
    this.mutation = new MutationObserver(() => {
      if (mutQueued) return;
      mutQueued = true;
      setTimeout(() => {
        mutQueued = false;
        observeArticles();
        for (const el of this.visibleRatios.keys()) {
          if (!el.isConnected) this.visibleRatios.delete(el);
        }
      }, 450);
    });
    if (document.body) {
      this.mutation.observe(document.body, { childList: true, subtree: true });
    }
  }

  private static grabVideoFrameInstant(video: HTMLVideoElement, maxWidth = 540): string | null {
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w || !h || video.readyState < 2) return null;
    const scale = Math.min(1, maxWidth / w);
    if (!this.scratchCanvas) this.scratchCanvas = document.createElement('canvas');
    const cv = this.scratchCanvas;
    cv.width = Math.max(1, Math.round(w * scale));
    cv.height = Math.max(1, Math.round(h * scale));
    const ctx = cv.getContext('2d');
    if (!ctx) return null;
    try {
      ctx.drawImage(video, 0, 0, cv.width, cv.height);
      return cv.toDataURL('image/jpeg', 0.72).split(',')[1] || null;
    } catch {
      return null;
    }
  }

  private static samplePassiveVideoFrame(video: HTMLVideoElement, key: string): void {
    if (video.paused || video.readyState < 2) return;
    const frame = this.grabVideoFrameInstant(video);
    if (!frame) return;
    const list = this.frameRing.get(key) || [];
    if (list.length >= 6) list.shift();
    list.push(frame);
    this.frameRing.set(key, list);
    if (this.frameRing.size > 12) {
      const oldest = this.frameRing.keys().next().value;
      if (oldest) this.frameRing.delete(oldest);
    }
  }

  /** Picks the single dominant post or Reel currently in view. */
  public static resolveCurrentTarget(): { el: HTMLElement; media: ExtractedMediaData; key: string } | null {
    const path = location.pathname;
    if (path.startsWith('/stories/') || path.startsWith('/direct/') || path.startsWith('/accounts/')) {
      return null;
    }

    // 1. Modal dialog post (Explore / Profile post click) takes priority
    const dialogArticle = document.querySelector<HTMLElement>('[role="dialog"] article');
    if (dialogArticle) {
      const media = MediaRegistry.resolveForElement(dialogArticle);
      if (media) return { el: dialogArticle, media, key: RadarAnalyzer.canonicalKey(media) };
    }

    // 2. Full-screen Reels player (/reels/ or /reel/) or dominant active video without <article>
    if (/^\/reels?(\/|$)/.test(path)) {
      const ctrl = VideoObserver.getActiveController();
      const video = ctrl?.getVideo();
      if (video && video.isConnected) {
        const card = MediaRegistry.findCardRoot(video) || video;
        const media = MediaRegistry.resolveForVideo(video);
        return { el: card, media, key: RadarAnalyzer.canonicalKey(media) };
      }
    }

    // 3. Highest-visibility <article> in viewport
    let bestEl: HTMLElement | null = null;
    let bestScore = 0;
    for (const [el, ratio] of this.visibleRatios.entries()) {
      if (!el.isConnected || el.hidden || el.style.display === 'none') continue;
      if (el.hasAttribute('data-instamod-hidden') || el.dataset.imxPolicy === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.height < 140 || r.width < 180) continue;
      // Favor articles centered near viewport middle
      const centerDist = Math.abs(r.top + r.height / 2 - window.innerHeight / 2);
      const score = ratio - centerDist / (window.innerHeight * 2.5);
      if (score > bestScore) {
        bestScore = score;
        bestEl = el;
      }
    }

    if (bestEl) {
      const media = MediaRegistry.resolveForElement(bestEl);
      if (media) return { el: bestEl, media, key: RadarAnalyzer.canonicalKey(media) };
    }

    // 4. Active playing video fallback
    const ctrl = VideoObserver.getActiveController();
    const video = ctrl?.getVideo();
    if (video && video.isConnected) {
      const card = MediaRegistry.findCardRoot(video) || video;
      const media = MediaRegistry.resolveForVideo(video);
      return { el: card, media, key: RadarAnalyzer.canonicalKey(media) };
    }

    return null;
  }

  private static onTick(): void {
    const now = Date.now();
    const dt = this.lastTickAt ? Math.min(1000, now - this.lastTickAt) : 300;
    this.lastTickAt = now;

    const cfg = SettingsManager.get().radar;
    if (!cfg.enabled) return;

    // Pause timers cleanly when tab is hidden or overlays lock the screen
    if (document.hidden || CreatorStudio.isOpen() || document.getElementById('instamod-focus-lock')) {
      return;
    }

    const target = this.resolveCurrentTarget();
    if (!target) {
      if (this.status.phase === 'dwelling') {
        this.updateStatus({ phase: this.status.activeReport ? 'ready' : 'idle', dwellProgress: 0 });
      }
      this.focusedKey = '';
      this.dwellMs = 0;
      return;
    }

    // Sample video frames passively roughly every ~900ms
    const video = target.el instanceof HTMLVideoElement ? target.el : target.el.querySelector('video');
    if (video && Math.floor(now / 900) !== Math.floor((now - dt) / 900)) {
      this.samplePassiveVideoFrame(video, target.key);
    }

    if (target.key !== this.focusedKey) {
      this.focusedKey = target.key;
      this.dwellMs = 0;

      const kindPath = target.media.mediaType === 'video' ? 'reel' : 'p';
      const focusedMedia = {
        key: target.key,
        idOrCode: target.media.shortcode || target.media.id,
        shortcode: target.media.shortcode,
        postUrl: target.media.shortcode
          ? `https://www.instagram.com/${kindPath}/${target.media.shortcode}/`
          : location.href,
        ownerUsername: target.media.owner?.username || 'instagram',
        mediaType: target.media.mediaType,
      };

      // If this post was already scanned earlier, surface its cached report immediately!
      const cached = RadarVault.getReport(target.key);
      if (cached) {
        this.updateStatus({
          phase: 'ready',
          dwellProgress: 1,
          activeReport: cached,
          focusedMedia,
          error: undefined,
        });
      } else {
        this.updateStatus({
          phase: this.status.phase === 'dwelling' ? (this.status.activeReport ? 'ready' : 'idle') : this.status.phase,
          dwellProgress: 0,
          focusedMedia,
        });
      }
    }

    if (target.media.isSponsored) return;

    this.dwellMs += dt;

    // 1. Fast comment auto-harvest on EVERY post you dwell on (~0.9s), completely independent of AI scan!
    if (
      cfg.autoHarvestComments !== false &&
      this.dwellMs >= 900 &&
      !this.autoHarvestedKeys.has(target.key)
    ) {
      this.autoHarvestedKeys.add(target.key);
      void this.fastHarvestMedia(target.key, target.media, target.el);
    }

    // 2. AI Auto-Scan runs ONLY when user explicitly chose Auto mode (default is Manual!)
    if (!cfg.autoScan) return;
    if (this.inFlight.has(target.key) || this.failedKeys.has(target.key) || RadarVault.getReport(target.key)) {
      return;
    }

    const thresholdMs = Math.max(2, Math.min(15, cfg.dwellSeconds || 4)) * 1000;
    const progress = Math.min(1, this.dwellMs / thresholdMs);

    if (this.inFlight.size === 0) {
      this.updateStatus({ phase: 'dwelling', dwellProgress: progress });
    }

    if (this.dwellMs >= thresholdMs) {
      this.dwellMs = 0;
      void this.triggerAutoScan(target.media, target.el);
    }
  }

  /**
   * Rapidly harvests comments from a post you stopped on (~0.9s dwell) and trains CommentBank
   * under the fast-classified context niche without requiring or triggering any AI call.
   */
  private static async fastHarvestMedia(
    key: string,
    media: ExtractedMediaData,
    cardEl: HTMLElement | null
  ): Promise<void> {
    const idOrCode = media.shortcode || media.id;
    if (!idOrCode) return;
    try {
      await CommentBank.init();
      const items = await IgWeb.getComments(idOrCode, {
        maxPages: 2,
        maxComments: 50,
        pageDelayMs: 120,
      });
      if (!items.length) return;
      const crowd = [
        ...items.slice(0, 14).map((x) => x.text),
        ...RadarAnalyzer.scrapeVisibleComments(cardEl, media.owner?.username, media.caption),
      ];
      const existingReport = RadarVault.getReport(key);
      const nicheId = existingReport?.nicheId || CommentBank.classifyNicheFast(media, crowd).nicheId;
      const res = await CommentBank.ingestComments(nicheId, items, {
        shortcode: media.shortcode,
        ownerUsername: media.owner?.username,
      });
      if (res.added > 0) {
        Diagnostics.bump('commentsHarvested', res.added);
        this.updateStatus({
          lastHarvest: { key, added: res.added, nicheId, at: Date.now() },
        });
      }
    } catch {
      // Quietly ignore transient non-post DOM elements or login-gated endpoints
    }
  }

  private static async triggerAutoScan(media: ExtractedMediaData, el: HTMLElement): Promise<void> {
    const connected = await this.refreshAiConnection();
    if (!connected) {
      this.updateStatus({ phase: this.status.activeReport ? 'ready' : 'idle', dwellProgress: 0 });
      return;
    }
    await this.scanPost(media, el, 'auto');
  }

  /** Scans a post (manual button click or auto dwell) and persists its RadarReport. */
  public static async scanPost(
    media: ExtractedMediaData,
    cardEl: HTMLElement | null,
    trigger: 'auto' | 'manual' = 'manual',
    forceRescan = false
  ): Promise<RadarReport | null> {
    const key = RadarAnalyzer.canonicalKey(media);
    if (!forceRescan) {
      const existing = RadarVault.getReport(key);
      if (existing) {
        this.updateStatus({ phase: 'ready', activeReport: existing, dwellProgress: 1, error: undefined });
        return existing;
      }
    }
    if (this.inFlight.has(key)) return null;

    this.inFlight.add(key);
    this.updateStatus({
      phase: 'scanning',
      scanningKey: key,
      dwellProgress: 1,
      error: undefined,
    });

    try {
      const video =
        cardEl instanceof HTMLVideoElement
          ? cardEl
          : cardEl?.querySelector('video') ||
            (media.mediaType === 'video' ? VideoObserver.getActiveController()?.getVideo() || null : null);

      let frames = this.frameRing.get(key)?.slice() || [];
      if (video) {
        const live = this.grabVideoFrameInstant(video);
        if (live && frames.length < 6) frames.push(live);
        // Only seek-sample on explicit manual scan of a paused video when we have < 2 frames
        if (trigger === 'manual' && video.paused && frames.length < 2) {
          const sampled = await FrameCapture.sample(video, 5, 540).catch(() => []);
          if (sampled.length) frames = sampled;
        }
      }

      const domImageUrls = cardEl ? MediaRegistry.collectCardImages(cardEl) : [];
      const crowdComments = RadarAnalyzer.scrapeVisibleComments(cardEl, media.owner?.username, media.caption);
      const durationSec = video && Number.isFinite(video.duration) ? video.duration : undefined;

      await CommentBank.init();
      const settings = SettingsManager.get();
      const cfg = settings.radar;
      const guessed = CommentBank.classifyNicheFast(media, crowdComments);
      const postHasArabic = /[\u0600-\u06FF]/.test(`${media.caption || ''} ${crowdComments.join(' ')}`);
      const preSamples =
        cfg.useTrainedBank !== false && guessed.nicheId !== 'general'
          ? CommentBank.getTrainingSamples(guessed.nicheId, 12, postHasArabic ? 'ar' : undefined).map((x) => x.text)
          : [];

      const report = await RadarAnalyzer.analyzePost(media, {
        frames,
        domImageUrls,
        crowdComments,
        durationSec,
        guessedNicheId: guessed.nicheId,
        trainedSamples: preSamples,
      });

      // If AI discovered the true niche from visual content (e.g. captionless comedy/football Reel)
      // and we have trained examples for that niche, refine comments using its trained style memory.
      if (
        cfg.useTrainedBank !== false &&
        report.nicheId &&
        report.nicheId !== guessed.nicheId &&
        !report.comments.skipAuto
      ) {
        const nicheTrained = CommentBank.getTrainingSamples(report.nicheId, 12, postHasArabic ? 'ar' : undefined);
        if (nicheTrained.length >= 3) {
          try {
            const refined = await RadarAnalyzer.regenerateComments(
              report,
              cfg.commentStyle || 'auto',
              settings.language,
              report.nicheId
            );
            report.comments = refined.comments;
            report.trainedExamplesUsed = refined.trainedExamplesUsed;
          } catch {
            // Keep initial comments if refinement fails
          }
        }
      }

      const { newToolsCount } = await RadarVault.saveReport(report);
      Diagnostics.bump('radarScanned');
      this.failedKeys.delete(key);

      this.updateStatus({
        phase: 'ready',
        scanningKey: undefined,
        activeReport: report,
        lastNewTools: newToolsCount,
        aiConnected: true,
        error: undefined,
      });

      // Auto-harvest top comments in background into the verified niche Training Bank
      if (cfg.autoHarvestComments !== false && !media.isSponsored && !this.autoHarvestedKeys.has(report.key)) {
        this.autoHarvestedKeys.add(report.key);
        void this.harvestPostComments(report, report.nicheId, 1, 25);
      }

      if (cfg.enabled && cfg.commentMode === 'auto' && !media.isSponsored) {
        this.maybeScheduleAutoComment(report, media);
      }

      return report;
    } catch (err: any) {
      if (trigger === 'auto') this.failedKeys.add(key);
      const msg = err?.message || String(err);
      this.updateStatus({
        phase: 'error',
        scanningKey: undefined,
        error: msg,
      });
      return null;
    } finally {
      this.inFlight.delete(key);
    }
  }

  public static pickCommentForStyle(report: RadarReport, style: RadarCommentStyle): string {
    switch (style) {
      case 'info':
        return report.comments.info || report.comments.auto;
      case 'funny':
        return report.comments.funny || report.comments.auto;
      case 'question':
        return report.comments.question || report.comments.auto;
      case 'auto':
      default:
        return report.comments.auto;
    }
  }

  private static maybeScheduleAutoComment(report: RadarReport, media: ExtractedMediaData): void {
    const cfg = SettingsManager.get().radar;
    const myId = IgWeb.myId();
    if (!myId) return;
    // Never auto-comment on your own posts
    if (media.owner?.pk && String(media.owner.pk) === myId) return;

    const check = RadarVault.checkAutoCommentEligibility(report, cfg);
    if (!check.ok) return;

    const style = cfg.commentStyle || 'auto';
    const text = this.pickCommentForStyle(report, style).trim();
    if (!text || text.length < 2) return;

    this.cancelPendingAuto();
    // Human-like 6s visible countdown so the user can cancel or edit with 1 click
    const totalMs = 6000;
    const pending: PendingAutoComment = {
      report,
      text,
      style,
      totalMs,
      remainingMs: totalMs,
    };
    this.autoLastAt = Date.now();
    this.updateStatus({ pendingAuto: pending });

    this.autoTimer = setInterval(() => {
      const cur = this.status.pendingAuto;
      if (!cur) {
        this.cancelPendingAuto();
        return;
      }
      const now = Date.now();
      if (document.hidden) {
        this.autoLastAt = now;
        return;
      }
      const dt = now - this.autoLastAt;
      this.autoLastAt = now;
      const remainingMs = Math.max(0, cur.remainingMs - dt);
      if (remainingMs <= 0) {
        this.cancelPendingAuto();
        void this.sendComment(cur.report, cur.text, cur.style, 'auto');
      } else {
        this.updateStatus({ pendingAuto: { ...cur, remainingMs } });
      }
    }, 150);
  }

  public static cancelPendingAuto(): void {
    if (this.autoTimer) {
      clearInterval(this.autoTimer);
      this.autoTimer = null;
    }
    if (this.status.pendingAuto) {
      this.updateStatus({ pendingAuto: null });
    }
  }

  public static async sendComment(
    report: RadarReport,
    text: string,
    style: RadarCommentStyle,
    mode: 'manual' | 'auto'
  ): Promise<{ ok: boolean; error?: string }> {
    this.cancelPendingAuto();
    const trimmed = text.trim();
    if (!trimmed) return { ok: false, error: 'Empty comment' };

    try {
      const targetId = report.shortcode || report.mediaId;
      await IgWeb.addComment(targetId, trimmed);
      await RadarVault.recordComment(report, trimmed, style, mode);
      Diagnostics.bump('commentsPosted');
      if (this.status.activeReport?.key === report.key) {
        this.updateStatus({ activeReport: { ...report, commented: { text: trimmed, at: Date.now(), mode, style } } });
      }
      return { ok: true };
    } catch (err: any) {
      if (err instanceof IgRateLimitError || err?.rateLimited) {
        await RadarVault.tripCircuitBreaker();
      }
      const msg = err?.message || String(err);
      Diagnostics.error('RadarComment', err);
      return { ok: false, error: msg };
    }
  }

  /**
   * Harvests real comments from a post into CommentBank under its detected (or chosen) niche.
   * Called automatically with 1 page on scanned posts, or manually with 3+ pages for deep training.
   */
  public static async harvestPostComments(
    report: RadarReport,
    nicheOverride?: string,
    maxPages = 3,
    maxComments = 75
  ): Promise<{ ok: boolean; added: number; fetched: number; totalInNiche: number; error?: string }> {
    const nicheId = CommentBank.normalizeNicheId(nicheOverride || report.nicheId || 'general');
    try {
      const targetId = report.shortcode || report.mediaId;
      const items = await IgWeb.getComments(targetId, { maxPages, maxComments });
      const res = await CommentBank.ingestComments(nicheId, items, {
        shortcode: report.shortcode,
        ownerUsername: report.ownerUsername,
      });
      if (res.added > 0) {
        Diagnostics.bump('commentsHarvested', res.added);
      }
      const nextCount = (report.harvestedCount || 0) + res.added;
      const updatedReport: RadarReport = { ...report, harvestedCount: nextCount };
      await RadarVault.saveReport(updatedReport);
      if (this.status.activeReport?.key === report.key) {
        this.updateStatus({ activeReport: updatedReport });
      }
      return { ok: true, added: res.added, fetched: items.length, totalInNiche: res.totalInNiche };
    } catch (err: any) {
      return {
        ok: false,
        added: 0,
        fetched: 0,
        totalInNiche: CommentBank.getByNiche(nicheId).length,
        error: err?.message || String(err),
      };
    }
  }

  /** Re-classifies a report into another niche (e.g. user overrides 'general' -> 'comedy'). */
  public static async changeReportNiche(report: RadarReport, newNicheId: string): Promise<RadarReport> {
    const niche = CommentBank.getNiche(newNicheId);
    const lang = SettingsManager.get().language;
    const updated: RadarReport = {
      ...report,
      nicheId: niche.id,
      nicheLabel: lang === 'ar' ? niche.labelAr : niche.labelEn,
    };
    await RadarVault.saveReport(updated);
    if (this.status.activeReport?.key === report.key) {
      this.updateStatus({ activeReport: updated });
    }
    return updated;
  }
}
