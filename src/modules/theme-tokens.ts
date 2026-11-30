/**
 * Real Instagram (`instagram.com` / `static.cdninstagram.com`) `--ig-*` CSS custom properties,
 * collected on 2026-12-01 from Instagram web Polaris/Prism stylesheets across both
 * `.__ig-light-mode` (`._aa4c`) and `.__ig-dark-mode` (`._aa4d`) root blocks.
 *
 * Most colour variables are comma-separated `r, g, b` triplets consumed by Instagram via
 * `rgb(var(--ig-...))` or `rgba(var(--ig-...), <alpha>)`. Exceptions are explicitly noted
 * in `format` below (`rgba_quad`, `rgb_space`, `css_color`, `length`, `shadow`, `easing`).
 */

export type IgTokenFormat =
  | 'rgb_triplet'
  | 'rgba_quad'
  | 'rgb_space'
  | 'css_color'
  | 'length'
  | 'shadow'
  | 'easing'
  | 'duration';

export type SocialModThemeRole =
  | 'background'
  | 'surface'
  | 'elevated'
  | 'highlight'
  | 'separator'
  | 'textPrimary'
  | 'textSecondary'
  | 'textTertiary'
  | 'link'
  | 'accent'
  | 'accentHover'
  | 'accentPressed'
  | 'buttonText'
  | 'badge'
  | 'focus'
  | 'unmapped';

export interface DiscoveredIgToken {
  name: `--ig-${string}`;
  format: IgTokenFormat;
  lightSample: string;
  darkSample: string;
  role: SocialModThemeRole;
}

/**
 * Verbatim `--ig-*` custom property inventory collected on 2026-12-01.
 */
export const DISCOVERED_IG_TOKENS: readonly DiscoveredIgToken[] = [
  // Backgrounds & surfaces
  { name: '--ig-primary-background', format: 'rgb_triplet', lightSample: '255, 255, 255', darkSample: '12, 16, 20', role: 'background' },
  { name: '--ig-stroke-prism', format: 'rgb_triplet', lightSample: '255, 255, 255', darkSample: '12, 16, 20', role: 'background' },
  { name: '--ig-secondary-background', format: 'rgb_triplet', lightSample: '243, 245, 247', darkSample: '37, 41, 46', role: 'surface' },
  { name: '--ig-banner-background', format: 'rgb_triplet', lightSample: '255, 255, 255', darkSample: '38, 38, 38', role: 'surface' },
  { name: '--ig-menu-background-color', format: 'rgb_triplet', lightSample: '248, 249, 249', darkSample: '38, 43, 49', role: 'surface' },
  { name: '--ig-incoming-message-bubble', format: 'rgb_triplet', lightSample: '243, 245, 247', darkSample: '37, 41, 46', role: 'surface' },
  { name: '--ig-input-disabled-background-color', format: 'rgb_triplet', lightSample: '243, 245, 247', darkSample: '37, 41, 46', role: 'surface' },
  { name: '--ig-colors-button-secondary-background', format: 'rgb_triplet', lightSample: '240, 242, 245', darkSample: '37, 41, 46', role: 'surface' },
  { name: '--ig-elevated-background', format: 'rgb_triplet', lightSample: '255, 255, 255', darkSample: '33, 35, 40', role: 'elevated' },
  { name: '--ig-secondary-elevated-background', format: 'rgb_triplet', lightSample: '243, 245, 247', darkSample: '43, 48, 54', role: 'elevated' },
  { name: '--ig-dropdown-background', format: 'rgb_triplet', lightSample: '243, 245, 247', darkSample: '37, 41, 46', role: 'elevated' },
  { name: '--ig-bubble-background', format: 'rgb_triplet', lightSample: '255, 255, 255', darkSample: '33, 35, 40', role: 'elevated' },
  { name: '--ig-colors-button-secondary-elevated-background', format: 'rgb_triplet', lightSample: '240, 242, 245', darkSample: '43, 48, 54', role: 'elevated' },
  { name: '--ig-tertiary-button-background', format: 'rgb_triplet', lightSample: '255, 255, 255', darkSample: '33, 35, 40', role: 'elevated' },
  { name: '--ig-background-blur', format: 'rgba_quad', lightSample: '248, 249, 249, .8', darkSample: '43, 48, 54, .5', role: 'elevated' },
  { name: '--ig-toast-prism-background-color', format: 'css_color', lightSample: 'rgba(37, 41, 46, 0.95)', darkSample: 'rgba(37, 41, 46, 0.95)', role: 'elevated' },
  { name: '--ig-background-always-dark-blur', format: 'css_color', lightSample: 'rgba(43, 48, 54, 0.5)', darkSample: 'rgba(43, 48, 54, 0.5)', role: 'unmapped' },

  // Highlights & interactive hover states
  { name: '--ig-highlight-background', format: 'rgb_triplet', lightSample: '243, 245, 247', darkSample: '37, 41, 46', role: 'highlight' },
  { name: '--ig-elevated-highlight-background', format: 'rgb_triplet', lightSample: '239, 239, 239', darkSample: '54, 54, 54', role: 'highlight' },
  { name: '--ig-banner-highlight-background', format: 'rgb_space', lightSample: '239 239 239', darkSample: '54 54 54', role: 'highlight' },
  { name: '--ig-secondary-button-background', format: 'rgb_triplet', lightSample: '239, 239, 239', darkSample: '54, 54, 54', role: 'highlight' },
  { name: '--ig-secondary-button-hover', format: 'rgb_triplet', lightSample: '219, 219, 219', darkSample: '54, 54, 54', role: 'highlight' },
  { name: '--ig-colors-button-secondary-background--hover', format: 'rgb_triplet', lightSample: '231, 234, 238', darkSample: '54, 60, 68', role: 'highlight' },
  { name: '--ig-colors-button-secondary-background--pressed', format: 'rgb_triplet', lightSample: '231, 234, 238', darkSample: '54, 60, 68', role: 'highlight' },
  { name: '--ig-tertiary-button-hover', format: 'rgb_triplet', lightSample: '245, 245, 245', darkSample: '54, 54, 54', role: 'highlight' },
  { name: '--ig-temporary-highlight', format: 'rgb_triplet', lightSample: '245, 251, 255', darkSample: '0, 149, 246', role: 'highlight' },
  { name: '--ig-hover-overlay', format: 'rgba_quad', lightSample: '12, 16, 20, 0.05', darkSample: '255, 255, 255, 0.1', role: 'textPrimary' },

  // Borders & separators
  { name: '--ig-separator', format: 'rgb_triplet', lightSample: '219, 223, 228', darkSample: '43, 48, 54', role: 'separator' },
  { name: '--ig-elevated-separator', format: 'rgb_triplet', lightSample: '219, 223, 228', darkSample: '43, 48, 54', role: 'separator' },
  { name: '--ig-stroke', format: 'rgb_triplet', lightSample: '219, 219, 219', darkSample: '54, 54, 54', role: 'separator' },
  { name: '--ig-tablist-border', format: 'rgb_triplet', lightSample: '219, 223, 228', darkSample: '43, 48, 54', role: 'separator' },
  { name: '--ig-input-border-secondary', format: 'rgb_triplet', lightSample: '219, 223, 228', darkSample: '94, 100, 109', role: 'separator' },
  { name: '--ig-text-input-border-prism', format: 'rgb_triplet', lightSample: '219, 223, 228', darkSample: '43, 48, 54', role: 'separator' },
  { name: '--ig-tertiary-button-border', format: 'rgb_triplet', lightSample: '219, 219, 219', darkSample: '54, 54, 54', role: 'separator' },
  { name: '--ig-stroke-disabled-off-prism', format: 'rgb_triplet', lightSample: '220, 224, 229', darkSample: '54, 60, 68', role: 'separator' },
  { name: '--ig-stroke-disabled-on-prism', format: 'rgb_triplet', lightSample: '220, 224, 229', darkSample: '54, 60, 68', role: 'separator' },
  { name: '--ig-colors-button-secondary-background--disabled', format: 'rgb_triplet', lightSample: '220, 224, 229', darkSample: '43, 48, 54', role: 'separator' },
  { name: '--ig-colors-button-borderless-background--disabled', format: 'rgb_triplet', lightSample: '220, 224, 229', darkSample: '43, 48, 54', role: 'separator' },

  // Text & icons
  { name: '--ig-primary-text', format: 'rgb_triplet', lightSample: '12, 16, 20', darkSample: '248, 249, 249', role: 'textPrimary' },
  { name: '--ig-primary-icon', format: 'rgb_triplet', lightSample: '12, 16, 20', darkSample: '248, 249, 249', role: 'textPrimary' },
  { name: '--ig-input-text-and-icon-primary', format: 'rgb_triplet', lightSample: '12, 16, 20', darkSample: '248, 249, 249', role: 'textPrimary' },
  { name: '--ig-menu-text-color', format: 'rgb_triplet', lightSample: '12, 16, 20', darkSample: '248, 249, 249', role: 'textPrimary' },
  { name: '--ig-tab-underline-active', format: 'rgb_triplet', lightSample: '12, 16, 20', darkSample: '248, 249, 249', role: 'textPrimary' },
  { name: '--ig-colors-button-secondary-text', format: 'rgb_triplet', lightSample: '12, 16, 20', darkSample: '255, 255, 255', role: 'textPrimary' },
  { name: '--ig-colors-button-secondary-link-text', format: 'rgb_triplet', lightSample: '12, 16, 20', darkSample: '255, 255, 255', role: 'textPrimary' },
  { name: '--ig-colors-button-secondary-link-text--hover', format: 'rgb_triplet', lightSample: '12, 16, 20', darkSample: '255, 255, 255', role: 'textPrimary' },
  { name: '--ig-colors-button-secondary-link-text--pressed', format: 'rgb_triplet', lightSample: '12, 16, 20', darkSample: '255, 255, 255', role: 'textPrimary' },
  { name: '--ig-tertiary-button-text', format: 'rgb_triplet', lightSample: '38, 38, 38', darkSample: '248, 249, 249', role: 'textPrimary' },
  { name: '--ig-toggle-background-on-prism', format: 'rgb_triplet', lightSample: '12, 16, 20', darkSample: '248, 249, 249', role: 'textPrimary' },
  { name: '--ig-input-border-primary', format: 'rgb_triplet', lightSample: '33, 35, 40', darkSample: '248, 249, 249', role: 'textPrimary' },
  { name: '--ig-text-input-border-hover-prism', format: 'rgb_triplet', lightSample: '12, 16, 20', darkSample: '248, 249, 249', role: 'textPrimary' },
  { name: '--ig-secondary-button', format: 'rgb_triplet', lightSample: '38, 38, 38', darkSample: '245, 245, 245', role: 'textPrimary' },

  { name: '--ig-secondary-text', format: 'rgb_triplet', lightSample: '106, 113, 122', darkSample: '162, 170, 180', role: 'textSecondary' },
  { name: '--ig-secondary-icon', format: 'rgb_triplet', lightSample: '142, 142, 142', darkSample: '142, 142, 142', role: 'textSecondary' },
  { name: '--ig-input-text-and-icon-secondary', format: 'rgb_triplet', lightSample: '106, 113, 122', darkSample: '162, 170, 180', role: 'textSecondary' },
  { name: '--ig-colors-button-secondary-text--disabled', format: 'rgb_triplet', lightSample: '94, 100, 109', darkSample: '162, 170, 180', role: 'textSecondary' },
  { name: '--ig-colors-button-secondary-link-text--disabled', format: 'rgb_triplet', lightSample: '94, 100, 109', darkSample: '162, 170, 180', role: 'textSecondary' },
  { name: '--ig-toggle-background-off-prism', format: 'rgb_triplet', lightSample: '106, 113, 122', darkSample: '162, 170, 180', role: 'textSecondary' },
  { name: '--ig-toggle-outline-prism', format: 'rgb_triplet', lightSample: '106, 113, 122', darkSample: '162, 170, 180', role: 'textSecondary' },

  { name: '--ig-tertiary-text', format: 'rgb_triplet', lightSample: '199, 199, 199', darkSample: '115, 115, 115', role: 'textTertiary' },
  { name: '--ig-tertiary-icon', format: 'rgb_triplet', lightSample: '199, 199, 199', darkSample: '115, 115, 115', role: 'textTertiary' },
  { name: '--ig-toggle-background-disabled-off-prism', format: 'rgb_triplet', lightSample: '131, 137, 147', darkSample: '131, 137, 147', role: 'textTertiary' },
  { name: '--ig-toggle-background-disabled-on-prism', format: 'rgb_triplet', lightSample: '131, 137, 147', darkSample: '131, 137, 147', role: 'textTertiary' },
  { name: '--ig-toggle-outline-disabled-prism', format: 'rgb_triplet', lightSample: '219, 223, 228', darkSample: '94, 100, 109', role: 'textTertiary' },

  // Links & accent buttons
  { name: '--ig-link', format: 'rgb_triplet', lightSample: '0, 55, 107', darkSample: '224, 241, 255', role: 'link' },
  { name: '--ig-colors-link-text', format: 'rgb_triplet', lightSample: '65, 80, 247', darkSample: '112, 141, 255', role: 'link' },
  { name: '--ig-colors-button-borderless-text', format: 'rgb_triplet', lightSample: '65, 80, 247', darkSample: '112, 141, 255', role: 'link' },
  { name: '--ig-colors-button-primary-link-text', format: 'rgb_triplet', lightSample: '49, 67, 227', darkSample: '133, 161, 255', role: 'link' },

  { name: '--ig-primary-button', format: 'rgb_triplet', lightSample: '74, 93, 249', darkSample: '74, 93, 249', role: 'accent' },
  { name: '--ig-colors-button-primary-background', format: 'rgb_triplet', lightSample: '74, 93, 249', darkSample: '74, 93, 249', role: 'accent' },
  { name: '--ig-outgoing-message-bubble', format: 'rgb_triplet', lightSample: '74, 93, 249', darkSample: '74, 93, 249', role: 'accent' },

  { name: '--ig-primary-button-hover', format: 'rgb_triplet', lightSample: '65, 80, 247', darkSample: '65, 80, 247', role: 'accentHover' },
  { name: '--ig-colors-button-primary-background--hover', format: 'rgb_triplet', lightSample: '65, 80, 247', darkSample: '65, 80, 247', role: 'accentHover' },
  { name: '--ig-colors-button-borderless-text--hover', format: 'rgb_triplet', lightSample: '37, 54, 208', darkSample: '133, 161, 255', role: 'accentHover' },
  { name: '--ig-colors-button-primary-link-text--hover', format: 'rgb_triplet', lightSample: '37, 54, 208', darkSample: '163, 188, 255', role: 'accentHover' },

  { name: '--ig-colors-button-primary-background--pressed', format: 'rgb_triplet', lightSample: '65, 80, 247', darkSample: '65, 80, 247', role: 'accentPressed' },
  { name: '--ig-colors-button-borderless-text--pressed', format: 'rgb_triplet', lightSample: '31, 40, 173', darkSample: '163, 188, 255', role: 'accentPressed' },
  { name: '--ig-colors-button-primary-link-text--pressed', format: 'rgb_triplet', lightSample: '31, 40, 173', darkSample: '184, 205, 255', role: 'accentPressed' },
  { name: '--ig-colors-button-primary-background--disabled', format: 'rgb_triplet', lightSample: '184, 205, 255', darkSample: '24, 32, 139', role: 'unmapped' },
  { name: '--ig-colors-button-borderless-text--disabled', format: 'rgb_triplet', lightSample: '184, 205, 255', darkSample: '24, 32, 139', role: 'unmapped' },
  { name: '--ig-colors-button-primary-link-text--disabled', format: 'rgb_triplet', lightSample: '163, 188, 255', darkSample: '31, 40, 173', role: 'unmapped' },

  // Button text & media text
  { name: '--ig-colors-button-primary-text', format: 'rgb_triplet', lightSample: '255, 255, 255', darkSample: '255, 255, 255', role: 'buttonText' },
  { name: '--ig-text-on-color', format: 'rgb_triplet', lightSample: '255, 255, 255', darkSample: '255, 255, 255', role: 'buttonText' },
  { name: '--ig-text-on-media', format: 'rgb_triplet', lightSample: '255, 255, 255', darkSample: '255, 255, 255', role: 'unmapped' },
  { name: '--ig-stroke-on-media', format: 'rgb_triplet', lightSample: '255, 255, 255', darkSample: '255, 255, 255', role: 'unmapped' },
  { name: '--ig-secondary-white-text', format: 'rgba_quad', lightSample: '255, 255, 255, .5', darkSample: '255, 255, 255, .5', role: 'unmapped' },

  // Badges, status & focus
  { name: '--ig-badge', format: 'rgb_triplet', lightSample: '255, 48, 64', darkSample: '255, 48, 64', role: 'badge' },
  { name: '--ig-error-or-destructive', format: 'rgb_triplet', lightSample: '237, 73, 86', darkSample: '237, 73, 86', role: 'badge' },
  { name: '--ig-focus-stroke', format: 'rgb_triplet', lightSample: '168, 168, 168', darkSample: '85, 85, 85', role: 'focus' },
  { name: '--ig-close-friends-refreshed', format: 'rgb_triplet', lightSample: '28, 209, 79', darkSample: '28, 209, 79', role: 'unmapped' },
  { name: '--ig-facebook-blue', format: 'rgb_triplet', lightSample: '53, 121, 234', darkSample: '53, 121, 234', role: 'unmapped' },
  { name: '--ig-live-badge', format: 'rgb_triplet', lightSample: '255, 1, 105', darkSample: '255, 1, 105', role: 'unmapped' },
  { name: '--ig-subscribers-only', format: 'rgb_triplet', lightSample: '118, 56, 250', darkSample: '118, 56, 250', role: 'unmapped' },
  { name: '--ig-success', format: 'rgb_triplet', lightSample: '88, 195, 34', darkSample: '88, 195, 34', role: 'unmapped' },

  // Geometry, motion & elevation
  { name: '--ig-input-border-radius', format: 'length', lightSample: '12px', darkSample: '12px', role: 'unmapped' },
  { name: '--ig-input-border-width', format: 'length', lightSample: '1px', darkSample: '1px', role: 'unmapped' },
  { name: '--ig-text-input-padding-vertical', format: 'length', lightSample: '20px', darkSample: '20px', role: 'unmapped' },
  { name: '--ig-strong-shadow', format: 'shadow', lightSample: '0 4px 32px 0 rgba(11, 16, 20, 0.16)', darkSample: '0 4px 32px 0 rgba(11, 16, 20, 0.16)', role: 'unmapped' },
  { name: '--ig-animation-move-in', format: 'easing', lightSample: 'cubic-bezier(0.17, 0.17, 0, 1)', darkSample: 'cubic-bezier(0.17, 0.17, 0, 1)', role: 'unmapped' },
  { name: '--ig-animation-move-out', format: 'easing', lightSample: 'cubic-bezier(0.17, 0.17, 0, 1)', darkSample: 'cubic-bezier(0.17, 0.17, 0, 1)', role: 'unmapped' },
  { name: '--ig-duration-extra-extra-short-in', format: 'duration', lightSample: '100ms', darkSample: '100ms', role: 'unmapped' },
  { name: '--ig-duration-extra-extra-short-out', format: 'duration', lightSample: '100ms', darkSample: '100ms', role: 'unmapped' },
];

/**
 * Root & mode selectors used by Instagram's Polaris/Prism stylesheet.
 * Including `:root.__ig-dark-mode` and `:root.__ig-light-mode` ensures SocialMod themes
 * win cleanly by CSS specificity whether the user's Instagram is set to light or dark mode.
 */
export const IG_ROOT_THEME_SELECTORS =
  ':root, html:root, :root.__ig-dark-mode, :root.__ig-light-mode, .__ig-dark-mode, .__ig-light-mode, ._aa4c, ._aa4d';

// ── Pure Colour & WCAG 2.1 Contrast Utilities ─────────────────────────────

export function normalizeHex(raw: string, fallback = '#000000'): string {
  const s = String(raw || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
  }
  return fallback;
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = normalizeHex(hex);
  return [
    parseInt(clean.slice(1, 3), 16),
    parseInt(clean.slice(3, 5), 16),
    parseInt(clean.slice(5, 7), 16),
  ];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
  );
}

export function hexToTriplet(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  return `${r}, ${g}, ${b}`;
}

export function hexToSpaceTriplet(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  return `${r} ${g} ${b}`;
}

export function blendHex(hexA: string, hexB: string, ratioB: number): string {
  const t = Math.max(0, Math.min(1, ratioB));
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  return rgbToHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}

/** Shifts brightness toward white (`amount > 0`) or black (`amount < 0`) to derive hover/pressed shades. */
export function shiftShade(hex: string, amount: number): string {
  if (amount >= 0) {
    return blendHex(hex, '#ffffff', Math.min(1, amount));
  }
  return blendHex(hex, '#000000', Math.min(1, -amount));
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const bright = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return (bright + 0.05) / (dark + 0.05);
}
