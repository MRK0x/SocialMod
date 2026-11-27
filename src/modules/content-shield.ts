import { Diagnostics } from '../core/diagnostics';
import { MlClient, PeopleAnalysis, SHIELD_MODELS_PENDING, ShieldBox } from '../core/ml-client';
import { Platform } from '../core/platform';
import { currentPolicy } from '../policy/settings';

/**
 * Visual content shield.
 *
 *  - blur_all: covers every post/story/reel media until clicked (no ML).
 *  - blur_people / blur_women: on-device understanding (person detector + CLIP
 *    prompt ensemble, offscreen) decides WHO is in the picture, including women
 *    in hijab/niqab/abaya, seen from behind, far away or drawn, and only the
 *    regions of the people to cover are hidden, not the whole image.
 *
 * Covers are overlay layers placed next to the media inside the page (so the
 * site's own menus and dialogs stay on top), drawn in the user's cover style.
 */

type ShieldMode = 'off' | 'blur_all' | 'blur_people' | 'blur_women';
type Target = 'women' | 'men' | 'both';
type CoverStyle = 'blur' | 'mosaic' | 'black' | 'white' | 'grayscale' | 'color';
type MediaEl = HTMLImageElement | HTMLVideoElement;
type Status = 'pending' | 'whole' | 'regions' | 'clear' | 'revealed';

/** Fields read from settings.policy.shield (typed fields to be added in types/index.ts). */
interface ShieldOptions {
  mode: ShieldMode;
  target: Target;
  strict: boolean;
  revealOnClick: boolean;
  coverStyle: CoverStyle;
  coverColor: string;
  /** 1 (light) .. 10 (strong): blur radius / mosaic block size */
  strength: number;
  images: boolean;
  videos: boolean;
  /** Cover while the analysis is still running */
  preBlur: boolean;
  /** Cover only the detected people (false = whole media whenever someone is covered) */
  regionOnly: boolean;
  disabledSites: string[];
}

interface MediaState {
  key: string;
  status: Status;
  regions: ShieldBox[];
  layer: HTMLElement | null;
  /** Video: last time a covered person was seen in a sampled frame */
  lastHit: number;
  lastCheck: number;
  /** Source the current decision was made for (avoids re-analysing on every scroll) */
  decidedFor: string;
  retryTimer: number | null;
  mosaicTimer: number | null;
}

const MIN_SIZE = 110;
const VIDEO_RECHECK_MS = 3000;
/** Keep a video covered this long after the last frame with a covered person */
const VIDEO_HOLD_MS = 6000;
const MODELS_RETRY_MS = 4000;
const STYLE_ID = 'imx-cover-style';

export class ContentShield {
  private static running = false;
  private static opts: ShieldOptions = ContentShield.readOptions();
  private static mutation: MutationObserver | null = null;
  private static intersection: IntersectionObserver | null = null;
  private static resize: ResizeObserver | null = null;
  private static scanTimer: number | null = null;
  private static states = new WeakMap<MediaEl, MediaState>();
  private static tracked = new Set<MediaEl>();
  private static queue: Array<() => Promise<void>> = [];
  private static active = 0;
  private static counted = new WeakSet<Element>();
  private static positioned = new WeakMap<HTMLElement, string>();
  private static clickHandler = (e: MouseEvent) => ContentShield.onClick(e);
  private static relayout = () => ContentShield.layoutAll();

  // ───────────────────────── lifecycle (PolicyRuntime API) ─────────────────────────

  public static start(): void {
    if (this.running) return;
    this.opts = this.readOptions();
    if (this.siteDisabled()) return;
    this.running = true;
    this.ensureStyles();

    this.intersection = new IntersectionObserver(
      (entries) => {
        for (const en of entries) if (en.isIntersecting) this.process(en.target as MediaEl);
      },
      { rootMargin: '600px 0px' }
    );
    this.resize = new ResizeObserver((entries) => {
      for (const en of entries) {
        const el = en.target as MediaEl;
        const st = this.states.get(el);
        if (st?.layer) this.layout(el, st);
      }
    });
    this.mutation = new MutationObserver(() => this.scheduleScan());
    this.mutation.observe(document.body || document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src', 'srcset'],
    });
    document.addEventListener('click', this.clickHandler, true);
    window.addEventListener('resize', this.relayout, { passive: true });
    this.scan();
  }

  public static stop(): void {
    if (!this.running) return;
    this.running = false;
    this.mutation?.disconnect();
    this.intersection?.disconnect();
    this.resize?.disconnect();
    this.mutation = null;
    this.intersection = null;
    this.resize = null;
    document.removeEventListener('click', this.clickHandler, true);
    window.removeEventListener('resize', this.relayout);
    if (this.scanTimer !== null) clearTimeout(this.scanTimer);
    this.scanTimer = null;
    this.queue = [];
    for (const el of this.tracked) this.reset(el);
    this.tracked.clear();
  }

  /** Settings changed: re-read options, drop decisions that no longer apply. */
  public static refresh(): void {
    const prev = this.opts;
    const next = this.readOptions();
    this.opts = next;
    if (this.siteDisabled()) return this.stop();
    if (!this.running) return this.start();
    this.ensureStyles();
    const decisionChanged =
      prev.mode !== next.mode || prev.target !== next.target || prev.strict !== next.strict || prev.regionOnly !== next.regionOnly ||
      prev.images !== next.images || prev.videos !== next.videos;
    for (const el of this.tracked) {
      const st = this.states.get(el);
      if (!st) continue;
      if (decisionChanged && st.status !== 'revealed') this.reset(el);
      else if (st.layer) this.paint(el, st); // only the look changed
    }
    this.scan();
  }

  // ───────────────────────── options ─────────────────────────

  private static readOptions(): ShieldOptions {
    const s = (currentPolicy().shield || {}) as any;
    const mode: ShieldMode = ['off', 'blur_all', 'blur_people', 'blur_women'].includes(s.mode) ? s.mode : 'off';
    const strict = s.strict !== false;
    return {
      mode,
      target: ['women', 'men', 'both'].includes(s.target) ? s.target : mode === 'blur_people' ? 'both' : 'women',
      strict,
      revealOnClick: s.revealOnClick !== false,
      coverStyle: ['blur', 'mosaic', 'black', 'white', 'grayscale', 'color'].includes(s.coverStyle) ? s.coverStyle : 'blur',
      coverColor: typeof s.coverColor === 'string' && /^#[0-9a-f]{3,8}$/i.test(s.coverColor) ? s.coverColor : '#1c1c21',
      strength: Math.max(1, Math.min(10, Number(s.strength) || 6)),
      images: s.images !== false,
      videos: s.videos !== false,
      preBlur: typeof s.preBlur === 'boolean' ? s.preBlur : strict,
      regionOnly: s.regionOnly !== false,
      disabledSites: Array.isArray(s.disabledSites) ? s.disabledSites.map((x: unknown) => String(x).toLowerCase().trim()).filter(Boolean) : [],
    };
  }

  private static siteDisabled(): boolean {
    const host = location.hostname.toLowerCase().replace(/^www\./, '');
    return this.opts.disabledSites.some((d) => {
      const site = d.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
      return host === site || host.endsWith(`.${site}`);
    });
  }

  private static mlActive(): boolean {
    return this.opts.mode === 'blur_people' || this.opts.mode === 'blur_women';
  }

  // ───────────────────────── discovery ─────────────────────────

  private static scheduleScan(): void {
    if (this.scanTimer !== null) return;
    this.scanTimer = window.setTimeout(() => {
      this.scanTimer = null;
      if (this.running) this.scan();
    }, 300);
  }

  private static scan(): void {
    document.querySelectorAll<MediaEl>('img, video').forEach((el) => {
      if (!this.tracked.has(el)) {
        this.tracked.add(el);
        this.intersection?.observe(el);
        return;
      }
      const st = this.states.get(el);
      // Carousels and feeds reuse <img>/<video> nodes: a new source needs a new decision
      if (st && st.key !== this.srcOf(el) && st.status !== 'revealed') {
        this.reset(el);
        this.process(el);
      }
    });
    // Drop references to nodes the page removed
    for (const el of this.tracked) {
      if (!el.isConnected) {
        this.reset(el);
        this.tracked.delete(el);
      }
    }
  }

  private static srcOf(el: MediaEl): string {
    return el.currentSrc || el.src || el.getAttribute('poster') || '';
  }

  /** Avatars, icons and UI images are excluded: only real post/story/reel media. */
  private static isMedia(el: MediaEl): boolean {
    if (!el.isConnected) return false;
    if (el instanceof HTMLVideoElement ? !this.opts.videos : !this.opts.images) return false;
    const r = el.getBoundingClientRect();
    if (r.width < MIN_SIZE || r.height < MIN_SIZE) return false;
    if (el instanceof HTMLImageElement) {
      const alt = (el.alt || '').toLowerCase();
      if (/profile picture|صورة الملف الشخصي|avatar/.test(alt)) return false;
      if (Platform.isInstagram() && el.closest('header')) return false;
      if (!/^https?:|^blob:|^data:image\//.test(this.srcOf(el))) return false;
    }
    return true;
  }

  // ───────────────────────── decisions ─────────────────────────

  private static stateFor(el: MediaEl): MediaState {
    let st = this.states.get(el);
    if (!st) {
      st = { key: '', status: 'clear', regions: [], layer: null, lastHit: 0, lastCheck: 0, decidedFor: '', retryTimer: null, mosaicTimer: null };
      this.states.set(el, st);
    }
    return st;
  }

  private static process(el: MediaEl): void {
    if (!this.running || this.opts.mode === 'off') return;
    if (!this.isMedia(el)) return;
    const st = this.stateFor(el);
    if (st.status === 'revealed') return;
    const src = this.srcOf(el);
    if (el instanceof HTMLImageElement && st.key === src && (st.decidedFor === src || st.status === 'pending')) return;
    st.key = src;

    if (this.opts.mode === 'blur_all') {
      st.decidedFor = src;
      return this.apply(el, st, 'whole', [[0, 0, 1, 1]]);
    }
    if (!this.mlActive()) return;

    if (el instanceof HTMLVideoElement) {
      this.watchVideo(el);
      if (st.status === 'clear' && this.opts.preBlur && st.lastCheck === 0) this.apply(el, st, 'pending', []);
      this.checkVideo(el, st);
      return;
    }

    if (this.opts.preBlur) this.apply(el, st, 'pending', []);
    else st.status = 'pending';
    this.enqueue(() => this.analyzeImage(el, st, src));
  }

  private static async analyzeImage(el: HTMLImageElement, st: MediaState, src: string): Promise<void> {
    if (!this.running || st.key !== src || st.status === 'revealed') return;
    try {
      const res = await MlClient.analyzePeople({ url: src, key: src }, this.opts.target, this.opts.strict);
      // The user may have clicked to reveal while the request was in flight
      if (st.key !== src || (st.status as Status) === 'revealed') return;
      st.decidedFor = src;
      this.applyAnalysis(el, st, res);
    } catch (err: any) {
      if (String(err?.message || '').startsWith(SHIELD_MODELS_PENDING)) {
        // First use: models are downloading; keep the pre-blur and retry shortly
        this.retryLater(el, st, () => this.enqueue(() => this.analyzeImage(el, st, src)));
        return;
      }
      // Analysis failed (e.g. image too large): fall back to the strictness setting
      if (st.key === src) st.decidedFor = src;
      if (st.key === src) this.apply(el, st, this.opts.strict ? 'whole' : 'clear', this.opts.strict ? [[0, 0, 1, 1]] : []);
    }
  }

  private static applyAnalysis(el: MediaEl, st: MediaState, res: PeopleAnalysis): void {
    if (res.verdict !== 'blur' || !res.regions.length) return this.apply(el, st, 'clear', []);
    const whole = !this.opts.regionOnly || el instanceof HTMLVideoElement || res.regions.some((r) => r[2] * r[3] > 0.92);
    this.apply(el, st, whole ? 'whole' : 'regions', whole ? [[0, 0, 1, 1]] : res.regions);
  }

  private static retryLater(el: MediaEl, st: MediaState, job: () => void): void {
    if (st.retryTimer !== null) return;
    st.retryTimer = window.setTimeout(() => {
      st.retryTimer = null;
      if (this.running && el.isConnected && st.status !== 'revealed') job();
    }, MODELS_RETRY_MS);
  }

  private static watchVideo(video: HTMLVideoElement): void {
    if (video.dataset.imxCoverWatch) return;
    video.dataset.imxCoverWatch = '1';
    video.addEventListener('timeupdate', () => {
      if (!this.running || !this.mlActive()) return;
      const st = this.states.get(video);
      if (!st || st.status === 'revealed') return;
      if (performance.now() - st.lastCheck < VIDEO_RECHECK_MS) return;
      this.checkVideo(video, st);
    });
  }

  private static checkVideo(video: HTMLVideoElement, st: MediaState): void {
    st.lastCheck = performance.now();
    const frame = this.captureFrame(video);
    if (!frame) {
      if (this.opts.strict) this.apply(video, st, 'whole', [[0, 0, 1, 1]]);
      return;
    }
    this.enqueue(async () => {
      try {
        const res = await MlClient.analyzePeople({ dataUrl: frame }, this.opts.target, this.opts.strict);
        if (st.status === 'revealed') return;
        const now = performance.now();
        if (res.verdict === 'blur') st.lastHit = now;
        // Region tracking on moving video is unreliable: cover the whole player while
        // a covered person was seen recently, uncover after a quiet hold period
        const covered = now - st.lastHit < VIDEO_HOLD_MS && st.lastHit > 0;
        this.apply(video, st, covered ? 'whole' : 'clear', covered ? [[0, 0, 1, 1]] : []);
      } catch (err: any) {
        if (String(err?.message || '').startsWith(SHIELD_MODELS_PENDING)) {
          st.lastCheck = 0; // let the next timeupdate retry
          if (this.opts.preBlur) this.apply(video, st, 'pending', []);
          return;
        }
        if (this.opts.strict) this.apply(video, st, 'whole', [[0, 0, 1, 1]]);
      }
    });
  }

  /** Same-origin MSE players can be drawn; cross-origin sources taint the canvas → null. */
  private static captureFrame(video: HTMLVideoElement): string | null {
    if (video.readyState < 2 || !video.videoWidth) return null;
    const scale = Math.min(1, 512 / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    try {
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', 0.75);
    } catch {
      return null;
    }
  }

  private static enqueue(job: () => Promise<void>): void {
    this.queue.push(job);
    if (this.queue.length > 40) this.queue.shift(); // keep the newest (closest to the viewport)
    this.pump();
  }

  private static pump(): void {
    while (this.active < 2 && this.queue.length) {
      const job = this.queue.pop()!;
      this.active++;
      job().finally(() => {
        this.active--;
        this.pump();
      });
    }
  }

  // ───────────────────────── covering (render) ─────────────────────────

  private static apply(el: MediaEl, st: MediaState, status: Status, regions: ShieldBox[]): void {
    if (st.status === 'revealed') return;
    st.status = status;
    st.regions = regions;
    el.dataset.imxCover = status;
    if (status === 'clear') {
      this.removeLayer(st);
      return;
    }
    if (status !== 'pending' && !this.counted.has(el)) {
      this.counted.add(el);
      Diagnostics.bump('imagesShielded');
    }
    if (!st.layer) {
      const parent = el.parentElement;
      if (!parent) return;
      this.ensurePositioned(parent);
      const layer = document.createElement('div');
      layer.className = 'imx-cover-layer';
      layer.setAttribute('aria-hidden', 'true');
      parent.insertBefore(layer, el.nextSibling);
      st.layer = layer;
      this.resize?.observe(el);
    }
    this.layout(el, st);
    this.paint(el, st);
  }

  private static ensurePositioned(parent: HTMLElement): void {
    if (this.positioned.has(parent)) return;
    const pos = getComputedStyle(parent).position;
    this.positioned.set(parent, parent.style.position);
    if (pos === 'static') parent.style.position = 'relative';
  }

  /** Places the layer exactly over the media box inside its parent. */
  private static layout(el: MediaEl, st: MediaState): void {
    const layer = st.layer;
    const parent = el.parentElement;
    if (!layer || !parent) return;
    const r = el.getBoundingClientRect();
    const p = parent.getBoundingClientRect();
    const left = r.left - p.left - parent.clientLeft + parent.scrollLeft;
    const top = r.top - p.top - parent.clientTop + parent.scrollTop;
    layer.style.left = `${left}px`;
    layer.style.top = `${top}px`;
    layer.style.width = `${r.width}px`;
    layer.style.height = `${r.height}px`;
  }

  private static layoutAll(): void {
    for (const el of this.tracked) {
      const st = this.states.get(el);
      if (st?.layer) this.layout(el, st);
    }
  }

  /**
   * Maps a box in the image's own coordinates to the displayed element box,
   * honouring object-fit (Instagram grids use cover; stories use contain).
   */
  private static displayBox(el: MediaEl, box: ShieldBox): ShieldBox {
    const natW = el instanceof HTMLImageElement ? el.naturalWidth : el.videoWidth;
    const natH = el instanceof HTMLImageElement ? el.naturalHeight : el.videoHeight;
    const w = el.clientWidth || el.getBoundingClientRect().width;
    const h = el.clientHeight || el.getBoundingClientRect().height;
    if (!natW || !natH || !w || !h) return box;
    const fit = getComputedStyle(el).objectFit;
    let scaleX = w / natW;
    let scaleY = h / natH;
    if (fit === 'cover' || fit === 'contain' || fit === 'scale-down') {
      const s = fit === 'cover' ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);
      scaleX = s;
      scaleY = s;
    }
    const offX = (w - natW * scaleX) / 2;
    const offY = (h - natH * scaleY) / 2;
    const x = (box[0] * natW * scaleX + offX) / w;
    const y = (box[1] * natH * scaleY + offY) / h;
    const bw = (box[2] * natW * scaleX) / w;
    const bh = (box[3] * natH * scaleY) / h;
    const x0 = Math.max(0, x);
    const y0 = Math.max(0, y);
    return [x0, y0, Math.min(1, x + bw) - x0, Math.min(1, y + bh) - y0];
  }

  private static paint(el: MediaEl, st: MediaState): void {
    const layer = st.layer;
    if (!layer) return;
    if (st.mosaicTimer !== null) {
      clearInterval(st.mosaicTimer);
      st.mosaicTimer = null;
    }
    layer.textContent = '';
    const o = this.opts;
    const whole = st.status === 'whole' || st.status === 'pending';
    // Natural (image-space) boxes for sampling, display boxes for placement
    const natural: ShieldBox[] = whole ? [[0, 0, 1, 1]] : st.regions;
    const boxes: ShieldBox[] = whole ? [[0, 0, 1, 1]] : st.regions.map((b) => this.displayBox(el, b));
    layer.dataset.style = o.coverStyle;
    layer.dataset.pending = st.status === 'pending' ? '1' : '';
    layer.style.setProperty('--imx-blur', `${4 + o.strength * 3}px`);
    layer.style.setProperty('--imx-color', o.coverStyle === 'white' ? '#f5f5f5' : o.coverStyle === 'black' ? '#000' : o.coverColor);

    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      const piece = document.createElement('div');
      piece.className = `imx-cover-piece${whole ? ' imx-whole' : ''}`;
      piece.style.left = `${b[0] * 100}%`;
      piece.style.top = `${b[1] * 100}%`;
      piece.style.width = `${b[2] * 100}%`;
      piece.style.height = `${b[3] * 100}%`;
      if (o.coverStyle === 'mosaic') piece.appendChild(this.mosaicCanvas(el, natural[i], b, st));
      layer.appendChild(piece);
    }
  }

  /**
   * Pixelated copy of the covered area. Drawing a cross-origin image for DISPLAY is
   * allowed (only reading pixels back is blocked), so this works on CDN images too.
   */
  private static mosaicCanvas(el: MediaEl, naturalBox: ShieldBox, displayBox: ShieldBox, st: MediaState): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    const blocksAcross = Math.max(4, Math.round(34 - this.opts.strength * 3)); // stronger = bigger blocks
    const w = el.clientWidth || 1;
    const h = el.clientHeight || 1;
    const bw = Math.max(1, displayBox[2] * w);
    const bh = Math.max(1, displayBox[3] * h);
    canvas.width = blocksAcross;
    canvas.height = Math.max(1, Math.round((blocksAcross * bh) / bw));
    const draw = () => {
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      try {
        // Sample the covered area in the media's intrinsic pixels
        const natW = el instanceof HTMLImageElement ? el.naturalWidth : el.videoWidth;
        const natH = el instanceof HTMLImageElement ? el.naturalHeight : el.videoHeight;
        if (!natW || !natH) return;
        const [nx, ny, nw, nh] = naturalBox;
        ctx.drawImage(el, nx * natW, ny * natH, Math.max(1, nw * natW), Math.max(1, nh * natH), 0, 0, canvas.width, canvas.height);
      } catch {
        ctx.fillStyle = '#1c1c21';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
    };
    draw();
    if (el instanceof HTMLVideoElement) st.mosaicTimer = window.setInterval(draw, 160);
    return canvas;
  }

  private static removeLayer(st: MediaState): void {
    if (st.mosaicTimer !== null) clearInterval(st.mosaicTimer);
    st.mosaicTimer = null;
    st.layer?.remove();
    st.layer = null;
  }

  private static reset(el: MediaEl): void {
    const st = this.states.get(el);
    if (st) {
      if (st.retryTimer !== null) clearTimeout(st.retryTimer);
      this.removeLayer(st);
      this.states.delete(el);
    }
    this.resize?.unobserve(el);
    delete el.dataset.imxCover;
    const parent = el.parentElement;
    if (parent && this.positioned.has(parent) && !parent.querySelector('.imx-cover-layer')) {
      parent.style.position = this.positioned.get(parent) || '';
      this.positioned.delete(parent);
    }
  }

  // ───────────────────────── reveal on click ─────────────────────────

  /** A click on a covered area reveals that item only, without opening it. */
  private static onClick(e: MouseEvent): void {
    if (!this.running || !this.opts.revealOnClick) return;
    for (const node of document.elementsFromPoint(e.clientX, e.clientY)) {
      if (!(node instanceof HTMLImageElement || node instanceof HTMLVideoElement)) continue;
      const st = this.states.get(node);
      if (!st || !st.layer || st.status === 'clear' || st.status === 'revealed') continue;
      if (!this.pointInCover(st.layer, e.clientX, e.clientY)) continue;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      this.removeLayer(st);
      st.status = 'revealed';
      node.dataset.imxCover = 'revealed';
      return;
    }
  }

  private static pointInCover(layer: HTMLElement, x: number, y: number): boolean {
    for (const piece of Array.from(layer.children)) {
      const r = piece.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return true;
    }
    return false;
  }

  // ───────────────────────── styles ─────────────────────────

  private static ensureStyles(): void {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      .imx-cover-layer { position: absolute !important; pointer-events: none !important; z-index: 2 !important;
        overflow: hidden !important; margin: 0 !important; padding: 0 !important; border: 0 !important; }
      .imx-cover-piece { position: absolute !important; overflow: hidden !important; border-radius: 10px;
        -webkit-mask-image: radial-gradient(closest-side, #000 82%, rgba(0,0,0,0.92) 100%);
                mask-image: radial-gradient(closest-side, #000 82%, rgba(0,0,0,0.92) 100%); }
      .imx-cover-piece.imx-whole { border-radius: 0; -webkit-mask-image: none; mask-image: none; }
      .imx-cover-layer[data-style="blur"] .imx-cover-piece {
        -webkit-backdrop-filter: blur(var(--imx-blur)) saturate(0.6); backdrop-filter: blur(var(--imx-blur)) saturate(0.6);
        background: rgba(20, 20, 24, 0.18); }
      .imx-cover-layer[data-style="grayscale"] .imx-cover-piece {
        -webkit-backdrop-filter: grayscale(1) blur(calc(var(--imx-blur) / 3)); backdrop-filter: grayscale(1) blur(calc(var(--imx-blur) / 3)); }
      .imx-cover-layer[data-style="black"] .imx-cover-piece,
      .imx-cover-layer[data-style="white"] .imx-cover-piece,
      .imx-cover-layer[data-style="color"] .imx-cover-piece { background: var(--imx-color); }
      .imx-cover-layer[data-style="mosaic"] .imx-cover-piece { background: #1c1c21; }
      .imx-cover-layer[data-style="mosaic"] canvas { width: 100%; height: 100%; display: block; image-rendering: pixelated; }
      .imx-cover-layer[data-pending="1"] .imx-cover-piece::after { content: ''; position: absolute; left: 50%; top: 50%;
        width: 18px; height: 18px; margin: -9px 0 0 -9px; border-radius: 50%; border: 2px solid rgba(255,255,255,0.55);
        border-top-color: transparent; animation: imx-spin 0.9s linear infinite; }
      @keyframes imx-spin { to { transform: rotate(360deg); } }
      @media (prefers-reduced-motion: reduce) { .imx-cover-layer[data-pending="1"] .imx-cover-piece::after { animation: none; } }
    `;
    (document.head || document.documentElement).appendChild(style);
  }
}
