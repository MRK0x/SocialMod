import { I18n } from '../core/i18n';
import { MediaRegistry } from '../core/media-registry';
import { SettingsManager } from '../core/settings';
import { RadarAnalyzer } from '../radar/analyzer';
import { RadarLiveStatus, RadarRuntime } from '../radar/runtime';
import { CommenterStoryViewer } from '../radar/story-viewer';
import { RadarReport } from '../radar/types';
import { RadarVault } from '../radar/vault';
import type { ExtractedMediaData, RadarCommentStyle } from '../types';
import { FloatingLauncher } from './floating-launcher';
import { requestSidePanel } from './open-side-panel';

type LegacyRadarTab = 'live' | 'tools' | 'bank' | 'stories' | 'history';

const SVG = {
  radar: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9" opacity=".35"/><circle cx="12" cy="12" r="5" opacity=".65"/><circle cx="12" cy="12" r="2" fill="currentColor" stroke="none"/><path d="M12 12L18.3 5.7"/></svg>`,
  close: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>`,
  eye: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>`,
};

const COPY = {
  ar: {
    brand: 'رادار الذكاء',
    hoverScan: 'فحص بالرادار',
    hoverReady: 'تقرير الرادار ✓',
    hoverStories: 'ستوريات',
    styleAuto: 'تلقائي ✨',
    styleInfo: 'معلومة 💡',
    styleFunny: 'تحشيش 😂',
    styleQuestion: 'سؤال 💬',
    postBtn: 'نشر التعليق',
    posting: 'جاري النشر…',
    autoToastTitle: 'تعليق تلقائي خلال',
    sendNow: 'إرسال الآن',
    editBtn: 'تعديل',
    cancelBtn: 'إلغاء',
    dockTitle: 'تعليق ذكي جاهز على',
    openReport: 'التقرير الكامل',
    secShort: 'ث',
  },
  en: {
    brand: 'AI Post Radar',
    hoverScan: 'Radar Scan',
    hoverReady: 'Radar Ready ✓',
    hoverStories: 'Stories',
    styleAuto: 'Auto ✨',
    styleInfo: 'Insight 💡',
    styleFunny: 'Witty 😂',
    styleQuestion: 'Question 💬',
    postBtn: 'Post Comment',
    posting: 'Posting…',
    autoToastTitle: 'Auto-commenting in',
    sendNow: 'Send now',
    editBtn: 'Edit',
    cancelBtn: 'Cancel',
    dockTitle: 'Smart comment ready for',
    openReport: 'Full Report',
    secShort: 's',
  },
};

type Copy = (typeof COPY)['en'];

function mapLegacyTab(tab?: LegacyRadarTab): {
  view: 'radar' | 'stories' | 'library';
  subTab?: 'tools' | 'bank' | 'history';
} {
  switch (tab) {
    case 'stories':
      return { view: 'stories' };
    case 'tools':
      return { view: 'library', subTab: 'tools' };
    case 'bank':
      return { view: 'library', subTab: 'bank' };
    case 'history':
      return { view: 'library', subTab: 'history' };
    case 'live':
    default:
      return { view: 'radar' };
  }
}

/**
 * Page-anchored Radar surfaces (Section 4.2 & Section 5):
 * 1. Floating Radar orb with scanning animation and `+N` new-tools badge
 * 2. Post hover pill (`Radar Scan` + `Stories`)
 * 3. In-page Comment Dock (6s cancellable auto-comment countdown + 1-click suggest dock)
 *
 * All drawer views now live inside the unified Chrome Side Panel.
 */
export class RadarPanel {
  private static host: HTMLElement | null = null;
  private static shadow: ShadowRoot | null = null;
  private static rootEl: HTMLElement | null = null;
  private static orbBtn: HTMLButtonElement | null = null;
  private static orbBadge: HTMLElement | null = null;
  private static hoverBar: HTMLElement | null = null;
  private static hoverScanBtn: HTMLButtonElement | null = null;
  private static hoverStoriesBtn: HTMLButtonElement | null = null;
  private static dockEl: HTMLElement | null = null;

  private static selectedStyle: RadarCommentStyle = 'auto';
  private static draftByPost = new Map<string, string>();
  private static dismissedDockKeys = new Set<string>();
  private static hoveredArticle: HTMLElement | null = null;
  private static hoveredMedia: ExtractedMediaData | null = null;

  public static init(): void {
    if (this.host) return;
    this.selectedStyle = SettingsManager.get().radar.commentStyle || 'auto';
    this.mountShell();

    RadarRuntime.onStatus((st) => {
      this.syncOrb(st);
      this.syncDock(st);
    });

    SettingsManager.onChange((next) => {
      this.selectedStyle = next.radar.commentStyle || this.selectedStyle;
      this.applyDirection();
      this.syncVisibility();
      this.syncDock(RadarRuntime.getStatus());
    });

    this.bindHoverScanner();
  }

  private static c(): Copy {
    return I18n.isRtl() ? COPY.ar : COPY.en;
  }

  private static el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls = '',
    text = ''
  ): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }

  private static iconSpan(svgMarkup: string, cls = 'ico'): HTMLElement {
    const s = this.el('span', cls);
    s.innerHTML = svgMarkup;
    return s;
  }

  public static open(tab?: LegacyRadarTab, report?: RadarReport, draftText?: string): void {
    this.init();
    if (this.orbBadge) this.orbBadge.classList.add('hidden');
    const mapped = mapLegacyTab(tab);
    requestSidePanel(
      {
        view: mapped.view,
        subTab: mapped.subTab,
        reportKey: report?.key,
        draftText,
        onOpened: () => FloatingLauncher.close(),
      },
      () => FloatingLauncher.openEmbeddedFallback(mapped.view, mapped.subTab)
    );
  }

  public static close(): void {
    FloatingLauncher.close();
  }

  public static toggle(): void {
    this.open('live');
  }

  public static scanAndOpen(media?: ExtractedMediaData, cardEl?: HTMLElement | null): void {
    if (media) {
      void RadarRuntime.scanPost(media, cardEl || null, 'manual');
    } else {
      const cur = RadarRuntime.resolveCurrentTarget();
      if (cur) {
        void RadarRuntime.scanPost(cur.media, cur.el, 'manual');
      }
    }
    this.open('live');
  }

  /** Starts watching all commenters' stories for a post immediately — no AI scan required. */
  public static watchStoriesForMedia(media?: ExtractedMediaData | null): void {
    const resolved = media || RadarRuntime.resolveCurrentTarget()?.media || null;
    if (resolved) {
      const kindPath = resolved.mediaType === 'video' ? 'reel' : 'p';
      void CommenterStoryViewer.startForPost({
        idOrCode: resolved.shortcode || resolved.id,
        shortcode: resolved.shortcode,
        postUrl: resolved.shortcode
          ? `https://www.instagram.com/${kindPath}/${resolved.shortcode}/`
          : location.href,
        ownerUsername: resolved.owner?.username || 'instagram',
      });
    }
    this.open('stories');
  }

  private static mountShell(): void {
    this.host = document.createElement('div');
    this.host.id = 'socialmod-radar';
    this.shadow = this.host.attachShadow({ mode: 'closed' });

    const style = document.createElement('style');
    style.textContent = RADAR_CSS;

    this.rootEl = this.el('div', 'radar-root');

    // 1. Floating Radar Orb
    this.orbBtn = this.el('button', 'radar-orb');
    this.orbBtn.type = 'button';
    const orbRing = this.el('span', 'orb-ring');
    const orbInner = this.el('span', 'orb-inner');
    orbInner.appendChild(this.iconSpan(SVG.radar));
    this.orbBadge = this.el('span', 'orb-badge hidden', '0');
    const orbTip = this.el('span', 'orb-tip');
    this.orbBtn.append(orbRing, orbInner, this.orbBadge, orbTip);
    this.orbBtn.addEventListener('click', () => this.open('live'));

    // 2. Hover Quick Action Bar over any post / carousel / Reel: [Radar Scan] [Stories]
    this.hoverBar = this.el('div', 'hover-bar hidden');

    this.hoverScanBtn = this.el('button', 'hover-scan');
    this.hoverScanBtn.type = 'button';
    this.hoverScanBtn.append(this.iconSpan(SVG.radar, 'h-ico'), this.el('span', 'h-lbl'));
    this.hoverScanBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.hoveredMedia) {
        this.scanAndOpen(this.hoveredMedia, this.hoveredArticle);
      }
    });

    this.hoverStoriesBtn = this.el('button', 'hover-stories');
    this.hoverStoriesBtn.type = 'button';
    this.hoverStoriesBtn.append(this.iconSpan(SVG.eye, 'h-ico'), this.el('span', 'h-stories-lbl'));
    this.hoverStoriesBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.hoveredMedia) {
        this.watchStoriesForMedia(this.hoveredMedia);
      }
    });

    this.hoverBar.append(this.hoverScanBtn, this.hoverStoriesBtn);

    // 3. Quick Comment Dock / Auto-Comment Countdown Card (Section 0.5 & 4.2)
    this.dockEl = this.el('div', 'dock hidden');

    for (const ev of ['keydown', 'keyup', 'keypress'] as const) {
      this.rootEl.addEventListener(ev, (e) => e.stopPropagation());
    }

    this.rootEl.append(this.orbBtn, this.hoverBar, this.dockEl);
    this.shadow.append(style, this.rootEl);
    (document.body || document.documentElement).appendChild(this.host);

    setInterval(() => {
      if (this.host && !this.host.isConnected && document.body) {
        document.body.appendChild(this.host);
      }
      this.syncVisibility();
    }, 2000);

    this.applyDirection();
    this.syncVisibility();
  }

  private static applyDirection(): void {
    if (!this.rootEl) return;
    const c = this.c();
    this.rootEl.dir = I18n.isRtl() ? 'rtl' : 'ltr';
    const orbTip = this.orbBtn?.querySelector('.orb-tip');
    if (orbTip) orbTip.textContent = c.brand;
    const hsLbl = this.hoverStoriesBtn?.querySelector('.h-stories-lbl');
    if (hsLbl) hsLbl.textContent = c.hoverStories;
  }

  private static syncVisibility(): void {
    const enabled = SettingsManager.get().radar.enabled;
    const onStoryOrDm =
      location.pathname.startsWith('/stories/') ||
      location.pathname.startsWith('/direct/') ||
      location.pathname.startsWith('/accounts/');
    const show = enabled && !onStoryOrDm;
    this.orbBtn?.classList.toggle('hidden', !show);
    if (!show) {
      this.hoverBar?.classList.add('hidden');
      this.dockEl?.classList.add('hidden');
    }
  }

  private static syncOrb(st: RadarLiveStatus): void {
    if (!this.orbBtn || !this.orbBadge) return;
    this.orbBtn.classList.toggle('scanning', st.phase === 'scanning');
    this.orbBtn.classList.toggle('dwelling', st.phase === 'dwelling');

    if (st.lastNewTools > 0) {
      this.orbBadge.textContent = `+${st.lastNewTools}`;
      this.orbBadge.classList.remove('hidden');
    }
  }

  // ───────────────────────── hover manual scan chip ─────────────────────────

  private static bindHoverScanner(): void {
    let rafPending = false;
    window.addEventListener(
      'pointermove',
      (e) => {
        if (rafPending) return;
        const cfg = SettingsManager.get().radar;
        if (!cfg.enabled || !cfg.manualButton) {
          this.hoverBar?.classList.add('hidden');
          return;
        }
        rafPending = true;
        requestAnimationFrame(() => {
          rafPending = false;
          this.updateHoverChip(e.clientX, e.clientY);
        });
      },
      { passive: true }
    );

    window.addEventListener(
      'scroll',
      () => {
        if (this.hoveredArticle) this.positionHoverChip(this.hoveredArticle);
      },
      { passive: true, capture: true }
    );
  }

  private static updateHoverChip(x: number, y: number): void {
    if (!this.hoverBar || !this.hoverScanBtn) return;
    const els = document.elementsFromPoint(x, y);
    if (els.some((el) => el === this.host)) return;

    let card: HTMLElement | undefined = els.find((el) => el.tagName === 'ARTICLE') as HTMLElement | undefined;
    if (!card) {
      const video = els.find((el) => el.tagName === 'VIDEO') as HTMLVideoElement | undefined;
      if (video) {
        card = MediaRegistry.findCardRoot(video) || video;
      }
    }
    if (!card || card.hasAttribute('data-instamod-hidden')) {
      this.hoveredArticle = null;
      this.hoveredMedia = null;
      this.hoverBar.classList.add('hidden');
      return;
    }

    if (card !== this.hoveredArticle) {
      this.hoveredArticle = card;
      this.hoveredMedia =
        card instanceof HTMLVideoElement
          ? MediaRegistry.resolveForVideo(card)
          : MediaRegistry.resolveForElement(card);
    }
    if (!this.hoveredMedia) {
      this.hoverBar.classList.add('hidden');
      return;
    }

    const c = this.c();
    const key = RadarAnalyzer.canonicalKey(this.hoveredMedia);
    const ready = Boolean(RadarVault.getReport(key));
    const lbl = this.hoverScanBtn.querySelector('.h-lbl');
    if (lbl) lbl.textContent = ready ? c.hoverReady : c.hoverScan;
    this.hoverScanBtn.classList.toggle('cached', ready);
    const hsLbl = this.hoverStoriesBtn?.querySelector('.h-stories-lbl');
    if (hsLbl) hsLbl.textContent = c.hoverStories;
    this.positionHoverChip(card);
    this.hoverBar.classList.remove('hidden');
  }

  private static positionHoverChip(article: HTMLElement): void {
    if (!this.hoverBar) return;
    const mediaBox =
      article instanceof HTMLVideoElement
        ? article
        : article.querySelector<HTMLElement>('video, img[srcset], ul li img')?.closest('div') || article;
    const r = mediaBox.getBoundingClientRect();
    if (r.width < 120 || r.height < 120 || r.bottom < 60 || r.top > window.innerHeight - 60) {
      this.hoverBar.classList.add('hidden');
      return;
    }
    const top = Math.max(12, r.top + 12);
    const left = I18n.isRtl() ? Math.max(12, r.left + 12) : Math.min(window.innerWidth - 245, r.right - 235);
    this.hoverBar.style.transform = `translate3d(${Math.round(Math.max(12, left))}px, ${Math.round(top)}px, 0)`;
  }

  // ───────────────────────── quick comment & countdown dock ─────────────────────────

  private static syncDock(st: RadarLiveStatus): void {
    if (!this.dockEl) return;
    const cfg = SettingsManager.get().radar;
    if (!cfg.enabled) {
      this.dockEl.classList.add('hidden');
      return;
    }

    // Priority 1: Active Auto-Comment Countdown (always visible in page per Section 0.5)
    if (st.pendingAuto) {
      this.renderAutoCountdownDock(st.pendingAuto);
      this.dockEl.classList.remove('hidden');
      return;
    }

    // Priority 2: 1-Click Suggest Dock when active report has an unposted comment
    const rep = st.activeReport;
    if (
      cfg.commentMode === 'suggest' &&
      rep &&
      !rep.commented &&
      !rep.comments.skipAuto &&
      !this.dismissedDockKeys.has(rep.key)
    ) {
      if (this.dockEl.dataset.forKey !== `suggest:${rep.key}`) {
        this.renderSuggestDock(rep);
      }
      this.dockEl.classList.remove('hidden');
      return;
    }

    this.dockEl.dataset.forKey = '';
    this.dockEl.classList.add('hidden');
  }

  private static renderAutoCountdownDock(pending: NonNullable<RadarLiveStatus['pendingAuto']>): void {
    if (!this.dockEl) return;
    const c = this.c();
    const secLeft = Math.max(1, Math.ceil(pending.remainingMs / 1000));
    const ratio = Math.max(0, Math.min(1, pending.remainingMs / pending.totalMs));

    if (this.dockEl.dataset.forKey !== `auto:${pending.report.key}`) {
      this.dockEl.dataset.forKey = `auto:${pending.report.key}`;
      this.dockEl.replaceChildren();

      const head = this.el('div', 'dk-head');
      const title = this.el('span', 'dk-title');
      head.appendChild(title);

      const preview = this.el('div', 'dk-preview');
      preview.dir = 'auto';
      preview.textContent = pending.text;

      const barWrap = this.el('div', 'dk-bar');
      const barFill = this.el('div', 'dk-bar-fill');
      barWrap.appendChild(barFill);

      const actions = this.el('div', 'dk-actions');
      const sendNow = this.el('button', 'chip-btn primary', c.sendNow);
      sendNow.type = 'button';
      sendNow.addEventListener('click', () => {
        void RadarRuntime.sendComment(pending.report, pending.text, pending.style, 'manual');
      });

      const edit = this.el('button', 'chip-btn', c.editBtn);
      edit.type = 'button';
      edit.addEventListener('click', () => {
        RadarRuntime.cancelPendingAuto();
        this.draftByPost.set(pending.report.key, pending.text);
        this.open('live', pending.report, pending.text);
      });

      const cancel = this.el('button', 'chip-btn danger', c.cancelBtn);
      cancel.type = 'button';
      cancel.addEventListener('click', () => {
        this.dismissedDockKeys.add(pending.report.key);
        RadarRuntime.cancelPendingAuto();
      });

      actions.append(sendNow, edit, cancel);
      this.dockEl.append(head, preview, barWrap, actions);
    }

    const titleEl = this.dockEl.querySelector('.dk-title');
    if (titleEl) {
      titleEl.textContent = `${c.autoToastTitle} ${secLeft}${c.secShort} · @${pending.report.ownerUsername}`;
    }
    const fillEl = this.dockEl.querySelector<HTMLElement>('.dk-bar-fill');
    if (fillEl) {
      fillEl.style.transform = `scaleX(${ratio.toFixed(3)})`;
    }
  }

  private static renderSuggestDock(rep: RadarReport): void {
    if (!this.dockEl) return;
    const c = this.c();
    this.dockEl.dataset.forKey = `suggest:${rep.key}`;
    this.dockEl.replaceChildren();

    const head = this.el('div', 'dk-head');
    head.appendChild(this.el('span', 'dk-title', `${c.dockTitle} @${rep.ownerUsername}`));
    const close = this.el('button', 'dk-x');
    close.type = 'button';
    close.appendChild(this.iconSpan(SVG.close));
    close.addEventListener('click', () => {
      this.dismissedDockKeys.add(rep.key);
      this.dockEl?.classList.add('hidden');
    });
    head.appendChild(close);

    const tones = this.el('div', 'tone-row compact');
    const input = this.el('input', 'dk-input');
    input.type = 'text';
    input.dir = 'auto';
    input.value = this.draftByPost.get(rep.key) ?? RadarRuntime.pickCommentForStyle(rep, this.selectedStyle);
    input.addEventListener('input', () => this.draftByPost.set(rep.key, input.value));

    const styleDefs: Array<[RadarCommentStyle, string]> = [
      ['auto', c.styleAuto],
      ['info', c.styleInfo],
      ['funny', c.styleFunny],
      ['question', c.styleQuestion],
    ];
    for (const [stKey, lbl] of styleDefs) {
      const b = this.el('button', `tone-pill${this.selectedStyle === stKey ? ' on' : ''}`, lbl);
      b.type = 'button';
      b.addEventListener('click', () => {
        this.selectedStyle = stKey;
        tones.querySelectorAll('.tone-pill').forEach((x) => x.classList.remove('on'));
        b.classList.add('on');
        const picked = RadarRuntime.pickCommentForStyle(rep, stKey);
        this.draftByPost.set(rep.key, picked);
        input.value = picked;
      });
      tones.appendChild(b);
    }

    const actions = this.el('div', 'dk-actions');
    const sendBtn = this.el('button', 'chip-btn primary', c.postBtn);
    sendBtn.type = 'button';
    sendBtn.addEventListener('click', async () => {
      const text = input.value.trim();
      if (!text) return;
      sendBtn.disabled = true;
      sendBtn.textContent = c.posting;
      const res = await RadarRuntime.sendComment(rep, text, this.selectedStyle, 'manual');
      if (res.ok) {
        this.dismissedDockKeys.add(rep.key);
        this.dockEl?.classList.add('hidden');
      } else {
        sendBtn.disabled = false;
        sendBtn.textContent = c.postBtn;
        this.open('live', rep, text);
      }
    });

    const openBtn = this.el('button', 'chip-btn', `${c.openReport}${rep.tools.length ? ` (${rep.tools.length})` : ''}`);
    openBtn.type = 'button';
    openBtn.addEventListener('click', () => this.open('live', rep));

    actions.append(sendBtn, openBtn);
    this.dockEl.append(head, tones, input, actions);
  }
}

const RADAR_CSS = `
  :host {
    all: initial;
    --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  }
  .radar-root, .radar-root * {
    box-sizing: border-box;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Tahoma, system-ui, sans-serif;
  }
  .hidden { display: none !important; }
  button {
    font: inherit;
    color: inherit;
    cursor: pointer;
    transition: transform 140ms var(--ease-out), background-color 150ms ease, opacity 150ms ease;
  }
  button:active:not(:disabled) { transform: scale(0.97); }
  button:disabled { opacity: 0.48; cursor: default; }
  button:focus-visible, input:focus-visible {
    outline: 2px solid #8b7bff;
    outline-offset: 2px;
  }
  .ico { display: inline-flex; align-items: center; justify-content: center; flex: none; }
  .ico svg { width: 16px; height: 16px; }

  /* 1. Floating Radar Orb */
  .radar-orb {
    position: fixed;
    right: 24px;
    bottom: 156px;
    z-index: 2147483642;
    width: 48px;
    height: 48px;
    padding: 2px;
    border-radius: 50%;
    border: none;
    background: linear-gradient(135deg, #7b61ff 0%, #e8458b 100%);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.42);
    pointer-events: auto;
  }
  @media (hover: hover) and (pointer: fine) {
    .radar-orb:hover { transform: scale(1.05); }
    .radar-orb:hover .orb-tip { opacity: 1; transform: translateY(-50%) scale(1); }
  }
  .orb-inner {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    border-radius: 50%;
    background: rgba(16, 16, 22, 0.94);
    color: #f4f4f7;
  }
  .orb-inner .ico svg { width: 22px; height: 22px; }
  .orb-ring {
    position: absolute;
    inset: -4px;
    border-radius: 50%;
    border: 2px solid rgba(139, 123, 255, 0.65);
    opacity: 0;
    pointer-events: none;
    transition: opacity 180ms ease;
  }
  .radar-orb.scanning .orb-ring {
    opacity: 1;
    animation: radarPulse 1.2s var(--ease-out) infinite;
  }
  .radar-orb.dwelling .orb-ring {
    opacity: 0.55;
  }
  @keyframes radarPulse {
    0% { transform: scale(0.95); opacity: 0.85; }
    100% { transform: scale(1.26); opacity: 0; }
  }
  .orb-badge {
    position: absolute;
    top: -4px;
    left: -4px;
    min-width: 20px;
    height: 20px;
    padding: 0 5px;
    border-radius: 999px;
    background: #22c58b;
    color: #08130e;
    font-size: 11px;
    font-weight: 800;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    box-shadow: 0 4px 10px rgba(0, 0, 0, 0.35);
  }
  .orb-tip {
    position: absolute;
    right: 56px;
    top: 50%;
    transform: translateY(-50%) scale(0.96);
    transform-origin: right center;
    white-space: nowrap;
    padding: 6px 10px;
    border-radius: 9px;
    background: rgba(18, 18, 24, 0.95);
    color: #f4f4f7;
    font-size: 12px;
    font-weight: 600;
    border: 1px solid rgba(255, 255, 255, 0.1);
    opacity: 0;
    pointer-events: none;
    transition: opacity 140ms var(--ease-out), transform 140ms var(--ease-out);
  }

  /* 2. Hover Quick Action Bar */
  .hover-bar {
    position: fixed;
    left: 0;
    top: 0;
    z-index: 2147483641;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    pointer-events: auto;
  }
  .hover-scan, .hover-stories {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 30px;
    padding: 0 11px;
    border-radius: 999px;
    border: 1px solid rgba(255, 255, 255, 0.16);
    background: rgba(16, 16, 22, 0.86);
    backdrop-filter: blur(14px);
    -webkit-backdrop-filter: blur(14px);
    color: #f4f4f7;
    font-size: 11.5px;
    font-weight: 600;
    box-shadow: 0 8px 22px rgba(0, 0, 0, 0.36);
    pointer-events: auto;
    white-space: nowrap;
  }
  .hover-stories {
    border-color: rgba(139, 123, 255, 0.42);
    color: #ddd6fe;
  }
  .hover-scan.cached {
    border-color: rgba(34, 197, 139, 0.45);
    color: #6ee7b7;
  }
  .hover-scan .h-ico svg, .hover-stories .h-ico svg { width: 14px; height: 14px; color: #b794ff; }

  /* 3. Quick Comment & Countdown Dock */
  .dock {
    position: fixed;
    bottom: 20px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 2147483644;
    width: min(440px, calc(100vw - 96px));
    padding: 12px 14px;
    border-radius: 18px;
    background: rgba(18, 18, 25, 0.95);
    border: 1px solid rgba(255, 255, 255, 0.12);
    backdrop-filter: blur(20px);
    -webkit-backdrop-filter: blur(20px);
    box-shadow: 0 22px 55px rgba(0, 0, 0, 0.55);
    color: #f4f4f7;
    display: flex;
    flex-direction: column;
    gap: 8px;
    pointer-events: auto;
  }
  .dk-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .dk-title { font-size: 12.5px; font-weight: 700; color: #c4b5fd; }
  .dk-x {
    width: 24px; height: 24px; border-radius: 50%; border: none;
    background: rgba(255, 255, 255, 0.08);
    display: inline-flex; align-items: center; justify-content: center; padding: 0;
  }
  .dk-x .ico svg { width: 12px; height: 12px; }
  .dk-preview {
    font-size: 13.5px; line-height: 1.45; color: #f4f4f7;
    padding: 7px 10px; border-radius: 10px; background: rgba(255, 255, 255, 0.06);
  }
  .dk-input {
    width: 100%; padding: 8px 11px; border-radius: 10px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(255, 255, 255, 0.06);
    color: #f4f4f7; font: inherit; font-size: 13px;
  }
  .dk-bar {
    height: 4px; border-radius: 999px; background: rgba(255, 255, 255, 0.1); overflow: hidden;
  }
  .dk-bar-fill {
    height: 100%; width: 100%; transform-origin: left center;
    background: linear-gradient(90deg, #7b61ff, #e8458b);
    transition: transform 150ms linear;
  }
  .dk-actions { display: flex; align-items: center; gap: 6px; }
  .tone-row { display: flex; flex-wrap: wrap; gap: 5px; }
  .tone-row.compact { gap: 4px; }
  .tone-pill {
    border: 1px solid rgba(255, 255, 255, 0.1);
    background: rgba(255, 255, 255, 0.04);
    padding: 4px 9px; border-radius: 999px;
    font-size: 11.5px; font-weight: 600; color: #c8c8d4;
  }
  .tone-pill.on { background: #f4f4f7; color: #111115; border-color: #f4f4f7; }
  .chip-btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 5px;
    padding: 7px 11px; border-radius: 10px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: rgba(255, 255, 255, 0.06);
    font-size: 12px; font-weight: 600; color: #e4e4ec;
  }
  .chip-btn.primary { background: linear-gradient(135deg, #7b61ff, #e8458b); border-color: transparent; color: #fff; }
  .chip-btn.danger { background: rgba(239, 68, 68, 0.16); border-color: rgba(239, 68, 68, 0.35); color: #fca5a5; }
`;
