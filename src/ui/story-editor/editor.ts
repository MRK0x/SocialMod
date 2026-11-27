import { StoryUploader, FitMode } from '../../core/story-uploader';
import {
  BrushStyle,
  FilterKey,
  Layer,
  WidgetLayer,
  WidgetType,
  filterCss,
  paintArrowHead,
  stickerFields,
  interactiveKinds,
  PillLayer,
  PillScheme,
  PillVariant,
  Scene,
  STORY_H,
  STORY_W,
  Stroke,
  TextLayer,
  cloneScene,
  drawLayer,
  hitLayer,
  measureLayer,
  mentionsFor,
  newId,
  paintStroke,
  toStory,
  StoryMention,
} from './model';

export type Background =
  | { kind: 'image'; bitmap: ImageBitmap; fit: FitMode }
  | { kind: 'video'; video: HTMLVideoElement };

export type EditorTool = 'select' | 'draw';

export interface Brush {
  color: string;
  width: number;
  style: BrushStyle;
}

type DragMode =
  | { kind: 'move'; id: string; dx: number; dy: number; moved: boolean }
  | { kind: 'transform'; id: string; startAngle: number; startDist: number; rot0: number; scale0: number }
  | { kind: 'draw'; stroke: Stroke };

const HANDLE_R = 30;
const SNAP = 18;

/**
 * Interactive story canvas: background + drawing layer + overlay layers,
 * with selection handles, centre snapping and a unified undo history.
 */
export class StoryEditor {
  public scene: Scene = { layers: [], strokes: [] };
  public selectedId: string | null = null;
  public tool: EditorTool = 'select';
  public brush: Brush = { color: '#ffffff', width: 14, style: 'pen' };
  public filter: FilterKey = 'normal';

  private ctx: CanvasRenderingContext2D;
  private measureCtx: CanvasRenderingContext2D;
  private bgCanvas: HTMLCanvasElement;
  private strokeCanvas: HTMLCanvasElement;
  private strokeCtx: CanvasRenderingContext2D;
  private history: Scene[] = [];
  private future: Scene[] = [];
  private drag: DragMode | null = null;
  private guides = { v: false, h: false };
  private raf = 0;
  private dirty = true;
  private destroyed = false;
  private pendingEditCheckpoint = false;
  private wheelGesture = 0;
  private swipeStart: { x: number; y: number; t: number } | null = null;

  constructor(
    private canvas: HTMLCanvasElement,
    public background: Background,
    private onChange: () => void,
    private onEditRequest: (layer: Layer) => void,
    /** Horizontal swipe on empty canvas: -1 = previous filter, +1 = next (app-style) */
    private onSwipe: (dir: -1 | 1) => void = () => {}
  ) {
    this.ctx = canvas.getContext('2d')!;
    const m = document.createElement('canvas');
    this.measureCtx = m.getContext('2d')!;
    this.bgCanvas = this.makeCanvas();
    this.strokeCanvas = this.makeCanvas();
    this.strokeCtx = this.strokeCanvas.getContext('2d')!;
    this.renderBackground();
    this.bind();
    this.loop();
  }

  // ───────────────────────── public API ─────────────────────────

  public get selected(): Layer | null {
    return this.scene.layers.find((l) => l.id === this.selectedId) || null;
  }

  public hasEdits(): boolean {
    return this.scene.layers.length > 0 || this.scene.strokes.length > 0 || this.filter !== 'normal';
  }

  public setFilter(key: FilterKey): void {
    this.filter = key;
    this.renderBackground();
    this.invalidate(true);
  }

  /** configure_to_story fields for every tappable sticker in the scene. */
  public stickerFields(): Record<string, string> {
    return stickerFields(this.measureCtx, this.scene);
  }

  public interactiveKinds(): string[] {
    return interactiveKinds(this.scene);
  }

  public addWidget(widget: WidgetType, data: Partial<WidgetLayer> = {}): WidgetLayer {
    const layer: WidgetLayer = {
      id: newId(),
      kind: 'widget',
      widget,
      question: '',
      options: widget === 'quiz' ? ['', ''] : widget === 'poll' ? ['YES', 'NO'] : [],
      correct: 0,
      emoji: '😍',
      endTs: Math.floor(Date.now() / 1000) + 86400,
      x: STORY_W / 2,
      y: STORY_H * 0.55,
      scale: 1,
      rotation: 0,
      ...data,
    };
    return this.insert(layer) as WidgetLayer;
  }

  /**
   * Draws one complete frame (background with filter, drawing, stickers) into a
   * 1080x1920 context. The recorder passes its own video element as the source.
   */
  public paintFrame(ctx: CanvasRenderingContext2D, video?: HTMLVideoElement): void {
    if (video) {
      ctx.clearRect(0, 0, STORY_W, STORY_H);
      this.drawVideoFrame(ctx, video);
      ctx.drawImage(this.strokeCanvas, 0, 0);
      for (const l of this.scene.layers) drawLayer(ctx, l);
      return;
    }
    this.paint(ctx, { handles: false });
  }

  public canUndo(): boolean {
    return this.history.length > 0;
  }

  public canRedo(): boolean {
    return this.future.length > 0;
  }

  public setTool(tool: EditorTool): void {
    this.tool = tool;
    if (tool === 'draw') this.selectedId = null;
    this.canvas.style.cursor = tool === 'draw' ? 'crosshair' : 'default';
    this.invalidate(true);
  }

  public setFit(fit: FitMode): void {
    if (this.background.kind !== 'image') return;
    this.background.fit = fit;
    this.renderBackground();
    this.invalidate(true);
  }

  public addText(text: string, opts: Partial<TextLayer> = {}): TextLayer {
    const layer: TextLayer = {
      id: newId(),
      kind: 'text',
      x: STORY_W / 2,
      y: STORY_H * 0.42,
      scale: 1,
      rotation: 0,
      text,
      font: 'classic',
      size: 96,
      color: '#ffffff',
      align: 'center',
      bg: 'none',
      ...opts,
    };
    return this.insert(layer) as TextLayer;
  }

  public addEmoji(char: string): void {
    this.insert({ id: newId(), kind: 'emoji', x: STORY_W / 2, y: STORY_H / 2, scale: 1, rotation: 0, char, size: 220 });
  }

  public addImage(bitmap: ImageBitmap): void {
    const max = 560;
    const k = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
    this.insert({
      id: newId(),
      kind: 'image',
      x: STORY_W / 2,
      y: STORY_H / 2,
      scale: 1,
      rotation: 0,
      bitmap,
      w: Math.round(bitmap.width * k),
      h: Math.round(bitmap.height * k),
    });
  }

  public addPill(
    variant: PillVariant,
    text: string,
    userId?: string,
    scheme: PillScheme = 'light',
    extra: Partial<PillLayer> = {}
  ): PillLayer {
    const layer: PillLayer = {
      id: newId(),
      kind: 'pill',
      variant,
      text,
      userId,
      scheme,
      ...extra,
      x: STORY_W / 2,
      y: STORY_H * (variant === 'time' ? 0.3 : 0.62),
      scale: 1,
      rotation: 0,
    };
    return this.insert(layer) as PillLayer;
  }

  /** Live property edit. Call beginEdit() first so the change can be undone in one step. */
  public updateSelected(patch: Partial<Layer>): void {
    const l = this.selected;
    if (!l) return;
    if (this.pendingEditCheckpoint) {
      this.checkpoint();
      this.pendingEditCheckpoint = false;
    }
    Object.assign(l, patch);
    this.invalidate(true);
  }

  public beginEdit(): void {
    this.pendingEditCheckpoint = true;
  }

  public deleteSelected(): void {
    if (!this.selectedId) return;
    this.checkpoint();
    this.scene.layers = this.scene.layers.filter((l) => l.id !== this.selectedId);
    this.selectedId = null;
    this.invalidate(true);
  }

  public bringForward(): void {
    this.reorder(1);
  }

  public sendBackward(): void {
    this.reorder(-1);
  }

  public select(id: string | null): void {
    this.selectedId = id;
    this.invalidate(true);
  }

  public undo(): void {
    const prev = this.history.pop();
    if (!prev) return;
    this.future.push(cloneScene(this.scene));
    this.scene = prev;
    if (this.selectedId && !this.selected) this.selectedId = null;
    this.rebuildStrokes();
    this.invalidate(true);
  }

  public redo(): void {
    const next = this.future.pop();
    if (!next) return;
    this.history.push(cloneScene(this.scene));
    this.scene = next;
    if (this.selectedId && !this.selected) this.selectedId = null;
    this.rebuildStrokes();
    this.invalidate(true);
  }

  public mentions(): StoryMention[] {
    return mentionsFor(this.measureCtx, this.scene);
  }

  /** Full-resolution composite (images only). */
  public async exportJpeg(quality = 0.92): Promise<Blob> {
    const out = this.makeCanvas();
    const ctx = out.getContext('2d')!;
    this.paint(ctx, { handles: false });
    return new Promise((resolve, reject) => {
      out.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode the image.'))), 'image/jpeg', quality);
    });
  }

  /** Renders the composite into any canvas (used by the preview). */
  public renderInto(target: HTMLCanvasElement): void {
    const ctx = target.getContext('2d')!;
    ctx.save();
    ctx.setTransform(target.width / STORY_W, 0, 0, target.height / STORY_H, 0, 0);
    this.paint(ctx, { handles: false });
    ctx.restore();
  }

  public destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.onResize);
  }

  // ───────────────────────── internals ─────────────────────────

  private makeCanvas(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = STORY_W;
    c.height = STORY_H;
    return c;
  }

  private insert(layer: Layer): Layer {
    this.checkpoint();
    this.scene.layers.push(layer);
    this.selectedId = layer.id;
    if (this.tool === 'draw') this.setTool('select');
    this.invalidate(true);
    return layer;
  }

  private reorder(dir: 1 | -1): void {
    const i = this.scene.layers.findIndex((l) => l.id === this.selectedId);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= this.scene.layers.length) return;
    this.checkpoint();
    const arr = this.scene.layers;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    this.invalidate(true);
  }

  private checkpoint(): void {
    this.history.push(cloneScene(this.scene));
    if (this.history.length > 80) this.history.shift();
    this.future = [];
  }

  private invalidate(notify = false): void {
    this.dirty = true;
    if (notify) this.onChange();
  }

  private renderBackground(): void {
    if (this.background.kind !== 'image') return;
    const ctx = this.bgCanvas.getContext('2d')!;
    const b = this.background.bitmap;
    StoryUploader.drawStoryFrame(ctx, b, b.width, b.height, this.background.fit, STORY_W, STORY_H);
    this.applyFilter(ctx);
  }

  /** Re-draws the canvas onto itself through the colour filter (image backgrounds). */
  private applyFilter(ctx: CanvasRenderingContext2D): void {
    const css = filterCss(this.filter);
    if (css === 'none') return;
    const tmp = this.makeCanvas();
    tmp.getContext('2d')!.drawImage(ctx.canvas, 0, 0);
    ctx.save();
    ctx.filter = css;
    ctx.drawImage(tmp, 0, 0);
    ctx.restore();
  }

  private drawVideoFrame(ctx: CanvasRenderingContext2D, v: HTMLVideoElement): void {
    if (!v.videoWidth) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, STORY_W, STORY_H);
      return;
    }
    const css = filterCss(this.filter);
    if (css === 'none') {
      StoryUploader.drawStoryFrame(ctx, v, v.videoWidth, v.videoHeight, 'fit', STORY_W, STORY_H);
      return;
    }
    const tmp = this.frameScratch || (this.frameScratch = this.makeCanvas());
    const tctx = tmp.getContext('2d')!;
    StoryUploader.drawStoryFrame(tctx, v, v.videoWidth, v.videoHeight, 'fit', STORY_W, STORY_H);
    ctx.save();
    ctx.filter = css;
    ctx.drawImage(tmp, 0, 0);
    ctx.restore();
  }

  private frameScratch: HTMLCanvasElement | null = null;

  private rebuildStrokes(): void {
    this.strokeCtx.clearRect(0, 0, STORY_W, STORY_H);
    for (const s of this.scene.strokes) {
      paintStroke(this.strokeCtx, s);
      paintArrowHead(this.strokeCtx, s);
    }
  }

  private loop(): void {
    const tick = () => {
      if (this.destroyed) return;
      const playing = this.background.kind === 'video' && !this.background.video.paused;
      // Only clear the flag once something was actually drawn (the canvas may not be laid out yet)
      if ((this.dirty || playing) && this.draw()) this.dirty = false;
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private draw(): boolean {
    const c = this.canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(c.clientWidth * dpr);
    const h = Math.round(c.clientHeight * dpr);
    if (!w || !h) return false;
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    this.ctx.setTransform(w / STORY_W, 0, 0, h / STORY_H, 0, 0);
    this.paint(this.ctx, { handles: true });
    return true;
  }

  private paint(ctx: CanvasRenderingContext2D, opts: { handles: boolean }): void {
    ctx.clearRect(0, 0, STORY_W, STORY_H);
    if (this.background.kind === 'image') {
      ctx.drawImage(this.bgCanvas, 0, 0);
    } else {
      this.drawVideoFrame(ctx, this.background.video);
    }
    ctx.drawImage(this.strokeCanvas, 0, 0);
    for (const l of this.scene.layers) drawLayer(ctx, l);
    if (opts.handles) this.paintChrome(ctx);
  }

  private paintChrome(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
    ctx.lineWidth = 3;
    ctx.setLineDash([14, 12]);
    if (this.guides.v) {
      ctx.beginPath();
      ctx.moveTo(STORY_W / 2, 0);
      ctx.lineTo(STORY_W / 2, STORY_H);
      ctx.stroke();
    }
    if (this.guides.h) {
      ctx.beginPath();
      ctx.moveTo(0, STORY_H / 2);
      ctx.lineTo(STORY_W, STORY_H / 2);
      ctx.stroke();
    }
    ctx.restore();

    const l = this.selected;
    if (!l || this.tool !== 'select') return;
    const { w, h } = measureLayer(this.measureCtx, l);
    ctx.save();
    ctx.translate(l.x, l.y);
    ctx.rotate(l.rotation);
    const sw = (w * l.scale) / 2 + 10;
    const sh = (h * l.scale) / 2 + 10;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
    ctx.lineWidth = 3;
    ctx.setLineDash([16, 10]);
    ctx.strokeRect(-sw, -sh, sw * 2, sh * 2);
    ctx.setLineDash([]);
    // Scale/rotate handle (bottom-right) and delete handle (top-left)
    ctx.fillStyle = '#0095f6';
    ctx.beginPath();
    ctx.arc(sw, sh, HANDLE_R, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(sw, sh, HANDLE_R * 0.45, -Math.PI * 0.1, Math.PI * 1.3);
    ctx.stroke();
    ctx.fillStyle = '#ff3b5c';
    ctx.beginPath();
    ctx.arc(-sw, -sh, HANDLE_R, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.beginPath();
    const k = HANDLE_R * 0.38;
    ctx.moveTo(-sw - k, -sh - k);
    ctx.lineTo(-sw + k, -sh + k);
    ctx.moveTo(-sw + k, -sh - k);
    ctx.lineTo(-sw - k, -sh + k);
    ctx.stroke();
    ctx.restore();
  }

  private handlePoints(l: Layer): { scale: { x: number; y: number }; del: { x: number; y: number } } {
    const { w, h } = measureLayer(this.measureCtx, l);
    const sw = w / 2 + 10 / l.scale;
    const sh = h / 2 + 10 / l.scale;
    return { scale: toStory(l, sw, sh), del: toStory(l, -sw, -sh) };
  }

  private toScene(e: PointerEvent | WheelEvent | MouseEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * STORY_W, y: ((e.clientY - r.top) / r.height) * STORY_H };
  }

  private hit(x: number, y: number): Layer | null {
    for (let i = this.scene.layers.length - 1; i >= 0; i--) {
      if (hitLayer(this.measureCtx, this.scene.layers[i], x, y)) return this.scene.layers[i];
    }
    return null;
  }

  private onResize = (): void => this.invalidate();

  private bind(): void {
    const c = this.canvas;
    c.style.touchAction = 'none';
    window.addEventListener('resize', this.onResize);

    c.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      c.setPointerCapture(e.pointerId);
      const p = this.toScene(e);

      if (this.tool === 'draw') {
        this.checkpoint();
        const stroke: Stroke = { points: [p.x, p.y], color: this.brush.color, width: this.brush.width, style: this.brush.style };
        this.scene.strokes.push(stroke);
        paintStroke(this.strokeCtx, stroke);
        this.drag = { kind: 'draw', stroke };
        this.invalidate();
        return;
      }

      const sel = this.selected;
      if (sel) {
        const hp = this.handlePoints(sel);
        const near = (q: { x: number; y: number }) => Math.hypot(q.x - p.x, q.y - p.y) <= HANDLE_R * 1.6;
        if (near(hp.del)) {
          this.deleteSelected();
          return;
        }
        if (near(hp.scale)) {
          this.checkpoint();
          this.drag = {
            kind: 'transform',
            id: sel.id,
            startAngle: Math.atan2(p.y - sel.y, p.x - sel.x),
            startDist: Math.max(1, Math.hypot(p.x - sel.x, p.y - sel.y)),
            rot0: sel.rotation,
            scale0: sel.scale,
          };
          return;
        }
      }

      const target = this.hit(p.x, p.y);
      this.selectedId = target ? target.id : null;
      if (target) {
        this.checkpoint();
        this.drag = { kind: 'move', id: target.id, dx: p.x - target.x, dy: p.y - target.y, moved: false };
      } else {
        this.swipeStart = { x: e.clientX, y: e.clientY, t: performance.now() };
      }
      this.invalidate(true);
    });

    c.addEventListener('pointermove', (e) => {
      if (!this.drag || !c.hasPointerCapture(e.pointerId)) return;
      const p = this.toScene(e);
      const d = this.drag;
      if (d.kind === 'draw') {
        const from = d.stroke.points.length;
        d.stroke.points.push(p.x, p.y);
        paintStroke(this.strokeCtx, d.stroke, from);
        this.invalidate();
        return;
      }
      const l = this.scene.layers.find((x) => x.id === d.id);
      if (!l) return;
      if (d.kind === 'move') {
        let nx = p.x - d.dx;
        let ny = p.y - d.dy;
        this.guides.v = Math.abs(nx - STORY_W / 2) < SNAP;
        this.guides.h = Math.abs(ny - STORY_H / 2) < SNAP;
        if (this.guides.v) nx = STORY_W / 2;
        if (this.guides.h) ny = STORY_H / 2;
        d.moved = d.moved || Math.hypot(nx - l.x, ny - l.y) > 1;
        l.x = nx;
        l.y = ny;
      } else {
        const angle = Math.atan2(p.y - l.y, p.x - l.x);
        const dist = Math.hypot(p.x - l.x, p.y - l.y);
        l.scale = Math.max(0.15, Math.min(8, d.scale0 * (dist / d.startDist)));
        let rot = d.rot0 + (angle - d.startAngle);
        // Snap to upright within ~4 degrees
        const step = Math.PI / 2;
        const nearest = Math.round(rot / step) * step;
        if (Math.abs(rot - nearest) < 0.07) rot = nearest;
        l.rotation = rot;
      }
      this.invalidate();
    });

    const end = (e: PointerEvent) => {
      if (c.hasPointerCapture(e.pointerId)) c.releasePointerCapture(e.pointerId);
      const d = this.drag;
      this.drag = null;
      // Swipe on empty canvas changes the filter, like the app
      const sw = this.swipeStart;
      this.swipeStart = null;
      if (sw && e.type === 'pointerup') {
        const dx = e.clientX - sw.x;
        const dy = e.clientY - sw.y;
        if (Math.abs(dx) > 50 && Math.abs(dy) < Math.abs(dx) * 0.6 && performance.now() - sw.t < 900) {
          this.onSwipe(dx < 0 ? 1 : -1);
        }
      }
      if (d && d.kind === 'draw') {
        paintArrowHead(this.strokeCtx, d.stroke);
      }
      this.guides = { v: false, h: false };
      // A click without movement should not leave an empty undo step
      if (d && d.kind === 'move' && !d.moved) this.history.pop();
      this.invalidate(true);
    };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);

    c.addEventListener('dblclick', (e) => {
      const p = this.toScene(e);
      const target = this.hit(p.x, p.y);
      if (target) {
        this.selectedId = target.id;
        this.onEditRequest(target);
        this.invalidate(true);
      }
    });

    c.addEventListener(
      'wheel',
      (e) => {
        const l = this.selected;
        if (!l || this.tool !== 'select') return;
        e.preventDefault();
        // Coalesce one wheel gesture into a single undo step
        if (!this.wheelGesture) this.checkpoint();
        clearTimeout(this.wheelGesture);
        this.wheelGesture = window.setTimeout(() => (this.wheelGesture = 0), 400);
        if (e.shiftKey) l.rotation += e.deltaY * 0.002;
        else l.scale = Math.max(0.15, Math.min(8, l.scale * Math.exp(-e.deltaY * 0.0015)));
        this.invalidate();
      },
      { passive: false }
    );
  }
}
