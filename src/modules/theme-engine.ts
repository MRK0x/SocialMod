import { SettingsManager } from '../core/settings';
import type {
  ThemeExtrasSettings,
  ThemePreset,
  ThemeScheduleSettings,
  UserSettings,
} from '../types';
import {
  BUILT_IN_IG_THEMES,
  IgTheme,
  LIVE_THEME_DRAFT_KEY,
  readUserThemes,
  resolveThemeById,
  sanitizeIgTheme,
  USER_THEMES_STORAGE_KEY,
} from './theme-presets';
import {
  blendHex,
  DISCOVERED_IG_TOKENS,
  hexToRgb,
  hexToSpaceTriplet,
  hexToTriplet,
  IG_ROOT_THEME_SELECTORS,
  shiftShade,
} from './theme-tokens';

function parseHhMm(str: string, fallbackMin: number): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(str || '').trim());
  if (!m) return fallbackMin;
  const hh = Math.max(0, Math.min(23, Number(m[1])));
  const mm = Math.max(0, Math.min(59, Number(m[2])));
  return hh * 60 + mm;
}

function isInTimeWindow(nowMin: number, fromMin: number, toMin: number): boolean {
  if (fromMin === toMin) return true;
  if (fromMin < toMin) {
    return nowMin >= fromMin && nowMin < toMin;
  }
  return nowMin >= fromMin || nowMin < toMin;
}

export function resolveScheduledThemeId(
  selectedThemeId: string,
  schedule: ThemeScheduleSettings
): string {
  if (!schedule || schedule.mode === 'off') {
    return selectedThemeId || 'default';
  }
  if (schedule.mode === 'system') {
    const prefersDark =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches);
    return prefersDark ? schedule.dark || 'amoled' : schedule.light || 'paper';
  }
  if (schedule.mode === 'time') {
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const fromMin = parseHhMm(schedule.from, 7 * 60);
    const toMin = parseHhMm(schedule.to, 19 * 60);
    return isInTimeWindow(nowMin, fromMin, toMin)
      ? schedule.light || 'paper'
      : schedule.dark || 'amoled';
  }
  return selectedThemeId || 'default';
}

function isUntouchedDefault(theme: IgTheme): boolean {
  return (
    theme.id === 'default' &&
    (!theme.radius || theme.radius === 'default') &&
    (!theme.font || theme.font === 'instagram') &&
    (!theme.fontScale || theme.fontScale === 1) &&
    (!theme.density || theme.density === 'default') &&
    (!theme.contrast || theme.contrast === 'normal')
  );
}

/**
 * Instagram Themes 2.0 Engine (Section 8b).
 * Compiles an `IgTheme` + optional `ThemeExtrasSettings` into one `<style id="instamod-theme-style">`
 * overriding real `--ig-*` custom properties across both Instagram light and dark mode selectors,
 * followed by `<style id="instamod-custom-css">` so user CSS always wins last.
 */
export class ThemeEngine {
  private static styleElement: HTMLStyleElement | null = null;
  private static customStyleElement: HTMLStyleElement | null = null;
  private static focusStyleElement: HTMLStyleElement | null = null;
  private static initialized = false;
  private static userThemes: IgTheme[] = [];
  private static liveDraft: IgTheme | null = null;
  private static scheduleTimer: ReturnType<typeof setInterval> | null = null;

  public static async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    this.userThemes = await readUserThemes();
    try {
      const storedDraft = await chrome.storage.local.get(LIVE_THEME_DRAFT_KEY);
      const rawDraft = storedDraft?.[LIVE_THEME_DRAFT_KEY];
      this.liveDraft = rawDraft ? sanitizeIgTheme(rawDraft, 'draft') : null;
    } catch {
      this.liveDraft = null;
    }

    this.refreshFromSettings(SettingsManager.get());

    SettingsManager.onChange((next) => {
      this.refreshFromSettings(next);
    });

    chrome.storage?.onChanged?.addListener((changes, area) => {
      if (area !== 'local') return;
      let changed = false;
      if (changes[USER_THEMES_STORAGE_KEY]) {
        const rawList = changes[USER_THEMES_STORAGE_KEY].newValue;
        this.userThemes = Array.isArray(rawList)
          ? (rawList.map((x) => sanitizeIgTheme(x, 'user')).filter(Boolean) as IgTheme[])
          : [];
        changed = true;
      }
      if (changes[LIVE_THEME_DRAFT_KEY]) {
        const rawDraft = changes[LIVE_THEME_DRAFT_KEY].newValue;
        this.liveDraft = rawDraft ? sanitizeIgTheme(rawDraft, 'draft') : null;
        changed = true;
      }
      if (changed) {
        this.refreshFromSettings(SettingsManager.get());
      }
    });

    const mql = window.matchMedia?.('(prefers-color-scheme: dark)');
    mql?.addEventListener?.('change', () => {
      if (SettingsManager.get().themeSchedule?.mode === 'system') {
        this.refreshFromSettings(SettingsManager.get());
      }
    });

    this.scheduleTimer = setInterval(() => {
      if (SettingsManager.get().themeSchedule?.mode === 'time') {
        this.refreshFromSettings(SettingsManager.get());
      }
    }, 60_000);
  }

  public static refreshFromSettings(settings: UserSettings): void {
    const targetId = resolveScheduledThemeId(settings.theme, settings.themeSchedule);
    const activeTheme =
      this.liveDraft || resolveThemeById(targetId, this.userThemes) || BUILT_IN_IG_THEMES[0];
    this.mountStyles(activeTheme, settings.themeExtras, settings.customCss);
    this.applyFocusMode(settings.hideReelsTab, settings.hideExploreTab);
  }

  /** Focus mode: remove the Reels / Explore entry points from Instagram's navigation. */
  public static applyFocusMode(hideReels: boolean, hideExplore: boolean): void {
    const target = document.head || document.documentElement;
    if (!target) return;
    if (!this.focusStyleElement || !this.focusStyleElement.isConnected) {
      this.focusStyleElement = document.createElement('style');
      this.focusStyleElement.id = 'instamod-focus-mode';
      target.appendChild(this.focusStyleElement);
    }
    const rules: string[] = [];
    if (hideReels) rules.push('a[href="/reels/"]');
    if (hideExplore) rules.push('a[href="/explore/"]');
    this.focusStyleElement.textContent = rules.length
      ? `${rules.join(',\n')} { display: none !important; }`
      : '';
  }

  /** Backward-compatible entry point used by existing callers. */
  public static applyTheme(themeId: ThemePreset, customCss = ''): void {
    const settings = SettingsManager.get();
    const effectiveId = resolveScheduledThemeId(themeId, settings.themeSchedule);
    const theme = this.liveDraft || resolveThemeById(effectiveId, this.userThemes);
    this.mountStyles(theme, settings.themeExtras, customCss);
  }

  private static mountStyles(
    theme: IgTheme,
    extras: ThemeExtrasSettings | undefined,
    customCss: string
  ): void {
    const target = document.head || document.documentElement;
    if (!target) return;

    if (!this.styleElement || !this.styleElement.isConnected) {
      this.styleElement = document.createElement('style');
      this.styleElement.id = 'instamod-theme-style';
      target.appendChild(this.styleElement);
    }

    if (!this.customStyleElement || !this.customStyleElement.isConnected) {
      this.customStyleElement = document.createElement('style');
      this.customStyleElement.id = 'instamod-custom-css';
      target.appendChild(this.customStyleElement);
    }

    const css = this.buildThemeStylesheet(theme, extras);
    if (this.styleElement.textContent !== css) {
      this.styleElement.textContent = css;
    }
    const nextCustom = customCss || '';
    if (this.customStyleElement.textContent !== nextCustom) {
      this.customStyleElement.textContent = nextCustom;
    }
  }

  public static buildThemeStylesheet(
    theme: IgTheme,
    extras?: ThemeExtrasSettings
  ): string {
    const chunks: string[] = [];

    if (!isUntouchedDefault(theme)) {
      const c = theme.colors;
      const isDark = theme.base === 'dark';
      const hoverHex = shiftShade(c.accent, isDark ? 0.12 : -0.1);
      const pressedHex = shiftShade(c.accent, isDark ? 0.2 : -0.18);
      const tertiaryHex = blendHex(c.textSecondary, c.background, 0.42);
      const badgeHex = theme.badgeColor || (isDark ? '#ff3040' : '#ed4956');
      const focusHex = theme.contrast === 'high' ? c.accent : blendHex(c.textSecondary, c.separator, 0.5);
      const radiusPx =
        theme.radius === 'round' ? '20px' : theme.radius === 'soft' ? '14px' : '12px';

      const roleHex: Record<string, string> = {
        background: c.background,
        surface: c.surface,
        elevated: c.elevated,
        highlight: c.highlight,
        separator: c.separator,
        textPrimary: c.textPrimary,
        textSecondary: c.textSecondary,
        textTertiary: tertiaryHex,
        link: c.link,
        accent: c.accent,
        accentHover: hoverHex,
        accentPressed: pressedHex,
        buttonText: c.accentText,
        badge: badgeHex,
        focus: focusHex,
      };

      const decls: string[] = [`color-scheme: ${theme.base};`];

      for (const tok of DISCOVERED_IG_TOKENS) {
        if (tok.name === '--ig-input-border-radius') {
          decls.push(`${tok.name}: ${radiusPx};`);
          continue;
        }
        if (tok.role === 'unmapped') continue;
        const hex = roleHex[tok.role];
        if (!hex) continue;

        if (tok.format === 'rgb_triplet') {
          decls.push(`${tok.name}: ${hexToTriplet(hex)};`);
        } else if (tok.format === 'rgb_space') {
          decls.push(`${tok.name}: ${hexToSpaceTriplet(hex)};`);
        } else if (tok.format === 'rgba_quad') {
          const alpha = tok.name === '--ig-hover-overlay' ? '0.08' : '0.84';
          decls.push(`${tok.name}: ${hexToTriplet(hex)}, ${alpha};`);
        } else if (tok.format === 'css_color') {
          const [r, g, b] = hexToRgb(hex);
          decls.push(`${tok.name}: rgba(${r}, ${g}, ${b}, 0.95);`);
        }
      }

      chunks.push(`${IG_ROOT_THEME_SELECTORS} {\n  ${decls.join('\n  ')}\n}`);
      chunks.push(
        `html, body {\n  background-color: rgb(var(--ig-primary-background));\n  color: rgb(var(--ig-primary-text));\n}`
      );

      // Optional bundled Arabic / system font override
      if (theme.font === 'plex-arabic' && typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
        const regUrl = chrome.runtime.getURL('sidepanel/fonts/IBMPlexSansArabic-Regular.woff2');
        const medUrl = chrome.runtime.getURL('sidepanel/fonts/IBMPlexSansArabic-Medium.woff2');
        const semiUrl = chrome.runtime.getURL('sidepanel/fonts/IBMPlexSansArabic-SemiBold.woff2');
        chunks.push(`
@font-face { font-family: "SocialMod Plex Arabic"; font-weight: 400; font-display: swap; src: url("${regUrl}") format("woff2"); }
@font-face { font-family: "SocialMod Plex Arabic"; font-weight: 500; font-display: swap; src: url("${medUrl}") format("woff2"); }
@font-face { font-family: "SocialMod Plex Arabic"; font-weight: 600 700; font-display: swap; src: url("${semiUrl}") format("woff2"); }
body, button, input, textarea {
  font-family: "SocialMod Plex Arabic", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}`);
      } else if (theme.font === 'system') {
        chunks.push(`
body, button, input, textarea {
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}`);
      }

      if (theme.fontScale && theme.fontScale !== 1) {
        const pct = Math.round(Math.max(0.9, Math.min(1.2, theme.fontScale)) * 100);
        chunks.push(`html { font-size: ${pct}%; }`);
      }

      if (theme.radius === 'soft' || theme.radius === 'round') {
        const cardR = theme.radius === 'round' ? '20px' : '12px';
        const btnR = theme.radius === 'round' ? '999px' : '10px';
        chunks.push(`
article, [role="dialog"] > div { border-radius: ${cardR}; }
main button, [role="button"] { border-radius: ${btnR}; }`);
      }

      if (theme.density === 'compact') {
        chunks.push(`
main article { margin-bottom: 10px; padding-bottom: 10px; }`);
      }

      if (theme.contrast === 'high') {
        chunks.push(`
article, [role="dialog"] > div { outline: 1px solid rgb(var(--ig-separator)); }
a:focus-visible, button:focus-visible, [role="button"]:focus-visible, input:focus-visible, textarea:focus-visible {
  outline: 2px solid ${c.accent};
  outline-offset: 2px;
}`);
      }
    }

    // Per-element extras (Section 8b.2 — all off by default)
    if (extras) {
      if (extras.hideLikeCounts) {
        chunks.push(`
a[href$="/liked_by/"], section a[href*="/liked_by/"] {
  display: none !important;
}`);
      }
      if (extras.roundedMedia) {
        chunks.push(`
article video, article img[srcset] {
  border-radius: 12px;
}`);
      }
      if (extras.largerCaptions) {
        chunks.push(`
article h1, article ul li span, [role="dialog"] ul li span {
  font-size: 15px;
  line-height: 1.55;
}`);
      }
      if (extras.accentStoryRings) {
        chunks.push(`
canvas[height][width] {
  filter: hue-rotate(0deg);
}
div[role="menuitem"] canvas, button canvas {
  border-radius: 50%;
  box-shadow: 0 0 0 2px rgb(var(--ig-primary-button));
}`);
      }
      if (extras.reduceMotion) {
        chunks.push(`
*, *::before, *::after {
  animation-duration: 0.001ms !important;
  transition-duration: 0.001ms !important;
  scroll-behavior: auto !important;
}`);
      }
    }

    return chunks.join('\n\n');
  }
}
