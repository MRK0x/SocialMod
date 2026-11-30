import { VideoObserver } from './video-observer';
import { SettingsManager } from './settings';
import { Platform } from './platform';
import { ImageDownloader } from '../modules/image-downloader';

export class KeyboardManager {
  private static isInitialized = false;

  public static init(): void {
    if (this.isInitialized) return;
    this.isInitialized = true;

    window.addEventListener(
      'keydown',
      (e: KeyboardEvent) => {
        const settings = SettingsManager.get();
        if (!settings.enableShortcuts) return;
        if (e.ctrlKey || e.metaKey || e.altKey) return;

        // Ignore typing inside inputs, comments, search, DM composers, and closed Shadow DOM hosts
        const hostEl = e.target as HTMLElement | null;
        if (
          hostEl &&
          (hostEl.id === 'socialmod-radar' ||
            hostEl.id === 'instamod-focus-lock' ||
            hostEl.id === 'instamod-dm-tools' ||
            hostEl.id === 'instamod-feed-ui')
        ) {
          return;
        }
        const target = (e.composedPath()[0] as HTMLElement | null) || hostEl;
        if (
          target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.tagName === 'BUTTON' ||
            target.isContentEditable ||
            (typeof target.closest === 'function' && target.closest('[contenteditable="true"], [role="textbox"], button')))
        ) {
          return;
        }

        const mode = Platform.current().shortcuts;
        if (mode === 'off') return;
        const key = e.key.toLowerCase();

        // Sites like X/Facebook own j/k/l/m: there we only act while hovering a video
        const controller = mode === 'hover' ? VideoObserver.getHoveredController() : VideoObserver.getActiveController();
        if (!controller) {
          if (key === 'd' && ImageDownloader.downloadHovered()) {
            e.preventDefault();
            e.stopPropagation();
          }
          return;
        }

        switch (key) {
          case ' ':
          case 'k':
            e.preventDefault();
            e.stopPropagation();
            controller.togglePlay();
            break;

          case 'arrowleft':
          case 'j':
            e.preventDefault();
            e.stopPropagation();
            controller.seekBy(-settings.seekStepSeconds);
            break;

          case 'arrowright':
          case 'l':
            e.preventDefault();
            e.stopPropagation();
            controller.seekBy(settings.seekStepSeconds);
            break;

          // Keep plain ArrowUp/ArrowDown free for native Reel scrolling; Shift+Up/Down controls volume
          case 'arrowup':
            if (e.shiftKey) {
              e.preventDefault();
              e.stopPropagation();
              controller.setVolume((settings.savedVolume || 0.8) + 0.05);
            }
            break;

          case 'arrowdown':
            if (e.shiftKey) {
              e.preventDefault();
              e.stopPropagation();
              controller.setVolume((settings.savedVolume || 0.8) - 0.05);
            }
            break;

          case 'm':
            e.preventDefault();
            e.stopPropagation();
            controller.toggleMute();
            break;

          case 'p':
            e.preventDefault();
            e.stopPropagation();
            controller.togglePiP();
            break;

          case 'd':
            e.preventDefault();
            e.stopPropagation();
            controller.downloadCurrentVideo();
            break;

          case '>':
            e.preventDefault();
            e.stopPropagation();
            controller.setPlaybackRate(controller.getVideo().playbackRate + 0.25);
            break;

          case '<':
            e.preventDefault();
            e.stopPropagation();
            controller.setPlaybackRate(controller.getVideo().playbackRate - 0.25);
            break;

          case ',':
            if (!e.shiftKey) {
              e.preventDefault();
              e.stopPropagation();
              controller.stepFrame(false);
            }
            break;

          case '.':
            if (!e.shiftKey) {
              e.preventDefault();
              e.stopPropagation();
              controller.stepFrame(true);
            }
            break;
        }
      },
      true
    );
  }
}
