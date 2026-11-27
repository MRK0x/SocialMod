/**
 * Story scene model + renderer. Everything is laid out in story space
 * (1080 x 1920); the editor scales the context for display, and export draws
 * the same scene at full resolution, so what you see is what gets posted.
 */

export const STORY_W = 1080;
export const STORY_H = 1920;

export type FontKey = 'classic' | 'arabic' | 'strong' | 'typewriter' | 'serif';
export type TextBg = 'none' | 'solid' | 'soft';
export type TextAlign = 'left' | 'center' | 'right';
export type PillVariant = 'mention' | 'link' | 'time' | 'location' | 'hashtag';
export type PillScheme = 'light' | 'dark' | 'brand';
export type BrushStyle = 'pen' | 'arrow' | 'marker' | 'neon' | 'eraser';
export type WidgetType = 'poll' | 'question' | 'countdown' | 'quiz' | 'slider';
export type FilterKey = 'normal' | 'vivid' | 'warm' | 'cool' | 'fade' | 'drama' | 'mono' | 'retro';

/** Generic colour looks applied to the background media (canvas ctx.filter strings). */
export const FILTERS: Array<{ key: FilterKey; css: string; label: { ar: string; en: string } }> = [
  { key: 'normal', css: 'none', label: { ar: 'عادي', en: 'Normal' } },
  { key: 'vivid', css: 'saturate(1.35) contrast(1.08)', label: { ar: 'زاهي', en: 'Vivid' } },
  { key: 'warm', css: 'sepia(0.22) saturate(1.2) hue-rotate(-8deg) brightness(1.03)', label: { ar: 'دافئ', en: 'Warm' } },
  { key: 'cool', css: 'saturate(1.1) hue-rotate(12deg) brightness(1.02) contrast(1.05)', label: { ar: 'بارد', en: 'Cool' } },
  { key: 'fade', css: 'contrast(0.86) brightness(1.08) saturate(0.82)', label: { ar: 'باهت', en: 'Fade' } },
  { key: 'drama', css: 'contrast(1.3) saturate(1.1) brightness(0.92)', label: { ar: 'درامي', en: 'Drama' } },
  { key: 'mono', css: 'grayscale(1) contrast(1.1)', label: { ar: 'أبيض وأسود', en: 'Mono' } },
  { key: 'retro', css: 'sepia(0.45) contrast(1.05) saturate(0.9)', label: { ar: 'كلاسيكي', en: 'Retro' } },
];

export const filterCss = (key: FilterKey): string => FILTERS.find((f) => f.key === key)?.css || 'none';

export const FONTS: Record<FontKey, { family: string; weight: number; label: { ar: string; en: string } }> = {
  classic: {
    family: '-apple-system, "Segoe UI", Roboto, Tahoma, "Noto Sans Arabic", sans-serif',
    weight: 600,
    label: { ar: 'كلاسيك', en: 'Classic' },
  },
  arabic: {
    family: '"Noto Naskh Arabic", "Geeza Pro", "Traditional Arabic", "Arabic Typesetting", Tahoma, serif',
    weight: 700,
    label: { ar: 'نسخ', en: 'Naskh' },
  },
  strong: {
    family: '"Segoe UI Black", "Arial Black", Impact, "Noto Sans Arabic", Tahoma, sans-serif',
    weight: 900,
    label: { ar: 'عريض', en: 'Strong' },
  },
  typewriter: {
    family: '"Courier New", Courier, "Noto Sans Mono", monospace',
    weight: 700,
    label: { ar: 'آلة كاتبة', en: 'Typewriter' },
  },
  serif: {
    family: 'Georgia, "Times New Roman", "Noto Naskh Arabic", serif',
    weight: 700,
    label: { ar: 'مزخرف', en: 'Serif' },
  },
};

export const SWATCHES = [
  '#ffffff',
  '#000000',
  '#ff3b5c',
  '#ff9f0a',
  '#ffd60a',
  '#30d158',
  '#0095f6',
  '#5e5ce6',
  '#bf5af2',
  '#ff6ec7',
  '#8e8e93',
  '#a2845e',
];

interface LayerBase {
  id: string;
  /** Centre in story space */
  x: number;
  y: number;
  scale: number;
  /** Radians */
  rotation: number;
}

export interface TextLayer extends LayerBase {
  kind: 'text';
  text: string;
  font: FontKey;
  size: number;
  color: string;
  align: TextAlign;
  bg: TextBg;
}

export interface EmojiLayer extends LayerBase {
  kind: 'emoji';
  char: string;
  size: number;
}

export interface ImageLayer extends LayerBase {
  kind: 'image';
  bitmap: ImageBitmap;
  w: number;
  h: number;
}

export interface PillLayer extends LayerBase {
  kind: 'pill';
  variant: PillVariant;
  text: string;
  scheme: PillScheme;
  /** Mentions only: resolved Instagram user id */
  userId?: string;
  /** Location only: Instagram/Facebook place id */
  locationId?: string;
  /** Link only: full URL */
  url?: string;
}

/** Interactive stickers (poll, question, countdown, quiz, emoji slider). */
export interface WidgetLayer extends LayerBase {
  kind: 'widget';
  widget: WidgetType;
  /** Poll/question/quiz/slider prompt, countdown title */
  question: string;
  /** Poll: 2 options, quiz: 2-4 options */
  options: string[];
  /** Quiz: index of the right answer */
  correct: number;
  /** Slider emoji */
  emoji: string;
  /** Countdown end, unix seconds */
  endTs: number;
}

export type Layer = TextLayer | EmojiLayer | ImageLayer | PillLayer | WidgetLayer;

export interface Stroke {
  /** Flat [x0, y0, x1, y1, ...] in story space */
  points: number[];
  color: string;
  width: number;
  style: BrushStyle;
}

export interface Scene {
  layers: Layer[];
  strokes: Stroke[];
}

export interface StoryMention {
  user_id: string;
  /** Centre, 0..1 of the story frame */
  x: number;
  y: number;
  /** Fractions of the story frame */
  width: number;
  height: number;
  /** Degrees */
  rotation: number;
}

export const cloneScene = (s: Scene): Scene => ({
  // Layers are flat objects (bitmaps are shared, never mutated); strokes are immutable once finished
  layers: s.layers.map((l) => ({ ...l })),
  strokes: s.strokes.slice(),
});

let idSeq = 0;
export const newId = (): string => `l${Date.now().toString(36)}${(idSeq++).toString(36)}`;

export const hasRtl = (s: string): boolean => /[֐-ࣿיִ-﷿ﹰ-﻿]/.test(s);

const luminance = (hex: string): number => {
  const m = hex.replace('#', '').match(/.{2}/g);
  if (!m) return 1;
  const [r, g, b] = m.map((h) => parseInt(h, 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export const contrastOn = (hex: string): string => (luminance(hex) > 0.6 ? '#000000' : '#ffffff');

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

// ───────────────────────── measuring ─────────────────────────

const PILL_FONT_SIZE = 58;
const PILL_HEIGHT = 112;
const PILL_PAD = 40;
const PILL_ICON = 54;

function textFont(l: TextLayer): string {
  const f = FONTS[l.font];
  return `${f.weight} ${l.size}px ${f.family}`;
}

function textLines(l: TextLayer): string[] {
  const lines = (l.text || ' ').split('\n');
  return lines.length ? lines : [' '];
}

function pillLabel(l: PillLayer): string {
  if (l.variant === 'mention') return `@${l.text.replace(/^@/, '').toUpperCase()}`;
  if (l.variant === 'hashtag') return `#${l.text.replace(/^#/, '').toUpperCase()}`;
  if (l.variant === 'link') {
    try {
      return new URL(/^https?:\/\//i.test(l.text) ? l.text : `https://${l.text}`).hostname.replace(/^www\./, '').toUpperCase();
    } catch {
      return l.text.toUpperCase();
    }
  }
  return l.variant === 'location' ? l.text.toUpperCase() : l.text;
}

export const pillText = pillLabel;

function pillHasIcon(l: PillLayer): boolean {
  return l.variant === 'link' || l.variant === 'location';
}

/** Unscaled, unrotated size of a layer in story space. */
export function measureLayer(ctx: CanvasRenderingContext2D, l: Layer): { w: number; h: number } {
  switch (l.kind) {
    case 'text': {
      ctx.save();
      ctx.font = textFont(l);
      const lines = textLines(l);
      const w = Math.max(...lines.map((line) => ctx.measureText(line).width), l.size * 0.6);
      ctx.restore();
      const lineH = l.size * 1.22;
      const padX = l.bg === 'none' ? l.size * 0.12 : l.size * 0.48;
      const padY = l.bg === 'none' ? l.size * 0.08 : l.size * 0.3;
      return { w: w + padX * 2, h: lines.length * lineH + padY * 2 };
    }
    case 'emoji':
      return { w: l.size * 1.2, h: l.size * 1.2 };
    case 'image':
      return { w: l.w, h: l.h };
    case 'pill': {
      ctx.save();
      ctx.font = `800 ${l.variant === 'time' ? PILL_FONT_SIZE * 1.5 : PILL_FONT_SIZE}px ${FONTS.classic.family}`;
      const tw = ctx.measureText(pillLabel(l)).width;
      ctx.restore();
      const h = l.variant === 'time' ? PILL_HEIGHT * 1.45 : PILL_HEIGHT;
      return { w: tw + PILL_PAD * 2 + (pillHasIcon(l) ? PILL_ICON + 14 : 0), h };
    }
    case 'widget':
      return widgetSize(ctx, l);
  }
}

// ───────────────────────── interactive widgets ─────────────────────────

const WIDGET_W = 760;
const UI_FONT = FONTS.classic.family;

/** Wraps text into lines that fit maxW (keeps Arabic word order: the canvas shapes each line). */
function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxW: number, maxLines = 3): string[] {
  const words = (text || '').split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(next).width <= maxW || !cur) cur = next;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, maxLines);
}

function widgetSize(ctx: CanvasRenderingContext2D, l: WidgetLayer): { w: number; h: number } {
  ctx.save();
  ctx.font = `800 54px ${UI_FONT}`;
  const qLines = wrapLines(ctx, l.question, WIDGET_W - 96).length;
  ctx.restore();
  switch (l.widget) {
    case 'poll':
      return { w: 640, h: 170 + (qLines ? qLines * 66 + 30 : 0) };
    case 'question':
      return { w: WIDGET_W, h: 250 + Math.max(1, qLines) * 66 };
    case 'countdown':
      return { w: WIDGET_W, h: 420 + Math.max(1, qLines) * 66 };
    case 'quiz':
      return { w: WIDGET_W, h: 120 + Math.max(1, qLines) * 66 + l.options.length * 118 };
    case 'slider':
      return { w: WIDGET_W, h: 230 + Math.max(1, qLines) * 66 };
  }
}

function cardShadow(ctx: CanvasRenderingContext2D): void {
  ctx.shadowColor = 'rgba(0, 0, 0, 0.28)';
  ctx.shadowBlur = 28;
  ctx.shadowOffsetY = 8;
}

function centeredText(ctx: CanvasRenderingContext2D, lines: string[], y: number, lineH: number, color: string | CanvasGradient): void {
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  lines.forEach((line, i) => {
    ctx.direction = hasRtl(line) ? 'rtl' : 'ltr';
    ctx.fillText(line, 0, y + i * lineH);
  });
}

function brandGradient(ctx: CanvasRenderingContext2D, x0: number, x1: number): CanvasGradient {
  const g = ctx.createLinearGradient(x0, 0, x1, 0);
  g.addColorStop(0, '#f58529');
  g.addColorStop(0.5, '#dd2a7b');
  g.addColorStop(1, '#8134af');
  return g;
}

function drawWidget(ctx: CanvasRenderingContext2D, l: WidgetLayer, w: number, h: number): void {
  const left = -w / 2;
  const top = -h / 2;
  ctx.font = `800 54px ${UI_FONT}`;
  const q = wrapLines(ctx, l.question, w - 96);

  if (l.widget === 'poll') {
    let y = top;
    if (q.length) {
      ctx.save();
      ctx.font = `800 54px ${UI_FONT}`;
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 10;
      centeredText(ctx, q, y + 33, 66, '#ffffff');
      ctx.restore();
      y += q.length * 66 + 30;
    }
    ctx.save();
    cardShadow(ctx);
    ctx.fillStyle = '#ffffff';
    roundRect(ctx, left, y, w, 170, 34);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#dbdbdb';
    ctx.fillRect(-1.5, y + 26, 3, 118);
    ctx.font = `800 62px ${UI_FONT}`;
    const opts = [l.options[0] || 'YES', l.options[1] || 'NO'];
    const colors = [
      (() => {
        const g = ctx.createLinearGradient(left, 0, 0, 0);
        g.addColorStop(0, '#30d158');
        g.addColorStop(1, '#0095f6');
        return g;
      })(),
      (() => {
        const g = ctx.createLinearGradient(0, 0, w / 2, 0);
        g.addColorStop(0, '#ff3b5c');
        g.addColorStop(1, '#ff9f0a');
        return g;
      })(),
    ];
    opts.forEach((o, i) => {
      ctx.save();
      ctx.translate(i === 0 ? -w / 4 : w / 4, 0);
      ctx.font = `800 ${o.length > 9 ? 44 : 62}px ${UI_FONT}`;
      centeredText(ctx, [o.toUpperCase()], y + 87, 0, colors[i]);
      ctx.restore();
    });
    return;
  }

  if (l.widget === 'question') {
    const bandH = 170 + Math.max(1, q.length) * 66 - 40;
    ctx.save();
    cardShadow(ctx);
    ctx.fillStyle = '#ffffff';
    roundRect(ctx, left, top, w, h, 42);
    ctx.fill();
    ctx.restore();
    ctx.save();
    roundRect(ctx, left, top, w, bandH, 42);
    ctx.clip();
    const g = ctx.createLinearGradient(left, top, -left, top + bandH);
    g.addColorStop(0, '#8134af');
    g.addColorStop(1, '#dd2a7b');
    ctx.fillStyle = g;
    ctx.fillRect(left, top, w, bandH + 42);
    ctx.restore();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, top + 64, 42, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#c7c7cc';
    ctx.beginPath();
    ctx.arc(0, top + 56, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(0, top + 88, 25, 14, 0, Math.PI, 0);
    ctx.fill();
    ctx.font = `800 54px ${UI_FONT}`;
    centeredText(ctx, q.length ? q : ['Ask me a question'], top + 150, 66, '#ffffff');
    ctx.fillStyle = '#efefef';
    roundRect(ctx, left + 40, top + bandH + 22, w - 80, h - bandH - 46, 26);
    ctx.fill();
    ctx.font = `600 44px ${UI_FONT}`;
    const ph = hasRtl(l.question) ? 'اكتب شيئاً...' : 'Type something...';
    centeredText(ctx, [ph], top + bandH + 22 + (h - bandH - 46) / 2, 0, '#8e8e93');
    return;
  }

  if (l.widget === 'countdown') {
    ctx.save();
    cardShadow(ctx);
    const g = ctx.createLinearGradient(left, top, -left, -top);
    g.addColorStop(0, '#ca2ee1');
    g.addColorStop(1, '#5eb1ff');
    ctx.fillStyle = g;
    roundRect(ctx, left, top, w, h, 42);
    ctx.fill();
    ctx.restore();
    ctx.font = `800 54px ${UI_FONT}`;
    centeredText(ctx, q.length ? q : ['COUNTDOWN'], top + 72, 66, '#ffffff');
    const remain = Math.max(0, l.endTs - Math.floor(Date.now() / 1000));
    const parts = [Math.floor(remain / 86400), Math.floor((remain % 86400) / 3600), Math.floor((remain % 3600) / 60)];
    const labels = hasRtl(l.question) ? ['يوم', 'ساعة', 'دقيقة'] : ['DAYS', 'HOURS', 'MINUTES'];
    const rowY = top + 72 + Math.max(1, q.length) * 66 + 20;
    const rtl = hasRtl(l.question);
    parts.forEach((n, i) => {
      // Days come first in reading order (right-most in Arabic)
      const cx = (rtl ? 1 - i : i - 1) * 230;
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      roundRect(ctx, cx - 95, rowY, 190, 150, 24);
      ctx.fill();
      ctx.font = `800 96px ${UI_FONT}`;
      ctx.save();
      ctx.translate(cx, 0);
      centeredText(ctx, [String(n).padStart(2, '0')], rowY + 80, 0, '#7e0091');
      ctx.font = `700 30px ${UI_FONT}`;
      centeredText(ctx, [labels[i]], rowY + 182, 0, '#ffffff');
      ctx.restore();
    });
    ctx.font = `600 34px ${UI_FONT}`;
    const when = new Date(l.endTs * 1000).toLocaleString(hasRtl(l.question) ? 'ar' : undefined, { dateStyle: 'medium', timeStyle: 'short' });
    centeredText(ctx, [when], top + h - 44, 0, 'rgba(255,255,255,0.9)');
    return;
  }

  if (l.widget === 'quiz') {
    ctx.save();
    cardShadow(ctx);
    ctx.fillStyle = '#262626';
    roundRect(ctx, left, top, w, h, 42);
    ctx.fill();
    ctx.restore();
    ctx.font = `800 54px ${UI_FONT}`;
    centeredText(ctx, q.length ? q : ['QUIZ'], top + 78, 66, '#ffffff');
    let y = top + 78 + Math.max(1, q.length) * 66;
    l.options.forEach((o, i) => {
      ctx.fillStyle = '#ffffff';
      roundRect(ctx, left + 40, y, w - 80, 96, 48);
      ctx.fill();
      const rtl = hasRtl(o);
      const bx = rtl ? w / 2 - 40 - 56 : left + 40 + 56;
      ctx.fillStyle = '#efefef';
      ctx.beginPath();
      ctx.arc(bx, y + 48, 32, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = `800 36px ${UI_FONT}`;
      ctx.fillStyle = '#262626';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.direction = 'ltr';
      ctx.fillText(String.fromCharCode(65 + i), bx, y + 50);
      ctx.font = `700 42px ${UI_FONT}`;
      ctx.direction = rtl ? 'rtl' : 'ltr';
      ctx.textAlign = rtl ? 'right' : 'left';
      ctx.fillText(o, rtl ? bx - 56 : bx + 56, y + 50, w - 260);
      y += 118;
    });
    return;
  }

  // slider
  ctx.save();
  cardShadow(ctx);
  ctx.fillStyle = '#ffffff';
  roundRect(ctx, left, top, w, h, 42);
  ctx.fill();
  ctx.restore();
  ctx.font = `800 54px ${UI_FONT}`;
  centeredText(ctx, q.length ? q : ['...'], top + 80, 66, '#262626');
  const ty = top + h - 92;
  ctx.fillStyle = brandGradient(ctx, left + 60, -left - 60);
  roundRect(ctx, left + 60, ty - 12, w - 120, 24, 12);
  ctx.fill();
  ctx.font = `110px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.direction = 'ltr';
  ctx.fillText(l.emoji || '😍', left + 60 + (w - 120) * 0.18, ty + 6);
}

// ───────────────────────── drawing ─────────────────────────

function drawPinIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, color: string): void {
  const r = size * 0.32;
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(cx, cy - size * 0.12, r, Math.PI, 0);
  ctx.lineTo(cx, cy + size * 0.45);
  ctx.closePath();
  ctx.fill();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  ctx.arc(cx, cy - size * 0.12, r * 0.42, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawLinkIcon(ctx: CanvasRenderingContext2D, cx: number, cy: number, size: number, color: string): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-Math.PI / 4);
  ctx.strokeStyle = color;
  ctx.lineWidth = size * 0.13;
  const w = size * 0.5;
  const h = size * 0.3;
  roundRect(ctx, -w + size * 0.08, -h / 2, w, h, h / 2);
  ctx.stroke();
  roundRect(ctx, -size * 0.08, -h / 2, w, h, h / 2);
  ctx.stroke();
  ctx.restore();
}

function drawTextLayer(ctx: CanvasRenderingContext2D, l: TextLayer, w: number, h: number): void {
  const lines = textLines(l);
  const lineH = l.size * 1.22;
  if (l.bg !== 'none') {
    ctx.fillStyle = l.bg === 'solid' ? l.color : 'rgba(0, 0, 0, 0.5)';
    roundRect(ctx, -w / 2, -h / 2, w, h, l.size * 0.36);
    ctx.fill();
  }
  ctx.font = textFont(l);
  ctx.textBaseline = 'middle';
  ctx.direction = hasRtl(l.text) ? 'rtl' : 'ltr';
  ctx.textAlign = l.align;
  ctx.fillStyle = l.bg === 'solid' ? contrastOn(l.color) : l.color;
  if (l.bg === 'none') {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.35)';
    ctx.shadowBlur = l.size * 0.12;
  }
  const padX = l.bg === 'none' ? l.size * 0.12 : l.size * 0.48;
  const ax = l.align === 'left' ? -w / 2 + padX : l.align === 'right' ? w / 2 - padX : 0;
  const top = -((lines.length - 1) * lineH) / 2;
  lines.forEach((line, i) => ctx.fillText(line, ax, top + i * lineH));
  ctx.shadowBlur = 0;
}

function drawPill(ctx: CanvasRenderingContext2D, l: PillLayer, w: number, h: number): void {
  const label = pillLabel(l);
  const big = l.variant === 'time';
  const bg = l.scheme === 'dark' ? 'rgba(20, 20, 24, 0.92)' : l.scheme === 'brand' ? '' : '#ffffff';

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.25)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 4;
  if (l.scheme === 'brand') {
    const g = ctx.createLinearGradient(-w / 2, 0, w / 2, 0);
    g.addColorStop(0, '#f58529');
    g.addColorStop(0.52, '#dd2a7b');
    g.addColorStop(1, '#8134af');
    ctx.fillStyle = g;
  } else {
    ctx.fillStyle = bg;
  }
  roundRect(ctx, -w / 2, -h / 2, w, h, big ? 34 : 26);
  ctx.fill();
  ctx.restore();

  // Instagram's mention sticker uses gradient text on the light pill
  let fg: string | CanvasGradient = l.scheme === 'light' ? '#262626' : '#ffffff';
  if (l.scheme === 'light' && (l.variant === 'mention' || l.variant === 'location' || l.variant === 'hashtag')) {
    const g = ctx.createLinearGradient(-w / 2, 0, w / 2, 0);
    g.addColorStop(0, '#f58529');
    g.addColorStop(0.5, '#dd2a7b');
    g.addColorStop(1, '#8134af');
    fg = g;
  } else if (l.scheme === 'light' && l.variant === 'link') {
    fg = '#0095f6';
  }

  const iconSpace = pillHasIcon(l) ? PILL_ICON + 14 : 0;
  let textX = iconSpace / 2;
  if (pillHasIcon(l)) {
    const iconColor = typeof fg === 'string' ? fg : '#dd2a7b';
    const ix = -w / 2 + PILL_PAD + PILL_ICON / 2;
    if (l.variant === 'location') drawPinIcon(ctx, ix, 0, PILL_ICON, iconColor);
    else drawLinkIcon(ctx, ix, 0, PILL_ICON, iconColor);
  } else {
    textX = 0;
  }
  ctx.font = `800 ${big ? PILL_FONT_SIZE * 1.5 : PILL_FONT_SIZE}px ${FONTS.classic.family}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.direction = hasRtl(label) ? 'rtl' : 'ltr';
  ctx.fillStyle = fg;
  ctx.fillText(label, textX, 2);
}

export function drawLayer(ctx: CanvasRenderingContext2D, l: Layer): void {
  const { w, h } = measureLayer(ctx, l);
  ctx.save();
  ctx.translate(l.x, l.y);
  ctx.rotate(l.rotation);
  ctx.scale(l.scale, l.scale);
  switch (l.kind) {
    case 'text':
      drawTextLayer(ctx, l, w, h);
      break;
    case 'emoji':
      ctx.font = `${l.size}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(l.char, 0, l.size * 0.06);
      break;
    case 'image':
      ctx.drawImage(l.bitmap, -w / 2, -h / 2, w, h);
      break;
    case 'pill':
      drawPill(ctx, l, w, h);
      break;
    case 'widget':
      drawWidget(ctx, l, w, h);
      break;
  }
  ctx.restore();
}

/** Paints one stroke (or one new segment of it) onto the drawing canvas. */
export function paintStroke(ctx: CanvasRenderingContext2D, s: Stroke, fromIndex = 0): void {
  const pts = s.points;
  if (pts.length < 2) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalCompositeOperation = s.style === 'eraser' ? 'destination-out' : 'source-over';

  const trace = () => {
    ctx.beginPath();
    const start = Math.max(0, fromIndex - 2);
    ctx.moveTo(pts[start], pts[start + 1]);
    if (pts.length === 2) ctx.lineTo(pts[0] + 0.1, pts[1]);
    for (let i = start + 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
  };

  if (s.style === 'neon') {
    ctx.strokeStyle = s.color;
    ctx.shadowColor = s.color;
    ctx.shadowBlur = s.width * 1.6;
    ctx.lineWidth = s.width;
    trace();
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.lineWidth = s.width * 0.38;
    trace();
    ctx.stroke();
  } else if (s.style === 'marker') {
    ctx.globalAlpha = 0.55;
    ctx.lineCap = 'square';
    ctx.strokeStyle = s.color;
    ctx.lineWidth = s.width * 1.8;
    trace();
    ctx.stroke();
  } else {
    ctx.strokeStyle = s.style === 'eraser' ? '#000' : s.color;
    ctx.lineWidth = s.style === 'eraser' ? s.width * 2.2 : s.width;
    trace();
    ctx.stroke();
  }
  ctx.restore();
}

/** Arrow strokes get their head once finished (the head depends on the last segment). */
export function paintArrowHead(ctx: CanvasRenderingContext2D, s: Stroke): void {
  const p = s.points;
  if (s.style !== 'arrow' || p.length < 4) return;
  const n = p.length;
  const ex = p[n - 2];
  const ey = p[n - 1];
  // Direction from a point a little way back, so jitter at the end does not skew it
  let i = n - 4;
  while (i > 0 && Math.hypot(ex - p[i], ey - p[i + 1]) < s.width * 3) i -= 2;
  const ang = Math.atan2(ey - p[i + 1], ex - p[i]);
  const len = Math.max(36, s.width * 3.4);
  ctx.save();
  ctx.strokeStyle = s.color;
  ctx.lineWidth = s.width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(ex - len * Math.cos(ang - 0.5), ey - len * Math.sin(ang - 0.5));
  ctx.lineTo(ex, ey);
  ctx.lineTo(ex - len * Math.cos(ang + 0.5), ey - len * Math.sin(ang + 0.5));
  ctx.stroke();
  ctx.restore();
}

// ───────────────────────── geometry ─────────────────────────

/** Story-space point → layer-local (unscaled, unrotated) coordinates. */
export function toLocal(l: Layer, x: number, y: number): { x: number; y: number } {
  const dx = x - l.x;
  const dy = y - l.y;
  const cos = Math.cos(-l.rotation);
  const sin = Math.sin(-l.rotation);
  return { x: (dx * cos - dy * sin) / l.scale, y: (dx * sin + dy * cos) / l.scale };
}

/** Layer-local point → story space. */
export function toStory(l: Layer, lx: number, ly: number): { x: number; y: number } {
  const cos = Math.cos(l.rotation);
  const sin = Math.sin(l.rotation);
  const sx = lx * l.scale;
  const sy = ly * l.scale;
  return { x: l.x + sx * cos - sy * sin, y: l.y + sx * sin + sy * cos };
}

export function hitLayer(ctx: CanvasRenderingContext2D, l: Layer, x: number, y: number, slop = 12): boolean {
  const { w, h } = measureLayer(ctx, l);
  const p = toLocal(l, x, y);
  const pad = slop / l.scale;
  return Math.abs(p.x) <= w / 2 + pad && Math.abs(p.y) <= h / 2 + pad;
}

/** Instagram expects reel_mentions with a centre point and size as fractions of the frame. */
export function mentionsFor(ctx: CanvasRenderingContext2D, scene: Scene): StoryMention[] {
  const out: StoryMention[] = [];
  for (const l of scene.layers) {
    if (l.kind !== 'pill' || l.variant !== 'mention' || !l.userId) continue;
    const { w, h } = measureLayer(ctx, l);
    let deg = ((l.rotation * 180) / Math.PI) % 360;
    if (deg < 0) deg += 360;
    out.push({
      user_id: l.userId,
      x: +(l.x / STORY_W).toFixed(4),
      y: +(l.y / STORY_H).toFixed(4),
      width: +((w * l.scale) / STORY_W).toFixed(4),
      height: +((h * l.scale) / STORY_H).toFixed(4),
      rotation: +deg.toFixed(2),
    });
  }
  return out;
}

// ───────────────────────── interactive metadata ─────────────────────────

export interface StickerGeometry {
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  rotation: number;
}

function geometry(ctx: CanvasRenderingContext2D, l: Layer, z: number): StickerGeometry {
  const { w, h } = measureLayer(ctx, l);
  let deg = ((l.rotation * 180) / Math.PI) % 360;
  if (deg < 0) deg += 360;
  return {
    x: +(l.x / STORY_W).toFixed(7),
    y: +(l.y / STORY_H).toFixed(7),
    z,
    width: +((w * l.scale) / STORY_W).toFixed(7),
    height: +((h * l.scale) / STORY_H).toFixed(7),
    rotation: +deg.toFixed(2),
  };
}

/** What a scene's interactive stickers need, so the UI can say which ones are clickable. */
export function interactiveKinds(scene: Scene): string[] {
  const out = new Set<string>();
  for (const l of scene.layers) {
    if (l.kind === 'widget') out.add(l.widget);
    else if (l.kind === 'pill' && l.variant === 'mention' && l.userId) out.add('mention');
    else if (l.kind === 'pill' && l.variant === 'hashtag') out.add('hashtag');
    else if (l.kind === 'pill' && l.variant === 'location' && l.locationId) out.add('location');
    else if (l.kind === 'pill' && l.variant === 'link' && l.url) out.add('link');
  }
  return [...out];
}

/**
 * configure_to_story fields for interactive stickers, following the private-API
 * conventions of open-source clients (instagram-private-api StickerBuilder for
 * keyed arrays; instagrapi tap_models for the link sticker). Stickers are also
 * burned into the media, as the app does; this metadata makes them tappable.
 */
export function stickerFields(ctx: CanvasRenderingContext2D, scene: Scene): Record<string, string> {
  const groups: Record<string, any[]> = {};
  const ids: string[] = [];
  const tapModels: any[] = [];
  const addId = (id: string) => {
    if (!ids.includes(id)) ids.push(id);
  };
  const push = (key: string, item: any) => (groups[key] = groups[key] || []).push(item);

  scene.layers.forEach((l, z) => {
    const g = geometry(ctx, l, z);
    if (l.kind === 'pill') {
      if (l.variant === 'mention' && l.userId) {
        push('reel_mentions', { ...g, is_sticker: true, type: 'mention', user_id: l.userId, display_type: 'mention_username' });
        addId('mention_sticker_vibrant');
      } else if (l.variant === 'hashtag' && l.text.trim()) {
        push('story_hashtags', { ...g, is_sticker: true, tag_name: l.text.replace(/^#/, '').trim() });
        addId('hashtag_sticker_vibrant');
      } else if (l.variant === 'location' && l.locationId) {
        push('story_locations', { ...g, is_sticker: true, location_id: l.locationId });
        addId('location_sticker_vibrant');
      } else if (l.variant === 'link' && l.url) {
        tapModels.push({
          ...g,
          type: 'story_link',
          is_sticker: true,
          selected_index: 0,
          tap_state: 0,
          link_type: 'web',
          url: l.url,
          tap_state_str_id: 'link_sticker_default',
        });
        addId('link_sticker_default');
      }
      return;
    }
    if (l.kind !== 'widget') return;
    const base = { ...g, is_sticker: true };
    switch (l.widget) {
      case 'poll':
        push('story_polls', {
          ...base,
          question: l.question,
          tallies: [l.options[0] || 'YES', l.options[1] || 'NO'].map((text) => ({ text, font_size: 28.0 })),
          finished: false,
          viewer_vote: 0,
          viewer_can_vote: true,
          is_shared_result: false,
        });
        addId('polling_sticker_vibrant');
        break;
      case 'question':
        push('story_questions', {
          ...base,
          question: l.question || 'Ask me a question',
          background_color: '#ffffff',
          text_color: '#000000',
          profile_pic_url: '',
          question_type: 'text',
          viewer_can_interact: false,
        });
        addId('question_sticker_ama');
        break;
      case 'countdown':
        push('story_countdowns', {
          ...base,
          text: l.question || 'Countdown',
          end_ts: l.endTs,
          text_color: '#ffffff',
          start_background_color: '#ca2ee1',
          end_background_color: '#5eb1ff',
          digit_color: '#7e0091',
          digit_card_color: '#ffffffcc',
          following_enabled: true,
        });
        addId('countdown_sticker_time');
        break;
      case 'quiz':
        push('story_quizs', {
          ...base,
          question: l.question,
          options: l.options.map((text) => ({ text, count: 0 })),
          correct_answer: l.correct,
          text_color: '#ffffff',
          start_background_color: '#262626',
          end_background_color: '#262626',
          viewer_can_answer: false,
          viewer_answer: -1,
        });
        addId('quiz_story_sticker_default');
        break;
      case 'slider':
        push('story_sliders', {
          ...base,
          question: l.question,
          emoji: l.emoji,
          background_color: '#ffffff',
          text_color: '#000000',
          viewer_can_vote: false,
          slider_vote_count: 0,
          viewer_vote: -1.0,
          slider_vote_average: 0.0,
        });
        addId(`emoji_slider_${l.emoji}`);
        break;
    }
  });

  const fields: Record<string, string> = {};
  for (const [k, v] of Object.entries(groups)) fields[k] = JSON.stringify(v);
  if (tapModels.length) fields.tap_models = JSON.stringify(tapModels);
  if (groups.story_polls) fields.internal_features = 'polling_sticker';
  if (ids.length) {
    fields.story_sticker_ids = ids.join(',');
    fields.mas_opt_in = 'NOT_PROMPTED';
  }
  return fields;
}
