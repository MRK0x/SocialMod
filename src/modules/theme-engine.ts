import { ThemePreset } from '../types';

/**
 * Overrides Instagram's native --ig-* CSS design tokens rather than brute-forcing
 * button tags, preserving every icon, ring, and component seamlessly.
 */
export class ThemeEngine {
  private static styleElement: HTMLStyleElement | null = null;
  private static customStyleElement: HTMLStyleElement | null = null;
  private static focusStyleElement: HTMLStyleElement | null = null;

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
    this.focusStyleElement.textContent = rules.length ? `${rules.join(',\n')} { display: none !important; }` : '';
  }

  public static applyTheme(theme: ThemePreset, customCss = ''): void {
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

    this.styleElement.textContent = this.getThemeCss(theme);
    this.customStyleElement.textContent = customCss || '';
  }

  private static getThemeCss(theme: ThemePreset): string {
    switch (theme) {
      case 'amoled':
        return `
          :root, html, body, ._aa4d {
            --ig-primary-background: 0, 0, 0 !important;
            --ig-secondary-background: 8, 8, 10 !important;
            --ig-elevated-background: 14, 14, 17 !important;
            --ig-highlight-background: 20, 20, 24 !important;
            --ig-separator: 28, 28, 32 !important;
            background-color: #000000 !important;
          }
        `;

      case 'tokyo_night':
        return `
          :root, html, body, ._aa4d {
            --ig-primary-background: 22, 22, 30 !important;
            --ig-secondary-background: 26, 27, 38 !important;
            --ig-elevated-background: 36, 40, 59 !important;
            --ig-highlight-background: 41, 46, 66 !important;
            --ig-separator: 52, 59, 88 !important;
            --ig-primary-button: 122, 162, 247 !important;
            background-color: #16161e !important;
          }
        `;

      case 'cyberpunk':
        return `
          :root, html, body, ._aa4d {
            --ig-primary-background: 11, 13, 20 !important;
            --ig-secondary-background: 16, 19, 29 !important;
            --ig-elevated-background: 22, 27, 40 !important;
            --ig-highlight-background: 30, 36, 54 !important;
            --ig-separator: 38, 48, 72 !important;
            --ig-primary-button: 0, 195, 255 !important;
            background-color: #0b0d14 !important;
          }
        `;

      case 'sunset':
        return `
          :root, html, body, ._aa4d {
            --ig-primary-background: 20, 15, 18 !important;
            --ig-secondary-background: 28, 20, 25 !important;
            --ig-elevated-background: 38, 27, 34 !important;
            --ig-highlight-background: 48, 34, 42 !important;
            --ig-separator: 62, 44, 54 !important;
            --ig-primary-button: 245, 133, 41 !important;
            background-color: #140f12 !important;
          }
        `;

      case 'sakura':
        return `
          :root, html, body, ._aa4d {
            --ig-primary-background: 20, 16, 19 !important;
            --ig-secondary-background: 28, 22, 26 !important;
            --ig-elevated-background: 38, 30, 35 !important;
            --ig-highlight-background: 49, 38, 45 !important;
            --ig-separator: 64, 48, 57 !important;
            --ig-primary-button: 232, 116, 154 !important;
            background-color: #141013 !important;
          }
        `;

      case 'default':
      default:
        return '';
    }
  }
}
