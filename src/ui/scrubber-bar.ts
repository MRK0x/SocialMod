import { Icons } from './icons';
import { MediaRegistry } from '../core/media-registry';
import { SettingsManager } from '../core/settings';
import { I18n } from '../core/i18n';
import { AiDrawer } from './ai-drawer';
import { FloatingLauncher } from './floating-launcher';
import { requestSidePanel } from './open-side-panel';
import { RadarPanel } from './radar-panel';
import { OsdToast } from './osd-toast';
import { ExtractedMediaData } from '../types';
import { VideoVisibility } from '../core/video-visibility';
import { Platform } from '../core/platform';

const esc = (v: unknown): string =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * Top-level viewport-synced Player & Inspector HUD.
 * Mounted directly on document.body to bypass all Instagram stacking contexts
 * and transparent click-interception overlays while keeping zero visual clutter.
 */
export class PlayerHud {
  private static instance: PlayerHud | null = null;

  public static init(): PlayerHud {
    if (!this.instance) {
      this.instance = new PlayerHud();
    }
    return this.instance;
  }

  private host: HTMLElement;
  private shadow: ShadowRoot;
  private activeVideo: HTMLVideoElement | null = null;
  private activeMedia: ExtractedMediaData | null = null;

  // DOM Elements inside Shadow Root
  private rootLayer!: HTMLElement;
  private scrubberZone!: HTMLElement;
  private trackRail!: HTMLElement;
  private bufferFill!: HTMLElement;
  private playedFill!: HTMLElement;
  private thumbDot!: HTMLElement;
  private hoverTimeBubble!: HTMLElement;

  private capsule!: HTMLElement;
  private timeText!: HTMLElement;
  private speedBtn!: HTMLButtonElement;
  private volBtn!: HTMLButtonElement;
  private volTrack!: HTMLElement;
  private volFill!: HTMLElement;
  private pipBtn!: HTMLButtonElement;
  private dlBtn!: HTMLButtonElement;
  private tagsBtn!: HTMLButtonElement;
  private tagsCountEl!: HTMLElement;
  private radarBtn!: HTMLButtonElement;
  private storiesBtn!: HTMLButtonElement;
  private aiBtn!: HTMLButtonElement;

  private tagsPopover!: HTMLElement;
  private popoverOpen = false;

  // Interaction state
  private isDragging = false;
  private wasPlayingBeforeDrag = false;
  private isDraggingVolume = false;
  private cursorInsideVideo = false;
  private idleTimer: number | null = null;
  private rafId: number | null = null;
  /** Time the current target first failed the visibility test (0 = visible). */
  private invisibleSince = 0;
  private lastTargetRect: DOMRect | null = null;

  private constructor() {
    this.host = document.createElement('div');
    this.host.id = 'instamod-player-hud';
    this.shadow = this.host.attachShadow({ mode: 'open' });

    this.render();
    this.mountHost();
    this.bindEvents();
    this.startLoop();

    MediaRegistry.onUpdate(() => {
      if (this.activeVideo) {
        this.refreshMediaMetadata();
      }
    });
    SettingsManager.onChange(() => {
      if (this.activeVideo) {
        this.refreshMediaMetadata();
      }
    });
  }

  private mountHost(): void {
    const attach = () => {
      if (!this.host.isConnected && document.body) {
        document.body.appendChild(this.host);
      }
    };
    attach();
    setInterval(attach, 1500);
  }

  public setActiveVideo(video: HTMLVideoElement | null): void {
    if (this.activeVideo === video) return;
    this.activeVideo = video;
    this.popoverOpen = false;
    if (this.tagsPopover) this.tagsPopover.classList.remove('open');

    if (video) {
      this.refreshMediaMetadata();
      this.syncControlsState();
    }
  }

  public getActiveVideo(): HTMLVideoElement | null {
    return this.activeVideo;
  }

  /** True when a screen point is over one of our visible controls. */
  public containsPoint(x: number, y: number): boolean {
    if (!this.rootLayer?.classList.contains('visible')) return false;
    for (const el of [this.capsule, this.scrubberZone, this.tagsPopover]) {
      if (!el) continue;
      if (el === this.tagsPopover && !this.popoverOpen) continue;
      const r = el.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return true;
    }
    return false;
  }

  private refreshMediaMetadata(): void {
    if (!this.activeVideo) return;
    const settings = SettingsManager.get();
    this.activeMedia = MediaRegistry.resolveForVideo(this.activeVideo);

    const totalTags = this.activeMedia.taggedUsers.length;
    const hiddenCount = this.activeMedia.taggedUsers.filter((u) => u.isHidden).length;

    if (settings.detectHiddenMentions && totalTags > 0) {
      this.tagsBtn.style.display = 'inline-flex';
      this.tagsCountEl.textContent = String(totalTags);
      this.tagsBtn.classList.toggle('has-hidden', hiddenCount > 0);
    } else {
      this.tagsBtn.style.display = 'none';
      this.tagsBtn.classList.remove('has-hidden');
    }

    this.dlBtn.style.display = settings.enableDownload && Platform.current().download ? 'inline-flex' : 'none';
    const showRadar = Platform.isInstagram() && settings.radar.enabled ? 'inline-flex' : 'none';
    this.radarBtn.style.display = showRadar;
    this.storiesBtn.style.display = showRadar;

    if (this.popoverOpen) {
      this.renderPopoverContent();
    }
  }

  private render(): void {
    const style = document.createElement('style');
    style.textContent = `
      :host {
        position: fixed !important;
        inset: 0 !important;
        width: 100vw !important;
        height: 100vh !important;
        pointer-events: none !important;
        z-index: 2147483640 !important;
        direction: ltr !important;
        user-select: none !important;
        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, Helvetica, Arial, sans-serif !important;
      }

      .hud-layer {
        position: fixed;
        inset: 0;
        pointer-events: none;
        opacity: 0;
        transition: opacity 0.18s ease;
      }
      .hud-layer.visible {
        opacity: 1;
      }

      /* Minimalist Bottom Edge Scrubber */
      .scrubber-zone {
        position: fixed;
        height: 22px;
        pointer-events: auto;
        cursor: pointer;
        display: flex;
        align-items: flex-end;
        padding-bottom: 0;
        touch-action: none;
      }

      .track-rail {
        position: relative;
        width: 100%;
        height: 3px;
        background: rgba(255, 255, 255, 0.24);
        backdrop-filter: blur(2px);
        border-radius: 999px;
        transition: height 0.16s cubic-bezier(0.2, 0, 0, 1), background 0.16s ease;
        box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
      }

      .scrubber-zone:hover .track-rail,
      .scrubber-zone.dragging .track-rail {
        height: 6px;
        background: rgba(255, 255, 255, 0.32);
      }

      .buffer-fill {
        position: absolute;
        left: 0;
        top: 0;
        bottom: 0;
        width: 0%;
        background: rgba(255, 255, 255, 0.32);
        border-radius: 999px;
        pointer-events: none;
      }

      .played-fill {
        position: absolute;
        left: 0;
        top: 0;
        bottom: 0;
        width: 0%;
        background: #ffffff;
        border-radius: 999px;
        pointer-events: none;
      }

      .thumb-dot {
        position: absolute;
        top: 50%;
        left: 0%;
        width: 12px;
        height: 12px;
        border-radius: 50%;
        background: #ffffff;
        box-shadow: 0 1px 6px rgba(0, 0, 0, 0.55);
        transform: translate(-50%, -50%) scale(0);
        transition: transform 0.15s cubic-bezier(0.2, 0, 0, 1);
        pointer-events: none;
      }

      .scrubber-zone:hover .thumb-dot,
      .scrubber-zone.dragging .thumb-dot {
        transform: translate(-50%, -50%) scale(1);
      }

      .hover-time {
        position: absolute;
        bottom: 14px;
        left: 0;
        transform: translateX(-50%) translateY(4px);
        background: rgba(16, 16, 18, 0.84);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        color: #f5f5f7;
        font-size: 11px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        padding: 3px 7px;
        border-radius: 6px;
        border: 1px solid rgba(255, 255, 255, 0.12);
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.12s ease, transform 0.12s ease;
        white-space: nowrap;
      }

      .scrubber-zone:hover .hover-time,
      .scrubber-zone.dragging .hover-time {
        opacity: 1;
        transform: translateX(-50%) translateY(0);
      }

      /* Top-Left Subtle Apple-Glass Capsule */
      .top-capsule {
        position: fixed;
        height: 30px;
        padding: 0 8px;
        border-radius: 999px;
        background: rgba(14, 14, 16, 0.62);
        backdrop-filter: blur(16px) saturate(160%);
        -webkit-backdrop-filter: blur(16px) saturate(160%);
        border: 1px solid rgba(255, 255, 255, 0.12);
        box-shadow: 0 4px 20px rgba(0, 0, 0, 0.28);
        display: inline-flex;
        align-items: center;
        gap: 2px;
        pointer-events: none;
        opacity: 0;
        transform: translateY(-3px);
        transition: opacity 0.22s ease, transform 0.22s cubic-bezier(0.2, 0, 0, 1), background 0.18s ease;
      }

      .top-capsule.active,
      .top-capsule:hover,
      .top-capsule.pinned {
        opacity: 1;
        transform: translateY(0);
        pointer-events: auto;
      }

      .top-capsule:hover {
        background: rgba(14, 14, 16, 0.82);
        border-color: rgba(255, 255, 255, 0.2);
      }

      .time-label {
        color: rgba(255, 255, 255, 0.92);
        font-size: 11px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        padding: 0 5px;
        letter-spacing: 0.2px;
      }

      .divider {
        width: 1px;
        height: 12px;
        background: rgba(255, 255, 255, 0.14);
        margin: 0 2px;
      }

      .icon-btn {
        appearance: none;
        background: transparent;
        border: none;
        color: rgba(255, 255, 255, 0.88);
        height: 24px;
        min-width: 24px;
        padding: 0 5px;
        border-radius: 999px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        transition: background 0.15s ease, color 0.15s ease;
      }

      .icon-btn:hover {
        background: rgba(255, 255, 255, 0.14);
        color: #ffffff;
      }

      .icon-btn svg {
        width: 14px;
        height: 14px;
        flex-shrink: 0;
      }

      .icon-btn.has-hidden {
        color: #ff4d6d;
        background: rgba(255, 77, 109, 0.14);
      }

      .icon-btn.has-hidden:hover {
        background: rgba(255, 77, 109, 0.24);
      }

      /* Minimalist Custom Volume Hover Bar */
      .vol-wrap {
        display: inline-flex;
        align-items: center;
      }

      .vol-slider-box {
        width: 0;
        overflow: hidden;
        display: flex;
        align-items: center;
        transition: width 0.2s cubic-bezier(0.2, 0, 0, 1), margin 0.2s ease;
      }

      .vol-wrap:hover .vol-slider-box,
      .vol-wrap.dragging .vol-slider-box {
        width: 52px;
        margin-right: 4px;
      }

      .vol-track {
        width: 48px;
        height: 16px;
        display: flex;
        align-items: center;
        cursor: pointer;
      }

      .vol-rail {
        width: 100%;
        height: 3px;
        background: rgba(255, 255, 255, 0.25);
        border-radius: 999px;
        overflow: hidden;
      }

      .vol-fill {
        height: 100%;
        width: 80%;
        background: #ffffff;
        border-radius: 999px;
      }

      /* Tags & Metadata Glass Popover */
      .tags-popover {
        position: fixed;
        width: 280px;
        background: rgba(18, 18, 22, 0.92);
        backdrop-filter: blur(24px) saturate(180%);
        -webkit-backdrop-filter: blur(24px) saturate(180%);
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-radius: 14px;
        box-shadow: 0 16px 40px rgba(0, 0, 0, 0.65);
        padding: 12px;
        color: #f5f5f7;
        pointer-events: none;
        opacity: 0;
        transform: translateY(-6px) scale(0.98);
        transition: opacity 0.18s ease, transform 0.18s cubic-bezier(0.2, 0, 0, 1);
      }

      .tags-popover.open {
        opacity: 1;
        transform: translateY(0) scale(1);
        pointer-events: auto;
      }

      .pop-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding-bottom: 8px;
        margin-bottom: 8px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        font-size: 12px;
        font-weight: 600;
      }

      .pop-user {
        color: #8e8e93;
        font-size: 11px;
        font-weight: 500;
      }

      .pop-list {
        display: flex;
        flex-direction: column;
        gap: 5px;
        max-height: 170px;
        overflow-y: auto;
      }

      .pop-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 6px 8px;
        background: rgba(255, 255, 255, 0.05);
        border-radius: 8px;
        font-size: 12px;
      }

      .pop-item a {
        color: #f5f5f7;
        text-decoration: none;
        font-weight: 500;
      }

      .pop-item a:hover {
        color: #0095f6;
      }

      .tag-pill {
        font-size: 10px;
        font-weight: 600;
        padding: 2px 6px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.1);
        color: #aeaeb2;
      }

      .tag-pill.hidden {
        background: rgba(255, 77, 109, 0.18);
        color: #ff4d6d;
      }

      .pop-meta {
        margin-top: 8px;
        padding-top: 8px;
        border-top: 1px solid rgba(255, 255, 255, 0.08);
        display: flex;
        flex-direction: column;
        gap: 5px;
        font-size: 11px;
        color: #8e8e93;
      }

      .meta-row {
        display: flex;
        align-items: center;
        gap: 6px;
      }

      .meta-row svg {
        width: 13px;
        height: 13px;
        opacity: 0.75;
        flex-shrink: 0;
      }
    `;

    this.rootLayer = document.createElement('div');
    this.rootLayer.className = 'hud-layer';
    this.rootLayer.innerHTML = `
      <div class="scrubber-zone">
        <div class="hover-time">0:00</div>
        <div class="track-rail">
          <div class="buffer-fill"></div>
          <div class="played-fill"></div>
          <div class="thumb-dot"></div>
        </div>
      </div>

      <div class="top-capsule">
        <span class="time-label">0:00 / 0:00</span>
        <span class="divider"></span>
        <div class="vol-wrap">
          <button class="icon-btn btn-vol" title="Mute (M)">${Icons.volumeHigh}</button>
          <div class="vol-slider-box">
            <div class="vol-track">
              <div class="vol-rail"><div class="vol-fill"></div></div>
            </div>
          </div>
        </div>
        <button class="icon-btn btn-speed" title="Speed">1x</button>
        <button class="icon-btn btn-pip" title="Picture-in-Picture (P)">${Icons.pip}</button>
        <button class="icon-btn btn-dl" title="Download HD (D)">${Icons.download}</button>
        <button class="icon-btn btn-tags" style="display:none" title="Tags & Mentions">
          ${Icons.tag}<span class="tags-count">0</span>
        </button>
        <button class="icon-btn btn-radar" style="display:none" title="AI Post Radar">${Icons.radar}</button>
        <button class="icon-btn btn-stories" style="display:none" title="Watch Commenters' Stories">${Icons.eye}</button>
        <button class="icon-btn btn-ai" title="AI Insights">${Icons.sparkles}</button>
      </div>

      <div class="tags-popover"></div>
    `;

    this.shadow.appendChild(style);
    this.shadow.appendChild(this.rootLayer);

    this.scrubberZone = this.shadow.querySelector('.scrubber-zone')!;
    this.trackRail = this.shadow.querySelector('.track-rail')!;
    this.bufferFill = this.shadow.querySelector('.buffer-fill')!;
    this.playedFill = this.shadow.querySelector('.played-fill')!;
    this.thumbDot = this.shadow.querySelector('.thumb-dot')!;
    this.hoverTimeBubble = this.shadow.querySelector('.hover-time')!;

    this.capsule = this.shadow.querySelector('.top-capsule')!;
    this.timeText = this.shadow.querySelector('.time-label')!;
    this.volBtn = this.shadow.querySelector('.btn-vol')!;
    this.volTrack = this.shadow.querySelector('.vol-track')!;
    this.volFill = this.shadow.querySelector('.vol-fill')!;
    this.speedBtn = this.shadow.querySelector('.btn-speed')!;
    this.pipBtn = this.shadow.querySelector('.btn-pip')!;
    this.dlBtn = this.shadow.querySelector('.btn-dl')!;
    this.tagsBtn = this.shadow.querySelector('.btn-tags')!;
    this.tagsCountEl = this.shadow.querySelector('.tags-count')!;
    this.radarBtn = this.shadow.querySelector('.btn-radar')!;
    this.storiesBtn = this.shadow.querySelector('.btn-stories')!;
    this.aiBtn = this.shadow.querySelector('.btn-ai')!;
    this.tagsPopover = this.shadow.querySelector('.tags-popover')!;
  }

  private bindEvents(): void {
    // Shield interactive elements from Instagram's document/React click listeners
    const shieldEvents = ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart'];
    [this.scrubberZone, this.capsule, this.tagsPopover].forEach((el) => {
      shieldEvents.forEach((evtName) => {
        el.addEventListener(evtName, (e) => {
          e.stopPropagation();
        });
      });
    });

    // Hover time preview + Pointer-captured seeking on Scrubber
    const updateHoverBubble = (clientX: number) => {
      if (!this.activeVideo) return;
      const rect = this.trackRail.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const dur = this.getVideoDuration(this.activeVideo);
      const previewSec = ratio * dur;
      const clampedPx = Math.max(24, Math.min(rect.width - 24, clientX - rect.left));
      this.hoverTimeBubble.style.left = `${clampedPx}px`;
      this.hoverTimeBubble.textContent = this.formatTime(previewSec);
    };

    const applySeekAt = (clientX: number) => {
      const video = this.activeVideo;
      if (!video) return;
      const rect = this.trackRail.getBoundingClientRect();
      if (rect.width <= 0) return;

      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const dur = this.getVideoDuration(video);
      if (dur <= 0) return;

      const targetTime = ratio * dur;
      this.playedFill.style.width = `${ratio * 100}%`;
      this.thumbDot.style.left = `${ratio * 100}%`;
      this.timeText.textContent = `${this.formatTime(targetTime)} / ${this.formatTime(dur)}`;
      updateHoverBubble(clientX);

      try {
        video.currentTime = targetTime;
      } catch {
        // Ignore transient MediaSource state errors
      }
    };

    this.scrubberZone.addEventListener('pointermove', (e: PointerEvent) => {
      updateHoverBubble(e.clientX);
      if (this.isDragging) {
        e.preventDefault();
        applySeekAt(e.clientX);
      }
    });

    this.scrubberZone.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0 || !this.activeVideo) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      this.isDragging = true;
      this.wasPlayingBeforeDrag = !this.activeVideo.paused;
      this.scrubberZone.classList.add('dragging');

      try {
        this.scrubberZone.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }

      if (this.wasPlayingBeforeDrag) {
        this.activeVideo.pause();
      }

      applySeekAt(e.clientX);
    });

    const endScrub = (e: PointerEvent) => {
      if (!this.isDragging) return;
      this.isDragging = false;
      this.scrubberZone.classList.remove('dragging');
      try {
        this.scrubberZone.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      if (this.wasPlayingBeforeDrag && this.activeVideo) {
        this.activeVideo.play().catch(() => {});
      }
    };

    this.scrubberZone.addEventListener('pointerup', endScrub);
    this.scrubberZone.addEventListener('pointercancel', endScrub);

    // Track mouse movement over the viewport to wake/fade the subtle top capsule
    window.addEventListener(
      'pointermove',
      (e: PointerEvent) => {
        if (!this.activeVideo) return;
        const rect = this.activeVideo.getBoundingClientRect();
        const inside =
          e.clientX >= rect.left &&
          e.clientX <= rect.right &&
          e.clientY >= rect.top &&
          e.clientY <= rect.bottom;

        this.cursorInsideVideo = inside;
        if (inside) {
          this.wakeCapsule();
        } else if (!this.popoverOpen) {
          this.capsule.classList.remove('active');
        }
      },
      { passive: true }
    );

    // Volume Mute & Custom Drag Slider
    this.volBtn.addEventListener('click', () => {
      const video = this.activeVideo;
      if (!video) return;
      video.muted = !video.muted;
      if (!video.muted && video.volume === 0) {
        video.volume = 0.8;
      }
      this.syncControlsState();
      OsdToast.showOnVideo(video, video.muted ? I18n.t().osd.muted : `${Math.round(video.volume * 100)}%`, video.muted ? 'mute' : 'volume');
    });

    const applyVolumeAt = (clientX: number) => {
      const video = this.activeVideo;
      if (!video) return;
      const rect = this.volTrack.getBoundingClientRect();
      if (rect.width <= 0) return;
      const val = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      video.volume = val;
      video.muted = val === 0;
      SettingsManager.set({ savedVolume: val }, { debounceMs: 600 });
      this.syncControlsState();
    };

    const volWrap = this.shadow.querySelector('.vol-wrap')!;
    this.volTrack.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      this.isDraggingVolume = true;
      volWrap.classList.add('dragging');
      this.volTrack.setPointerCapture(e.pointerId);
      applyVolumeAt(e.clientX);
    });

    this.volTrack.addEventListener('pointermove', (e: PointerEvent) => {
      if (!this.isDraggingVolume) return;
      applyVolumeAt(e.clientX);
    });

    const stopVolDrag = (e: PointerEvent) => {
      if (!this.isDraggingVolume) return;
      this.isDraggingVolume = false;
      volWrap.classList.remove('dragging');
      try {
        this.volTrack.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    };
    this.volTrack.addEventListener('pointerup', stopVolDrag);
    this.volTrack.addEventListener('pointercancel', stopVolDrag);

    // Playback Speed Cycle
    const speeds = [1, 1.25, 1.5, 2, 0.75];
    this.speedBtn.addEventListener('click', () => {
      const video = this.activeVideo;
      if (!video) return;
      const idx = speeds.indexOf(video.playbackRate);
      const next = speeds[(idx + 1) % speeds.length];
      video.playbackRate = next;
      if (SettingsManager.get().rememberSpeed) {
        SettingsManager.set({ playbackSpeed: next }, { debounceMs: 600 });
      }
      this.speedBtn.textContent = `${next}x`;
      OsdToast.showOnVideo(video, `${next}x`, 'bolt');
    });

    // Picture-in-Picture
    this.pipBtn.addEventListener('click', () => {
      const video = this.activeVideo;
      if (!video) return;
      if (document.pictureInPictureElement) {
        document.exitPictureInPicture().catch(() => {});
      } else if (document.pictureInPictureEnabled && video.requestPictureInPicture) {
        video.requestPictureInPicture().catch(() => {});
      }
    });

    // HD Download (resolves real CDN MP4 via MediaRegistry before falling back)
    this.dlBtn.addEventListener('click', () => {
      this.triggerDownload();
    });

    // Tags Popover
    this.tagsBtn.addEventListener('click', () => {
      this.popoverOpen = !this.popoverOpen;
      if (this.popoverOpen) {
        this.renderPopoverContent();
        this.tagsPopover.classList.add('open');
        this.capsule.classList.add('pinned');
      } else {
        this.tagsPopover.classList.remove('open');
        this.capsule.classList.remove('pinned');
      }
    });

    // AI Post Radar
    this.radarBtn.addEventListener('click', () => {
      if (!this.activeVideo) return;
      const media = MediaRegistry.resolveForVideo(this.activeVideo);
      const cardEl = MediaRegistry.findCardRoot(this.activeVideo);
      RadarPanel.scanAndOpen(media, cardEl);
    });

    // Instant Commenters' Story Viewer (no AI scan required)
    this.storiesBtn.addEventListener('click', () => {
      if (!this.activeVideo) return;
      const media = MediaRegistry.resolveForVideo(this.activeVideo);
      RadarPanel.watchStoriesForMedia(media);
    });

    // AI Insights (Side Panel Now view, with in-page AiDrawer fallback)
    this.aiBtn.addEventListener('click', () => {
      if (!this.activeVideo) return;
      const video = this.activeVideo;
      const media = MediaRegistry.resolveForVideo(video);
      requestSidePanel(
        {
          view: 'now',
          onOpened: () => {
            FloatingLauncher.close();
            AiDrawer.close();
          },
        },
        () => AiDrawer.open(media, video)
      );
    });

    // Close popover when clicking outside
    window.addEventListener('pointerdown', (e) => {
      if (this.popoverOpen && e.target !== this.host) {
        this.popoverOpen = false;
        this.tagsPopover.classList.remove('open');
        this.capsule.classList.remove('pinned');
      }
    });
  }

  public triggerDownload(): void {
    const video = this.activeVideo;
    if (!video) return;

    const media = MediaRegistry.resolveForVideo(video);
    const directSrc =
      media.videoUrl ||
      (video.currentSrc && !video.currentSrc.startsWith('blob:') ? video.currentSrc : '') ||
      (video.src && !video.src.startsWith('blob:') ? video.src : '');

    if (!directSrc) {
      OsdToast.showOnVideo(video, I18n.isRtl() ? 'لم يتم العثور على رابط مباشر بعد' : 'Direct stream not cached yet', 'download');
      return;
    }

    OsdToast.showOnVideo(video, I18n.t().osd.downloading, 'download');
    const uname = media.owner?.username || 'instagram';
    const filename = `${uname}_${media.shortcode || Date.now()}.mp4`;

    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      chrome.runtime.sendMessage({
        action: 'DOWNLOAD_MEDIA',
        url: directSrc,
        filename,
      });
    } else {
      const a = document.createElement('a');
      a.href = directSrc;
      a.download = filename;
      a.target = '_blank';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
  }

  private renderPopoverContent(): void {
    if (!this.activeMedia) return;
    const data = this.activeMedia;
    const t = I18n.t();
    const isRtl = I18n.isRtl();

    this.tagsPopover.style.direction = isRtl ? 'rtl' : 'ltr';
    const rows =
      data.taggedUsers.length > 0
        ? data.taggedUsers
            .map(
              (u) => `
          <div class="pop-item">
            <a href="https://www.instagram.com/${encodeURIComponent(u.username)}/" target="_blank" rel="noopener">@${esc(u.username)}</a>
            <span class="tag-pill ${u.isHidden ? 'hidden' : ''}">
              ${u.isHidden ? t.tags.hidden : t.tags.visible}
            </span>
          </div>
        `
            )
            .join('')
        : `<div style="font-size:11px;color:#8e8e93;text-align:center;padding:8px 0;">${t.tags.noTags}</div>`;

    const metaParts: string[] = [];
    if (data.takenAt && SettingsManager.get().showExactTimestamps) {
      const dateStr = new Date(data.takenAt * 1000).toLocaleString(isRtl ? 'ar-EG' : 'en-US');
      metaParts.push(`<div class="meta-row">${Icons.clock}<span>${dateStr}</span></div>`);
    }
    if (data.audioTitle) {
      metaParts.push(`<div class="meta-row">${Icons.music}<span>${esc(data.audioTitle)}</span></div>`);
    }

    this.tagsPopover.innerHTML = `
      <div class="pop-header">
        <span>${t.tags.badgeTitle}</span>
        <span class="pop-user">${data.owner?.username ? '@' + esc(data.owner.username) : ''}</span>
      </div>
      <div class="pop-list">${rows}</div>
      ${metaParts.length > 0 ? `<div class="pop-meta">${metaParts.join('')}</div>` : ''}
    `;
  }

  private wakeCapsule(): void {
    this.capsule.classList.add('active');
    if (this.idleTimer !== null) {
      window.clearTimeout(this.idleTimer);
    }
    this.idleTimer = window.setTimeout(() => {
      if (!this.popoverOpen && !this.isDraggingVolume) {
        this.capsule.classList.remove('active');
      }
    }, 1800);
  }

  private syncControlsState(): void {
    const video = this.activeVideo;
    if (!video) return;

    this.speedBtn.textContent = `${video.playbackRate}x`;
    const vol = video.muted ? 0 : video.volume;
    this.volFill.style.width = `${Math.round(vol * 100)}%`;

    if (video.muted || vol === 0) {
      this.volBtn.innerHTML = Icons.volumeMute;
    } else if (vol < 0.5) {
      this.volBtn.innerHTML = Icons.volumeLow;
    } else {
      this.volBtn.innerHTML = Icons.volumeHigh;
    }
  }

  private isVideoOccluded(video: HTMLVideoElement, rect: DOMRect): boolean {
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;
    if (cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight) return true;

    const stack = document.elementsFromPoint(cx, cy).filter((el) => el !== this.host);
    const topEl = stack[0];
    if (!topEl) return false;

    // If an unrelated modal dialog (e.g. Share sheet, Likes modal, Comments modal) sits over the video, hide HUD
    const dialog = topEl.closest('[role="dialog"]');
    if (dialog && !dialog.contains(video)) {
      return true;
    }

    // Another player painted above this one: we are bound to a hidden/preloaded video
    const firstVideo = stack.find((el) => el instanceof HTMLVideoElement);
    return !!firstVideo && firstVideo !== video;
  }

  private startLoop(): void {
    const tick = () => {
      const settings = SettingsManager.get();
      const video = this.activeVideo;

      if (!settings.reelsScrubber || !video || !video.isConnected) {
        this.rootLayer.classList.remove('visible');
        this.rafId = requestAnimationFrame(tick);
        return;
      }

      const rect = video.getBoundingClientRect();
      const usable =
        VideoVisibility.isRendered(video) &&
        VideoVisibility.visibleRatio(video) >= 0.4 &&
        !this.isVideoOccluded(video, rect);

      if (!usable) {
        // Grace period: a transient failed check (re-render, overlay fade) must not blink the HUD
        const now = performance.now();
        if (!this.invisibleSince) this.invisibleSince = now;
        if (now - this.invisibleSince > 350 || !this.lastTargetRect) {
          this.rootLayer.classList.remove('visible');
        }
        this.rafId = requestAnimationFrame(tick);
        return;
      }
      this.invisibleSince = 0;
      this.lastTargetRect = rect;

      this.rootLayer.classList.add('visible');
      this.scrubberZone.style.display = Platform.current().scrubber ? '' : 'none';

      const isStory = location.pathname.startsWith('/stories/');
      const bottomOffset = isStory ? 66 : 0;

      // Position bottom scrubber strip strictly along video bottom edge
      const scrubberTop = Math.min(window.innerHeight - 22, rect.bottom - bottomOffset - 22);
      this.scrubberZone.style.left = `${rect.left + 8}px`;
      this.scrubberZone.style.width = `${Math.max(60, rect.width - 16)}px`;
      this.scrubberZone.style.top = `${scrubberTop}px`;

      // Position top-left subtle glass capsule
      const capsuleTop = Math.max(12, rect.top + (isStory ? 76 : 12));
      const capsuleLeft = rect.left + 12;
      this.capsule.style.left = `${capsuleLeft}px`;
      this.capsule.style.top = `${capsuleTop}px`;

      // Keep capsule subtly visible if hidden tags exist on this media
      const hasHidden = (this.activeMedia?.taggedUsers || []).some((u) => u.isHidden);
      this.capsule.classList.toggle('pinned', this.popoverOpen || (settings.detectHiddenMentions && hasHidden));

      if (this.popoverOpen) {
        this.tagsPopover.style.left = `${capsuleLeft}px`;
        this.tagsPopover.style.top = `${capsuleTop + 36}px`;
      }

      // Sync progress bar (60fps)
      const dur = this.getVideoDuration(video);
      if (!this.isDragging && dur > 0) {
        const pct = Math.max(0, Math.min(100, (video.currentTime / dur) * 100));
        this.playedFill.style.width = `${pct}%`;
        this.thumbDot.style.left = `${pct}%`;
        this.timeText.textContent = `${this.formatTime(video.currentTime)} / ${this.formatTime(dur)}`;

        if (video.buffered && video.buffered.length > 0) {
          const bufEnd = video.buffered.end(video.buffered.length - 1);
          this.bufferFill.style.width = `${Math.min(100, (bufEnd / dur) * 100)}%`;
        }
      }

      this.syncControlsState();
      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  private getVideoDuration(video: HTMLVideoElement): number {
    if (Number.isFinite(video.duration) && video.duration > 0) {
      return video.duration;
    }
    if (video.seekable && video.seekable.length > 0) {
      return video.seekable.end(video.seekable.length - 1);
    }
    return 0;
  }

  private formatTime(sec: number): string {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  }
}
