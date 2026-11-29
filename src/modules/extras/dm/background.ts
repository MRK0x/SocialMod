import { ICONS, L } from './layer';

const STORE_KEY = 'dmBackground';
const PANE_ATTR = 'data-instamod-dmbg';
const SCROLLER_ATTR = 'data-instamod-dmbg-scroller';
const MAX_SIDE = 1600;

/**
 * Local-only chat background for /direct/t/* threads. The image is downscaled to
 * a JPEG data URL (≤ 1600 px) in chrome.storage.local and applied with one scoped
 * <style> to the thread pane; the scroller is made transparent so it shows through.
 */
export class DmBackground {
  private static image = '';
  private static loaded = false;
  private static style: HTMLStyleElement | null = null;

  public static async load(): Promise<void> {
    const st = await chrome.storage.local.get(STORE_KEY);
    this.image = String(st[STORE_KEY] || '');
    this.loaded = true;
  }

  public static onStorageChange(changes: Record<string, chrome.storage.StorageChange>): boolean {
    if (!changes[STORE_KEY]) return false;
    this.image = String(changes[STORE_KEY].newValue || '');
    return true;
  }

  public static hasImage(): boolean {
    return !!this.image;
  }

  public static sync(active: boolean, scroller: HTMLElement | null): void {
    if (!active || !this.loaded || !this.image || !scroller) return this.clear();
    // Only our own canvas output is ever injected into CSS
    if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(this.image)) return this.clear();
    const pane = scroller.parentElement;
    if (!pane) return this.clear();

    // Re-mark when Instagram swapped the elements (navigation between threads)
    document.querySelectorAll(`[${PANE_ATTR}]`).forEach((el) => el !== pane && el.removeAttribute(PANE_ATTR));
    document.querySelectorAll(`[${SCROLLER_ATTR}]`).forEach((el) => el !== scroller && el.removeAttribute(SCROLLER_ATTR));
    pane.setAttribute(PANE_ATTR, '1');
    scroller.setAttribute(SCROLLER_ATTR, '1');

    if (!this.style || !this.style.isConnected) {
      this.style = document.createElement('style');
      this.style.id = 'instamod-dm-background';
      (document.head || document.documentElement).appendChild(this.style);
    }
    // The data URL is produced by our own canvas (image/jpeg base64): safe inside url("")
    const css = `
      [${PANE_ATTR}] {
        background-image: linear-gradient(rgba(0,0,0,0.42), rgba(0,0,0,0.42)), url("${this.image}") !important;
        background-size: cover !important;
        background-position: center !important;
        background-repeat: no-repeat !important;
      }
      [${SCROLLER_ATTR}] { background: transparent !important; }`;
    if (this.style.textContent !== css) this.style.textContent = css;
  }

  public static clear(): void {
    this.style?.remove();
    this.style = null;
    document.querySelectorAll(`[${PANE_ATTR}]`).forEach((el) => el.removeAttribute(PANE_ATTR));
    document.querySelectorAll(`[${SCROLLER_ATTR}]`).forEach((el) => el.removeAttribute(SCROLLER_ATTR));
  }

  /** "Background" and "Remove background" buttons for the thread toolbar. */
  public static buildControls(container: HTMLElement, onChanged: () => void): void {
    const pick = document.createElement('button');
    pick.type = 'button';
    pick.className = 'btn';
    pick.innerHTML = ICONS.image;
    const pickLabel = document.createElement('span');
    pickLabel.textContent = L('خلفية', 'Background');
    pick.appendChild(pickLabel);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn';
    remove.dataset.role = 'remove-bg';
    remove.textContent = L('إزالة الخلفية', 'Remove background');
    remove.hidden = !this.image;

    const file = document.createElement('input');
    file.type = 'file';
    file.accept = 'image/*';
    file.hidden = true;
    file.addEventListener('change', async () => {
      const f = file.files?.[0];
      file.value = '';
      if (!f) return;
      try {
        const dataUrl = await this.downscale(f);
        this.image = dataUrl;
        await chrome.storage.local.set({ [STORE_KEY]: dataUrl });
        remove.hidden = false;
        onChanged();
      } catch (err) {
        console.warn('[SocialMod] chat background failed:', err);
      }
    });
    pick.addEventListener('click', (e) => {
      e.stopPropagation();
      file.click();
    });
    remove.addEventListener('click', async (e) => {
      e.stopPropagation();
      this.image = '';
      await chrome.storage.local.remove(STORE_KEY);
      remove.hidden = true;
      onChanged();
    });
    container.append(pick, remove, file);
  }

  public static refreshControls(container: HTMLElement): void {
    const remove = container.querySelector<HTMLElement>('[data-role="remove-bg"]');
    if (remove) remove.hidden = !this.image;
  }

  private static async downscale(file: File): Promise<string> {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    return canvas.toDataURL('image/jpeg', 0.82);
  }
}
