import type { CommentLikerStatus, StoryViewerStatus, ViewedStoryLogEntry } from '../radar/story-note';
import type { RadarReport } from '../radar/types';
import type {
  AiAction,
  AiSource,
  DiagnosticsSnapshot,
  PlatformId,
  RadarCommentStyle,
} from '../types';

export const BRIDGE_PORT_NAME = 'socialmod-panel';

export type BridgePageKind =
  | 'post'
  | 'reel'
  | 'profile'
  | 'dm'
  | 'feed'
  | 'explore'
  | 'stories'
  | 'other';

export interface BridgeContextPayload {
  platform: PlatformId;
  path: string;
  kind: BridgePageKind;
  username?: string;
  threadId?: string;
  threadName?: string;
  isInstagram: boolean;
  signedIn: boolean;
}

export interface BridgeFocusedMedia {
  key: string;
  idOrCode: string;
  shortcode?: string;
  postUrl: string;
  ownerUsername: string;
  mediaType: 'image' | 'video' | 'carousel';
}

export interface BridgePendingAuto {
  report: RadarReport;
  text: string;
  style: RadarCommentStyle;
  totalMs: number;
  remainingMs: number;
}

export interface BridgeRadarStatus {
  phase: 'idle' | 'dwelling' | 'scanning' | 'ready' | 'error';
  dwellProgress: number;
  scanningKey?: string;
  activeReport: RadarReport | null;
  focusedMedia?: BridgeFocusedMedia | null;
  lastNewTools: number;
  lastHarvest?: { key: string; added: number; nicheId: string; at: number };
  error?: string;
  aiConnected: boolean;
  pendingAuto: BridgePendingAuto | null;
}

export type BridgeDiagnosticsPayload = DiagnosticsSnapshot & { platform: PlatformId };

export type BridgeAiRunStatus =
  | { state: 'idle' }
  | { state: 'sampling_frames'; done?: number; total?: number }
  | { state: 'extracting_audio' }
  | { state: 'transcribing' }
  | { state: 'thinking'; action: AiAction }
  | {
      state: 'done';
      action: AiAction;
      text: string;
      via: string;
      input: 'video' | 'frames' | 'text';
      framesCount?: number;
      reason?: string;
      sources: AiSource[];
      transcript?: string;
      transcriptVia?: string;
      at: number;
    }
  | { state: 'error'; error: string };

export type BridgeProfileToolsStatus =
  | { state: 'idle' }
  | { state: 'exporting'; kind: 'followers' | 'following'; count: number }
  | { state: 'done'; kind: 'followers' | 'following'; count: number; warning?: string }
  | { state: 'empty'; warning?: string }
  | { state: 'error'; error: string };

export interface BridgeEventMap {
  context: BridgeContextPayload;
  'radar.status': BridgeRadarStatus;
  'stories.status': StoryViewerStatus;
  'stories.log': ViewedStoryLogEntry[];
  'likes.status': CommentLikerStatus;
  diagnostics: BridgeDiagnosticsPayload;
  'ai.run': BridgeAiRunStatus;
  'profileTools.status': BridgeProfileToolsStatus;
}

export type BridgeEventTopic = keyof BridgeEventMap;

export type BridgeMethod =
  | 'radar.scanCurrent'
  | 'radar.rescan'
  | 'radar.sendComment'
  | 'radar.harvest'
  | 'radar.changeNiche'
  | 'radar.regenerateComments'
  | 'radar.pickComment'
  | 'radar.cancelPendingAuto'
  | 'radar.sendPendingNow'
  | 'stories.resolveTarget'
  | 'stories.start'
  | 'stories.pause'
  | 'stories.resume'
  | 'stories.stop'
  | 'stories.clearLog'
  | 'stories.stopAll'
  | 'stories.startUsers'
  | 'stories.queueRemove'
  | 'stories.queueClear'
  | 'stories.queueResume'
  | 'likes.start'
  | 'likes.pause'
  | 'likes.resume'
  | 'likes.stop'
  | 'likes.stopAll'
  | 'likes.queueRemove'
  | 'likes.queueClear'
  | 'likes.queueResume'
  | 'studio.open'
  | 'composer.open'
  | 'profile.copy'
  | 'profile.export'
  | 'profile.stopExport'
  | 'ai.run'
  | 'ai.cancel'
  | 'media.downloadFocused'
  | 'diagnostics.subscribe';

export interface BridgeCallMessage {
  kind: 'call';
  id: number;
  method: BridgeMethod;
  args?: unknown[];
}

export interface BridgeResultMessage {
  kind: 'result';
  id: number;
  ok: boolean;
  value?: unknown;
  error?: string;
}

export interface BridgeEventMessage<T extends BridgeEventTopic = BridgeEventTopic> {
  kind: 'event';
  topic: T;
  payload: BridgeEventMap[T];
}

export type BridgePageToPanelMessage = BridgeResultMessage | BridgeEventMessage;
