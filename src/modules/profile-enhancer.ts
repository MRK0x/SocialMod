import { SettingsManager } from '../core/settings';

export class ProfileEnhancer {
  public static init(): void {
    // Use Alt+Click or Double-Click on avatars so normal single-click to view Stories keeps working natively
    document.addEventListener('dblclick', (e) => {
      if (!SettingsManager.get().showProfileFullRes) return;
      const target = e.target as HTMLElement | null;
      if (!target || target.tagName !== 'IMG') return;

      const img = target as HTMLImageElement;
      const alt = (img.getAttribute('alt') || '').toLowerCase();
      if (alt.includes('profile') || alt.includes('ملف') || img.closest('header')) {
        if (img.src && !img.src.startsWith('data:')) {
          e.preventDefault();
          e.stopPropagation();
          this.showFullResolutionAvatar(img.src);
        }
      }
    });
  }

  private static showFullResolutionAvatar(src: string): void {
    const hdUrl = src.replace(/\/s\d+x\d+\//, '/');

    const overlay = document.createElement('div');
    overlay.style.cssText = `
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.85);
      backdrop-filter: blur(18px);
      -webkit-backdrop-filter: blur(18px);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 2147483647;
      cursor: zoom-out;
    `;

    const img = document.createElement('img');
    img.src = hdUrl;
    img.style.cssText = `
      max-width: min(420px, 86vw);
      max-height: min(420px, 86vh);
      border-radius: 50%;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.75);
      border: 1px solid rgba(255, 255, 255, 0.16);
    `;

    overlay.appendChild(img);
    overlay.addEventListener('click', () => overlay.remove());
    document.body.appendChild(overlay);
  }
}
