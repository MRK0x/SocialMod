import { SettingsManager } from '../core/settings';
import { I18n } from '../core/i18n';
import { localizeError } from '../core/error-i18n';
import { MusicTrack, PlaceResult, StoryUploader, StoryUploadError, UploadProgress } from '../core/story-uploader';
import { StoryEditor } from './story-editor/editor';
import { CreatorStudio } from './creator-studio';
import {
  BrushStyle,
  FILTERS,
  FONTS,
  FontKey,
  Layer,
  PillLayer,
  STORY_W,
  SWATCHES,
  TextAlign,
  TextBg,
  TextLayer,
  WidgetLayer,
  WidgetType,
  contrastOn,
} from './story-editor/model';
import { canRecordStories, recordStory, RecorderUnsupportedError } from './story-editor/recorder';
import { COPY, Copy, EMOJI, ICON, SLIDER_EMOJI } from './story-editor/ui-copy';

type Step = 'picker' | 'editor' | 'preview';
type Mode = 'idle' | 'text' | 'draw';
type Sheet = 'none' | 'stickers' | 'music' | 'more' | 'form';
type FormKind = 'mention' | 'location' | 'hashtag' | 'link' | WidgetType;

interface MusicChoice {
  track: MusicTrack;
  startMs: number;
  lengthMs: number;
  musicVolume: number;
  originalVolume: number;
}

const FONT_ORDER: FontKey[] = ['classic', 'strong', 'arabic', 'typewriter', 'serif'];
const BRUSHES: Array<[BrushStyle, keyof typeof ICON]> = [
  ['pen', 'pen'],
  ['arrow', 'arrow'],
  ['marker', 'marker'],
  ['neon', 'neon'],
  ['eraser', 'eraser'],
];

const isInstagram = () => /(^|\.)instagram\.com$/.test(location.hostname);

/**
 * Story composer modelled on the phone app: pick media → full-height 9:16
 * editor with round tool buttons (text, stickers, draw, music, more), swipe
 * filters, app-style text and drawing modes, sticker tray with interactive
 * stickers → preview → share to Your story / Close friends.
 */
export class StoryComposer {
  private static host: HTMLElement | null = null;
  private static shadow: ShadowRoot | null = null;
  private static fab: HTMLButtonElement | null = null;
  private static overlay: HTMLElement | null = null;
  private static initialized = false;

  private static step: Step = 'picker';
  private static mode: Mode = 'idle';
  private static sheet: Sheet = 'none';
  private static file: File | null = null;
  private static isVideo = false;
  private static videoEl: HTMLVideoElement | null = null;
  private static videoUrl: string | null = null;
  private static editor: StoryEditor | null = null;
  private static closeFriends = false;
  private static music: MusicChoice | null = null;
  private static busy = false;
  private static closeTimer: number | null = null;
  private static me: { username: string; picUrl?: string } | null | undefined;
  private static recentFiles: File[] = [];
  private static recorderOk = false;
  private static filterIndex = 0;
  private static editingText: TextLayer | null = null;
  private static textDraft = { font: 'classic' as FontKey, color: '#ffffff', align: 'center' as TextAlign, bg: 'none' as TextBg, size: 96 };
  private static previewRaf = 0;
  private static previewAudio: HTMLAudioElement | null = null;
  private static previewPaused = false;
  private static sheetAudio: HTMLAudioElement | null = null;
  private static toastTimer = 0;

  private static c(): Copy {
    return I18n.isRtl() ? COPY.ar : COPY.en;
  }

  // ───────────────────────── lifecycle ─────────────────────────

  public static init(): void {
    if (this.initialized) return;
    this.initialized = true;
    if (!isInstagram()) return;

    this.ensureHost();
    this.syncFab();
    SettingsManager.onChange(() => this.syncFab());

    let lastPath = location.pathname;
    setInterval(() => {
      if (location.pathname !== lastPath) {
        lastPath = location.pathname;
        this.syncFab();
      }
      if (this.host && !this.host.isConnected && document.body) document.body.appendChild(this.host);
    }, 800);
  }

  public static open(): void {
    if (!isInstagram()) return;
    this.ensureHost();
    if (this.overlay) return;
    this.recorderOk = canRecordStories();
    this.renderShell();
  }

  /**
   * Registered at module load (before the page shortcut managers), so while the
   * composer is open no key reaches Instagram's or the video HUD's handlers.
   */
  public static handleKey(e: KeyboardEvent): void {
    if (!this.overlay) return;
    e.stopImmediatePropagation();
    if (e.type !== 'keydown') return;

    const origin = e.composedPath()[0] as HTMLElement | undefined;
    const typing = !!origin && (origin.tagName === 'INPUT' || origin.tagName === 'TEXTAREA' || origin.isContentEditable);

    if (e.key === 'Escape') {
      e.preventDefault();
      if (this.busy) return;
      if (this.mode === 'text') return this.exitTextMode(true);
      if (this.mode === 'draw') return this.exitDrawMode();
      if (this.sheet !== 'none') return this.closeSheet();
      if (this.step === 'preview') return this.showStep('editor');
      return this.requestClose();
    }
    if (typing || this.busy || this.step !== 'editor' || !this.editor) return;

    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && key === 'z') {
      e.preventDefault();
      if (e.shiftKey) this.editor.redo();
      else this.editor.undo();
    } else if (mod && key === 'y') {
      e.preventDefault();
      this.editor.redo();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && this.editor.selectedId) {
      e.preventDefault();
      this.editor.deleteSelected();
    } else if (this.mode === 'idle' && this.sheet === 'none' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      const forward = (e.key === 'ArrowLeft') === I18n.isRtl();
      this.cycleFilter(forward ? 1 : -1);
    }
  }

  // ───────────────────────── host & FAB ─────────────────────────

  private static fabAllowed(): boolean {
    const path = location.pathname;
    return SettingsManager.get().storyUploader && !path.startsWith('/direct') && !path.startsWith('/stories');
  }

  private static ensureHost(): void {
    if (this.host) {
      if (!this.host.isConnected && document.body) document.body.appendChild(this.host);
      return;
    }
    this.host = document.createElement('div');
    this.host.id = 'instamod-story-composer';
    this.host.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
    this.shadow = this.host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = this.css();
    this.shadow.appendChild(style);

    this.fab = document.createElement('button');
    this.fab.className = 'fab';
    this.fab.type = 'button';
    this.fab.innerHTML = `<span class="fab-inner">${ICON.plus}</span><span class="tip"></span>`;
    this.fab.addEventListener('click', () => CreatorStudio.toggleMenu(this.fab!, () => this.open()));
    this.shadow.appendChild(this.fab);

    (document.body || document.documentElement).appendChild(this.host);
  }

  private static syncFab(): void {
    if (!this.fab) return;
    this.fab.classList.toggle('show', this.fabAllowed());
    const tip = this.fab.querySelector('.tip');
    if (tip) tip.textContent = this.c().fabTitle;
    this.fab.setAttribute('aria-label', this.c().fabTitle);
    this.fab.style.direction = I18n.isRtl() ? 'rtl' : 'ltr';
  }

  // ───────────────────────── shell ─────────────────────────

  private static q<T extends HTMLElement>(sel: string): T {
    return this.overlay!.querySelector(sel) as T;
  }

  private static setText(sel: string, text: string): void {
    const el = this.overlay?.querySelector(sel);
    if (el) el.textContent = text;
  }

  private static renderShell(): void {
    const c = this.c();
    const rtl = I18n.isRtl();
    const ov = document.createElement('div');
    ov.className = 'ov';
    ov.dir = rtl ? 'rtl' : 'ltr';
    ov.innerHTML = `
      <section class="screen picker">
        <header class="pk-head">
          <button type="button" class="rb ghost pk-close">${ICON.close}</button>
          <h2 class="pk-title"></h2>
          <span class="pk-spacer"></span>
        </header>
        <div class="drop">
          <div class="drop-ico">${ICON.upload}</div>
          <div class="drop-title"></div>
          <div class="drop-or"></div>
          <button type="button" class="pill-btn primary pk-pick"></button>
          <div class="drop-hint"></div>
        </div>
        <div class="recent-wrap hidden">
          <div class="recent-title"></div>
          <div class="recent"></div>
        </div>
        <div class="pk-error error hidden"></div>
        <input type="file" class="pk-file hidden" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" />
      </section>

      <section class="screen editor hidden">
        <div class="phone ed-phone">
          <canvas class="stage"></canvas>
          <div class="chrome top">
            <button type="button" class="rb ed-close">${ICON.close}</button>
            <div class="tools">
              <button type="button" class="rb t-text">${ICON.text}</button>
              <button type="button" class="rb t-stickers">${ICON.sticker}</button>
              <button type="button" class="rb t-draw">${ICON.draw}</button>
              <button type="button" class="rb t-music">${ICON.music}</button>
              <button type="button" class="rb t-more">${ICON.more}</button>
            </div>
          </div>
          <div class="music-chip hidden"><span class="mc-ico">${ICON.music}</span><span class="mc-text"></span><button type="button" class="mc-x">${ICON.close}</button></div>
          <div class="toast"></div>
          <div class="ed-note hidden"></div>

          <div class="textmode hidden">
            <div class="tm-top">
              <button type="button" class="chip tm-font"></button>
              <button type="button" class="rb tm-align">${ICON.alignC}</button>
              <button type="button" class="rb tm-bg">${ICON.textBg}</button>
              <button type="button" class="chip strong tm-done"></button>
            </div>
            <input type="range" class="vslider tm-size" min="40" max="220" step="2" />
            <div class="tm-center"><textarea class="tm-input" rows="1" dir="auto" spellcheck="false"></textarea></div>
            <div class="strip tm-colors"></div>
          </div>

          <div class="drawmode hidden">
            <div class="dm-top">
              <button type="button" class="rb dm-undo">${ICON.undo}</button>
              <div class="dm-brushes"></div>
              <button type="button" class="chip strong dm-done"></button>
            </div>
            <input type="range" class="vslider dm-size" min="4" max="60" step="1" />
            <div class="strip dm-colors"></div>
          </div>

          <div class="sheet hidden"><div class="sheet-grab"></div><div class="sheet-body"></div></div>
        </div>
        <div class="bottombar">
          <button type="button" class="aud aud-story"><span class="av"><span class="av-inner"></span></span><span class="lbl"></span></button>
          <button type="button" class="aud aud-cf"><span class="cf-star">${ICON.star}</span><span class="lbl"></span></button>
          <button type="button" class="sendbtn">${ICON.send}</button>
        </div>
      </section>

      <section class="screen preview hidden">
        <div class="phone pv-phone">
          <canvas class="pv-canvas"></canvas>
          <div class="pv-top">
            <div class="pv-bar"><div class="pv-fill"></div></div>
            <div class="pv-head">
              <span class="pv-av"><span class="pv-av-inner"></span></span>
              <span class="pv-name"></span>
              <span class="pv-time"></span>
              <span class="pv-cf hidden">${ICON.star}</span>
            </div>
          </div>
          <div class="pv-paused hidden">${ICON.play}</div>
        </div>
        <div class="pv-side">
          <div class="pv-share-title"></div>
          <div class="status hidden"><div class="status-text"></div><div class="progress hidden"><div class="progress-fill"></div></div></div>
          <div class="pv-note hidden"></div>
          <div class="pv-error error hidden"></div>
          <div class="pv-actions">
            <button type="button" class="pill-btn pv-back"></button>
            <button type="button" class="pill-btn pv-retry hidden"></button>
            <button type="button" class="pill-btn primary pv-publish"></button>
          </div>
        </div>
      </section>
    `;
    this.shadow!.appendChild(ov);
    this.overlay = ov;

    // Static labels
    this.setText('.pk-title', c.addToStory);
    this.setText('.drop-title', c.drop);
    this.setText('.drop-or', c.or);
    this.setText('.pk-pick', c.pick);
    this.setText('.drop-hint', c.hint);
    this.setText('.recent-title', c.recent);
    this.setText('.tm-done', c.done);
    this.setText('.dm-done', c.done);
    this.setText('.aud-story .lbl', c.yourStory);
    this.setText('.aud-cf .lbl', c.closeFriends);
    this.setText('.pv-back', c.back);
    this.setText('.pv-retry', c.retryImageOnly);
    const titles: Array<[string, string]> = [
      ['.ed-close', c.close],
      ['.pk-close', c.close],
      ['.t-text', c.text],
      ['.t-stickers', c.stickers],
      ['.t-draw', c.draw],
      ['.t-music', c.music],
      ['.t-more', c.more],
      ['.tm-align', c.align],
      ['.tm-bg', c.textBg],
      ['.tm-size', c.size],
      ['.dm-size', c.size],
      ['.dm-undo', c.undo],
      ['.sendbtn', c.send],
    ];
    for (const [sel, t] of titles) {
      const el = this.q(sel);
      el.title = t;
      el.setAttribute('aria-label', t);
    }

    this.bindPicker();
    this.bindEditorChrome();
    this.bindPreview();
    this.renderRecent();
    this.loadAvatar();

    this.step = 'picker';
    requestAnimationFrame(() => ov.classList.add('open'));
  }

  private static showStep(step: Step): void {
    if (!this.overlay) return;
    this.step = step;
    this.q('.picker').classList.toggle('hidden', step !== 'picker');
    this.q('.editor').classList.toggle('hidden', step !== 'editor');
    this.q('.preview').classList.toggle('hidden', step !== 'preview');
    if (step === 'preview') this.startPreview();
    else this.stopPreview();
    if (step === 'editor' && this.videoEl) this.videoEl.play().catch(() => {});
  }

  private static requestClose(): void {
    if (this.editor?.hasEdits() && !window.confirm(this.c().discard)) return;
    this.close();
  }

  private static close(): void {
    const ov = this.overlay;
    this.stopPreview();
    this.stopSheetAudio();
    this.editor?.destroy();
    this.editor = null;
    if (this.videoUrl) URL.revokeObjectURL(this.videoUrl);
    this.videoUrl = null;
    this.videoEl?.pause();
    this.videoEl = null;
    this.file = null;
    this.music = null;
    this.mode = 'idle';
    this.sheet = 'none';
    this.busy = false;
    this.closeFriends = false;
    this.filterIndex = 0;
    if (this.closeTimer) clearTimeout(this.closeTimer);
    this.closeTimer = null;
    this.overlay = null;
    if (!ov) return;
    ov.classList.remove('open');
    setTimeout(() => ov.remove(), 180);
  }

  // ───────────────────────── picker ─────────────────────────

  private static bindPicker(): void {
    const input = this.q<HTMLInputElement>('.pk-file');
    this.q('.pk-close').addEventListener('click', () => this.close());
    this.q('.pk-pick').addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
      const f = input.files?.[0];
      input.value = '';
      if (f) this.acceptFile(f);
    });
    const drop = this.q('.drop');
    drop.addEventListener('dragover', (e) => {
      e.preventDefault();
      drop.classList.add('over');
    });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('over');
      const f = (e as DragEvent).dataTransfer?.files?.[0];
      if (f) this.acceptFile(f);
    });
  }

  /** Files picked earlier in this session (browsers cannot list the gallery). */
  private static renderRecent(): void {
    const wrap = this.q('.recent-wrap');
    const box = this.q('.recent');
    box.replaceChildren();
    wrap.classList.toggle('hidden', this.recentFiles.length === 0);
    for (const f of this.recentFiles) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'recent-item';
      if (StoryUploader.isImage(f)) {
        const img = document.createElement('img');
        const url = URL.createObjectURL(f);
        img.src = url;
        img.onload = () => URL.revokeObjectURL(url);
        b.appendChild(img);
      } else {
        b.innerHTML = ICON.video;
      }
      b.title = f.name;
      b.addEventListener('click', () => this.acceptFile(f));
      box.appendChild(b);
    }
  }

  private static setPickerError(text: string): void {
    const el = this.q('.pk-error');
    el.textContent = text;
    el.classList.toggle('hidden', !text);
  }

  private static async acceptFile(file: File): Promise<void> {
    const c = this.c();
    this.setPickerError('');
    const isImg = StoryUploader.isImage(file);
    const isVid = StoryUploader.isVideo(file);
    if (!isImg && !isVid) return this.setPickerError(c.unsupported);

    this.editor?.destroy();
    this.editor = null;
    if (this.videoUrl) URL.revokeObjectURL(this.videoUrl);
    this.videoUrl = null;
    this.videoEl = null;
    this.music = null;
    this.filterIndex = 0;

    const canvas = this.q<HTMLCanvasElement>('.stage');
    try {
      if (isImg) {
        const bitmap = await StoryUploader.loadImage(file);
        this.isVideo = false;
        this.editor = this.makeEditor(canvas, { kind: 'image', bitmap, fit: 'fit' });
      } else {
        const url = URL.createObjectURL(file);
        const v = document.createElement('video');
        v.src = url;
        v.muted = true;
        v.loop = true;
        v.playsInline = true;
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(() => reject(new Error(c.unsupported)), 15000);
          v.onloadeddata = () => {
            clearTimeout(t);
            resolve();
          };
          v.onerror = () => {
            clearTimeout(t);
            reject(new Error(c.unsupported));
          };
        });
        if (v.duration > StoryUploader.MAX_VIDEO_SECONDS + 0.5) {
          URL.revokeObjectURL(url);
          return this.setPickerError(c.tooLong);
        }
        this.videoUrl = url;
        this.videoEl = v;
        this.isVideo = true;
        this.editor = this.makeEditor(canvas, { kind: 'video', video: v });
      }
    } catch (err: any) {
      return this.setPickerError(err?.message ? localizeError(err.message, I18n.getLanguage()) : c.unsupported);
    }

    this.file = file;
    this.recentFiles = [file, ...this.recentFiles.filter((f) => f !== file)].slice(0, 8);
    this.renderRecent();
    this.syncEditorChrome();
    this.showStep('editor');
  }

  private static makeEditor(canvas: HTMLCanvasElement, bg: ConstructorParameters<typeof StoryEditor>[1]): StoryEditor {
    return new StoryEditor(
      canvas,
      bg,
      () => this.syncEditorChrome(),
      (layer) => this.onEditRequest(layer),
      (dir) => this.cycleFilter(dir)
    );
  }

  // ───────────────────────── editor chrome ─────────────────────────

  /** Overlays on video need re-encoding; without an H.264 recorder the tools are disabled. */
  private static toolsLocked(): boolean {
    return this.isVideo && !this.recorderOk;
  }

  private static bindEditorChrome(): void {
    this.q('.ed-close').addEventListener('click', () => this.requestClose());
    this.q('.t-text').addEventListener('click', () => this.enterTextMode(null));
    this.q('.t-stickers').addEventListener('click', () => this.toggleSheet('stickers'));
    this.q('.t-draw').addEventListener('click', () => this.enterDrawMode());
    this.q('.t-music').addEventListener('click', () => this.toggleSheet('music'));
    this.q('.t-more').addEventListener('click', () => this.toggleSheet('more'));
    this.q('.mc-x').addEventListener('click', () => {
      this.music = null;
      this.syncEditorChrome();
    });
    this.q('.aud-story').addEventListener('click', () => this.goPreview(false));
    this.q('.aud-cf').addEventListener('click', () => this.goPreview(true));
    this.q('.sendbtn').addEventListener('click', () => this.goPreview(this.closeFriends));
    this.bindTextMode();
    this.bindDrawMode();
  }

  private static syncEditorChrome(): void {
    if (!this.overlay) return;
    const c = this.c();
    const locked = this.toolsLocked();
    for (const sel of ['.t-text', '.t-stickers', '.t-draw', '.t-music']) {
      (this.q(sel) as HTMLButtonElement).disabled = locked;
    }
    const note = this.q('.ed-note');
    note.textContent = locked ? c.noRecorder : '';
    note.classList.toggle('hidden', !locked);

    const chip = this.q('.music-chip');
    chip.classList.toggle('hidden', !this.music);
    if (this.music) this.setText('.mc-text', `${this.music.track.title}${this.music.track.artist ? ` · ${this.music.track.artist}` : ''}`);
  }

  private static showToast(text: string): void {
    const t = this.q('.toast');
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => t.classList.remove('show'), 1100);
  }

  private static cycleFilter(dir: -1 | 1): void {
    if (!this.editor || this.toolsLocked()) return;
    this.filterIndex = (this.filterIndex + dir + FILTERS.length) % FILTERS.length;
    const f = FILTERS[this.filterIndex];
    this.editor.setFilter(f.key);
    this.showToast(I18n.isRtl() ? f.label.ar : f.label.en);
  }

  private static onEditRequest(layer: Layer): void {
    if (layer.kind === 'text') return this.enterTextMode(layer);
    if (layer.kind === 'widget') return this.openForm(layer.widget, layer);
    if (layer.kind === 'pill' && layer.variant !== 'time') return this.openForm(layer.variant as FormKind, layer);
  }

  // ───────────────────────── text mode (app-like) ─────────────────────────

  private static displayScale(): number {
    const phone = this.q('.ed-phone');
    return (phone.clientWidth || 360) / STORY_W;
  }

  private static bindTextMode(): void {
    const input = this.q<HTMLTextAreaElement>('.tm-input');
    const colors = this.q('.tm-colors');
    for (const col of SWATCHES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sw';
      b.style.background = col;
      b.addEventListener('click', () => {
        this.textDraft.color = col;
        this.styleTextInput();
      });
      colors.appendChild(b);
    }
    this.q('.tm-font').addEventListener('click', () => {
      const i = FONT_ORDER.indexOf(this.textDraft.font);
      this.textDraft.font = FONT_ORDER[(i + 1) % FONT_ORDER.length];
      this.styleTextInput();
    });
    this.q('.tm-align').addEventListener('click', () => {
      const order: TextAlign[] = ['center', 'left', 'right'];
      this.textDraft.align = order[(order.indexOf(this.textDraft.align) + 1) % order.length];
      this.styleTextInput();
    });
    this.q('.tm-bg').addEventListener('click', () => {
      const order: TextBg[] = ['none', 'solid', 'soft'];
      this.textDraft.bg = order[(order.indexOf(this.textDraft.bg) + 1) % order.length];
      this.styleTextInput();
    });
    const size = this.q<HTMLInputElement>('.tm-size');
    size.addEventListener('input', () => {
      this.textDraft.size = Number(size.value);
      this.styleTextInput();
    });
    input.addEventListener('input', () => this.autosizeTextInput());
    this.q('.tm-done').addEventListener('click', () => this.exitTextMode(true));
    // Tapping the dimmed area outside the text commits, like the app
    this.q('.textmode').addEventListener('pointerdown', (e) => {
      if (e.target === this.q('.textmode') || e.target === this.q('.tm-center')) this.exitTextMode(true);
    });
  }

  private static enterTextMode(layer: TextLayer | null): void {
    if (!this.editor || this.toolsLocked()) return;
    this.closeSheet();
    if (this.mode === 'draw') this.exitDrawMode();
    this.mode = 'text';
    this.editingText = layer;
    if (layer) {
      this.textDraft = { font: layer.font, color: layer.color, align: layer.align, bg: layer.bg, size: layer.size };
    }
    const input = this.q<HTMLTextAreaElement>('.tm-input');
    input.value = layer ? layer.text : '';
    this.q<HTMLInputElement>('.tm-size').value = String(this.textDraft.size);
    this.q('.textmode').classList.remove('hidden');
    this.q('.chrome.top').classList.add('hidden');
    this.styleTextInput();
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
  }

  private static styleTextInput(): void {
    const d = this.textDraft;
    const input = this.q<HTMLTextAreaElement>('.tm-input');
    const f = FONTS[d.font];
    const k = this.displayScale();
    input.style.fontFamily = f.family;
    input.style.fontWeight = String(f.weight);
    input.style.fontSize = `${Math.round(d.size * k)}px`;
    input.style.textAlign = d.align;
    input.style.color = d.bg === 'solid' ? contrastOn(d.color) : d.color;
    input.style.background = d.bg === 'solid' ? d.color : d.bg === 'soft' ? 'rgba(0,0,0,.5)' : 'transparent';
    input.style.padding = d.bg === 'none' ? '4px 6px' : `${Math.round(d.size * k * 0.3)}px ${Math.round(d.size * k * 0.48)}px`;
    input.style.textShadow = d.bg === 'none' ? '0 1px 6px rgba(0,0,0,.35)' : 'none';
    this.q('.tm-font').textContent = I18n.isRtl() ? f.label.ar : f.label.en;
    this.q('.tm-align').innerHTML = d.align === 'left' ? ICON.alignL : d.align === 'right' ? ICON.alignR : ICON.alignC;
    this.q('.tm-bg').classList.toggle('on', d.bg !== 'none');
    this.q('.tm-colors')
      .querySelectorAll<HTMLButtonElement>('.sw')
      .forEach((b, i) => b.classList.toggle('sel', SWATCHES[i] === d.color));
    this.autosizeTextInput();
  }

  private static autosizeTextInput(): void {
    const input = this.q<HTMLTextAreaElement>('.tm-input');
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, this.q('.ed-phone').clientHeight * 0.6)}px`;
  }

  private static exitTextMode(commit: boolean): void {
    if (this.mode !== 'text' || !this.editor) return;
    const text = this.q<HTMLTextAreaElement>('.tm-input').value.replace(/\s+$/, '');
    const d = this.textDraft;
    if (commit) {
      if (this.editingText) {
        this.editor.select(this.editingText.id);
        if (!text.trim()) this.editor.deleteSelected();
        else {
          this.editor.beginEdit();
          this.editor.updateSelected({ text, font: d.font, color: d.color, align: d.align, bg: d.bg, size: d.size } as Partial<Layer>);
        }
      } else if (text.trim()) {
        this.editor.addText(text, { font: d.font, color: d.color, align: d.align, bg: d.bg, size: d.size });
      }
    }
    this.editingText = null;
    this.mode = 'idle';
    this.q('.textmode').classList.add('hidden');
    this.q('.chrome.top').classList.remove('hidden');
  }

  // ───────────────────────── draw mode (app-like) ─────────────────────────

  private static bindDrawMode(): void {
    const box = this.q('.dm-brushes');
    for (const [style, icon] of BRUSHES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rb small';
      b.dataset.style = style;
      b.innerHTML = ICON[icon];
      b.addEventListener('click', () => {
        if (!this.editor) return;
        this.editor.brush.style = style;
        this.syncDrawChrome();
      });
      box.appendChild(b);
    }
    const colors = this.q('.dm-colors');
    for (const col of SWATCHES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sw';
      b.style.background = col;
      b.addEventListener('click', () => {
        if (!this.editor) return;
        this.editor.brush.color = col;
        if (this.editor.brush.style === 'eraser') this.editor.brush.style = 'pen';
        this.syncDrawChrome();
      });
      colors.appendChild(b);
    }
    const size = this.q<HTMLInputElement>('.dm-size');
    size.addEventListener('input', () => {
      if (this.editor) this.editor.brush.width = Number(size.value);
    });
    this.q('.dm-undo').addEventListener('click', () => this.editor?.undo());
    this.q('.dm-done').addEventListener('click', () => this.exitDrawMode());
  }

  private static syncDrawChrome(): void {
    if (!this.editor) return;
    const br = this.editor.brush;
    this.q('.dm-brushes')
      .querySelectorAll<HTMLButtonElement>('button')
      .forEach((b) => b.classList.toggle('on', b.dataset.style === br.style));
    this.q('.dm-colors')
      .querySelectorAll<HTMLButtonElement>('.sw')
      .forEach((b, i) => b.classList.toggle('sel', SWATCHES[i] === br.color && br.style !== 'eraser'));
    this.q<HTMLInputElement>('.dm-size').value = String(br.width);
  }

  private static enterDrawMode(): void {
    if (!this.editor || this.toolsLocked()) return;
    this.closeSheet();
    this.mode = 'draw';
    this.editor.setTool('draw');
    this.q('.drawmode').classList.remove('hidden');
    this.q('.chrome.top').classList.add('hidden');
    this.syncDrawChrome();
  }

  private static exitDrawMode(): void {
    if (this.mode !== 'draw') return;
    this.mode = 'idle';
    this.editor?.setTool('select');
    this.q('.drawmode').classList.add('hidden');
    this.q('.chrome.top').classList.remove('hidden');
  }

  // ───────────────────────── sheets ─────────────────────────

  private static toggleSheet(kind: Sheet): void {
    if (this.sheet === kind) return this.closeSheet();
    if ((kind === 'stickers' || kind === 'music') && this.toolsLocked()) return;
    if (this.mode === 'draw') this.exitDrawMode();
    this.openSheet(kind);
  }

  private static openSheet(kind: Sheet): void {
    this.stopSheetAudio();
    this.sheet = kind;
    const sheet = this.q('.sheet');
    const body = this.q('.sheet-body');
    body.replaceChildren();
    sheet.classList.remove('hidden');
    sheet.classList.toggle('tall', kind === 'stickers' || kind === 'music');
    if (kind === 'stickers') this.buildStickerTray(body);
    else if (kind === 'music') this.buildMusicSheet(body);
    else if (kind === 'more') this.buildMoreSheet(body);
  }

  private static closeSheet(): void {
    this.stopSheetAudio();
    this.sheet = 'none';
    this.overlay?.querySelector('.sheet')?.classList.add('hidden');
  }

  private static el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }

  private static button(cls: string, text: string, onClick: () => void): HTMLButtonElement {
    const b = this.el('button', cls, text);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  private static input(ph: string, value = '', type = 'text'): HTMLInputElement {
    const i = this.el('input', 'field');
    i.type = type;
    i.placeholder = ph;
    i.value = value;
    i.dir = 'auto';
    i.autocomplete = 'off';
    i.spellcheck = false;
    return i;
  }

  private static buildStickerTray(body: HTMLElement): void {
    const c = this.c();
    const search = this.input(c.searchStickers);
    search.classList.add('search');
    body.appendChild(search);

    const tiles: Array<{ key: string; label: string; run: () => void }> = [
      { key: 'location', label: c.st.location, run: () => this.openForm('location') },
      { key: 'mention', label: c.st.mention, run: () => this.openForm('mention') },
      { key: 'hashtag', label: c.st.hashtag, run: () => this.openForm('hashtag') },
      { key: 'poll', label: c.st.poll, run: () => this.openForm('poll') },
      { key: 'question', label: c.st.question, run: () => this.openForm('question') },
      { key: 'countdown', label: c.st.countdown, run: () => this.openForm('countdown') },
      { key: 'quiz', label: c.st.quiz, run: () => this.openForm('quiz') },
      { key: 'slider', label: c.st.slider, run: () => this.openForm('slider') },
      { key: 'link', label: c.st.link, run: () => this.openForm('link') },
      {
        key: 'time',
        label: c.st.time,
        run: () => {
          const now = new Date();
          const t = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
          this.editor?.addPill('time', t, undefined, 'light');
          this.closeSheet();
        },
      },
      { key: 'photo', label: c.st.photo, run: () => this.pickImageSticker() },
      { key: 'music', label: c.st.music, run: () => this.openSheet('music') },
    ];
    const grid = this.el('div', 'tiles');
    for (const t of tiles) {
      const b = this.button(`tile tile-${t.key}`, t.label, t.run);
      b.dataset.search = `${t.label} ${t.key}`.toLowerCase();
      grid.appendChild(b);
    }
    body.appendChild(grid);

    body.appendChild(this.el('div', 'sheet-label', c.emoji));
    const emo = this.el('div', 'emoji-grid');
    for (const ch of EMOJI) {
      emo.appendChild(
        this.button('emo', ch, () => {
          this.editor?.addEmoji(ch);
          this.closeSheet();
        })
      );
    }
    body.appendChild(emo);

    search.addEventListener('input', () => {
      const q = search.value.trim().toLowerCase();
      grid.querySelectorAll<HTMLButtonElement>('.tile').forEach((b) => {
        b.classList.toggle('hidden', !!q && !(b.dataset.search || '').includes(q));
      });
    });
  }

  private static pickImageSticker(): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/webp,image/jpeg,image/gif';
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      if (!f || !this.editor) return;
      try {
        this.editor.addImage(await StoryUploader.loadImage(f));
        this.closeSheet();
      } catch {
        this.showToast(this.c().unsupported);
      }
    });
    input.click();
  }

  private static buildMoreSheet(body: HTMLElement): void {
    const c = this.c();
    const ed = this.editor;
    if (!ed) return;

    body.appendChild(this.el('div', 'sheet-label', c.filters));
    const strip = this.el('div', 'filter-strip');
    FILTERS.forEach((f, i) => {
      const b = this.button(`fchip${i === this.filterIndex ? ' on' : ''}`, I18n.isRtl() ? f.label.ar : f.label.en, () => {
        this.filterIndex = i;
        ed.setFilter(f.key);
        strip.querySelectorAll('.fchip').forEach((x, j) => x.classList.toggle('on', j === i));
      });
      b.disabled = this.toolsLocked();
      strip.appendChild(b);
    });
    body.appendChild(strip);

    const list = this.el('div', 'menu');
    const item = (icon: string, label: string, fn: () => void, disabled = false) => {
      const b = this.button('menu-item', '', fn);
      b.innerHTML = `<span class="mi-ico">${icon}</span><span class="mi-label"></span>`;
      (b.querySelector('.mi-label') as HTMLElement).textContent = label;
      b.disabled = disabled;
      list.appendChild(b);
    };
    if (ed.background.kind === 'image') {
      const fit = ed.background.fit;
      item(ICON.fit, fit === 'fit' ? c.fill : c.fit, () => {
        ed.setFit(fit === 'fit' ? 'fill' : 'fit');
        this.closeSheet();
      });
    }
    item(ICON.undo, c.undo, () => ed.undo(), !ed.canUndo());
    item(ICON.redo, c.redo, () => ed.redo(), !ed.canRedo());
    item(ICON.download, c.download, () => this.downloadComposite());
    body.appendChild(list);
  }

  private static async downloadComposite(): Promise<void> {
    if (!this.editor) return;
    if (this.isVideo) return this.showToast(this.c().downloadVideoNote);
    const blob = await this.editor.exportJpeg(0.95);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `story_${Date.now()}.jpg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    this.closeSheet();
  }

  // ───────────────────────── sticker forms ─────────────────────────

  private static openForm(kind: FormKind, layer?: PillLayer | WidgetLayer): void {
    if (!this.editor) return;
    const c = this.c();
    this.openSheet('form');
    const body = this.q('.sheet-body');
    const ed = this.editor;

    const title = this.el('div', 'form-title', (c.st as Record<string, string>)[kind] || '');
    body.appendChild(title);
    const err = this.el('div', 'form-error error hidden');
    const showErr = (t: string) => {
      err.textContent = t;
      err.classList.toggle('hidden', !t);
    };
    const tappable = ['mention', 'location', 'hashtag', 'link', 'poll', 'question', 'countdown', 'quiz', 'slider'].includes(kind);
    const footer = this.el('div', 'form-actions');
    const apply = (fn: () => void | Promise<void>) =>
      this.button('pill-btn primary', layer ? c.save : c.add, async () => {
        showErr('');
        try {
          await fn();
          this.closeSheet();
        } catch (e: any) {
          showErr(localizeError(e?.message || String(e), I18n.getLanguage()));
        }
      });
    const commitPill = (patch: Partial<PillLayer>, create: () => void) => {
      if (layer && layer.kind === 'pill') {
        ed.select(layer.id);
        ed.beginEdit();
        ed.updateSelected(patch as Partial<Layer>);
      } else create();
    };
    const commitWidget = (widget: WidgetType, patch: Partial<WidgetLayer>) => {
      if (layer && layer.kind === 'widget') {
        ed.select(layer.id);
        ed.beginEdit();
        ed.updateSelected(patch as Partial<Layer>);
      } else ed.addWidget(widget, patch);
    };
    const pill = layer && layer.kind === 'pill' ? layer : null;
    const widget = layer && layer.kind === 'widget' ? layer : null;

    if (kind === 'mention') {
      const i = this.input(c.username, pill ? pill.text : '');
      body.appendChild(i);
      footer.appendChild(
        apply(async () => {
          const u = await StoryUploader.resolveUserId(i.value).catch(() => {
            throw new Error(c.userNotFound);
          });
          commitPill({ text: u.username, userId: u.id }, () => ed.addPill('mention', u.username, u.id, 'light'));
        })
      );
    } else if (kind === 'hashtag') {
      const i = this.input(c.tag, pill ? pill.text : '');
      body.appendChild(i);
      footer.appendChild(
        apply(() => {
          const tag = i.value.trim().replace(/^#/, '').replace(/\s+/g, '');
          if (!tag) throw new Error(c.tag);
          commitPill({ text: tag }, () => ed.addPill('hashtag', tag, undefined, 'light'));
        })
      );
    } else if (kind === 'link') {
      const u = this.input(c.url, pill?.url || '', 'url');
      const lbl = this.input(c.linkLabel, pill && pill.url !== pill.text ? pill.text : '');
      body.append(u, lbl);
      footer.appendChild(
        apply(async () => {
          let url: URL;
          try {
            url = new URL(u.value.trim());
            if (!/^https?:$/.test(url.protocol)) throw new Error();
          } catch {
            throw new Error(c.invalidUrl);
          }
          await StoryUploader.validateLink(url.href);
          const text = lbl.value.trim() || url.href;
          commitPill({ text, url: url.href }, () => ed.addPill('link', text, undefined, 'light', { url: url.href }));
        })
      );
    } else if (kind === 'location') {
      const i = this.input(c.placeSearch, pill ? pill.text : '');
      const results = this.el('div', 'results');
      body.append(i, results);
      let timer = 0;
      const run = async () => {
        const q = i.value.trim();
        results.replaceChildren();
        if (!q) return;
        try {
          const places: PlaceResult[] = await StoryUploader.searchLocations(q);
          if (!places.length) results.appendChild(this.el('div', 'muted', c.noPlaces));
          for (const p of places) {
            const b = this.button('result', '', () => {
              commitPill({ text: p.name, locationId: p.id }, () => ed.addPill('location', p.name, undefined, 'light', { locationId: p.id }));
              this.closeSheet();
            });
            b.append(this.el('span', 'r-main', p.name), this.el('span', 'r-sub', p.address));
            results.appendChild(b);
          }
        } catch (e: any) {
          showErr(localizeError(e?.message || String(e), I18n.getLanguage()));
        }
      };
      i.addEventListener('input', () => {
        clearTimeout(timer);
        timer = window.setTimeout(run, 400);
      });
      if (i.value) run();
    } else if (kind === 'poll') {
      const q = this.input(c.pollQuestion, widget?.question || '');
      const o1 = this.input(c.optionN(1), widget?.options[0] || c.yes);
      const o2 = this.input(c.optionN(2), widget?.options[1] || c.no);
      body.append(q, o1, o2);
      footer.appendChild(
        apply(() =>
          commitWidget('poll', {
            question: q.value.trim(),
            options: [o1.value.trim() || c.yes, o2.value.trim() || c.no],
          })
        )
      );
    } else if (kind === 'question') {
      const q = this.input(c.questionDefault, widget?.question || c.questionDefault);
      body.appendChild(q);
      footer.appendChild(apply(() => commitWidget('question', { question: q.value.trim() || c.questionDefault })));
    } else if (kind === 'countdown') {
      const t = this.input(c.countdownTitle, widget?.question || '');
      const when = this.input(c.countdownEnd, '', 'datetime-local');
      const end = new Date((widget?.endTs || Math.floor(Date.now() / 1000) + 86400) * 1000);
      const pad = (n: number) => String(n).padStart(2, '0');
      when.value = `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}T${pad(end.getHours())}:${pad(end.getMinutes())}`;
      body.append(t, this.el('label', 'sheet-label', c.countdownEnd), when);
      footer.appendChild(
        apply(() => {
          const ts = Math.floor(new Date(when.value).getTime() / 1000);
          if (!Number.isFinite(ts) || ts <= Date.now() / 1000) throw new Error(c.countdownEnd);
          commitWidget('countdown', { question: t.value.trim(), endTs: ts });
        })
      );
    } else if (kind === 'quiz') {
      const q = this.input(c.quizQuestion, widget?.question || '');
      body.appendChild(q);
      const opts = this.el('div', 'quiz-opts');
      let correct = widget?.correct || 0;
      const rows: HTMLInputElement[] = [];
      const addRow = (value: string) => {
        if (rows.length >= 4) return;
        const idx = rows.length;
        const row = this.el('div', 'quiz-row');
        const radio = this.el('input');
        radio.type = 'radio';
        radio.name = 'quiz-correct';
        radio.checked = idx === correct;
        radio.title = c.correct;
        radio.addEventListener('change', () => (correct = idx));
        const field = this.input(c.optionN(idx + 1), value);
        rows.push(field);
        row.append(radio, field);
        opts.appendChild(row);
        addBtn.disabled = rows.length >= 4;
      };
      const addBtn = this.button('pill-btn small', c.addOption, () => addRow(''));
      body.append(this.el('div', 'sheet-label', c.correct), opts, addBtn);
      (widget?.options.length ? widget.options : ['', '']).forEach((v) => addRow(v));
      footer.appendChild(
        apply(() => {
          const options = rows.map((r) => r.value.trim()).filter(Boolean);
          if (!q.value.trim() || options.length < 2) throw new Error(c.quizQuestion);
          commitWidget('quiz', { question: q.value.trim(), options, correct: Math.min(correct, options.length - 1) });
        })
      );
    } else if (kind === 'slider') {
      const q = this.input(c.sliderQuestion, widget?.question || '');
      let emoji = widget?.emoji || SLIDER_EMOJI[0];
      const row = this.el('div', 'emoji-row');
      for (const e of SLIDER_EMOJI) {
        const b = this.button(`emo${e === emoji ? ' on' : ''}`, e, () => {
          emoji = e;
          row.querySelectorAll('.emo').forEach((x) => x.classList.toggle('on', x.textContent === e));
        });
        row.appendChild(b);
      }
      body.append(q, row);
      footer.appendChild(apply(() => commitWidget('slider', { question: q.value.trim(), emoji })));
    }

    if (tappable) body.appendChild(this.el('div', 'note', `${c.tappable}. ${c.interactiveNote}`));
    if (layer) {
      footer.prepend(
        this.button('pill-btn', c.remove, () => {
          ed.select(layer.id);
          ed.deleteSelected();
          this.closeSheet();
        })
      );
    }
    body.append(err, footer);
    requestAnimationFrame(() => body.querySelector<HTMLInputElement>('input.field')?.focus());
  }

  // ───────────────────────── music (experimental) ─────────────────────────

  private static stopSheetAudio(): void {
    if (this.sheetAudio) {
      this.sheetAudio.pause();
      this.sheetAudio.removeAttribute('src');
      this.sheetAudio = null;
    }
  }

  private static buildMusicSheet(body: HTMLElement): void {
    const c = this.c();
    const row = this.el('form', 'search-row');
    const q = this.input(c.musicSearch);
    q.classList.add('search');
    const go = this.button('pill-btn primary small', c.musicSearchBtn, () => {});
    go.type = 'submit';
    row.append(q, go);
    const tabs = this.el('div', 'music-tabs');
    const forYou = this.button('fchip on', c.musicForYou, () => browse());
    const own = this.button('fchip', c.musicOwn, () => this.pickOwnAudio(body));
    tabs.append(forYou, own);
    const status = this.el('div', 'muted');
    const results = this.el('div', 'results');
    const more = this.button('pill-btn small more-btn hidden', c.musicMore, () => browse(true));
    body.append(row, tabs, status, results, more);

    const pick = async (t: MusicTrack) => {
      status.textContent = c.musicLoading;
      try {
        const full = await StoryUploader.resolveTrack(t);
        this.buildTrackConfig(body, full);
      } catch (err: any) {
        status.textContent = '';
        // The preview still works as a fallback
        if (t.audioUrl) this.buildTrackConfig(body, t);
        else this.showToast(localizeError(err?.message || String(err), I18n.getLanguage()));
      }
    };

    const render = async (loader: Promise<MusicTrack[]>, append = false) => {
      status.textContent = c.musicSearching;
      if (!append) results.replaceChildren();
      more.classList.add('hidden');
      try {
        const tracks = await loader;
        status.textContent = tracks.length || append ? '' : c.musicNone;
        for (const t of tracks) results.appendChild(this.trackRow(t, () => pick(t), true));
      } catch (err: any) {
        status.textContent = '';
        const box = this.el('div', 'error');
        box.textContent = `${c.musicRefused} ${localizeError(err?.message || String(err), I18n.getLanguage())}`;
        results.appendChild(box);
      }
    };
    const browse = async (append = false) => {
      forYou.classList.add('on');
      await render(StoryUploader.browseMusic(append), append);
      more.classList.toggle('hidden', !StoryUploader.canBrowseMore());
    };

    row.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = q.value.trim();
      forYou.classList.toggle('on', !text);
      if (text) render(StoryUploader.searchMusic(text));
      else browse();
    });

    if (this.music) this.buildTrackConfig(body, this.music.track);
    else {
      browse();
      requestAnimationFrame(() => q.focus());
    }
  }

  /** Any audio file from the computer, burned into the story like a track. */
  private static pickOwnAudio(body: HTMLElement): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'audio/*,video/mp4';
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      if (!f) return;
      const url = URL.createObjectURL(f);
      const a = new Audio();
      a.preload = 'metadata';
      a.src = url;
      const dur = await new Promise<number>((res) => {
        a.onloadedmetadata = () => res(a.duration || 0);
        a.onerror = () => res(0);
        setTimeout(() => res(a.duration || 0), 8000);
      });
      if (!dur) {
        URL.revokeObjectURL(url);
        return this.showToast(this.c().unsupported);
      }
      const name = f.name.replace(/\.[^.]+$/, '');
      const t: MusicTrack = {
        audioAssetId: '',
        audioClusterId: '',
        title: name,
        artist: this.c().musicOwnLabel,
        audioUrl: url,
        durationMs: Math.round(dur * 1000),
        highlightMs: 0,
        full: true,
        local: true,
        ref: { id: '', clusterId: '', title: name, artist: '', durationMs: Math.round(dur * 1000) },
      };
      this.buildTrackConfig(body, t);
    });
    input.click();
  }

  private static trackRow(t: MusicTrack, onPick: () => void, withPlay = false): HTMLElement {
    const b = this.button('result track', '', onPick);
    const cover = this.el('span', 'cover');
    if (t.coverUrl) {
      const img = this.el('img');
      img.src = t.coverUrl;
      img.alt = '';
      img.referrerPolicy = 'no-referrer';
      cover.appendChild(img);
    } else cover.innerHTML = ICON.music;
    const text = this.el('span', 'r-text');
    text.append(this.el('span', 'r-main', t.title), this.el('span', 'r-sub', t.artist));
    b.append(cover, text);
    if (withPlay && t.audioUrl) {
      const play = this.el('span', 'r-play');
      play.innerHTML = ICON.play;
      play.title = this.c().preview;
      play.addEventListener('click', (e) => {
        e.stopPropagation();
        const playing = this.sheetAudio && this.sheetAudio.dataset.id === t.audioAssetId;
        this.stopSheetAudio();
        this.overlay?.querySelectorAll('.r-play.on').forEach((x) => x.classList.remove('on'));
        if (playing) return;
        const a = new Audio(t.audioUrl);
        a.dataset.id = t.audioAssetId;
        a.play().catch(() => {});
        a.onended = () => play.classList.remove('on');
        this.sheetAudio = a;
        play.classList.add('on');
      });
      b.appendChild(play);
    }
    return b;
  }

  private static buildTrackConfig(body: HTMLElement, t: MusicTrack): void {
    const c = this.c();
    this.stopSheetAudio();
    body.replaceChildren();
    body.appendChild(this.trackRow(t, () => {}));

    const maxLen = this.isVideo ? Math.min(60, this.videoEl?.duration || 15) : 15;
    const lengthMs = Math.round(Math.min(maxLen, 15) * 1000);
    const cur: MusicChoice =
      this.music && this.music.track.audioAssetId === t.audioAssetId
        ? { ...this.music }
        : { track: t, startMs: t.highlightMs, lengthMs, musicVolume: 1, originalVolume: this.isVideo ? 0.3 : 0 };
    if (this.isVideo) cur.lengthMs = Math.round(Math.min(60, this.videoEl?.duration || 15) * 1000);

    const range = (label: string, min: number, max: number, step: number, value: number, fmt: (v: number) => string, on: (v: number) => void) => {
      const wrap = this.el('label', 'range-row');
      const head = this.el('span', 'range-head');
      const val = this.el('span', 'range-val', fmt(value));
      head.append(this.el('span', '', label), val);
      const r = this.el('input');
      r.type = 'range';
      r.min = String(min);
      r.max = String(max);
      r.step = String(step);
      r.value = String(value);
      r.addEventListener('input', () => {
        on(Number(r.value));
        val.textContent = fmt(Number(r.value));
      });
      wrap.append(head, r);
      body.appendChild(wrap);
    };
    const sec = (ms: number) => `${(ms / 1000).toFixed(1)}${I18n.isRtl() ? ' ث' : 's'}`;
    const pct = (v: number) => `${Math.round(v * 100)}%`;
    range(c.musicStart, 0, Math.max(0, t.durationMs - 5000), 500, cur.startMs, sec, (v) => (cur.startMs = v));
    if (t.highlightsMs && t.highlightsMs.length > 1) {
      const hl = this.el('div', 'music-tabs');
      hl.appendChild(this.el('span', 'muted', c.musicHighlights));
      t.highlightsMs.slice(0, 4).forEach((ms, i) => {
        hl.appendChild(
          this.button('fchip', `${i + 1} · ${sec(ms)}`, () => {
            cur.startMs = ms;
            const r = body.querySelector<HTMLInputElement>('.range-row input');
            if (r) {
              r.value = String(ms);
              r.dispatchEvent(new Event('input'));
            }
          })
        );
      });
      body.appendChild(hl);
    }
    if (!this.isVideo) range(c.musicLength, 5000, 15000, 1000, cur.lengthMs, sec, (v) => (cur.lengthMs = v));
    range(c.musicVolume, 0, 1, 0.05, cur.musicVolume, pct, (v) => (cur.musicVolume = v));
    if (this.isVideo) range(c.originalVolume, 0, 1, 0.05, cur.originalVolume, pct, (v) => (cur.originalVolume = v));

    const actions = this.el('div', 'form-actions');
    const listen = this.button('pill-btn', c.preview, () => {
      if (this.sheetAudio) {
        this.stopSheetAudio();
        listen.textContent = c.preview;
        return;
      }
      const a = new Audio(t.audioUrl);
      a.volume = cur.musicVolume;
      a.currentTime = cur.startMs / 1000;
      a.play().catch(() => {});
      this.sheetAudio = a;
      listen.textContent = c.stop;
      setTimeout(() => {
        if (this.sheetAudio === a) {
          this.stopSheetAudio();
          listen.textContent = c.preview;
        }
      }, cur.lengthMs);
    });
    actions.appendChild(listen);
    if (this.music) {
      actions.appendChild(
        this.button('pill-btn', c.removeMusic, () => {
          this.music = null;
          this.syncEditorChrome();
          this.closeSheet();
        })
      );
    }
    actions.appendChild(
      this.button('pill-btn primary', c.addMusic, () => {
        this.music = cur;
        this.syncEditorChrome();
        this.closeSheet();
      })
    );
    body.appendChild(actions);
  }

  // ───────────────────────── preview (app-like) ─────────────────────────

  private static bindPreview(): void {
    this.q('.pv-back').addEventListener('click', () => {
      if (!this.busy) this.showStep('editor');
    });
    this.q('.pv-publish').addEventListener('click', () => this.publish(true));
    this.q('.pv-retry').addEventListener('click', () => this.publish(false));
    this.q('.pv-phone').addEventListener('click', () => this.togglePreviewPause());
  }

  private static goPreview(closeFriends: boolean): void {
    if (!this.editor || this.mode !== 'idle') {
      if (this.mode === 'text') this.exitTextMode(true);
      if (this.mode === 'draw') this.exitDrawMode();
    }
    this.closeSheet();
    this.closeFriends = closeFriends;
    this.editor?.select(null);
    this.showStep('preview');
  }

  private static previewDuration(): number {
    if (this.isVideo) return Math.max(1, Math.min(60, this.videoEl?.duration || 5));
    if (this.music) return this.music.lengthMs / 1000;
    return 5;
  }

  private static startPreview(): void {
    const c = this.c();
    this.setStatus(null);
    this.setPreviewError('');
    this.q('.pv-retry').classList.add('hidden');
    this.q('.pv-note').classList.add('hidden');
    this.setText('.pv-share-title', `${c.shareTo}: ${this.closeFriends ? c.closeFriends : c.yourStory}`);
    this.setText('.pv-publish', c.publish);
    this.setText('.pv-name', this.closeFriends ? c.closeFriends : c.yourStory);
    this.setText('.pv-time', c.now);
    this.q('.pv-cf').classList.toggle('hidden', !this.closeFriends);
    this.q('.pv-av').classList.toggle('cf', this.closeFriends);
    this.previewPaused = false;
    this.q('.pv-paused').classList.add('hidden');

    const dur = this.previewDuration();
    const fill = this.q<HTMLElement>('.pv-fill');
    fill.style.animation = 'none';
    void fill.offsetWidth;
    fill.style.animation = `pvfill ${dur}s linear infinite`;
    fill.style.animationPlayState = 'running';
    fill.onanimationiteration = () => this.restartPreviewMedia();
    this.restartPreviewMedia();

    const canvas = this.q<HTMLCanvasElement>('.pv-canvas');
    const ctx = canvas.getContext('2d')!;
    const draw = () => {
      if (this.step !== 'preview' || !this.editor) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.round(canvas.clientWidth * dpr);
      const h = Math.round(canvas.clientHeight * dpr);
      if (w && h) {
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        ctx.setTransform(w / STORY_W, 0, 0, h / (STORY_W * (16 / 9)), 0, 0);
        this.editor.paintFrame(ctx);
      }
      this.previewRaf = requestAnimationFrame(draw);
    };
    cancelAnimationFrame(this.previewRaf);
    this.previewRaf = requestAnimationFrame(draw);
  }

  private static restartPreviewMedia(): void {
    const v = this.videoEl;
    if (v) {
      v.currentTime = 0;
      // Preview with sound, mixed like the final story
      v.muted = false;
      v.volume = this.music ? this.music.originalVolume : 1;
      if (v.volume === 0) v.muted = true;
      v.play().catch(() => {
        v.muted = true;
        v.play().catch(() => {});
      });
    }
    if (this.previewAudio) this.previewAudio.pause();
    this.previewAudio = null;
    if (this.music) {
      const a = new Audio(this.music.track.audioUrl);
      a.volume = this.music.musicVolume;
      a.currentTime = this.music.startMs / 1000;
      a.play().catch(() => {});
      this.previewAudio = a;
    }
  }

  private static togglePreviewPause(): void {
    if (this.busy) return;
    this.previewPaused = !this.previewPaused;
    const fill = this.q<HTMLElement>('.pv-fill');
    fill.style.animationPlayState = this.previewPaused ? 'paused' : 'running';
    this.q('.pv-paused').classList.toggle('hidden', !this.previewPaused);
    const media: Array<HTMLMediaElement | null> = [this.videoEl, this.previewAudio];
    for (const m of media) {
      if (!m) continue;
      if (this.previewPaused) m.pause();
      else m.play().catch(() => {});
    }
  }

  private static stopPreview(): void {
    cancelAnimationFrame(this.previewRaf);
    if (this.previewAudio) {
      this.previewAudio.pause();
      this.previewAudio = null;
    }
    if (this.videoEl) {
      this.videoEl.muted = true;
    }
  }

  private static async loadAvatar(): Promise<void> {
    if (this.me === undefined) this.me = await StoryUploader.currentUserAvatar();
    for (const sel of ['.av-inner', '.pv-av-inner']) {
      const inner = this.overlay?.querySelector<HTMLElement>(sel);
      if (!inner) continue;
      inner.replaceChildren();
      if (this.me?.picUrl) {
        const img = document.createElement('img');
        img.src = this.me.picUrl;
        img.alt = '';
        img.referrerPolicy = 'no-referrer';
        inner.appendChild(img);
      } else {
        inner.textContent = (this.me?.username || 'I').charAt(0).toUpperCase();
      }
    }
  }

  // ───────────────────────── publishing ─────────────────────────

  /** Video with any edit, or anything with music, has to be re-encoded with overlays burned in. */
  private static needsRecording(): boolean {
    return !!this.music || (this.isVideo && !!this.editor?.hasEdits());
  }

  private static async publish(withStickers: boolean): Promise<void> {
    if (this.busy || !this.editor || !this.file) return;
    const c = this.c();
    const ed = this.editor;
    this.busy = true;
    this.setPreviewError('');
    this.q('.pv-retry').classList.add('hidden');
    (this.q('.pv-publish') as HTMLButtonElement).disabled = true;
    (this.q('.pv-back') as HTMLButtonElement).disabled = true;
    this.setStatus(c.preparing);

    const onProgress = (p: UploadProgress) => {
      if (p.stage === 'uploading') this.setStatus(`${c.uploading} ${p.percent ?? 0}%`, p.percent ?? 0);
      else if (p.stage === 'processing') this.setStatus(c.processing, 100);
      else if (p.stage === 'publishing') this.setStatus(c.publishing, 100);
      else if (p.stage === 'preparing') this.setStatus(c.preparing);
    };
    const opts = {
      closeFriends: this.closeFriends,
      stickerFields: withStickers ? ed.stickerFields() : {},
      extraFields:
        this.music && !this.music.track.local && withStickers
          ? StoryUploader.musicFields(this.music.track, this.music.startMs, this.isVideo ? this.previewDuration() * 1000 : this.music.lengthMs)
          : {},
      onProgress,
    };

    try {
      if (this.needsRecording()) {
        this.stopPreview();
        if (!this.previewPaused) this.togglePreviewPause();
        const note = this.q('.pv-note');
        note.textContent = c.keepVisible;
        note.classList.remove('hidden');
        const rec = await recordStory({
          editor: ed,
          videoUrl: this.isVideo ? this.videoUrl : null,
          durationSec: this.previewDuration(),
          originalVolume: this.isVideo ? (this.music ? this.music.originalVolume : 1) : 0,
          music: this.music ? { url: this.music.track.audioUrl, startMs: this.music.startMs, volume: this.music.musicVolume } : null,
          onProgress: (f) => this.setStatus(`${c.rendering} ${Math.round(f * 100)}%`, Math.round(f * 100)),
        });
        note.classList.add('hidden');
        await StoryUploader.postVideo(rec.blob, opts);
      } else if (this.isVideo) {
        await StoryUploader.postVideo(this.file, opts);
      } else {
        const jpeg = await ed.exportJpeg();
        await StoryUploader.postImageJpeg(jpeg, opts);
      }
      this.setStatus(c.doneMsg, 100);
      this.q('.status').classList.add('ok');
      ed.scene = { layers: [], strokes: [] };
      ed.filter = 'normal';
      this.closeTimer = window.setTimeout(() => this.close(), 2000);
    } catch (err: any) {
      this.busy = false;
      this.setStatus(null);
      this.q('.pv-note').classList.add('hidden');
      const msg = err instanceof RecorderUnsupportedError ? c.noRecorder : localizeError(err?.message || String(err), I18n.getLanguage());
      this.setPreviewError(`${c.failed}: ${msg}`);
      if (err instanceof StoryUploadError && err.withStickers && withStickers) this.q('.pv-retry').classList.remove('hidden');
      (this.q('.pv-publish') as HTMLButtonElement).disabled = false;
      (this.q('.pv-back') as HTMLButtonElement).disabled = false;
    }
  }

  private static setStatus(text: string | null, percent?: number): void {
    const box = this.overlay?.querySelector<HTMLElement>('.status');
    if (!box) return;
    box.classList.remove('ok');
    if (text === null) {
      box.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');
    this.setText('.status-text', text);
    this.q('.progress').classList.toggle('hidden', percent === undefined);
    this.q<HTMLElement>('.progress-fill').style.width = `${percent ?? 0}%`;
  }

  private static setPreviewError(text: string): void {
    const el = this.overlay?.querySelector<HTMLElement>('.pv-error');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('hidden', !text);
  }

  // ───────────────────────── styles ─────────────────────────

  private static css(): string {
    return `
      :host { all: initial; }
      * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Tahoma, system-ui, sans-serif; }
      .hidden { display: none !important; }
      button { font: inherit; color: inherit; }
      button:focus-visible, input:focus-visible, textarea:focus-visible { outline: 2px solid #0095f6; outline-offset: 2px; }

      .fab {
        position: fixed; right: 24px; bottom: 96px; width: 48px; height: 48px; border-radius: 50%;
        padding: 2px; border: none; cursor: pointer;
        background: linear-gradient(135deg, #f58529 0%, #dd2a7b 52%, #8134af 100%);
        box-shadow: 0 8px 24px rgba(0,0,0,.35); pointer-events: auto;
        opacity: 0; transform: scale(.8); visibility: hidden;
        transition: opacity .2s ease, transform .2s ease, visibility .2s;
      }
      .fab.show { opacity: 1; transform: scale(1); visibility: visible; }
      .fab:hover { transform: scale(1.06); }
      .fab-inner { display: flex; align-items: center; justify-content: center; width: 100%; height: 100%; border-radius: 50%; background: rgba(18,18,20,.92); color: #fff; }
      .fab-inner svg { width: 22px; height: 22px; }
      .tip { position: absolute; right: 56px; top: 50%; transform: translateY(-50%); white-space: nowrap; padding: 6px 10px; border-radius: 8px;
        background: rgba(18,18,20,.92); color: #f5f5f7; font-size: 12px; border: 1px solid rgba(255,255,255,.1); opacity: 0; pointer-events: none; transition: opacity .15s; }
      .fab:hover .tip { opacity: 1; }

      .ov { position: fixed; inset: 0; pointer-events: auto; background: rgba(8,8,10,.94); color: #f5f5f7;
        display: flex; align-items: center; justify-content: center; opacity: 0; transition: opacity .18s ease; font-size: 14px; }
      .ov.open { opacity: 1; }
      .screen { display: flex; align-items: center; justify-content: center; gap: 28px; width: 100%; height: 100%; padding: 20px; }
      .screen.picker, .screen.editor { flex-direction: column; gap: 14px; }

      /* round icon buttons over the canvas */
      .rb { width: 42px; height: 42px; border-radius: 50%; border: none; cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
        background: rgba(0,0,0,.38); color: #fff; backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); transition: transform .12s ease, background .12s; flex: none; }
      .rb:hover { background: rgba(0,0,0,.55); }
      .rb:active { transform: scale(.92); }
      .rb:disabled { opacity: .35; cursor: default; }
      .rb svg { width: 22px; height: 22px; }
      .rb.small { width: 36px; height: 36px; }
      .rb.small svg { width: 18px; height: 18px; }
      .rb.on { background: #fff; color: #000; }
      .rb.ghost { background: transparent; }
      .chip { height: 34px; padding: 0 14px; border-radius: 17px; border: 1px solid rgba(255,255,255,.7); background: rgba(0,0,0,.3); color: #fff; cursor: pointer; font-weight: 600; }
      .chip.strong { background: #fff; color: #000; border-color: #fff; font-weight: 700; }
      .pill-btn { height: 40px; padding: 0 18px; border-radius: 12px; border: 1px solid rgba(255,255,255,.16); background: rgba(255,255,255,.08); color: #fff; cursor: pointer; font-weight: 600; }
      .pill-btn:hover { background: rgba(255,255,255,.14); }
      .pill-btn.primary { background: #0095f6; border-color: #0095f6; }
      .pill-btn.primary:hover { background: #1877f2; }
      .pill-btn.small { height: 34px; padding: 0 14px; font-size: 13px; }
      .pill-btn:disabled { opacity: .5; cursor: default; }
      .error { color: #ff6b81; font-size: 13px; line-height: 1.45; }
      .muted { color: #8e8e93; font-size: 13px; padding: 6px 2px; }
      .note { font-size: 12px; line-height: 1.5; color: #c7c7cc; background: rgba(255,255,255,.06); border-radius: 10px; padding: 8px 10px; }

      /* picker */
      .pk-head { width: min(420px, 92vw); display: flex; align-items: center; justify-content: space-between; }
      .pk-title { margin: 0; font-size: 17px; font-weight: 700; }
      .pk-spacer { width: 42px; }
      .drop { width: min(420px, 92vw); aspect-ratio: 9 / 13; max-height: 62vh; border-radius: 18px; border: 1.5px dashed rgba(255,255,255,.25);
        display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; text-align: center; padding: 24px; background: rgba(255,255,255,.03); }
      .drop.over { border-color: #0095f6; background: rgba(0,149,246,.08); }
      .drop-ico svg { width: 46px; height: 46px; opacity: .9; }
      .drop-title { font-size: 18px; font-weight: 700; }
      .drop-or, .drop-hint { color: #8e8e93; font-size: 13px; }
      .recent-wrap { width: min(420px, 92vw); }
      .recent-title { font-size: 12px; color: #8e8e93; margin-bottom: 8px; font-weight: 600; }
      .recent { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 4px; }
      .recent-item { width: 64px; height: 96px; flex: none; border-radius: 10px; overflow: hidden; border: 1px solid rgba(255,255,255,.14); background: #1c1c21; cursor: pointer; display: flex; align-items: center; justify-content: center; padding: 0; }
      .recent-item img { width: 100%; height: 100%; object-fit: cover; }
      .recent-item svg { width: 24px; height: 24px; color: #c7c7cc; }

      /* phone stage */
      .phone { position: relative; height: min(calc(100vh - 110px), 860px); aspect-ratio: 9 / 16; border-radius: 14px; overflow: hidden; background: #000; flex: none;
        box-shadow: 0 30px 80px rgba(0,0,0,.6); }
      .stage, .pv-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
      .chrome.top { position: absolute; inset: 0 0 auto 0; padding: 14px; display: flex; justify-content: space-between; align-items: flex-start; pointer-events: none;
        background: linear-gradient(to bottom, rgba(0,0,0,.35), transparent); height: 90px; }
      .chrome.top > * { pointer-events: auto; }
      .tools { display: flex; gap: 8px; }
      .toast { position: absolute; top: 46%; left: 50%; transform: translate(-50%, -50%); font-size: 24px; font-weight: 700; color: #fff; text-shadow: 0 2px 10px rgba(0,0,0,.5);
        opacity: 0; transition: opacity .2s; pointer-events: none; }
      .toast.show { opacity: 1; }
      .ed-note { position: absolute; inset: auto 14px 14px 14px; font-size: 12px; line-height: 1.45; background: rgba(0,0,0,.7); border-radius: 10px; padding: 10px; }
      .music-chip { position: absolute; top: 66px; inset-inline-start: 14px; display: flex; align-items: center; gap: 6px; max-width: 70%; padding: 6px 6px 6px 10px; border-radius: 16px;
        background: rgba(0,0,0,.55); font-size: 12px; font-weight: 600; }
      .mc-ico svg { width: 14px; height: 14px; display: block; }
      .mc-text { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
      .mc-x { width: 22px; height: 22px; border: none; border-radius: 50%; background: rgba(255,255,255,.15); cursor: pointer; display: flex; align-items: center; justify-content: center; padding: 0; }
      .mc-x svg { width: 12px; height: 12px; }

      /* text mode */
      .textmode, .drawmode { position: absolute; inset: 0; }
      .textmode { background: rgba(0,0,0,.55); }
      .drawmode { pointer-events: none; }
      .drawmode > * { pointer-events: auto; }
      .tm-top, .dm-top { position: absolute; inset: 12px 12px auto 12px; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .dm-brushes { display: flex; gap: 6px; }
      .tm-center { position: absolute; inset: 70px 40px 90px 54px; display: flex; align-items: center; justify-content: center; }
      .tm-input { width: 100%; max-height: 100%; resize: none; border: none; outline: none; background: transparent; color: #fff; border-radius: 12px; overflow: hidden; caret-color: #fff; line-height: 1.22; }
      .vslider { position: absolute; inset-inline-start: -46px; top: 50%; width: 150px; transform: translateY(-50%) rotate(-90deg); accent-color: #fff; }
      [dir="rtl"] .vslider { transform: translateY(-50%) rotate(90deg); }
      .strip { position: absolute; inset: auto 12px 14px 12px; display: flex; gap: 8px; justify-content: center; flex-wrap: wrap; }
      .sw { width: 26px; height: 26px; border-radius: 50%; border: 2px solid #fff; cursor: pointer; padding: 0; flex: none; }
      .sw.sel { transform: scale(1.25); box-shadow: 0 0 0 2px rgba(0,0,0,.4); }

      /* sheets */
      .sheet { position: absolute; inset: auto 0 0 0; max-height: 62%; background: rgba(24,24,28,.96); border-radius: 18px 18px 0 0;
        backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px); display: flex; flex-direction: column; animation: sheetup .18s ease; }
      .sheet.tall { max-height: 80%; }
      @keyframes sheetup { from { transform: translateY(24px); } to { transform: none; } }
      .sheet-grab { width: 38px; height: 4px; border-radius: 2px; background: rgba(255,255,255,.3); margin: 8px auto 4px; flex: none; }
      .sheet-body { overflow-y: auto; padding: 8px 14px 16px; display: flex; flex-direction: column; gap: 10px; }
      .sheet-label { font-size: 12px; color: #8e8e93; font-weight: 600; }
      .field { width: 100%; height: 40px; border-radius: 10px; border: 1px solid rgba(255,255,255,.14); background: rgba(255,255,255,.06); color: #fff; padding: 0 12px; font: inherit; outline: none; }
      .field:focus { border-color: #0095f6; }
      .field.search { border-radius: 20px; }
      .tiles { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; }
      .tile { padding: 9px 14px; border-radius: 10px; border: none; cursor: pointer; background: #fff; font-weight: 800; font-size: 13px; letter-spacing: .2px;
        box-shadow: 0 2px 8px rgba(0,0,0,.25); color: #dd2a7b; }
      .tile-mention, .tile-hashtag, .tile-location { background: #fff; color: #dd2a7b; }
      .tile-poll, .tile-quiz { color: #0095f6; }
      .tile-question { background: linear-gradient(135deg, #8134af, #dd2a7b); color: #fff; }
      .tile-countdown { background: linear-gradient(135deg, #ca2ee1, #5eb1ff); color: #fff; }
      .tile-slider { color: #ff3b5c; }
      .tile-link { color: #0095f6; }
      .tile-time, .tile-photo { color: #262626; }
      .tile-music { background: linear-gradient(135deg, #f58529, #dd2a7b); color: #fff; }
      .emoji-grid { display: grid; grid-template-columns: repeat(8, 1fr); gap: 2px; }
      .emo { font-size: 26px; background: none; border: none; cursor: pointer; border-radius: 8px; padding: 4px 0; font-family: "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif; }
      .emo:hover, .emo.on { background: rgba(255,255,255,.12); }
      .emoji-row { display: flex; gap: 4px; flex-wrap: wrap; }
      .filter-strip { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 2px; }
      .fchip { flex: none; padding: 7px 12px; border-radius: 16px; border: 1px solid rgba(255,255,255,.18); background: transparent; cursor: pointer; font-size: 13px; }
      .fchip.on { background: #fff; color: #000; border-color: #fff; }
      .menu { display: flex; flex-direction: column; }
      .menu-item { display: flex; align-items: center; gap: 12px; padding: 11px 6px; border: none; background: none; cursor: pointer; text-align: start; border-radius: 10px; }
      .menu-item:hover { background: rgba(255,255,255,.06); }
      .menu-item:disabled { opacity: .4; cursor: default; }
      .mi-ico svg { width: 20px; height: 20px; display: block; }
      .form-title { font-size: 16px; font-weight: 800; text-align: center; }
      .form-actions { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }
      .results { display: flex; flex-direction: column; gap: 2px; }
      .result { display: flex; align-items: center; gap: 10px; padding: 8px; border: none; background: none; cursor: pointer; border-radius: 10px; text-align: start; }
      .result:hover { background: rgba(255,255,255,.07); }
      .result.track .r-text { flex: 1; min-width: 0; display: flex; flex-direction: column; }
      .r-play { width: 34px; height: 34px; border-radius: 50%; flex: none; display: inline-flex; align-items: center; justify-content: center; background: rgba(255,255,255,.1); transition: background .12s, transform .12s; }
      .r-play:hover { background: rgba(255,255,255,.2); transform: scale(1.06); }
      .r-play.on { background: linear-gradient(135deg,#f58529,#dd2a7b 55%,#8134af); }
      .r-play svg { width: 14px; height: 14px; }
      .music-tabs { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 8px 0; }
      .more-btn { align-self: center; margin: 6px auto 2px; display: block; }
      .result:not(.track) { flex-direction: column; align-items: flex-start; gap: 2px; }
      .r-text { display: flex; flex-direction: column; min-width: 0; }
      .r-main { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
      .r-sub { font-size: 12px; color: #8e8e93; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
      .cover { width: 44px; height: 44px; border-radius: 8px; overflow: hidden; background: #2c2c30; flex: none; display: flex; align-items: center; justify-content: center; }
      .cover img { width: 100%; height: 100%; object-fit: cover; }
      .cover svg { width: 20px; height: 20px; }
      .search-row { display: flex; gap: 8px; }
      .range-row { display: flex; flex-direction: column; gap: 4px; font-size: 13px; }
      .range-head { display: flex; justify-content: space-between; color: #c7c7cc; }
      .range-row input { accent-color: #0095f6; }
      .quiz-opts { display: flex; flex-direction: column; gap: 6px; }
      .quiz-row { display: flex; align-items: center; gap: 8px; }
      .quiz-row input[type="radio"] { width: 18px; height: 18px; accent-color: #30d158; flex: none; }

      /* bottom audience bar */
      .bottombar { width: min(calc((100vh - 110px) * 9 / 16), calc(860px * 9 / 16)); display: flex; align-items: center; gap: 8px; }
      .aud { flex: 1; height: 44px; border-radius: 22px; border: none; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 8px;
        background: rgba(255,255,255,.12); font-weight: 600; font-size: 13px; }
      .aud:hover { background: rgba(255,255,255,.18); }
      .av { width: 26px; height: 26px; border-radius: 50%; padding: 2px; background: linear-gradient(135deg, #f58529, #dd2a7b 52%, #8134af); }
      .av-inner, .pv-av-inner { width: 100%; height: 100%; border-radius: 50%; overflow: hidden; background: #262626; display: flex; align-items: center; justify-content: center; font-size: 11px; font-weight: 700; }
      .av-inner img, .pv-av-inner img { width: 100%; height: 100%; object-fit: cover; }
      .cf-star { width: 26px; height: 26px; border-radius: 50%; background: #30d158; color: #fff; display: flex; align-items: center; justify-content: center; }
      .cf-star svg { width: 15px; height: 15px; }
      .sendbtn { width: 44px; height: 44px; border-radius: 50%; border: none; cursor: pointer; background: #fff; color: #000; display: flex; align-items: center; justify-content: center; flex: none; }
      .sendbtn svg { width: 20px; height: 20px; }
      [dir="rtl"] .sendbtn svg, [dir="rtl"] .chrome .t-send svg { transform: scaleX(-1); }

      /* preview */
      .pv-phone { cursor: pointer; }
      .pv-top { position: absolute; inset: 0 0 auto 0; padding: 10px 10px 30px; background: linear-gradient(to bottom, rgba(0,0,0,.4), transparent); pointer-events: none; }
      .pv-bar { height: 3px; border-radius: 2px; background: rgba(255,255,255,.35); overflow: hidden; }
      .pv-fill { height: 100%; width: 0; background: #fff; }
      @keyframes pvfill { from { width: 0; } to { width: 100%; } }
      .pv-head { display: flex; align-items: center; gap: 8px; margin-top: 10px; font-size: 13px; font-weight: 600; }
      .pv-av { width: 32px; height: 32px; border-radius: 50%; padding: 2px; background: linear-gradient(135deg, #f58529, #dd2a7b 52%, #8134af); }
      .pv-av.cf { background: #30d158; }
      .pv-time { color: rgba(255,255,255,.75); font-weight: 400; }
      .pv-cf { width: 18px; height: 18px; border-radius: 50%; background: #30d158; display: inline-flex; align-items: center; justify-content: center; }
      .pv-cf svg { width: 11px; height: 11px; }
      .pv-paused { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; }
      .pv-paused svg { width: 64px; height: 64px; opacity: .85; filter: drop-shadow(0 2px 10px rgba(0,0,0,.5)); }
      .pv-side { width: 300px; display: flex; flex-direction: column; gap: 12px; }
      .pv-share-title { font-size: 16px; font-weight: 700; }
      .pv-actions { display: flex; gap: 8px; flex-wrap: wrap; }
      .status { display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
      .status.ok .status-text { color: #30d158; font-weight: 700; }
      .progress { height: 4px; border-radius: 2px; background: rgba(255,255,255,.12); overflow: hidden; }
      .progress-fill { height: 100%; background: #0095f6; width: 0; transition: width .2s; }
      .pv-note { font-size: 12px; color: #c7c7cc; }

      @media (max-width: 760px) {
        .screen.preview { flex-direction: column; gap: 12px; }
        .preview .phone { height: min(calc(100vh - 230px), 720px); }
        .pv-side { width: min(420px, 92vw); }
      }
      @media (prefers-reduced-motion: reduce) {
        .ov, .rb, .sheet { transition: none; animation: none; }
      }
    `;
  }
}

window.addEventListener('keydown', (e) => StoryComposer.handleKey(e), true);
window.addEventListener('keyup', (e) => StoryComposer.handleKey(e), true);
window.addEventListener('keypress', (e) => StoryComposer.handleKey(e), true);
