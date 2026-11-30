import { SettingsManager } from '../core/settings';
import { I18n } from '../core/i18n';
import { ThemeEngine } from '../modules/theme-engine';
import { VideoObserver } from '../core/video-observer';
import { KeyboardManager } from '../core/keyboard-manager';
import { FeedFilter } from '../modules/feed-filter';
import { ProfileEnhancer } from '../modules/profile-enhancer';
import { ImageDownloader } from '../modules/image-downloader';
import { MediaRegistry } from '../core/media-registry';
import { Diagnostics } from '../core/diagnostics';
import { Platform } from '../core/platform';
import { CreatorStudio } from '../ui/creator-studio';
import { StoryComposer } from '../ui/story-composer';
import { registerMcpHandlers } from '../mcp/handlers';
import { FloatingLauncher } from '../ui/floating-launcher';
import { PolicyRuntime } from '../policy/runtime';
import { FocusDmTools } from '../modules/extras/focus-dm-tools';
import { FeedTools } from '../modules/extras/feed-tools';
import { IgWeb, StorySeenMeta } from '../core/ig/web';
import { CommentBank } from '../radar/comment-bank';
import { RadarRuntime } from '../radar/runtime';
import { CommenterStoryViewer } from '../radar/story-viewer';
import { RadarPanel } from '../ui/radar-panel';
import { startBridgeContent } from '../sidepanel/bridge-content';
import { ExtractedMediaData, TabMessage, UserSettings } from '../types';

const STEALTH_KEY = '__instamod_stealth__';

/**
 * Hands the Ghost Mode flags to the MAIN-world interceptor, which is the only
 * place that can read request bodies. The localStorage copy lets the
 * interceptor know the state at document_start on the next page load,
 * before this script has even run.
 */
function pushStealthFlags(settings: UserSettings): void {
  const flags = { story: Boolean(settings.ghostModeStory), dm: Boolean(settings.ghostModeDM) };
  try {
    localStorage.setItem(STEALTH_KEY, JSON.stringify(flags));
  } catch {
    // Ignored
  }
  window.postMessage({ source: 'INSTAMOD_ISOLATED', action: 'STEALTH_FLAGS', data: flags }, '*');
}

function start(name: string, fn: () => void): void {
  try {
    fn();
  } catch (err) {
    Diagnostics.error(name, err);
  }
}

/**
 * Content script (ISOLATED world). Instagram gets every module; other
 * platforms get the generic layer (video HUD, AI, image download, panel).
 */
(async () => {
  const platform = Platform.current();
  const isInstagram = platform.id === 'instagram';

  if (isInstagram) {
    // Listen immediately for intercepted API metadata from the MAIN world
    window.addEventListener('message', (event) => {
      if (event.source !== window || !event.data || event.data.source !== 'INSTAMOD_MAIN') return;
      const { action, data } = event.data;
      if (action === 'MEDIA_DATA_CAPTURED' && data) {
        MediaRegistry.register(data as ExtractedMediaData);
        Diagnostics.bump('mediaCaptured');
        Diagnostics.set('interceptorAlive', true);
      } else if (action === 'GHOST_TRIGGERED') {
        Diagnostics.bump(data?.kind === 'dm' ? 'dmSeenBlocked' : 'storySeenBlocked');
        console.info(`[SocialMod] Ghost ${data?.kind === 'dm' ? 'DM' : 'Story'}: seen receipt blocked`);
      } else if (action === 'STORY_SEEN_META' && data?.docId) {
        IgWeb.rememberStorySeenMeta(data as StorySeenMeta);
      } else if (action === 'STORY_QUERY_META' && data?.docId) {
        IgWeb.rememberStoryQueryMeta(data as StorySeenMeta);
      } else if (action === 'PONG') {
        Diagnostics.set('interceptorAlive', true);
      }
    });
    window.postMessage({ source: 'INSTAMOD_ISOLATED', action: 'PING' }, '*');
  }

  // Popup / floating panel → this tab
  chrome.runtime.onMessage.addListener((message: TabMessage, _sender, sendResponse) => {
    switch (message?.action) {
      case 'GET_DIAGNOSTICS':
        sendResponse({ ...Diagnostics.snapshot(), platform: platform.id });
        return;
      case 'OPEN_STORY_COMPOSER':
        if (!isInstagram) {
          sendResponse({ ok: false, error: 'not_instagram' });
          return;
        }
        FloatingLauncher.close();
        StoryComposer.open();
        sendResponse({ ok: true });
        return;
      case 'OPEN_STUDIO':
        if (!isInstagram) {
          sendResponse({ ok: false, error: 'not_instagram' });
          return;
        }
        FloatingLauncher.close();
        CreatorStudio.open(message.mode);
        sendResponse({ ok: true });
        return;
      case 'OPEN_RADAR_PANEL':
        if (!isInstagram) {
          sendResponse({ ok: false, error: 'not_instagram' });
          return;
        }
        FloatingLauncher.close();
        RadarPanel.open(message.tab);
        sendResponse({ ok: true });
        return;
      case 'CLOSE_FLOATING_PANEL':
        FloatingLauncher.close();
        sendResponse({ ok: true });
        return;
    }
  });

  let settings: UserSettings;
  try {
    settings = await SettingsManager.init();
  } catch (err) {
    Diagnostics.error('Settings', err);
    return;
  }
  I18n.setLanguage(settings.language);
  start('BridgeContent', () => startBridgeContent(platform.id));

  // Other platforms can be switched off individually
  if (!isInstagram && !settings.platforms?.[platform.id as keyof UserSettings['platforms']]) return;

  if (isInstagram) {
    ThemeEngine.applyTheme(settings.theme, settings.customCss);
    ThemeEngine.applyFocusMode(settings.hideReelsTab, settings.hideExploreTab);
    pushStealthFlags(settings);
  }

  SettingsManager.onChange((next) => {
    I18n.setLanguage(next.language);
    if (isInstagram) {
      ThemeEngine.applyTheme(next.theme, next.customCss);
      ThemeEngine.applyFocusMode(next.hideReelsTab, next.hideExploreTab);
      pushStealthFlags(next);
    }
  });

  start('VideoObserver', () => VideoObserver.init());
  start('KeyboardManager', () => KeyboardManager.init());
  start('ImageDownloader', () => ImageDownloader.init());
  start('FloatingLauncher', () => FloatingLauncher.init());
  // Music filter, content shield, Explore/feed control (decides per platform itself)
  start('PolicyRuntime', () => PolicyRuntime.init());

  if (isInstagram) {
    start('FeedFilter', () => FeedFilter.init());
    start('ProfileEnhancer', () => ProfileEnhancer.init());
    start('StoryComposer', () => StoryComposer.init());
    start('McpHandlers', () => registerMcpHandlers());
    // Beegram-inspired: Reels lock, quiet hours, DM voice download, nicknames, chat background
    start('FocusDmTools', () => FocusDmTools.init());
    // Beegram-inspired: confirmations, hold-to-speed, inline insights, story expiry, profile & comment tools
    start('FeedTools', () => FeedTools.init());
    // AI Post Radar + Comment Training Bank + Commenters Story Viewer + Smart AI Auto-Comment
    start('CommentBank', () => { void CommentBank.init(); });
    start('CommenterStoryViewer', () => { void CommenterStoryViewer.init(); });
    start('RadarRuntime', () => RadarRuntime.init());
    start('RadarPanel', () => RadarPanel.init());
  }
})();
