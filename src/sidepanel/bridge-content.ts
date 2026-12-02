import {
  cancelPageAiInsights,
  downloadFocusedMediaInPage,
  getPageAiInsightsStatus,
  runPageAiInsights,
} from '../ai/page-insights';
import { Diagnostics } from '../core/diagnostics';
import { IgWeb } from '../core/ig/web';
import { MediaRegistry } from '../core/media-registry';
import { SettingsManager } from '../core/settings';
import { VideoObserver } from '../core/video-observer';
import { findHeaderName, findMessagesScroller, threadId as getDmThreadId } from '../modules/extras/dm/thread';
import { ProfileTools } from '../modules/extras/feed/profile-tools';
import { RadarAnalyzer } from '../radar/analyzer';
import { RadarLiveStatus, RadarRuntime } from '../radar/runtime';
import { CommentLiker } from '../radar/comment-liker';
import { CommenterStoryViewer } from '../radar/story-viewer';
import { RadarVault } from '../radar/vault';
import type { AiAction, PlatformId, RadarCommentStyle } from '../types';
import { CreatorStudio } from '../ui/creator-studio';
import { FloatingLauncher } from '../ui/floating-launcher';
import { StoryComposer } from '../ui/story-composer';
import {
  BRIDGE_PORT_NAME,
  BridgeCallMessage,
  BridgeContextPayload,
  BridgeEventMap,
  BridgeEventTopic,
  BridgeFocusedMedia,
  BridgeMethod,
  BridgePageKind,
  BridgeRadarStatus,
} from './bridge-types';

const IG_RESERVED = new Set([
  'accounts',
  'about',
  'legal',
  'developer',
  'direct',
  'explore',
  'p',
  'reel',
  'reels',
  'stories',
  'tv',
  'challenge',
  'archive',
  'your_activity',
  'settings',
  'emails',
  'oauth',
  'web',
  'api',
]);

const WHITELISTED_METHODS = new Set<BridgeMethod>([
  'radar.scanCurrent',
  'radar.rescan',
  'radar.sendComment',
  'radar.harvest',
  'radar.changeNiche',
  'radar.regenerateComments',
  'radar.pickComment',
  'radar.cancelPendingAuto',
  'radar.sendPendingNow',
  'stories.resolveTarget',
  'stories.start',
  'stories.pause',
  'stories.resume',
  'stories.stop',
  'stories.clearLog',
  'stories.stopAll',
  'stories.startUsers',
  'stories.queueRemove',
  'stories.queueClear',
  'stories.queueResume',
  'likes.start',
  'likes.pause',
  'likes.resume',
  'likes.stop',
  'likes.stopAll',
  'likes.queueRemove',
  'likes.queueClear',
  'likes.queueResume',
  'studio.open',
  'composer.open',
  'profile.copy',
  'profile.export',
  'profile.stopExport',
  'ai.run',
  'ai.cancel',
  'media.downloadFocused',
  'diagnostics.subscribe',
]);

const connectedPorts = new Set<chrome.runtime.Port>();
const diagPorts = new Set<chrome.runtime.Port>();
const extraHandlers = new Map<BridgeMethod, (args: unknown[]) => Promise<unknown> | unknown>();

let started = false;
let currentPlatform: PlatformId = 'instagram';
let diagTimer: ReturnType<typeof setInterval> | null = null;
let lastContextJson = '';

export function registerExtraBridgeHandler(
  method: BridgeMethod,
  handler: (args: unknown[]) => Promise<unknown> | unknown
): void {
  extraHandlers.set(method, handler);
}

export function emitBridgeEvent<T extends BridgeEventTopic>(
  topic: T,
  payload: BridgeEventMap[T],
  onlyPort?: chrome.runtime.Port
): void {
  const msg = { kind: 'event' as const, topic, payload };
  if (onlyPort) {
    try {
      onlyPort.postMessage(msg);
    } catch {
      // Port closed
    }
    return;
  }
  for (const p of connectedPorts) {
    try {
      p.postMessage(msg);
    } catch {
      connectedPorts.delete(p);
      diagPorts.delete(p);
    }
  }
}

function sanitizeRadarStatus(s: RadarLiveStatus): BridgeRadarStatus {
  return {
    phase: s.phase,
    dwellProgress: s.dwellProgress,
    scanningKey: s.scanningKey,
    activeReport: s.activeReport ? JSON.parse(JSON.stringify(s.activeReport)) : null,
    focusedMedia: s.focusedMedia ? { ...s.focusedMedia } : null,
    lastNewTools: s.lastNewTools,
    lastHarvest: s.lastHarvest ? { ...s.lastHarvest } : undefined,
    error: s.error,
    aiConnected: s.aiConnected,
    pendingAuto: s.pendingAuto
      ? {
          report: JSON.parse(JSON.stringify(s.pendingAuto.report)),
          text: s.pendingAuto.text,
          style: s.pendingAuto.style,
          totalMs: s.pendingAuto.totalMs,
          remainingMs: s.pendingAuto.remainingMs,
        }
      : null,
  };
}

function computeContext(): BridgeContextPayload {
  const path = location.pathname || '/';
  const isInstagram = currentPlatform === 'instagram';
  if (!isInstagram) {
    return {
      platform: currentPlatform,
      path,
      kind: 'other',
      isInstagram: false,
      signedIn: false,
    };
  }

  const signedIn = Boolean(IgWeb.myId());
  const segs = path.split('/').filter(Boolean);
  let kind: BridgePageKind = 'feed';
  let username: string | undefined;
  let tid: string | undefined;
  let threadName: string | undefined;

  if (segs.length === 0) {
    kind = 'feed';
  } else {
    const first = segs[0];
    if (first === 'p' || first === 'tv') {
      kind = 'post';
    } else if (first === 'reel' || first === 'reels') {
      kind = 'reel';
    } else if (first === 'stories') {
      kind = 'stories';
      if (segs[1] && segs[1] !== 'highlights') username = segs[1];
    } else if (first === 'explore') {
      kind = document.querySelector('[role="dialog"] article') ? 'post' : 'explore';
    } else if (first === 'direct') {
      kind = 'dm';
      tid = getDmThreadId(path) || undefined;
      if (tid) {
        const scroller = findMessagesScroller();
        const header = scroller ? findHeaderName(scroller) : null;
        if (header) {
          threadName =
            (header.getAttribute('data-instamod-nick-orig') ?? header.textContent ?? '').trim() ||
            undefined;
        }
      }
    } else if (segs.length >= 2 && (segs[1] === 'p' || segs[1] === 'reel')) {
      kind = segs[1] === 'reel' ? 'reel' : 'post';
      username = first;
    } else if (!IG_RESERVED.has(first.toLowerCase()) && /^[A-Za-z0-9._]{1,30}$/.test(first)) {
      kind = 'profile';
      username = first;
    } else {
      kind = 'other';
    }
  }

  if ((kind === 'post' || kind === 'reel' || kind === 'feed') && !username) {
    const focusedOwner = RadarRuntime.getStatus().focusedMedia?.ownerUsername;
    if (focusedOwner && focusedOwner !== 'instagram') {
      username = focusedOwner;
    }
  }

  return {
    platform: currentPlatform,
    path,
    kind,
    username,
    threadId: tid,
    threadName,
    isInstagram: true,
    signedIn,
  };
}

function resolveStoriesTargetInPage(): BridgeFocusedMedia | null {
  const live = RadarRuntime.resolveCurrentTarget();
  if (live) {
    const kindPath = live.media.mediaType === 'video' ? 'reel' : 'p';
    const idOrCode = live.media.shortcode || live.media.id;
    if (idOrCode) {
      return {
        key: live.key,
        idOrCode,
        shortcode: live.media.shortcode,
        postUrl: live.media.shortcode
          ? `https://www.instagram.com/${kindPath}/${live.media.shortcode}/`
          : location.href,
        ownerUsername: live.media.owner?.username || 'instagram',
        mediaType: live.media.mediaType,
      };
    }
  }

  const st = RadarRuntime.getStatus();
  if (st.focusedMedia?.idOrCode) {
    return { ...st.focusedMedia };
  }

  const rep = st.activeReport;
  if (rep && (rep.shortcode || rep.mediaId)) {
    return {
      key: rep.key,
      idOrCode: rep.shortcode || rep.mediaId,
      shortcode: rep.shortcode,
      postUrl: rep.postUrl,
      ownerUsername: rep.ownerUsername,
      mediaType: rep.mediaType,
    };
  }

  return null;
}

function updateDiagPolling(): void {
  if (diagPorts.size > 0 && !diagTimer) {
    diagTimer = setInterval(() => {
      if (diagPorts.size === 0) {
        updateDiagPolling();
        return;
      }
      const snap = { ...Diagnostics.snapshot(), platform: currentPlatform };
      for (const p of diagPorts) {
        emitBridgeEvent('diagnostics', snap, p);
      }
    }, 1000);
  } else if (diagPorts.size === 0 && diagTimer) {
    clearInterval(diagTimer);
    diagTimer = null;
  }
}

async function dispatchMethod(
  port: chrome.runtime.Port,
  method: BridgeMethod,
  args: unknown[]
): Promise<unknown> {
  if (!WHITELISTED_METHODS.has(method)) {
    throw new Error(`Unsupported bridge method: ${String(method)}`);
  }

  if (method === 'diagnostics.subscribe') {
    const on = Boolean(args[0]);
    if (on) {
      diagPorts.add(port);
      emitBridgeEvent('diagnostics', { ...Diagnostics.snapshot(), platform: currentPlatform }, port);
    } else {
      diagPorts.delete(port);
    }
    updateDiagPolling();
    return { subscribed: on };
  }

  if (extraHandlers.has(method)) {
    return await extraHandlers.get(method)!(args);
  }

  // Cross-platform methods (work on Instagram, X, Facebook, YouTube, TikTok)
  if (method === 'ai.run') {
    const [action, question] = args as [AiAction, string | undefined];
    return await runPageAiInsights(
      currentPlatform,
      action,
      typeof question === 'string' ? question : undefined
    );
  }

  if (method === 'ai.cancel') {
    cancelPageAiInsights();
    return { ok: true };
  }

  if (method === 'media.downloadFocused') {
    return await downloadFocusedMediaInPage(currentPlatform);
  }

  if (currentPlatform !== 'instagram') {
    throw new Error('Please sign in to Instagram first.');
  }

  switch (method) {
    case 'radar.scanCurrent': {
      const target = RadarRuntime.resolveCurrentTarget();
      if (!target) throw new Error('Post not found.');
      return await RadarRuntime.scanPost(target.media, target.el, 'manual', true);
    }

    case 'radar.rescan': {
      const reportKey = String(args[0] || '');
      const target = RadarRuntime.resolveCurrentTarget();
      if (target && (!reportKey || target.key === reportKey)) {
        return await RadarRuntime.scanPost(target.media, target.el, 'manual', true);
      }
      const prev = reportKey ? RadarVault.getReport(reportKey) : RadarRuntime.getStatus().activeReport;
      if (!prev) throw new Error('Post not found.');
      const fallbackMedia =
        (prev.shortcode && MediaRegistry.getByCode(prev.shortcode)) ||
        MediaRegistry.getById(prev.mediaId);
      if (fallbackMedia) {
        return await RadarRuntime.scanPost(fallbackMedia, target?.el || null, 'manual', true);
      }
      const ctrlVideo = VideoObserver.getActiveController()?.getVideo() || null;
      if (ctrlVideo) {
        const media = MediaRegistry.resolveForVideo(ctrlVideo);
        return await RadarRuntime.scanPost(media, ctrlVideo, 'manual', true);
      }
      throw new Error('Post not found.');
    }

    case 'radar.sendComment': {
      const [reportKey, text, style] = args as [string, string, RadarCommentStyle];
      const rep = RadarVault.getReport(reportKey) || RadarRuntime.getStatus().activeReport;
      if (!rep) throw new Error('Post not found.');
      const res = await RadarRuntime.sendComment(rep, String(text || ''), style || 'auto', 'manual');
      if (!res.ok) throw new Error(res.error || 'Comment text cannot be empty.');
      return { ok: true };
    }

    case 'radar.harvest': {
      const [reportKey, nicheId] = args as [string, string | undefined];
      const rep = RadarVault.getReport(reportKey) || RadarRuntime.getStatus().activeReport;
      if (!rep) throw new Error('Post not found.');
      const res = await RadarRuntime.harvestPostComments(rep, nicheId, 3, 75);
      if (!res.ok) throw new Error(res.error || 'Failed to load comments.');
      return res;
    }

    case 'radar.changeNiche': {
      const [reportKey, nicheId] = args as [string, string];
      const rep = RadarVault.getReport(reportKey) || RadarRuntime.getStatus().activeReport;
      if (!rep) throw new Error('Post not found.');
      return await RadarRuntime.changeReportNiche(rep, String(nicheId || 'general'));
    }

    case 'radar.regenerateComments': {
      const [reportKey, style] = args as [string, RadarCommentStyle];
      const rep = RadarVault.getReport(reportKey) || RadarRuntime.getStatus().activeReport;
      if (!rep) throw new Error('Post not found.');
      const lang = SettingsManager.get().language;
      const regen = await RadarAnalyzer.regenerateComments(rep, style || 'auto', lang, rep.nicheId);
      const updated = {
        ...rep,
        comments: regen.comments,
        trainedExamplesUsed: regen.trainedExamplesUsed,
      };
      await RadarVault.saveReport(updated);
      return updated;
    }

    case 'radar.pickComment': {
      const [reportKey, style] = args as [string, RadarCommentStyle];
      const rep = RadarVault.getReport(reportKey) || RadarRuntime.getStatus().activeReport;
      if (!rep) throw new Error('Post not found.');
      return RadarRuntime.pickCommentForStyle(rep, style || 'auto');
    }

    case 'radar.cancelPendingAuto': {
      RadarRuntime.cancelPendingAuto();
      return { ok: true };
    }

    case 'radar.sendPendingNow': {
      const pending = RadarRuntime.getStatus().pendingAuto;
      if (!pending) return { ok: false };
      const res = await RadarRuntime.sendComment(
        pending.report,
        pending.text,
        pending.style,
        'manual'
      );
      if (!res.ok) throw new Error(res.error || 'AI request failed');
      return { ok: true };
    }

    case 'stories.resolveTarget': {
      return resolveStoriesTargetInPage();
    }

    case 'stories.start': {
      const rawOpts = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as {
        delaySeconds?: number;
      };
      const target = resolveStoriesTargetInPage();
      if (!target) throw new Error('Post not found.');
      const delay =
        typeof rawOpts.delaySeconds === 'number' && Number.isFinite(rawOpts.delaySeconds)
          ? Math.max(0, Math.min(60, rawOpts.delaySeconds))
          : undefined;
      const queued = await CommenterStoryViewer.enqueue({
        idOrCode: target.idOrCode,
        shortcode: target.shortcode,
        postUrl: target.postUrl,
        ownerUsername: target.ownerUsername,
        delaySeconds: delay,
      });
      return { started: queued.position === 0 && !queued.duplicate, ...queued, target };
    }

    case 'stories.pause': {
      CommenterStoryViewer.pause();
      return { ok: true };
    }

    case 'stories.resume': {
      CommenterStoryViewer.resume();
      return { ok: true };
    }

    case 'stories.stop': {
      CommenterStoryViewer.stop();
      return { ok: true };
    }

    case 'stories.clearLog': {
      await CommenterStoryViewer.clearLog();
      return { ok: true };
    }

    case 'stories.startUsers': {
      const raw = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as { usernames?: unknown; lab?: unknown };
      const usernames = (Array.isArray(raw.usernames) ? raw.usernames : [])
        .map((u) => String(u || '').trim().replace(/^@/, '').toLowerCase())
        .filter((u) => /^[a-z0-9._]{1,30}$/.test(u))
        .slice(0, 50);
      if (!usernames.length) throw new Error('Invalid username.');
      const queued = await CommenterStoryViewer.enqueue({
        idOrCode: `users:${usernames.join(',')}`,
        usernames,
        lab: raw.lab === true,
        slidesPerAccount: raw.lab === true ? 0 : undefined,
      });
      return { started: queued.position === 0 && !queued.duplicate, ...queued };
    }

    case 'stories.stopAll': {
      CommenterStoryViewer.stopAll();
      return { ok: true };
    }

    case 'stories.queueRemove': {
      CommenterStoryViewer.queueRemove(String(args[0] || ''));
      return { ok: true };
    }

    case 'stories.queueClear': {
      CommenterStoryViewer.queueClear();
      return { ok: true };
    }

    case 'stories.queueResume': {
      CommenterStoryViewer.queueResume();
      return { ok: true };
    }

    case 'likes.start': {
      const rawOpts = (args[0] && typeof args[0] === 'object' ? args[0] : {}) as { limit?: number };
      const target = resolveStoriesTargetInPage();
      if (!target) throw new Error('Post not found.');
      const fallback = SettingsManager.get().radar?.commentLikeLimit ?? 100;
      const limit =
        typeof rawOpts.limit === 'number' && Number.isFinite(rawOpts.limit) ? Math.max(0, Math.round(rawOpts.limit)) : fallback;
      const queued = CommentLiker.enqueue({
        idOrCode: target.idOrCode,
        shortcode: target.shortcode,
        postUrl: target.postUrl,
        ownerUsername: target.ownerUsername,
        limit,
      });
      return { started: queued.position === 0 && !queued.duplicate, ...queued, target };
    }

    case 'likes.pause': {
      CommentLiker.pause();
      return { ok: true };
    }

    case 'likes.resume': {
      CommentLiker.resume();
      return { ok: true };
    }

    case 'likes.stop': {
      CommentLiker.stop();
      return { ok: true };
    }

    case 'likes.stopAll': {
      CommentLiker.stopAll();
      return { ok: true };
    }

    case 'likes.queueRemove': {
      CommentLiker.queueRemove(String(args[0] || ''));
      return { ok: true };
    }

    case 'likes.queueClear': {
      CommentLiker.queueClear();
      return { ok: true };
    }

    case 'likes.queueResume': {
      CommentLiker.queueResume();
      return { ok: true };
    }

    case 'studio.open': {
      const mode = args[0];
      if (mode !== 'post' && mode !== 'reel' && mode !== 'viewers') {
        throw new Error('Invalid Studio mode');
      }
      FloatingLauncher.close();
      CreatorStudio.open(mode);
      return { ok: true };
    }

    case 'composer.open': {
      FloatingLauncher.close();
      StoryComposer.open();
      return { ok: true };
    }

    case 'profile.copy': {
      const field = args[0];
      if (field !== 'username' && field !== 'name' && field !== 'bio') {
        throw new Error('Invalid profile field');
      }
      return await ProfileTools.copyField(field);
    }

    case 'profile.export': {
      const kind = args[0];
      if (kind !== 'followers' && kind !== 'following') {
        throw new Error('Invalid export kind');
      }
      return await ProfileTools.exportFromBridge(kind);
    }

    case 'profile.stopExport': {
      ProfileTools.stopExportFromBridge();
      return { ok: true };
    }

    default:
      throw new Error(`Method not available yet: ${method}`);
  }
}

export function startBridgeContent(platformId: PlatformId): void {
  if (started) return;
  started = true;
  currentPlatform = platformId;

  // SPA context polling (500ms) + history popstate
  const checkContext = () => {
    if (connectedPorts.size === 0) return;
    const ctx = computeContext();
    const encoded = JSON.stringify(ctx);
    if (encoded !== lastContextJson) {
      lastContextJson = encoded;
      emitBridgeEvent('context', ctx);
    }
  };
  setInterval(checkContext, 500);
  window.addEventListener('popstate', checkContext);

  if (platformId === 'instagram') {
    // Throttle high-frequency radar.status updates to <= 5 updates/sec (200ms)
    let lastRadarPushAt = 0;
    let lastRadarPhase = '';
    let hadPendingAuto = false;
    let radarThrottleTimer: ReturnType<typeof setTimeout> | null = null;
    let pendingRadarSnap: BridgeRadarStatus | null = null;

    const flushRadar = () => {
      radarThrottleTimer = null;
      if (!pendingRadarSnap || connectedPorts.size === 0) return;
      lastRadarPushAt = Date.now();
      lastRadarPhase = pendingRadarSnap.phase;
      hadPendingAuto = Boolean(pendingRadarSnap.pendingAuto);
      emitBridgeEvent('radar.status', pendingRadarSnap);
      pendingRadarSnap = null;
      checkContext();
    };

    RadarRuntime.onStatus((s) => {
      if (connectedPorts.size === 0) return;
      pendingRadarSnap = sanitizeRadarStatus(s);
      const now = Date.now();
      const urgent =
        s.phase !== lastRadarPhase || Boolean(s.pendingAuto) !== hadPendingAuto;
      const elapsed = now - lastRadarPushAt;
      if (urgent || elapsed >= 200) {
        if (radarThrottleTimer) {
          clearTimeout(radarThrottleTimer);
          radarThrottleTimer = null;
        }
        flushRadar();
      } else if (!radarThrottleTimer) {
        radarThrottleTimer = setTimeout(flushRadar, 200 - elapsed);
      }
    });

    // Stories status & log push
    let lastStoryPushAt = 0;
    let lastStoryPhase = '';
    let storyThrottleTimer: ReturnType<typeof setTimeout> | null = null;

    CommenterStoryViewer.onStatus((st) => {
      if (connectedPorts.size === 0) return;
      const now = Date.now();
      const urgent = st.phase !== lastStoryPhase;
      const elapsed = now - lastStoryPushAt;
      const sendNow = () => {
        storyThrottleTimer = null;
        lastStoryPushAt = Date.now();
        lastStoryPhase = CommenterStoryViewer.getStatus().phase;
        emitBridgeEvent('stories.status', JSON.parse(JSON.stringify(CommenterStoryViewer.getStatus())));
      };
      if (urgent || elapsed >= 180) {
        if (storyThrottleTimer) {
          clearTimeout(storyThrottleTimer);
          storyThrottleTimer = null;
        }
        sendNow();
      } else if (!storyThrottleTimer) {
        storyThrottleTimer = setTimeout(sendNow, 180 - elapsed);
      }
    });

    CommenterStoryViewer.onLogChange(() => {
      if (connectedPorts.size === 0) return;
      emitBridgeEvent('stories.log', JSON.parse(JSON.stringify(CommenterStoryViewer.getLog())));
    });

    // Comment liker status push (likes are seconds apart, so no throttling needed)
    CommentLiker.init();
    CommentLiker.onStatus((st) => {
      if (connectedPorts.size === 0) return;
      emitBridgeEvent('likes.status', JSON.parse(JSON.stringify(st)));
    });
  }

  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== BRIDGE_PORT_NAME) return;
    connectedPorts.add(port);

    // Push immediate snapshot to the newly connected Side Panel
    const ctx = computeContext();
    lastContextJson = JSON.stringify(ctx);
    emitBridgeEvent('context', ctx, port);
    emitBridgeEvent('ai.run', getPageAiInsightsStatus(), port);

    if (platformId === 'instagram') {
      emitBridgeEvent('radar.status', sanitizeRadarStatus(RadarRuntime.getStatus()), port);
      emitBridgeEvent('stories.status', JSON.parse(JSON.stringify(CommenterStoryViewer.getStatus())), port);
      emitBridgeEvent('stories.log', JSON.parse(JSON.stringify(CommenterStoryViewer.getLog())), port);
      emitBridgeEvent('likes.status', JSON.parse(JSON.stringify(CommentLiker.getStatus())), port);
      emitBridgeEvent('profileTools.status', ProfileTools.getBridgeStatus(), port);
    }

    port.onMessage.addListener((raw: BridgeCallMessage) => {
      if (!raw || raw.kind !== 'call' || typeof raw.id !== 'number') return;
      const callId = raw.id;
      Promise.resolve()
        .then(() => dispatchMethod(port, raw.method, Array.isArray(raw.args) ? raw.args : []))
        .then((value) => {
          try {
            port.postMessage({ kind: 'result', id: callId, ok: true, value });
          } catch {
            // Port closed before reply
          }
        })
        .catch((err: any) => {
          try {
            port.postMessage({
              kind: 'result',
              id: callId,
              ok: false,
              error: err?.message || String(err),
            });
          } catch {
            // Port closed before reply
          }
        });
    });

    port.onDisconnect.addListener(() => {
      connectedPorts.delete(port);
      if (diagPorts.delete(port)) {
        updateDiagPolling();
      }
    });
  });
}
