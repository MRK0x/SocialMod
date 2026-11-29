import { DmLayer, ICONS, L } from './layer';

/**
 * Download button next to each voice message in a DM thread. Instagram web plays
 * voice notes through an <audio> element (often hidden, with a custom waveform UI),
 * so we look for <audio>/<source> with a usable source and anchor a button to the
 * nearest visible box around it.
 */
export class VoiceDownload {
  private static readonly PREFIX = 'voice:';
  private static ids = new WeakMap<HTMLMediaElement, string>();
  private static seq = 0;

  public static sync(active: boolean): void {
    const keep = new Set<string>();
    if (active) {
      for (const audio of Array.from(document.querySelectorAll<HTMLAudioElement>('main audio, [role="main"] audio, audio'))) {
        const src = this.sourceOf(audio);
        if (!src) continue;
        const box = this.visibleBox(audio);
        if (!box) continue;
        const r = box.getBoundingClientRect();
        if (r.bottom < 0 || r.top > window.innerHeight) continue;

        let id = this.ids.get(audio);
        if (!id) {
          id = String(++this.seq);
          this.ids.set(audio, id);
        }
        const key = `${this.PREFIX}${id}`;
        keep.add(key);
        const ctl = DmLayer.control(key, (el) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'btn icon';
          b.innerHTML = ICONS.download;
          b.title = L('تنزيل الرسالة الصوتية', 'Download voice message');
          b.setAttribute('aria-label', b.title);
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            this.download(audio);
          });
          el.appendChild(b);
        });
        const rtl = document.documentElement.dir === 'rtl';
        DmLayer.place(ctl, rtl ? r.left - 36 : r.right + 6, r.top + r.height / 2 - 15);
      }
    }
    DmLayer.prune(this.PREFIX, keep);
  }

  private static sourceOf(audio: HTMLAudioElement): string {
    const src = audio.currentSrc || audio.src || audio.querySelector('source')?.src || '';
    return /^(https:|blob:)/.test(src) ? src : '';
  }

  /** Nearest ancestor with a real size (the <audio> itself is usually hidden). */
  private static visibleBox(el: HTMLElement): HTMLElement | null {
    let cur: HTMLElement | null = el;
    for (let i = 0; i < 8 && cur; i++) {
      const r = cur.getBoundingClientRect();
      if (r.width >= 60 && r.height >= 24 && r.height <= 140) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  private static async download(audio: HTMLAudioElement): Promise<void> {
    const src = this.sourceOf(audio);
    if (!src) return;
    const name = `voice_${new Date().toISOString().replace(/[:.]/g, '-')}`;
    if (src.startsWith('https:')) {
      const ext = /\.(m4a|mp4|aac|ogg|mp3)(\?|$)/i.exec(src)?.[1]?.toLowerCase() || 'm4a';
      chrome.runtime.sendMessage({ action: 'DOWNLOAD_MEDIA', url: src, filename: `${name}.${ext === 'mp4' ? 'm4a' : ext}` });
      return;
    }
    // blob: URLs belong to the page; they are fetchable from the content script
    try {
      const blob = await (await fetch(src)).blob();
      const ext = /ogg/.test(blob.type) ? 'ogg' : /mpeg/.test(blob.type) ? 'mp3' : 'm4a';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${name}.${ext}`;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (err) {
      console.warn('[SocialMod] voice download failed:', err);
    }
  }
}
