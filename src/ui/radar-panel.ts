import {
  ExtractedMediaData,
  RadarCommentMode,
  RadarCommentStyle,
} from '../types';
import { I18n } from '../core/i18n';
import { SettingsManager } from '../core/settings';
import { MediaRegistry } from '../core/media-registry';
import { RadarAnalyzer } from '../radar/analyzer';
import { RadarLiveStatus, RadarRuntime } from '../radar/runtime';
import { RadarReport, RadarToolKind, SavedRadarTool } from '../radar/types';
import { RadarVault } from '../radar/vault';

type PanelTab = 'live' | 'tools' | 'history';
type ToolFilter = 'all' | 'starred' | 'tools' | 'ai' | 'apps' | 'trends';

const SVG = {
  radar: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9" opacity=".35"/><circle cx="12" cy="12" r="5" opacity=".65"/><circle cx="12" cy="12" r="2" fill="currentColor" stroke="none"/><path d="M12 12L18.3 5.7"/></svg>`,
  close: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>`,
  refresh: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>`,
  send: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4 20-7z"/></svg>`,
  star: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3.2l2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-2.9-5.3 2.9 1.1-6L3.4 9.5l6-.8z"/></svg>`,
  starLine: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3.2l2.6 5.5 6 .8-4.4 4.2 1.1 6-5.3-2.9-5.3 2.9 1.1-6L3.4 9.5l6-.8z"/></svg>`,
  ext: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17L17 7"/><path d="M9 7h8v8"/></svg>`,
  search: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>`,
  copy: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/></svg>`,
  download: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v12"/><path d="M7 11l5 5 5-5"/><path d="M5 20h14"/></svg>`,
};

const COPY = {
  ar: {
    brand: 'رادار الذكاء',
    scanNow: 'افحص الحالي',
    rescan: 'إعادة فحص',
    hoverScan: 'فحص بالرادار',
    hoverReady: 'تقرير الرادار ✓',
    tabLive: 'المنشور',
    tabTools: 'الأدوات',
    tabHistory: 'السجل',
    noAiTitle: 'اربط حساب ذكاء اصطناعي أولاً',
    noAiSub: 'افتح إعدادات SocialMod ← تبويب AI وسجّل دخولك في Gemini أو OpenRouter أو ChatGPT ليبدأ الرادار تلقائياً.',
    idleTitle: 'الرادار جاهز للالتقاط',
    idleSub: 'توقّف على أي منشور (صورة، كاروسيل، أو ريل) لبضع ثوانٍ، أو اضغط "افحص الحالي" لتحليل المحتوى واستخراج الأدوات والخوارزمية.',
    scanning: 'جاري تحليل المنشور والصورة والخوارزمية…',
    dwelling: 'يرصد المنشور…',
    typeImage: 'صورة',
    typeCarousel: 'كاروسيل',
    typeVideo: 'ريلز / فيديو',
    trending: 'ترند نشط 🔥',
    scoreLabel: 'قوة الانتشار',
    secContent: 'محتوى المنشور والصورة',
    secTools: 'الأدوات والموارد المكتشفة',
    noToolsInPost: 'لم يُرصد اسم أداة أو موقع محدد في هذا المنشور.',
    openLink: 'فتح الرابط',
    searchWeb: 'بحث فوري',
    secViral: 'تفكيك الخوارزمية وليش ضرب ترند',
    hookLbl: 'الخطاف (أول 3 ثوانٍ / الكادر)',
    whyLbl: 'عوامل انتشار المنشور',
    formulaLbl: 'المعادلة القابلة للتكرار',
    copyFormula: 'نسخ المعادلة',
    secComment: 'التعليق الذكي التلقائي',
    modeSuggest: 'اقتراح بضغطة',
    modeAuto: 'تلقائي كامل',
    modeOff: 'متوقف',
    styleAuto: 'تلقائي ✨',
    styleInfo: 'معلومة 💡',
    styleFunny: 'تحشيش 😂',
    styleQuestion: 'سؤال 💬',
    regen: 'تجديد',
    regenBusy: 'جاري التوليد…',
    commentPlaceholder: 'اكتب أو عدّل التعليق الذكي هنا…',
    postBtn: 'نشر التعليق',
    posting: 'جاري النشر…',
    postedBadge: 'تم التعليق ✓',
    copied: 'تم النسخ ✓',
    copyBtn: 'نسخ',
    skipNotice: 'تم إيقاف التعليق التلقائي لهذا المنشور:',
    sourcesLbl: 'المصادر الموثقة',
    views: 'مشاهدة',
    vph: '/ساعة',
    eng: 'تفاعل',
    likes: 'إعجاب',
    comments: 'تعليق',
    shares: 'مشاركة',
    searchTools: 'ابحث في الأدوات المحفوظة…',
    fltAll: 'الكل',
    fltStar: '★ المفضلة',
    fltTools: 'أدوات ومواقع',
    fltAi: 'ذكاء اصطناعي',
    fltApps: 'تطبيقات وRepos',
    fltTrends: 'ترندات',
    exportCsv: 'تصدير CSV',
    emptyTools: 'خزنة الأدوات فارغة حالياً. سيلتقط الرادار أي أداة أو موقع يظهر في المنشورات ويحفظه هنا تلقائياً.',
    fromPost: 'من منشور',
    quotaTitle: 'حماية الحساب وحدود التعليق التلقائي',
    quotaHour: 'الساعة',
    quotaDay: 'اليوم',
    quotaCooldown: 'تهدئة',
    circuitTripped: 'تم إيقاف التعليق التلقائي مؤقتاً لحماية حسابك بسبب تنبيه تقييد من إنستقرام.',
    recentScans: 'آخر المنشورات المفحوصة',
    clearHistory: 'مسح السجل',
    recentComments: 'آخر التعليقات المنشورة',
    emptyHistory: 'لا توجد منشورات مفحوصة بعد.',
    modeTagAuto: 'تلقائي',
    modeTagManual: 'يدوي',
    autoToastTitle: 'تعليق تلقائي خلال',
    sendNow: 'إرسال الآن',
    editBtn: 'تعديل',
    cancelBtn: 'إلغاء',
    dockTitle: 'تعليق ذكي جاهز على',
    openReport: 'التقرير الكامل',
    kindLabels: {
      tool: 'أداة',
      ai_model: 'نموذج AI',
      website: 'موقع',
      app: 'تطبيق',
      repo: 'مستودع كود',
      prompt: 'برومبت',
      product: 'منتج',
      trend: 'ترند',
    } as Record<RadarToolKind, string>,
  },
  en: {
    brand: 'AI Post Radar',
    scanNow: 'Scan current',
    rescan: 'Rescan',
    hoverScan: 'Radar Scan',
    hoverReady: 'Radar Ready ✓',
    tabLive: 'Live Post',
    tabTools: 'Tools Vault',
    tabHistory: 'History',
    noAiTitle: 'Connect an AI provider first',
    noAiSub: 'Open SocialMod settings → AI tab and sign in with Gemini, OpenRouter, or ChatGPT so the Radar can analyze posts.',
    idleTitle: 'Radar armed and listening',
    idleSub: 'Pause on any Instagram photo, carousel, or Reel for a few seconds, or click "Scan current" for full breakdown.',
    scanning: 'Analyzing visuals, tools & algorithm signals…',
    dwelling: 'Locking onto post…',
    typeImage: 'Photo',
    typeCarousel: 'Carousel',
    typeVideo: 'Reel / Video',
    trending: 'Trending 🔥',
    scoreLabel: 'Viral score',
    secContent: 'Visual & Post Breakdown',
    secTools: 'Discovered Tools & Resources',
    noToolsInPost: 'No specific tool, app, or website detected in this post.',
    openLink: 'Open link',
    searchWeb: 'Quick search',
    secViral: 'Algorithm & Virality Breakdown',
    hookLbl: 'Opening Hook (0–3s / Frame)',
    whyLbl: 'Why the Algorithm Pushed It',
    formulaLbl: 'Replicable Formula',
    copyFormula: 'Copy formula',
    secComment: 'Smart AI Comment',
    modeSuggest: '1-Click Suggest',
    modeAuto: 'Full Auto',
    modeOff: 'Off',
    styleAuto: 'Auto ✨',
    styleInfo: 'Insight 💡',
    styleFunny: 'Witty 😂',
    styleQuestion: 'Question 💬',
    regen: 'Refresh',
    regenBusy: 'Generating…',
    commentPlaceholder: 'Edit or write your smart comment…',
    postBtn: 'Post Comment',
    posting: 'Posting…',
    postedBadge: 'Commented ✓',
    copied: 'Copied ✓',
    copyBtn: 'Copy',
    skipNotice: 'Auto-comment paused on this post:',
    sourcesLbl: 'Verified Sources',
    views: 'views',
    vph: '/hr',
    eng: 'eng',
    likes: 'likes',
    comments: 'comments',
    shares: 'shares',
    searchTools: 'Search saved tools…',
    fltAll: 'All',
    fltStar: '★ Starred',
    fltTools: 'Tools & Sites',
    fltAi: 'AI Models',
    fltApps: 'Apps & Repos',
    fltTrends: 'Trends',
    exportCsv: 'Export CSV',
    emptyTools: 'Your Tools Vault is empty. Radar automatically captures tools, websites, and AI models as you browse.',
    fromPost: 'From post',
    quotaTitle: 'Account Safety & Auto-Comment Guardrails',
    quotaHour: 'Hour',
    quotaDay: '24h',
    quotaCooldown: 'Cooldown',
    circuitTripped: 'Auto-commenting paused temporarily to protect your account after an Instagram rate-limit signal.',
    recentScans: 'Recently Scanned Posts',
    clearHistory: 'Clear',
    recentComments: 'Posted Comments Log',
    emptyHistory: 'No scanned posts yet.',
    modeTagAuto: 'Auto',
    modeTagManual: 'Manual',
    autoToastTitle: 'Auto-commenting in',
    sendNow: 'Send now',
    editBtn: 'Edit',
    cancelBtn: 'Cancel',
    dockTitle: 'Smart comment ready for',
    openReport: 'Full Report',
    kindLabels: {
      tool: 'Tool',
      ai_model: 'AI Model',
      website: 'Website',
      app: 'App',
      repo: 'Repo',
      prompt: 'Prompt',
      product: 'Product',
      trend: 'Trend',
    } as Record<RadarToolKind, string>,
  },
};

type Copy = (typeof COPY)['en'];

function safeHref(raw?: string): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

function compactNum(n?: number): string {
  if (n === undefined || !Number.isFinite(n)) return '—';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(Math.round(n));
}

export class RadarPanel {
  private static host: HTMLElement | null = null;
  private static shadow: ShadowRoot | null = null;
  private static rootEl: HTMLElement | null = null;
  private static orbBtn: HTMLButtonElement | null = null;
  private static orbBadge: HTMLElement | null = null;
  private static hoverBtn: HTMLButtonElement | null = null;
  private static dockEl: HTMLElement | null = null;
  private static drawerEl: HTMLElement | null = null;
  private static drawerBody: HTMLElement | null = null;
  private static tabBar: HTMLElement | null = null;

  private static isOpenState = false;
  private static activeTab: PanelTab = 'live';
  private static selectedStyle: RadarCommentStyle = 'auto';
  private static draftByPost = new Map<string, string>();
  private static dismissedDockKeys = new Set<string>();
  private static toolQuery = '';
  private static toolFilter: ToolFilter = 'all';
  private static hoveredArticle: HTMLElement | null = null;
  private static hoveredMedia: ExtractedMediaData | null = null;
  private static commentFeedback: { key: string; msg: string; error?: boolean } | null = null;
  private static regenBusyKey = '';
  private static postingBusy = false;

  public static init(): void {
    if (this.host) return;
    this.selectedStyle = SettingsManager.get().radar.commentStyle || 'auto';
    this.mountShell();

    RadarRuntime.onStatus((st) => {
      this.syncOrb(st);
      this.syncDock(st);
      if (this.isOpenState && this.activeTab === 'live') {
        this.renderDrawerBody();
      }
    });

    RadarVault.onChange(() => {
      this.syncTabCounts();
      if (this.isOpenState && (this.activeTab === 'tools' || this.activeTab === 'history')) {
        this.renderDrawerBody();
      }
    });

    SettingsManager.onChange((next) => {
      this.selectedStyle = next.radar.commentStyle || this.selectedStyle;
      this.applyDirection();
      this.syncVisibility();
      if (this.isOpenState) {
        this.renderTabs();
        this.renderDrawerBody();
      }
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

  public static open(tab?: PanelTab, report?: RadarReport): void {
    this.init();
    if (tab) this.activeTab = tab;
    if (report) {
      // Allow opening a specific report directly
      this.activeTab = 'live';
    }
    this.isOpenState = true;
    this.drawerEl?.classList.add('open');
    this.orbBtn?.setAttribute('aria-expanded', 'true');
    if (this.orbBadge) this.orbBadge.classList.add('hidden');
    this.syncDock(RadarRuntime.getStatus());
    this.renderTabs();
    this.renderDrawerBody(report);
  }

  public static close(): void {
    this.isOpenState = false;
    this.drawerEl?.classList.remove('open');
    this.orbBtn?.setAttribute('aria-expanded', 'false');
    this.syncDock(RadarRuntime.getStatus());
  }

  public static toggle(): void {
    if (this.isOpenState) this.close();
    else this.open();
  }

  public static scanAndOpen(media?: ExtractedMediaData, cardEl?: HTMLElement | null): void {
    this.open('live');
    if (media) {
      void RadarRuntime.scanPost(media, cardEl || null, 'manual');
      return;
    }
    const cur = RadarRuntime.resolveCurrentTarget();
    if (cur) {
      void RadarRuntime.scanPost(cur.media, cur.el, 'manual');
    }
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
    this.orbBtn.setAttribute('aria-expanded', 'false');
    const orbRing = this.el('span', 'orb-ring');
    const orbInner = this.el('span', 'orb-inner');
    orbInner.appendChild(this.iconSpan(SVG.radar));
    this.orbBadge = this.el('span', 'orb-badge hidden', '0');
    const orbTip = this.el('span', 'orb-tip');
    this.orbBtn.append(orbRing, orbInner, this.orbBadge, orbTip);
    this.orbBtn.addEventListener('click', () => this.toggle());

    // 2. Hover Manual Scan Button over <article>
    this.hoverBtn = this.el('button', 'hover-scan hidden');
    this.hoverBtn.type = 'button';
    this.hoverBtn.append(this.iconSpan(SVG.radar, 'h-ico'), this.el('span', 'h-lbl'));
    this.hoverBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.hoveredMedia) {
        this.scanAndOpen(this.hoveredMedia, this.hoveredArticle);
      }
    });

    // 3. Quick Comment Dock / Auto-Comment Countdown Card
    this.dockEl = this.el('div', 'dock hidden');

    // 4. Side Drawer
    this.drawerEl = this.el('aside', 'drawer');
    this.drawerEl.setAttribute('role', 'dialog');
    const header = this.el('header', 'd-head');
    const brandWrap = this.el('div', 'd-brand');
    const pulse = this.el('span', 'd-pulse');
    const brandTitle = this.el('b', 'd-title');
    brandWrap.append(pulse, brandTitle);

    const headActions = this.el('div', 'd-actions');
    const scanBtn = this.el('button', 'chip-btn primary d-scan-btn');
    scanBtn.type = 'button';
    scanBtn.append(this.iconSpan(SVG.radar), this.el('span', 'd-scan-lbl'));
    scanBtn.addEventListener('click', () => {
      const cur = RadarRuntime.resolveCurrentTarget();
      if (cur) void RadarRuntime.scanPost(cur.media, cur.el, 'manual', true);
    });

    const closeBtn = this.el('button', 'icon-x');
    closeBtn.type = 'button';
    closeBtn.appendChild(this.iconSpan(SVG.close));
    closeBtn.addEventListener('click', () => this.close());
    headActions.append(scanBtn, closeBtn);
    header.append(brandWrap, headActions);

    this.tabBar = this.el('nav', 'd-tabs');
    this.drawerBody = this.el('div', 'd-body');
    this.drawerEl.append(header, this.tabBar, this.drawerBody);

    // Isolate keyboard events inside closed shadow root while preserving Escape
    this.rootEl.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape' && this.isOpenState) {
        this.close();
      }
    });
    for (const ev of ['keyup', 'keypress'] as const) {
      this.rootEl.addEventListener(ev, (e) => e.stopPropagation());
    }

    this.rootEl.append(this.orbBtn, this.hoverBtn, this.dockEl, this.drawerEl);
    this.shadow.append(style, this.rootEl);
    (document.body || document.documentElement).appendChild(this.host);

    // Keep host attached across Instagram SPA body replacements
    setInterval(() => {
      if (this.host && !this.host.isConnected && document.body) {
        document.body.appendChild(this.host);
      }
      this.syncVisibility();
    }, 2000);

    this.applyDirection();
    this.syncVisibility();
    this.renderTabs();
  }

  private static applyDirection(): void {
    if (!this.rootEl) return;
    const c = this.c();
    this.rootEl.dir = I18n.isRtl() ? 'rtl' : 'ltr';
    const title = this.drawerEl?.querySelector('.d-title');
    if (title) title.textContent = c.brand;
    const scanLbl = this.drawerEl?.querySelector('.d-scan-lbl');
    if (scanLbl) scanLbl.textContent = c.scanNow;
    const orbTip = this.orbBtn?.querySelector('.orb-tip');
    if (orbTip) orbTip.textContent = c.brand;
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
      this.hoverBtn?.classList.add('hidden');
      this.dockEl?.classList.add('hidden');
    }
  }

  private static syncOrb(st: RadarLiveStatus): void {
    if (!this.orbBtn || !this.orbBadge) return;
    this.orbBtn.classList.toggle('scanning', st.phase === 'scanning');
    this.orbBtn.classList.toggle('dwelling', st.phase === 'dwelling');
    const pulse = this.drawerEl?.querySelector('.d-pulse');
    pulse?.classList.toggle('busy', st.phase === 'scanning' || st.phase === 'dwelling');

    if (!this.isOpenState && st.lastNewTools > 0) {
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
          this.hoverBtn?.classList.add('hidden');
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
    if (!this.hoverBtn) return;
    const els = document.elementsFromPoint(x, y);
    if (els.some((el) => el === this.host)) return;

    const article = els.find((el) => el.tagName === 'ARTICLE') as HTMLElement | undefined;
    if (!article || article.hasAttribute('data-instamod-hidden')) {
      this.hoveredArticle = null;
      this.hoveredMedia = null;
      this.hoverBtn.classList.add('hidden');
      return;
    }

    if (article !== this.hoveredArticle) {
      this.hoveredArticle = article;
      this.hoveredMedia = MediaRegistry.resolveForElement(article);
    }
    if (!this.hoveredMedia) {
      this.hoverBtn.classList.add('hidden');
      return;
    }

    const c = this.c();
    const key = RadarAnalyzer.canonicalKey(this.hoveredMedia);
    const ready = Boolean(RadarVault.getReport(key));
    const lbl = this.hoverBtn.querySelector('.h-lbl');
    if (lbl) lbl.textContent = ready ? c.hoverReady : c.hoverScan;
    this.hoverBtn.classList.toggle('cached', ready);
    this.positionHoverChip(article);
    this.hoverBtn.classList.remove('hidden');
  }

  private static positionHoverChip(article: HTMLElement): void {
    if (!this.hoverBtn) return;
    const mediaBox =
      article.querySelector<HTMLElement>('video, img[srcset], ul li img')?.closest('div') || article;
    const r = mediaBox.getBoundingClientRect();
    if (r.width < 120 || r.height < 120 || r.bottom < 60 || r.top > window.innerHeight - 60) {
      this.hoverBtn.classList.add('hidden');
      return;
    }
    const top = Math.max(12, r.top + 12);
    const left = I18n.isRtl() ? Math.max(12, r.left + 12) : Math.min(window.innerWidth - 150, r.right - 138);
    this.hoverBtn.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
  }

  // ───────────────────────── quick comment & countdown dock ─────────────────────────

  private static syncDock(st: RadarLiveStatus): void {
    if (!this.dockEl) return;
    const cfg = SettingsManager.get().radar;
    if (!cfg.enabled) {
      this.dockEl.classList.add('hidden');
      return;
    }

    // Priority 1: Active Auto-Comment Countdown (always visible so user can cancel!)
    if (st.pendingAuto) {
      this.renderAutoCountdownDock(st.pendingAuto);
      this.dockEl.classList.remove('hidden');
      return;
    }

    // Priority 2: 1-Click Suggest Dock when drawer is closed and active report has an unposted comment
    const rep = st.activeReport;
    if (
      !this.isOpenState &&
      cfg.commentMode === 'suggest' &&
      rep &&
      !rep.commented &&
      !rep.comments.skipAuto &&
      !this.dismissedDockKeys.has(rep.key)
    ) {
      // Only rebuild dock DOM if it's for a different post key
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
        this.open('live', pending.report);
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
      titleEl.textContent = `${c.autoToastTitle} ${secLeft}s · @${pending.report.ownerUsername}`;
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
        this.commentFeedback = { key: rep.key, msg: res.error || 'Error', error: true };
        this.open('live', rep);
      }
    });

    const openBtn = this.el('button', 'chip-btn', `${c.openReport}${rep.tools.length ? ` (${rep.tools.length})` : ''}`);
    openBtn.type = 'button';
    openBtn.addEventListener('click', () => this.open('live', rep));

    actions.append(sendBtn, openBtn);
    this.dockEl.append(head, tones, input, actions);
  }

  // ───────────────────────── tabs & drawer body ─────────────────────────

  private static renderTabs(): void {
    if (!this.tabBar) return;
    const c = this.c();
    const toolsCount = RadarVault.getTools().length;
    const histCount = RadarVault.getReports().length;

    this.tabBar.replaceChildren();
    const defs: Array<[PanelTab, string]> = [
      ['live', c.tabLive],
      ['tools', `${c.tabTools}${toolsCount ? ` (${toolsCount})` : ''}`],
      ['history', `${c.tabHistory}${histCount ? ` (${histCount})` : ''}`],
    ];

    for (const [id, label] of defs) {
      const btn = this.el('button', `d-tab${this.activeTab === id ? ' on' : ''}`, label);
      btn.type = 'button';
      btn.dataset.tab = id;
      btn.addEventListener('click', () => {
        this.activeTab = id;
        this.renderTabs();
        this.renderDrawerBody();
      });
      this.tabBar.appendChild(btn);
    }
  }

  private static syncTabCounts(): void {
    if (!this.tabBar) return;
    const c = this.c();
    const toolsBtn = this.tabBar.querySelector<HTMLElement>('[data-tab="tools"]');
    const histBtn = this.tabBar.querySelector<HTMLElement>('[data-tab="history"]');
    const tc = RadarVault.getTools().length;
    const hc = RadarVault.getReports().length;
    if (toolsBtn) toolsBtn.textContent = `${c.tabTools}${tc ? ` (${tc})` : ''}`;
    if (histBtn) histBtn.textContent = `${c.tabHistory}${hc ? ` (${hc})` : ''}`;
  }

  private static renderDrawerBody(overrideReport?: RadarReport): void {
    if (!this.drawerBody) return;
    this.drawerBody.replaceChildren();

    if (this.activeTab === 'tools') {
      this.renderToolsTab(this.drawerBody);
      return;
    }
    if (this.activeTab === 'history') {
      this.renderHistoryTab(this.drawerBody);
      return;
    }
    this.renderLiveTab(this.drawerBody, overrideReport);
  }

  // ───────────────────────── TAB 1: LIVE POST RADAR ─────────────────────────

  private static renderLiveTab(container: HTMLElement, overrideReport?: RadarReport): void {
    const c = this.c();
    const st = RadarRuntime.getStatus();
    const rep = overrideReport || st.activeReport;

    if (!st.aiConnected && !rep) {
      const card = this.el('div', 'empty-card');
      card.append(this.el('b', '', c.noAiTitle), this.el('p', '', c.noAiSub));
      container.appendChild(card);
      return;
    }

    if (st.phase === 'scanning') {
      const banner = this.el('div', 'state-banner scanning');
      banner.append(this.el('span', 'spinner'), this.el('span', '', c.scanning));
      container.appendChild(banner);
    } else if (st.phase === 'dwelling' && st.dwellProgress > 0.15) {
      const banner = this.el('div', 'state-banner');
      banner.append(
        this.el('span', '', `${c.dwelling} ${Math.round(st.dwellProgress * 100)}%`)
      );
      container.appendChild(banner);
    } else if (st.phase === 'error' && st.error) {
      const errBox = this.el('div', 'err-banner');
      errBox.textContent = st.error;
      container.appendChild(errBox);
    }

    if (!rep) {
      const empty = this.el('div', 'empty-card');
      empty.append(this.el('b', '', c.idleTitle), this.el('p', '', c.idleSub));
      container.appendChild(empty);
      return;
    }

    // 1. Post Header + Viral Score Badge + Telemetry
    const hero = this.el('section', 'card hero-card');
    const topRow = this.el('div', 'hero-top');
    const authorLink = this.el('a', 'author-pill', `@${rep.ownerUsername}`);
    authorLink.href = safeHref(rep.postUrl) || `https://www.instagram.com/${encodeURIComponent(rep.ownerUsername)}/`;
    authorLink.target = '_blank';
    authorLink.rel = 'noopener noreferrer';

    const badges = this.el('div', 'badge-row');
    const typeLbl =
      rep.mediaType === 'carousel' ? c.typeCarousel : rep.mediaType === 'video' ? c.typeVideo : c.typeImage;
    badges.appendChild(this.el('span', 'pill-tag', typeLbl));
    if (rep.viral.topicTag) badges.appendChild(this.el('span', 'pill-tag subtle', rep.viral.topicTag));

    const rescanBtn = this.el('button', 'mini-icon-btn');
    rescanBtn.type = 'button';
    rescanBtn.title = c.rescan;
    rescanBtn.appendChild(this.iconSpan(SVG.refresh));
    rescanBtn.addEventListener('click', () => {
      const cur = RadarRuntime.resolveCurrentTarget();
      if (cur && cur.key === rep.key) {
        void RadarRuntime.scanPost(cur.media, cur.el, 'manual', true);
      }
    });
    badges.appendChild(rescanBtn);
    topRow.append(authorLink, badges);
    hero.appendChild(topRow);

    // Score bar
    const scoreRow = this.el('div', 'score-row');
    const scoreBadge = this.el(
      'span',
      `score-pill${rep.viral.viralScore >= 75 ? ' hot' : rep.viral.viralScore >= 55 ? ' warm' : ''}`,
      `${c.scoreLabel}: ${rep.viral.viralScore}/100`
    );
    scoreRow.appendChild(scoreBadge);
    if (rep.viral.isTrending) {
      scoreRow.appendChild(this.el('span', 'trend-pill', c.trending));
    }
    hero.appendChild(scoreRow);

    if (rep.metrics) {
      const m = rep.metrics;
      const mGrid = this.el('div', 'metrics-row');
      if (m.plays !== undefined) mGrid.appendChild(this.el('span', 'm-chip', `${compactNum(m.plays)} ${c.views}`));
      if (m.viewsPerHour !== undefined) mGrid.appendChild(this.el('span', 'm-chip accent', `${compactNum(m.viewsPerHour)}${c.vph}`));
      if (m.engagementPct !== undefined) mGrid.appendChild(this.el('span', 'm-chip accent', `${m.engagementPct}% ${c.eng}`));
      if (m.likes !== undefined) mGrid.appendChild(this.el('span', 'm-chip', `${compactNum(m.likes)} ${c.likes}`));
      if (m.comments !== undefined) mGrid.appendChild(this.el('span', 'm-chip', `${compactNum(m.comments)} ${c.comments}`));
      if (m.shares !== undefined) mGrid.appendChild(this.el('span', 'm-chip', `${compactNum(m.shares)} ${c.shares}`));
      if (mGrid.childElementCount > 0) hero.appendChild(mGrid);
    }
    container.appendChild(hero);

    // 2. Visual & Content Breakdown
    const contentSec = this.el('section', 'card');
    contentSec.appendChild(this.el('h4', 'sec-title', c.secContent));
    contentSec.appendChild(this.el('div', 'headline', rep.headline));
    if (rep.visualSummary) {
      contentSec.appendChild(this.el('p', 'summary-txt', rep.visualSummary));
    }
    if (rep.keyTakeaways.length > 0) {
      const ul = this.el('ul', 'bullet-list');
      for (const item of rep.keyTakeaways) ul.appendChild(this.el('li', '', item));
      contentSec.appendChild(ul);
    }
    container.appendChild(contentSec);

    // 3. Discovered Tools & Resources (highlighted for instant access!)
    const toolsSec = this.el('section', 'card tools-highlight');
    toolsSec.appendChild(
      this.el('h4', 'sec-title', `${c.secTools}${rep.tools.length ? ` (${rep.tools.length})` : ''}`)
    );
    if (rep.tools.length === 0) {
      toolsSec.appendChild(this.el('p', 'muted-txt', c.noToolsInPost));
    } else {
      const savedMap = new Map(RadarVault.getTools().map((t) => [t.id, t]));
      for (const tool of rep.tools) {
        const toolId = tool.name.trim().toLowerCase();
        const saved = savedMap.get(toolId);
        const tCard = this.el('div', 'tool-item');
        const tHead = this.el('div', 'tool-head');
        const tNameWrap = this.el('div', 'tool-name-wrap');
        tNameWrap.append(
          this.el('b', 'tool-name', tool.name),
          this.el('span', 'kind-badge', c.kindLabels[tool.kind] || tool.kind)
        );

        const starBtn = this.el('button', `star-btn${saved?.starred ? ' on' : ''}`);
        starBtn.type = 'button';
        starBtn.appendChild(this.iconSpan(saved?.starred ? SVG.star : SVG.starLine));
        starBtn.addEventListener('click', async () => {
          await RadarVault.toggleStarTool(toolId);
          this.renderDrawerBody(rep);
        });
        tHead.append(tNameWrap, starBtn);
        tCard.appendChild(tHead);

        if (tool.summary) tCard.appendChild(this.el('p', 'tool-desc', tool.summary));

        const tLinks = this.el('div', 'tool-links');
        const validUrl = safeHref(tool.url);
        if (validUrl) {
          const a = this.el('a', 't-link primary');
          a.href = validUrl;
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.append(this.el('span', '', c.openLink), this.iconSpan(SVG.ext));
          tLinks.appendChild(a);
        }
        const searchA = this.el('a', 't-link');
        searchA.href = `https://www.google.com/search?q=${encodeURIComponent(tool.searchQuery || tool.name)}`;
        searchA.target = '_blank';
        searchA.rel = 'noopener noreferrer';
        searchA.append(this.iconSpan(SVG.search), this.el('span', '', c.searchWeb));
        tLinks.appendChild(searchA);
        tCard.appendChild(tLinks);
        toolsSec.appendChild(tCard);
      }
    }
    container.appendChild(toolsSec);

    // 4. Algorithm & Virality Breakdown ("ليش اشتهر وصار ترند")
    const viralSec = this.el('section', 'card');
    viralSec.appendChild(this.el('h4', 'sec-title', c.secViral));
    if (rep.viral.hook) {
      const hookBox = this.el('div', 'sub-block');
      hookBox.append(this.el('span', 'sub-lbl', c.hookLbl), this.el('p', 'summary-txt', rep.viral.hook));
      viralSec.appendChild(hookBox);
    }
    if (rep.viral.whyItWorked.length > 0) {
      const whyBox = this.el('div', 'sub-block');
      whyBox.appendChild(this.el('span', 'sub-lbl', c.whyLbl));
      const ul = this.el('ul', 'bullet-list');
      for (const reason of rep.viral.whyItWorked) ul.appendChild(this.el('li', '', reason));
      whyBox.appendChild(ul);
      viralSec.appendChild(whyBox);
    }
    if (rep.viral.formula) {
      const fBox = this.el('div', 'formula-box');
      fBox.append(this.el('span', 'sub-lbl', c.formulaLbl), this.el('p', 'formula-txt', rep.viral.formula));
      const copyF = this.el('button', 'chip-btn small', c.copyFormula);
      copyF.type = 'button';
      copyF.addEventListener('click', () => {
        navigator.clipboard?.writeText(rep.viral.formula).then(() => {
          copyF.textContent = c.copied;
          setTimeout(() => (copyF.textContent = c.copyFormula), 1600);
        });
      });
      fBox.appendChild(copyF);
      viralSec.appendChild(fBox);
    }
    container.appendChild(viralSec);

    // 5. Smart AI Comment Composer & Mode Switch
    container.appendChild(this.buildCommentSection(rep));

    // 6. Grounded Web Sources (if any)
    if (rep.sources.length > 0) {
      const srcSec = this.el('section', 'card');
      srcSec.appendChild(this.el('h4', 'sec-title', c.sourcesLbl));
      const srcList = this.el('div', 'sources-list');
      for (const s of rep.sources) {
        const href = safeHref(s.url);
        if (!href) continue;
        const a = this.el('a', 'src-link');
        a.href = href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.append(this.el('span', '', s.title || href), this.iconSpan(SVG.ext));
        srcList.appendChild(a);
      }
      if (srcList.childElementCount > 0) {
        srcSec.appendChild(srcList);
        container.appendChild(srcSec);
      }
    }
  }

  private static buildCommentSection(rep: RadarReport): HTMLElement {
    const c = this.c();
    const radarCfg = SettingsManager.get().radar;
    const sec = this.el('section', 'card comment-card');

    const headRow = this.el('div', 'sec-head-row');
    headRow.appendChild(this.el('h4', 'sec-title', c.secComment));
    if (rep.commented) {
      headRow.appendChild(this.el('span', 'posted-pill', c.postedBadge));
    }
    sec.appendChild(headRow);

    // Execution Mode Switch (Suggest | Auto | Off)
    const modeBar = this.el('div', 'seg-bar');
    const modes: Array<[RadarCommentMode, string]> = [
      ['suggest', c.modeSuggest],
      ['auto', c.modeAuto],
      ['off', c.modeOff],
    ];
    for (const [mKey, mLbl] of modes) {
      const b = this.el('button', `seg-btn${radarCfg.commentMode === mKey ? ' on' : ''}`, mLbl);
      b.type = 'button';
      b.addEventListener('click', async () => {
        await SettingsManager.set({ radar: { ...SettingsManager.get().radar, commentMode: mKey } });
      });
      modeBar.appendChild(b);
    }
    sec.appendChild(modeBar);

    if (rep.comments.skipAuto && rep.comments.skipReason) {
      const warn = this.el('div', 'skip-note', `${c.skipNotice} ${rep.comments.skipReason}`);
      sec.appendChild(warn);
    }

    // Tone switcher + Regenerate button
    const toneBar = this.el('div', 'tone-row');
    const box = this.el('textarea', 'comment-box');
    box.rows = 2;
    box.dir = 'auto';
    box.placeholder = c.commentPlaceholder;
    box.value = this.draftByPost.get(rep.key) ?? RadarRuntime.pickCommentForStyle(rep, this.selectedStyle);
    box.addEventListener('input', () => {
      this.draftByPost.set(rep.key, box.value);
    });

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
        void SettingsManager.set({ radar: { ...SettingsManager.get().radar, commentStyle: stKey } });
        const picked = RadarRuntime.pickCommentForStyle(rep, stKey);
        this.draftByPost.set(rep.key, picked);
        box.value = picked;
        toneBar.querySelectorAll('.tone-pill').forEach((x) => x.classList.remove('on'));
        b.classList.add('on');
      });
      toneBar.appendChild(b);
    }

    const regenBtn = this.el(
      'button',
      'tone-pill regen',
      this.regenBusyKey === rep.key ? c.regenBusy : `↻ ${c.regen}`
    );
    regenBtn.type = 'button';
    regenBtn.disabled = this.regenBusyKey === rep.key;
    regenBtn.addEventListener('click', async () => {
      this.regenBusyKey = rep.key;
      this.renderDrawerBody(rep);
      try {
        const lang = SettingsManager.get().language === 'en' ? 'en' : 'ar';
        const fresh = await RadarAnalyzer.regenerateComments(rep, this.selectedStyle, lang);
        rep.comments = fresh;
        await RadarVault.saveReport(rep);
        const picked = RadarRuntime.pickCommentForStyle(rep, this.selectedStyle);
        this.draftByPost.set(rep.key, picked);
      } catch (err: any) {
        this.commentFeedback = { key: rep.key, msg: err?.message || String(err), error: true };
      } finally {
        this.regenBusyKey = '';
        this.renderDrawerBody(rep);
      }
    });
    toneBar.appendChild(regenBtn);
    sec.append(toneBar, box);

    // Submit & Copy buttons
    const actRow = this.el('div', 'comment-actions');
    const postBtn = this.el('button', 'cta-btn', this.postingBusy ? c.posting : c.postBtn);
    postBtn.type = 'button';
    postBtn.disabled = this.postingBusy;
    postBtn.prepend(this.iconSpan(SVG.send));
    postBtn.addEventListener('click', async () => {
      const text = box.value.trim();
      if (!text || this.postingBusy) return;
      this.postingBusy = true;
      this.commentFeedback = null;
      this.renderDrawerBody(rep);
      const res = await RadarRuntime.sendComment(rep, text, this.selectedStyle, 'manual');
      this.postingBusy = false;
      this.commentFeedback = res.ok
        ? { key: rep.key, msg: c.postedBadge }
        : { key: rep.key, msg: res.error || 'Failed', error: true };
      this.renderDrawerBody(rep);
    });

    const copyBtn = this.el('button', 'chip-btn');
    copyBtn.type = 'button';
    copyBtn.append(this.iconSpan(SVG.copy), this.el('span', 'cp-lbl', c.copyBtn));
    copyBtn.addEventListener('click', () => {
      navigator.clipboard?.writeText(box.value.trim()).then(() => {
        const l = copyBtn.querySelector('.cp-lbl');
        if (l) l.textContent = c.copied;
        setTimeout(() => {
          if (l) l.textContent = c.copyBtn;
        }, 1600);
      });
    });

    actRow.append(postBtn, copyBtn);
    sec.appendChild(actRow);

    if (this.commentFeedback && this.commentFeedback.key === rep.key) {
      const fb = this.el('div', `fb-msg${this.commentFeedback.error ? ' err' : ' ok'}`, this.commentFeedback.msg);
      sec.appendChild(fb);
    }

    return sec;
  }

  // ───────────────────────── TAB 2: TOOLS VAULT ─────────────────────────

  private static renderToolsTab(container: HTMLElement): void {
    const c = this.c();
    const allTools = RadarVault.getTools();

    const controls = this.el('div', 'vault-controls');
    const topSearch = this.el('div', 'search-wrap');
    const searchInput = this.el('input', 'vault-search');
    searchInput.type = 'search';
    searchInput.dir = 'auto';
    searchInput.placeholder = c.searchTools;
    searchInput.value = this.toolQuery;

    const exportBtn = this.el('button', 'chip-btn small');
    exportBtn.type = 'button';
    exportBtn.append(this.iconSpan(SVG.download), this.el('span', '', c.exportCsv));
    exportBtn.addEventListener('click', () => {
      const csv = RadarVault.exportToolsCsv();
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `socialmod_tools_${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    });
    topSearch.append(searchInput, exportBtn);
    controls.appendChild(topSearch);

    const filterRow = this.el('div', 'tone-row');
    const filters: Array<[ToolFilter, string]> = [
      ['all', c.fltAll],
      ['starred', c.fltStar],
      ['tools', c.fltTools],
      ['ai', c.fltAi],
      ['apps', c.fltApps],
      ['trends', c.fltTrends],
    ];
    for (const [fKey, fLbl] of filters) {
      const b = this.el('button', `tone-pill${this.toolFilter === fKey ? ' on' : ''}`, fLbl);
      b.type = 'button';
      b.addEventListener('click', () => {
        this.toolFilter = fKey;
        this.renderDrawerBody();
      });
      filterRow.appendChild(b);
    }
    controls.appendChild(filterRow);
    container.appendChild(controls);

    const listEl = this.el('div', 'vault-list');
    container.appendChild(listEl);

    const paintList = () => {
      listEl.replaceChildren();
      const q = this.toolQuery.trim().toLowerCase();
      const filtered = allTools.filter((t) => {
        if (this.toolFilter === 'starred' && !t.starred) return false;
        if (this.toolFilter === 'tools' && t.kind !== 'tool' && t.kind !== 'website' && t.kind !== 'product') return false;
        if (this.toolFilter === 'ai' && t.kind !== 'ai_model' && t.kind !== 'prompt') return false;
        if (this.toolFilter === 'apps' && t.kind !== 'app' && t.kind !== 'repo') return false;
        if (this.toolFilter === 'trends' && t.kind !== 'trend') return false;
        if (q && !`${t.name} ${t.summary} ${t.ownerUsername} ${t.kind}`.toLowerCase().includes(q)) return false;
        return true;
      });

      if (filtered.length === 0) {
        listEl.appendChild(this.el('div', 'empty-card', c.emptyTools));
        return;
      }

      for (const t of filtered) {
        listEl.appendChild(this.buildSavedToolCard(t));
      }
    };

    searchInput.addEventListener('input', () => {
      this.toolQuery = searchInput.value;
      paintList();
    });
    paintList();
  }

  private static buildSavedToolCard(t: SavedRadarTool): HTMLElement {
    const c = this.c();
    const card = this.el('div', 'card tool-vault-card');
    const head = this.el('div', 'tool-head');
    const left = this.el('div', 'tool-name-wrap');
    left.append(
      this.el('b', 'tool-name', t.name),
      this.el('span', 'kind-badge', c.kindLabels[t.kind] || t.kind)
    );

    const btns = this.el('div', 'mini-btns');
    const star = this.el('button', `star-btn${t.starred ? ' on' : ''}`);
    star.type = 'button';
    star.appendChild(this.iconSpan(t.starred ? SVG.star : SVG.starLine));
    star.addEventListener('click', () => void RadarVault.toggleStarTool(t.id));

    const del = this.el('button', 'mini-icon-btn');
    del.type = 'button';
    del.appendChild(this.iconSpan(SVG.trash));
    del.addEventListener('click', () => void RadarVault.deleteTool(t.id));

    btns.append(star, del);
    head.append(left, btns);
    card.appendChild(head);

    if (t.summary) card.appendChild(this.el('p', 'tool-desc', t.summary));

    const links = this.el('div', 'tool-links');
    const validUrl = safeHref(t.url);
    if (validUrl) {
      const a = this.el('a', 't-link primary');
      a.href = validUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.append(this.el('span', '', c.openLink), this.iconSpan(SVG.ext));
      links.appendChild(a);
    }
    const searchA = this.el('a', 't-link');
    searchA.href = `https://www.google.com/search?q=${encodeURIComponent(t.searchQuery || t.name)}`;
    searchA.target = '_blank';
    searchA.rel = 'noopener noreferrer';
    searchA.append(this.iconSpan(SVG.search), this.el('span', '', c.searchWeb));
    links.appendChild(searchA);

    const postHref = safeHref(t.postUrl);
    if (postHref) {
      const postA = this.el('a', 't-link subtle', `${c.fromPost} @${t.ownerUsername}`);
      postA.href = postHref;
      postA.target = '_blank';
      postA.rel = 'noopener noreferrer';
      links.appendChild(postA);
    }
    card.appendChild(links);
    return card;
  }

  // ───────────────────────── TAB 3: HISTORY & SAFETY QUOTAS ─────────────────────────

  private static renderHistoryTab(container: HTMLElement): void {
    const c = this.c();
    const cfg = SettingsManager.get().radar;
    const quota = RadarVault.quotaStats(cfg);

    // 1. Account Protection Quota Card
    const qCard = this.el('section', 'card');
    qCard.appendChild(this.el('h4', 'sec-title', c.quotaTitle));
    const qRow = this.el('div', 'metrics-row');
    qRow.append(
      this.el('span', 'm-chip', `${c.quotaHour}: ${quota.hourUsed}/${quota.hourMax}`),
      this.el('span', 'm-chip', `${c.quotaDay}: ${quota.dayUsed}/${quota.dayMax}`),
      this.el('span', 'm-chip', `${c.quotaCooldown}: ${quota.cooldownLeftSec}s`)
    );
    qCard.appendChild(qRow);
    if (quota.circuitBrokenUntil > 0) {
      qCard.appendChild(this.el('div', 'err-banner', c.circuitTripped));
    }
    container.appendChild(qCard);

    // 2. Scanned Posts History
    const reports = RadarVault.getReports();
    const scanHead = this.el('div', 'sec-head-row');
    scanHead.appendChild(this.el('h4', 'sec-title', `${c.recentScans} (${reports.length})`));
    if (reports.length > 0) {
      const clr = this.el('button', 'chip-btn small', c.clearHistory);
      clr.type = 'button';
      clr.addEventListener('click', () => void RadarVault.clearHistory());
      scanHead.appendChild(clr);
    }
    container.appendChild(scanHead);

    if (reports.length === 0) {
      container.appendChild(this.el('div', 'empty-card', c.emptyHistory));
    } else {
      const list = this.el('div', 'hist-list');
      for (const rep of reports.slice(0, 40)) {
        const row = this.el('button', 'hist-row');
        row.type = 'button';
        const top = this.el('div', 'hist-top');
        top.append(
          this.el('b', '', `@${rep.ownerUsername}`),
          this.el('span', 'score-mini', `${rep.viral.viralScore}/100`)
        );
        const sub = this.el('div', 'hist-sub', rep.headline);
        row.append(top, sub);
        row.addEventListener('click', () => this.open('live', rep));
        list.appendChild(row);
      }
      container.appendChild(list);
    }

    // 3. Posted Comments Log
    const comments = RadarVault.getComments();
    if (comments.length > 0) {
      container.appendChild(this.el('h4', 'sec-title mt', `${c.recentComments} (${comments.length})`));
      const cList = this.el('div', 'hist-list');
      for (const cm of comments.slice(0, 30)) {
        const item = this.el('div', 'card cm-log-item');
        const head = this.el('div', 'hist-top');
        const a = this.el('a', 'author-pill', `@${cm.ownerUsername}`);
        a.href = safeHref(cm.postUrl) || '#';
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        const badge = this.el(
          'span',
          `pill-tag${cm.mode === 'auto' ? ' accent' : ''}`,
          cm.mode === 'auto' ? c.modeTagAuto : c.modeTagManual
        );
        head.append(a, badge);
        const txt = this.el('p', 'cm-log-txt', cm.text);
        txt.dir = 'auto';
        item.append(head, txt);
        cList.appendChild(item);
      }
      container.appendChild(cList);
    }
  }
}

const RADAR_CSS = `
  :host {
    all: initial;
    --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
    --ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);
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
  button:focus-visible, input:focus-visible, textarea:focus-visible, a:focus-visible {
    outline: 2px solid #8b7bff;
    outline-offset: 2px;
  }
  .ico { display: inline-flex; align-items: center; justify-content: center; flex: none; }
  .ico svg { width: 16px; height: 16px; }

  /* 1. Floating Radar Orb (stacked cleanly above StoryComposer + button) */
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

  /* 2. Hover Manual Scan Chip on Feed/Modal Posts */
  .hover-scan {
    position: fixed;
    left: 0;
    top: 0;
    z-index: 2147483641;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 0 12px;
    border-radius: 999px;
    border: 1px solid rgba(255, 255, 255, 0.16);
    background: rgba(16, 16, 22, 0.84);
    backdrop-filter: blur(14px);
    -webkit-backdrop-filter: blur(14px);
    color: #f4f4f7;
    font-size: 12px;
    font-weight: 600;
    box-shadow: 0 8px 22px rgba(0, 0, 0, 0.36);
    pointer-events: auto;
  }
  .hover-scan.cached {
    border-color: rgba(34, 197, 139, 0.45);
    color: #6ee7b7;
  }
  .hover-scan .h-ico svg { width: 14px; height: 14px; color: #b794ff; }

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

  /* 4. Side Radar Drawer */
  .drawer {
    position: fixed;
    top: 12px;
    bottom: 12px;
    inset-inline-end: 12px;
    z-index: 2147483645;
    width: min(408px, calc(100vw - 24px));
    border-radius: 22px;
    background: rgba(16, 16, 22, 0.96);
    border: 1px solid rgba(255, 255, 255, 0.1);
    backdrop-filter: blur(24px) saturate(1.3);
    -webkit-backdrop-filter: blur(24px) saturate(1.3);
    box-shadow: 0 32px 90px rgba(0, 0, 0, 0.62);
    color: #f4f4f7;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    opacity: 0;
    pointer-events: none;
    transform: translateX(24px) scale(0.98);
    transition: transform 230ms var(--ease-drawer), opacity 190ms var(--ease-out);
  }
  .radar-root[dir="rtl"] .drawer {
    transform: translateX(-24px) scale(0.98);
  }
  .drawer.open {
    opacity: 1;
    pointer-events: auto;
    transform: translateX(0) scale(1);
  }

  .d-head {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: 13px 15px; border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  }
  .d-brand { display: flex; align-items: center; gap: 9px; font-size: 15px; }
  .d-pulse {
    width: 10px; height: 10px; border-radius: 50%;
    background: #22c58b; box-shadow: 0 0 0 3px rgba(34, 197, 139, 0.2);
  }
  .d-pulse.busy {
    background: #e8458b;
    box-shadow: 0 0 0 4px rgba(232, 69, 139, 0.26);
  }
  .d-actions { display: flex; align-items: center; gap: 6px; }
  .icon-x {
    width: 32px; height: 32px; border-radius: 50%; border: none;
    background: rgba(255, 255, 255, 0.07);
    display: inline-flex; align-items: center; justify-content: center; padding: 0;
  }

  .d-tabs {
    display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px;
    margin: 10px 14px 0; padding: 4px; border-radius: 12px;
    background: rgba(255, 255, 255, 0.05);
  }
  .d-tab {
    border: none; background: transparent; padding: 7px 8px;
    border-radius: 9px; font-size: 12.5px; font-weight: 600; color: #a1a1aa;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .d-tab.on { background: #f4f4f7; color: #111115; }

  .d-body {
    flex: 1; min-height: 0; overflow-y: auto;
    padding: 12px 14px 18px;
    display: flex; flex-direction: column; gap: 10px;
  }

  /* Cards & Sections */
  .card {
    padding: 12px 13px; border-radius: 15px;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.07);
    display: flex; flex-direction: column; gap: 8px;
  }
  .tools-highlight {
    background: linear-gradient(180deg, rgba(123, 97, 255, 0.09), rgba(255, 255, 255, 0.03));
    border-color: rgba(139, 123, 255, 0.24);
  }
  .sec-head-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .sec-title { margin: 0; font-size: 12px; font-weight: 700; color: #a7a7b5; text-transform: uppercase; letter-spacing: 0.02em; }
  .sec-title.mt { margin-top: 6px; }
  .headline { font-size: 14.5px; font-weight: 700; line-height: 1.45; color: #ffffff; }
  .summary-txt { margin: 0; font-size: 13px; line-height: 1.55; color: #d4d4dd; }
  .muted-txt { margin: 0; font-size: 12.5px; color: #8e8e9a; }
  .bullet-list { margin: 0; padding-inline-start: 18px; display: flex; flex-direction: column; gap: 5px; font-size: 12.8px; line-height: 1.5; color: #dcdce5; }

  /* Hero & Metrics */
  .hero-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
  .author-pill {
    font-size: 13px; font-weight: 700; color: #e4e4ec; text-decoration: none;
    padding: 4px 9px; border-radius: 999px; background: rgba(255, 255, 255, 0.08);
    direction: ltr;
  }
  .badge-row { display: flex; align-items: center; gap: 5px; }
  .pill-tag {
    font-size: 11px; font-weight: 600; padding: 3px 8px; border-radius: 999px;
    background: rgba(255, 255, 255, 0.08); color: #d4d4dd;
  }
  .pill-tag.subtle { color: #a5b4fc; background: rgba(129, 140, 248, 0.14); }
  .pill-tag.accent { color: #6ee7b7; background: rgba(34, 197, 139, 0.16); }
  .score-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .score-pill {
    font-size: 12px; font-weight: 700; padding: 4px 10px; border-radius: 999px;
    background: rgba(255, 255, 255, 0.08); color: #e4e4ec;
  }
  .score-pill.warm { background: rgba(250, 204, 21, 0.15); color: #fde047; }
  .score-pill.hot { background: rgba(232, 69, 139, 0.2); color: #ff85b3; }
  .trend-pill {
    font-size: 11.5px; font-weight: 700; padding: 4px 9px; border-radius: 999px;
    background: linear-gradient(135deg, rgba(245, 133, 41, 0.24), rgba(232, 69, 139, 0.24));
    color: #ffb471;
  }
  .metrics-row { display: flex; flex-wrap: wrap; gap: 5px; }
  .m-chip {
    font-size: 11.5px; padding: 3px 8px; border-radius: 8px;
    background: rgba(255, 255, 255, 0.05); color: #b8b8c4;
  }
  .m-chip.accent { color: #93c5fd; background: rgba(59, 130, 246, 0.14); font-weight: 600; }

  /* Tools Cards */
  .tool-item, .tool-vault-card {
    padding: 10px 11px; border-radius: 12px;
    background: rgba(10, 10, 14, 0.5);
    border: 1px solid rgba(255, 255, 255, 0.08);
    display: flex; flex-direction: column; gap: 6px;
  }
  .tool-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .tool-name-wrap { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; min-width: 0; }
  .tool-name { font-size: 13.5px; color: #fff; direction: ltr; }
  .kind-badge {
    font-size: 10.5px; font-weight: 700; padding: 2px 7px; border-radius: 999px;
    background: rgba(139, 123, 255, 0.2); color: #c4b5fd;
  }
  .tool-desc { margin: 0; font-size: 12.5px; line-height: 1.45; color: #c8c8d4; }
  .tool-links { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .t-link {
    display: inline-flex; align-items: center; gap: 4px;
    font-size: 11.5px; font-weight: 600; text-decoration: none;
    padding: 4px 9px; border-radius: 8px;
    background: rgba(255, 255, 255, 0.07); color: #e4e4ec;
  }
  .t-link.primary { background: rgba(123, 97, 255, 0.25); color: #ddd6fe; }
  .t-link.subtle { background: transparent; color: #9ca3af; direction: ltr; }
  .t-link .ico svg { width: 12px; height: 12px; }
  .star-btn, .mini-icon-btn {
    width: 28px; height: 28px; border-radius: 8px; border: none; padding: 0;
    background: rgba(255, 255, 255, 0.06); color: #a1a1aa;
    display: inline-flex; align-items: center; justify-content: center;
  }
  .star-btn.on { color: #fbbf24; background: rgba(251, 191, 36, 0.14); }
  .mini-btns { display: flex; gap: 4px; }

  /* Viral Breakdown */
  .sub-block { display: flex; flex-direction: column; gap: 4px; }
  .sub-lbl { font-size: 11.5px; font-weight: 700; color: #c4b5fd; }
  .formula-box {
    padding: 9px 11px; border-radius: 11px;
    background: rgba(34, 197, 139, 0.08);
    border: 1px dashed rgba(34, 197, 139, 0.32);
    display: flex; flex-direction: column; gap: 6px; align-items: flex-start;
  }
  .formula-txt { margin: 0; font-size: 12.8px; line-height: 1.5; color: #d1fae5; }

  /* Smart Comment Studio */
  .seg-bar {
    display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px;
    padding: 3px; border-radius: 10px; background: rgba(255, 255, 255, 0.05);
  }
  .seg-btn {
    border: none; background: transparent; padding: 6px 6px;
    border-radius: 8px; font-size: 11.5px; font-weight: 600; color: #a1a1aa;
  }
  .seg-btn.on { background: rgba(139, 123, 255, 0.28); color: #fff; }
  .tone-row { display: flex; flex-wrap: wrap; gap: 5px; }
  .tone-row.compact { gap: 4px; }
  .tone-pill {
    border: 1px solid rgba(255, 255, 255, 0.1);
    background: rgba(255, 255, 255, 0.04);
    padding: 4px 9px; border-radius: 999px;
    font-size: 11.5px; font-weight: 600; color: #c8c8d4;
  }
  .tone-pill.on {
    background: #f4f4f7; color: #111115; border-color: #f4f4f7;
  }
  .tone-pill.regen { margin-inline-start: auto; color: #c4b5fd; }
  .comment-box {
    width: 100%; resize: vertical; min-height: 60px; padding: 9px 11px;
    border-radius: 11px; border: 1px solid rgba(255, 255, 255, 0.13);
    background: rgba(8, 8, 12, 0.65); color: #f4f4f7;
    font: inherit; font-size: 13.2px; line-height: 1.45;
  }
  .comment-actions { display: flex; align-items: center; gap: 7px; }
  .cta-btn {
    flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 7px;
    padding: 9px 14px; border-radius: 11px; border: none;
    background: linear-gradient(135deg, #7b61ff, #e8458b);
    color: #fff; font-size: 13px; font-weight: 700;
  }
  .chip-btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 5px;
    padding: 7px 11px; border-radius: 10px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: rgba(255, 255, 255, 0.06);
    font-size: 12px; font-weight: 600; color: #e4e4ec;
  }
  .chip-btn.primary { background: linear-gradient(135deg, #7b61ff, #e8458b); border-color: transparent; color: #fff; }
  .chip-btn.danger { background: rgba(239, 68, 68, 0.16); border-color: rgba(239, 68, 68, 0.35); color: #fca5a5; }
  .chip-btn.small { padding: 5px 9px; font-size: 11.5px; }
  .posted-pill {
    font-size: 11px; font-weight: 700; padding: 3px 8px; border-radius: 999px;
    background: rgba(34, 197, 139, 0.18); color: #6ee7b7;
  }
  .skip-note {
    font-size: 11.8px; padding: 7px 9px; border-radius: 9px;
    background: rgba(250, 204, 21, 0.1); color: #fde68a;
  }
  .fb-msg { font-size: 12px; font-weight: 600; padding: 6px 9px; border-radius: 9px; }
  .fb-msg.ok { background: rgba(34, 197, 139, 0.15); color: #6ee7b7; }
  .fb-msg.err { background: rgba(239, 68, 68, 0.15); color: #fca5a5; }

  /* Vault & History */
  .vault-controls { display: flex; flex-direction: column; gap: 8px; }
  .search-wrap { display: flex; gap: 6px; }
  .vault-search {
    flex: 1; padding: 8px 11px; border-radius: 10px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: rgba(255, 255, 255, 0.05); color: #f4f4f7; font: inherit; font-size: 12.8px;
  }
  .vault-list, .hist-list { display: flex; flex-direction: column; gap: 7px; }
  .hist-row {
    width: 100%; text-align: start; padding: 10px 12px; border-radius: 12px;
    border: 1px solid rgba(255, 255, 255, 0.07); background: rgba(255, 255, 255, 0.04);
    display: flex; flex-direction: column; gap: 4px;
  }
  .hist-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; direction: ltr; }
  .hist-sub { font-size: 12.5px; color: #c8c8d4; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .score-mini { font-size: 11px; font-weight: 700; color: #c4b5fd; }
  .cm-log-item { gap: 5px; padding: 9px 11px; }
  .cm-log-txt { margin: 0; font-size: 12.8px; color: #e4e4ec; }

  /* States & Sources */
  .empty-card {
    padding: 20px 14px; border-radius: 15px; text-align: center;
    background: rgba(255, 255, 255, 0.03); border: 1px dashed rgba(255, 255, 255, 0.12);
    color: #a1a1aa; font-size: 12.8px; line-height: 1.55;
    display: flex; flex-direction: column; gap: 6px;
  }
  .empty-card b { color: #f4f4f7; font-size: 14px; }
  .empty-card p { margin: 0; }
  .state-banner {
    display: flex; align-items: center; gap: 9px;
    padding: 9px 12px; border-radius: 12px;
    background: rgba(123, 97, 255, 0.14); border: 1px solid rgba(139, 123, 255, 0.28);
    font-size: 12.5px; font-weight: 600; color: #ddd6fe;
  }
  .spinner {
    width: 14px; height: 14px; border-radius: 50%;
    border: 2px solid rgba(255, 255, 255, 0.25); border-top-color: #fff;
    animation: spin 0.65s linear infinite; flex: none;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  .err-banner {
    padding: 9px 11px; border-radius: 11px;
    background: rgba(239, 68, 68, 0.14); border: 1px solid rgba(239, 68, 68, 0.3);
    font-size: 12px; color: #fca5a5; line-height: 1.45;
  }
  .sources-list { display: flex; flex-direction: column; gap: 5px; }
  .src-link {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: 6px 9px; border-radius: 8px; background: rgba(255, 255, 255, 0.05);
    color: #93c5fd; font-size: 12px; text-decoration: none;
  }
  .src-link span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  @media (prefers-reduced-motion: reduce) {
    .drawer, button, .orb-tip, .radar-orb.scanning .orb-ring {
      transition: opacity 150ms ease;
      animation: none;
    }
  }
`;
