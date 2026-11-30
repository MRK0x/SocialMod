import { normalizeHex } from './theme-tokens';

export interface IgThemeColors {
  background: string;
  surface: string;
  elevated: string;
  highlight: string;
  separator: string;
  textPrimary: string;
  textSecondary: string;
  link: string;
  accent: string;
  accentText: string;
}

export interface IgTheme {
  /** Preset id ('default', 'amoled', 'paper', ...) or user id ('user:<id>') */
  id: string;
  name: { ar: string; en: string };
  base: 'dark' | 'light';
  colors: IgThemeColors;
  /** Optional accessible override for notification/error badges (e.g. colorblind preset) */
  badgeColor?: string;
  radius?: 'default' | 'soft' | 'round';
  font?: 'instagram' | 'system' | 'plex-arabic';
  /** 0.9 - 1.2 */
  fontScale?: number;
  density?: 'default' | 'compact';
  contrast?: 'normal' | 'high';
}

export const USER_THEMES_STORAGE_KEY = 'socialmodThemes';
export const LIVE_THEME_DRAFT_KEY = 'socialmodThemeDraft';
export const MAX_USER_THEMES = 40;
export const MAX_THEME_IMPORT_BYTES = 65_536;

/**
 * 18 built-in Instagram themes covering classic SocialMod presets, modern dark & light
 * studio palettes, WCAG high-contrast modes, low-blue eye comfort, and Okabe-Ito color-blind safe.
 */
export const BUILT_IN_IG_THEMES: readonly IgTheme[] = [
  {
    id: 'default',
    name: { ar: 'الافتراضي', en: 'Default (Instagram)' },
    base: 'dark',
    colors: {
      background: '#0c1014',
      surface: '#161b22',
      elevated: '#21262d',
      highlight: '#293038',
      separator: '#30363d',
      textPrimary: '#f8f9f9',
      textSecondary: '#a2aab4',
      link: '#708dff',
      accent: '#4a5df9',
      accentText: '#ffffff',
    },
  },
  {
    id: 'amoled',
    name: { ar: 'أسود AMOLED', en: 'AMOLED Black' },
    base: 'dark',
    colors: {
      background: '#000000',
      surface: '#0a0a0d',
      elevated: '#121217',
      highlight: '#1a1a22',
      separator: '#24242e',
      textPrimary: '#f5f6f8',
      textSecondary: '#a3a8b3',
      link: '#6ea8fe',
      accent: '#3b82f6',
      accentText: '#ffffff',
    },
  },
  {
    id: 'cyberpunk',
    name: { ar: 'منتصف الليل', en: 'Midnight' },
    base: 'dark',
    colors: {
      background: '#0b0d14',
      surface: '#10141f',
      elevated: '#161c2b',
      highlight: '#1e263a',
      separator: '#28334d',
      textPrimary: '#f1f5fb',
      textSecondary: '#9fb0c9',
      link: '#38bdf8',
      accent: '#0284c7',
      accentText: '#ffffff',
    },
  },
  {
    id: 'tokyo_night',
    name: { ar: 'طوكيو نايت', en: 'Tokyo Night' },
    base: 'dark',
    colors: {
      background: '#16161e',
      surface: '#1a1b26',
      elevated: '#24283b',
      highlight: '#2d334d',
      separator: '#3b4261',
      textPrimary: '#c0caf5',
      textSecondary: '#9aa5ce',
      link: '#7dcfff',
      accent: '#3d59a1',
      accentText: '#ffffff',
    },
  },
  {
    id: 'sunset',
    name: { ar: 'غروب دافئ', en: 'Warm Dusk' },
    base: 'dark',
    colors: {
      background: '#140f12',
      surface: '#1c1419',
      elevated: '#261b22',
      highlight: '#32232c',
      separator: '#432f3b',
      textPrimary: '#f9f1f4',
      textSecondary: '#c4aeb7',
      link: '#fb923c',
      accent: '#ea580c',
      accentText: '#ffffff',
    },
  },
  {
    id: 'sakura',
    name: { ar: 'وردي كوارتز', en: 'Rose Quartz' },
    base: 'dark',
    colors: {
      background: '#141013',
      surface: '#1d161b',
      elevated: '#271e25',
      highlight: '#332730',
      separator: '#453541',
      textPrimary: '#faf2f7',
      textSecondary: '#c7b2bf',
      link: '#f472b6',
      accent: '#db2777',
      accentText: '#ffffff',
    },
  },
  {
    id: 'nord',
    name: { ar: 'نورد بارد', en: 'Nord Frost' },
    base: 'dark',
    colors: {
      background: '#1d222b',
      surface: '#242933',
      elevated: '#2e3440',
      highlight: '#3b4252',
      separator: '#434c5e',
      textPrimary: '#eceff4',
      textSecondary: '#aeb8c9',
      link: '#88c0d0',
      accent: '#5e81ac',
      accentText: '#ffffff',
    },
  },
  {
    id: 'forest',
    name: { ar: 'غابة داكنة', en: 'Forest Dark' },
    base: 'dark',
    colors: {
      background: '#0d1411',
      surface: '#131d18',
      elevated: '#1b2821',
      highlight: '#24352c',
      separator: '#2f4539',
      textPrimary: '#edf5f0',
      textSecondary: '#9eb8a9',
      link: '#6ee7b7',
      accent: '#059669',
      accentText: '#ffffff',
    },
  },
  {
    id: 'ocean',
    name: { ar: 'محيط عميق', en: 'Ocean Dark' },
    base: 'dark',
    colors: {
      background: '#0a141c',
      surface: '#0f1e29',
      elevated: '#162938',
      highlight: '#1e364a',
      separator: '#28465e',
      textPrimary: '#eef6fc',
      textSecondary: '#9cb8cf',
      link: '#67e8f9',
      accent: '#0284c7',
      accentText: '#ffffff',
    },
  },
  {
    id: 'graphite',
    name: { ar: 'غرافيت هادئ', en: 'Graphite' },
    base: 'dark',
    colors: {
      background: '#141416',
      surface: '#1c1c1f',
      elevated: '#242428',
      highlight: '#2e2e33',
      separator: '#3a3a40',
      textPrimary: '#f4f4f6',
      textSecondary: '#a6a6b0',
      link: '#a5b4fc',
      accent: '#6366f1',
      accentText: '#ffffff',
    },
  },
  {
    id: 'paper',
    name: { ar: 'ورق ناصع (فاتح)', en: 'Paper (Light)' },
    base: 'light',
    colors: {
      background: '#ffffff',
      surface: '#f4f5f7',
      elevated: '#ffffff',
      highlight: '#eaecef',
      separator: '#d8dde3',
      textPrimary: '#11161c',
      textSecondary: '#4f5864',
      link: '#1d4ed8',
      accent: '#2563eb',
      accentText: '#ffffff',
    },
  },
  {
    id: 'sand',
    name: { ar: 'رمال دافئة (فاتح)', en: 'Sand (Light)' },
    base: 'light',
    colors: {
      background: '#faf6ef',
      surface: '#f2ece1',
      elevated: '#fdfaf4',
      highlight: '#e8dfd0',
      separator: '#d6cbb9',
      textPrimary: '#231d16',
      textSecondary: '#5c5246',
      link: '#9a3412',
      accent: '#c2410c',
      accentText: '#ffffff',
    },
  },
  {
    id: 'mint',
    name: { ar: 'نعناع هادئ (فاتح)', en: 'Mint (Light)' },
    base: 'light',
    colors: {
      background: '#f4fbf7',
      surface: '#e8f5ee',
      elevated: '#ffffff',
      highlight: '#dceee4',
      separator: '#c5dfd0',
      textPrimary: '#10241b',
      textSecondary: '#3f594d',
      link: '#047857',
      accent: '#059669',
      accentText: '#ffffff',
    },
  },
  {
    id: 'sky',
    name: { ar: 'سماء صافية (فاتح)', en: 'Sky (Light)' },
    base: 'light',
    colors: {
      background: '#f4f9fe',
      surface: '#e8f2fc',
      elevated: '#ffffff',
      highlight: '#dbe9f8',
      separator: '#c3d9ee',
      textPrimary: '#0f1f30',
      textSecondary: '#41566d',
      link: '#0369a1',
      accent: '#0284c7',
      accentText: '#ffffff',
    },
  },
  {
    id: 'hc_dark',
    name: { ar: 'تباين عالٍ داكن', en: 'High Contrast Dark' },
    base: 'dark',
    contrast: 'high',
    colors: {
      background: '#000000',
      surface: '#080808',
      elevated: '#121212',
      highlight: '#1f1f1f',
      separator: '#767676',
      textPrimary: '#ffffff',
      textSecondary: '#e0e0e0',
      link: '#66d9ff',
      accent: '#005fcc',
      accentText: '#ffffff',
    },
  },
  {
    id: 'hc_light',
    name: { ar: 'تباين عالٍ فاتح', en: 'High Contrast Light' },
    base: 'light',
    contrast: 'high',
    colors: {
      background: '#ffffff',
      surface: '#f5f5f5',
      elevated: '#ffffff',
      highlight: '#e6e6e6',
      separator: '#595959',
      textPrimary: '#000000',
      textSecondary: '#222222',
      link: '#0038a8',
      accent: '#0044cc',
      accentText: '#ffffff',
    },
  },
  {
    id: 'eye_comfort',
    name: { ar: 'راحة العين (سيبيا)', en: 'Eye Comfort (Sepia)' },
    base: 'light',
    colors: {
      background: '#f4ecd8',
      surface: '#eadfc5',
      elevated: '#f8f2e2',
      highlight: '#dfd2b3',
      separator: '#cbbba0',
      textPrimary: '#2b2218',
      textSecondary: '#5c4d3c',
      link: '#854d0e',
      accent: '#a16207',
      accentText: '#ffffff',
    },
  },
  {
    id: 'colorblind',
    name: { ar: 'ملائم لعمى الألوان', en: 'Color-Blind Friendly' },
    base: 'dark',
    badgeColor: '#e69f00',
    colors: {
      background: '#0f1419',
      surface: '#171f26',
      elevated: '#202b34',
      highlight: '#293742',
      separator: '#384b59',
      textPrimary: '#f2f5f8',
      textSecondary: '#b0beca',
      link: '#56b4e9',
      accent: '#0072b2',
      accentText: '#ffffff',
    },
  },
];

export function getBuiltInTheme(id: string): IgTheme | undefined {
  if (id === 'custom') return BUILT_IN_IG_THEMES[0];
  return BUILT_IN_IG_THEMES.find((t) => t.id === id);
}

export function resolveThemeById(id: string, userThemes: readonly IgTheme[]): IgTheme {
  const cleanId = !id || id === 'custom' ? 'default' : id;
  return (
    userThemes.find((t) => t.id === cleanId) ||
    BUILT_IN_IG_THEMES.find((t) => t.id === cleanId) ||
    BUILT_IN_IG_THEMES[0]
  );
}

export function cloneTheme(theme: IgTheme): IgTheme {
  return {
    ...theme,
    name: { ...theme.name },
    colors: { ...theme.colors },
  };
}

export function sanitizeIgTheme(raw: unknown, fallbackIdPrefix = 'user'): IgTheme | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const c = obj.colors as Record<string, unknown> | undefined;
  if (!c || typeof c !== 'object') return null;

  const base: 'dark' | 'light' = obj.base === 'light' ? 'light' : 'dark';
  const def = base === 'light' ? BUILT_IN_IG_THEMES[10].colors : BUILT_IN_IG_THEMES[0].colors;

  const rawName = obj.name as Record<string, unknown> | undefined;
  const nameEn =
    typeof rawName?.en === 'string' && rawName.en.trim()
      ? rawName.en.trim().slice(0, 40)
      : typeof rawName?.ar === 'string' && rawName.ar.trim()
        ? rawName.ar.trim().slice(0, 40)
        : 'Custom Theme';
  const nameAr =
    typeof rawName?.ar === 'string' && rawName.ar.trim()
      ? rawName.ar.trim().slice(0, 40)
      : nameEn;

  let id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 64) : '';
  if (!id || (!id.startsWith('user:') && fallbackIdPrefix === 'user')) {
    id = `user:${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  const radius =
    obj.radius === 'soft' || obj.radius === 'round' || obj.radius === 'default'
      ? obj.radius
      : 'default';
  const font =
    obj.font === 'system' || obj.font === 'plex-arabic' || obj.font === 'instagram'
      ? obj.font
      : 'instagram';
  const fontScaleRaw = Number(obj.fontScale);
  const fontScale = Number.isFinite(fontScaleRaw)
    ? Math.max(0.9, Math.min(1.2, Math.round(fontScaleRaw * 100) / 100))
    : 1;
  const density = obj.density === 'compact' ? 'compact' : 'default';
  const contrast = obj.contrast === 'high' ? 'high' : 'normal';

  return {
    id,
    name: { ar: nameAr, en: nameEn },
    base,
    colors: {
      background: normalizeHex(String(c.background || ''), def.background),
      surface: normalizeHex(String(c.surface || ''), def.surface),
      elevated: normalizeHex(String(c.elevated || ''), def.elevated),
      highlight: normalizeHex(String(c.highlight || ''), def.highlight),
      separator: normalizeHex(String(c.separator || ''), def.separator),
      textPrimary: normalizeHex(String(c.textPrimary || ''), def.textPrimary),
      textSecondary: normalizeHex(String(c.textSecondary || ''), def.textSecondary),
      link: normalizeHex(String(c.link || ''), def.link),
      accent: normalizeHex(String(c.accent || ''), def.accent),
      accentText: normalizeHex(String(c.accentText || ''), def.accentText),
    },
    badgeColor:
      typeof obj.badgeColor === 'string' && /^#[0-9a-fA-F]{3,6}$/.test(obj.badgeColor.trim())
        ? normalizeHex(obj.badgeColor)
        : undefined,
    radius,
    font,
    fontScale,
    density,
    contrast,
  };
}

export async function readUserThemes(): Promise<IgTheme[]> {
  try {
    const stored = await chrome.storage.local.get(USER_THEMES_STORAGE_KEY);
    const raw = stored?.[USER_THEMES_STORAGE_KEY];
    if (!Array.isArray(raw)) return [];
    const out: IgTheme[] = [];
    for (const item of raw.slice(0, MAX_USER_THEMES)) {
      const clean = sanitizeIgTheme(item, 'user');
      if (clean) out.push(clean);
    }
    return out;
  } catch {
    return [];
  }
}

export async function writeUserThemes(themes: IgTheme[]): Promise<void> {
  await chrome.storage.local.set({
    [USER_THEMES_STORAGE_KEY]: themes.slice(0, MAX_USER_THEMES),
  });
}

export function exportThemesBundleJson(themes: IgTheme[]): string {
  return JSON.stringify(
    {
      app: 'SocialModThemes',
      version: 2,
      exportedAt: new Date().toISOString(),
      themes,
    },
    null,
    2
  );
}

export function parseImportedThemesJson(rawText: string): IgTheme[] {
  if (!rawText || rawText.length > MAX_THEME_IMPORT_BYTES) {
    throw new Error('Invalid file');
  }
  const parsed = JSON.parse(rawText);
  const candidates: unknown[] = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as any).themes)
      ? (parsed as any).themes
      : [parsed];

  const valid: IgTheme[] = [];
  for (const item of candidates.slice(0, MAX_USER_THEMES)) {
    const clean = sanitizeIgTheme(item, 'user');
    if (clean) {
      clean.id = `user:${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      valid.push(clean);
    }
  }
  if (valid.length === 0) {
    throw new Error('Invalid file');
  }
  return valid;
}
