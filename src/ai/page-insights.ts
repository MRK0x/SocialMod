import { AiEngine } from '../core/ai-engine';
import { FrameCapture } from '../core/frame-capture';
import { I18n } from '../core/i18n';
import { MediaRegistry } from '../core/media-registry';
import { MlClient } from '../core/ml-client';
import { SettingsManager } from '../core/settings';
import { VideoObserver } from '../core/video-observer';
import { RadarRuntime } from '../radar/runtime';
import { emitBridgeEvent } from '../sidepanel/bridge-content';
import type { BridgeAiRunStatus } from '../sidepanel/bridge-types';
import type { AiAction, ExtractedMediaData, PlatformId } from '../types';
import { PlayerHud } from '../ui/scrubber-bar';

let currentStatus: BridgeAiRunStatus = { state: 'idle' };
let activeRunId = 0;

function setAiStatus(next: BridgeAiRunStatus): void {
  currentStatus = next;
  emitBridgeEvent('ai.run', next);
}

export function getPageAiInsightsStatus(): BridgeAiRunStatus {
  return currentStatus;
}

export function cancelPageAiInsights(): void {
  activeRunId++;
  if (
    currentStatus.state === 'sampling_frames' ||
    currentStatus.state === 'extracting_audio' ||
    currentStatus.state === 'transcribing' ||
    currentStatus.state === 'thinking'
  ) {
    setAiStatus({ state: 'idle' });
  }
}

function resolveFocusedTarget(
  platform: PlatformId
): { media: ExtractedMediaData; video: HTMLVideoElement | null } | null {
  const activeCtrl = VideoObserver.getActiveController();
  const activeVideo = activeCtrl?.getVideo() || null;
  if (activeVideo && activeVideo.isConnected) {
    return {
      media: MediaRegistry.resolveForVideo(activeVideo),
      video: activeVideo,
    };
  }

  if (platform === 'instagram') {
    const target = RadarRuntime.resolveCurrentTarget();
    if (target) {
      const innerVideo =
        target.el instanceof HTMLVideoElement
          ? target.el
          : target.el?.querySelector<HTMLVideoElement>('video') || null;
      return {
        media: target.media,
        video: innerVideo,
      };
    }
  }

  const anyVisibleVideo = Array.from(document.querySelectorAll('video')).find((v) => {
    const r = v.getBoundingClientRect();
    return r.width >= 120 && r.height >= 120 && r.bottom > 0 && r.top < window.innerHeight;
  });
  if (anyVisibleVideo) {
    return {
      media: MediaRegistry.resolveForVideo(anyVisibleVideo),
      video: anyVisibleVideo,
    };
  }

  return null;
}

export async function runPageAiInsights(
  platform: PlatformId,
  action: AiAction,
  question?: string
): Promise<BridgeAiRunStatus> {
  const target = resolveFocusedTarget(platform);
  if (!target) {
    const errMsg = 'Focus any video or post on the page first.';
    setAiStatus({ state: 'error', error: errMsg });
    throw new Error(errMsg);
  }

  const runId = ++activeRunId;
  const { media, video } = target;
  const settings = SettingsManager.get();

  try {
    let transcript: string | undefined;
    let transcriptVia: string | undefined;

    if (action === 'transcript_sources') {
      let wavBase64: string | undefined;
      if (!media.subtitlesUrl) {
        if (!media.videoUrl) {
          throw new Error(
            'The original video link has not been captured yet. Scroll away and back, or reload, then try again.'
          );
        }
        setAiStatus({ state: 'extracting_audio' });
        const audio = await MlClient.extractAudio(media.videoUrl, 180);
        if (runId !== activeRunId) return currentStatus;
        wavBase64 = audio.wavBase64;
      }

      setAiStatus({ state: 'transcribing' });
      const res = await chrome.runtime.sendMessage({
        action: 'AI_TRANSCRIBE',
        request: { wavBase64, subtitlesUrl: media.subtitlesUrl, lang: I18n.getLanguage() },
      });
      if (runId !== activeRunId) return currentStatus;
      if (!res?.ok) throw new Error(res?.error || 'Transcription failed');
      transcript = res.result?.transcript;
      transcriptVia = res.result?.via;
    }

    let frames: string[] | undefined;
    if (AiEngine.isVisualAction(action) && settings.ai.videoVision && video && video.isConnected) {
      setAiStatus({ state: 'sampling_frames', done: 0, total: 10 });
      frames = await FrameCapture.sample(video, 10, 640, (done, total) => {
        if (runId === activeRunId) {
          setAiStatus({ state: 'sampling_frames', done, total });
        }
      });
      if (runId !== activeRunId) return currentStatus;
    }

    setAiStatus({ state: 'thinking', action });
    const result = await AiEngine.analyze(action, media, settings.ai, settings.language, {
      frames,
      videoUrl: media.videoUrl,
      question,
      durationSec: video && Number.isFinite(video.duration) ? video.duration : undefined,
      transcript,
    });
    if (runId !== activeRunId) return currentStatus;

    const doneState: BridgeAiRunStatus = {
      state: 'done',
      action,
      text: result.text,
      via: result.via || settings.ai.provider,
      input: result.input,
      framesCount: frames?.length,
      reason: result.reason,
      sources: result.sources || [],
      transcript,
      transcriptVia,
      at: Date.now(),
    };
    setAiStatus(doneState);
    return doneState;
  } catch (err: any) {
    if (runId !== activeRunId) return currentStatus;
    const msg = err?.message || String(err);
    setAiStatus({ state: 'error', error: msg });
    throw err;
  }
}

export async function downloadFocusedMediaInPage(platform: PlatformId): Promise<{ ok: boolean }> {
  const activeCtrl = VideoObserver.getActiveController();
  const activeVideo = activeCtrl?.getVideo() || null;
  if (activeVideo && activeVideo.isConnected) {
    PlayerHud.init().triggerDownload();
    return { ok: true };
  }

  if (platform === 'instagram') {
    const cur = RadarRuntime.resolveCurrentTarget();
    if (cur) {
      const m = cur.media;
      const directUrl = m.videoUrl || m.imageUrl || m.carouselUrls?.[0] || '';
      if (directUrl && !directUrl.startsWith('blob:')) {
        const ext = m.videoUrl ? 'mp4' : 'jpg';
        const uname = m.owner?.username || 'instagram';
        const filename = `${uname}_${m.shortcode || Date.now()}.${ext}`;
        await chrome.runtime.sendMessage({
          action: 'DOWNLOAD_MEDIA',
          url: directUrl,
          filename,
        });
        return { ok: true };
      }
    }
  }

  throw new Error('Direct stream not cached yet.');
}
