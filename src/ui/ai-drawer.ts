import { AiAction, AiResult, ExtractedMediaData } from '../types';
import { AiEngine } from '../core/ai-engine';
import { FrameCapture } from '../core/frame-capture';
import { MlClient } from '../core/ml-client';
import { SettingsManager } from '../core/settings';
import { I18n } from '../core/i18n';
import { localizeError } from '../core/error-i18n';
import { Icons } from './icons';

export class AiDrawer {
  private static host: HTMLElement | null = null;
  private static shadow: ShadowRoot | null = null;
  private static panelEl: HTMLElement | null = null;
  private static backdropEl: HTMLElement | null = null;
  private static outputEl: HTMLElement | null = null;
  private static statusEl: HTMLElement | null = null;
  private static copyBtn: HTMLButtonElement | null = null;
  private static currentMedia: ExtractedMediaData | null = null;
  private static currentVideo: HTMLVideoElement | null = null;
  private static lastRawOutput = '';
  private static busy = false;

  private static readonly PROVIDER_LABELS: Record<string, string> = {
    auto: 'Auto',
    chatgpt: 'ChatGPT',
    builtin: 'On-device',
    openrouter: 'OpenRouter',
    gemini: 'Gemini',
    openai: 'OpenAI',
    claude: 'Claude',
    custom: 'Custom',
  };

  public static open(media: ExtractedMediaData, video?: HTMLVideoElement | null): void {
    this.currentMedia = media;
    this.currentVideo = video || null;
    this.renderOrUpdate();
    requestAnimationFrame(() => {
      this.panelEl?.classList.add('open');
      this.backdropEl?.classList.add('open');
    });
  }

  public static close(): void {
    this.panelEl?.classList.remove('open');
    this.backdropEl?.classList.remove('open');
  }

  private static renderOrUpdate(): void {
    if (!this.host || !this.host.isConnected) {
      this.host = document.createElement('div');
      this.host.id = 'instamod-ai-sheet';
      this.shadow = this.host.attachShadow({ mode: 'open' });
      document.body.appendChild(this.host);

      window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') this.close();
      });
    }

    const isRtl = I18n.isRtl();
    const t = I18n.t();
    const aiCfg = SettingsManager.get().ai;
    const provider = `${this.PROVIDER_LABELS[aiCfg.provider] || aiCfg.provider}${aiCfg.modelName ? ` · ${this.escapeHtml(aiCfg.modelName)}` : ''}`;

    this.shadow!.innerHTML = `
      <style>
        :host {
          position: fixed !important;
          inset: 0 !important;
          pointer-events: none !important;
          z-index: 2147483646 !important;
          font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif !important;
        }
        .backdrop {
          position: fixed;
          inset: 0;
          background: rgba(0, 0, 0, 0.42);
          opacity: 0;
          pointer-events: none;
          transition: opacity 0.24s ease;
        }
        .backdrop.open {
          opacity: 1;
          pointer-events: auto;
        }
        .sheet {
          position: fixed;
          top: 12px;
          bottom: 12px;
          ${isRtl ? 'left: 12px;' : 'right: 12px;'}
          width: 368px;
          max-width: calc(100vw - 24px);
          background: rgba(18, 18, 21, 0.94);
          backdrop-filter: blur(28px) saturate(180%);
          -webkit-backdrop-filter: blur(28px) saturate(180%);
          border: 1px solid rgba(255, 255, 255, 0.12);
          border-radius: 18px;
          box-shadow: 0 24px 64px rgba(0, 0, 0, 0.65);
          color: #f5f5f7;
          direction: ${isRtl ? 'rtl' : 'ltr'};
          display: flex;
          flex-direction: column;
          transform: translateX(${isRtl ? '-106%' : '106%'});
          transition: transform 0.28s cubic-bezier(0.2, 0, 0, 1);
          pointer-events: auto;
          overflow: hidden;
        }
        .sheet.open {
          transform: translateX(0);
        }
        .head {
          padding: 16px 18px;
          border-bottom: 1px solid rgba(255, 255, 255, 0.08);
          display: flex;
          align-items: center;
          justify-content: space-between;
        }
        .head-title {
          display: flex;
          align-items: center;
          gap: 8px;
          font-size: 14px;
          font-weight: 600;
        }
        .head-title svg {
          width: 16px;
          height: 16px;
          color: #f5f5f7;
        }
        .provider-tag {
          font-size: 10px;
          font-weight: 600;
          padding: 2px 7px;
          border-radius: 999px;
          background: rgba(255, 255, 255, 0.08);
          color: #a1a1aa;
          letter-spacing: 0.4px;
        }
        .icon-action {
          appearance: none;
          background: rgba(255, 255, 255, 0.06);
          border: none;
          color: #a1a1aa;
          width: 28px;
          height: 28px;
          border-radius: 50%;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          transition: background 0.15s, color 0.15s;
        }
        .icon-action:hover {
          background: rgba(255, 255, 255, 0.14);
          color: #ffffff;
        }
        .icon-action svg {
          width: 15px;
          height: 15px;
        }
        .actions {
          padding: 12px 16px;
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 8px;
          border-bottom: 1px solid rgba(255, 255, 255, 0.07);
        }
        .chip-btn {
          appearance: none;
          background: rgba(255, 255, 255, 0.05);
          border: 1px solid rgba(255, 255, 255, 0.08);
          color: #e4e4e7;
          padding: 9px 10px;
          border-radius: 10px;
          font-size: 12px;
          font-weight: 500;
          cursor: pointer;
          transition: background 0.15s, border-color 0.15s, color 0.15s;
          text-align: start;
        }
        .chip-btn:hover {
          background: rgba(255, 255, 255, 0.1);
          border-color: rgba(255, 255, 255, 0.2);
          color: #ffffff;
        }
        .chip-btn.active {
          background: #ffffff;
          border-color: #ffffff;
          color: #0a0a0c;
          font-weight: 600;
        }
        .body {
          flex: 1;
          overflow-y: auto;
          padding: 16px 18px;
        }
        .status-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 10px;
          min-height: 24px;
        }
        .status {
          font-size: 11px;
          color: #8e8e93;
        }
        .copy-btn {
          display: none;
          appearance: none;
          background: rgba(255, 255, 255, 0.07);
          border: 1px solid rgba(255, 255, 255, 0.1);
          color: #d4d4d8;
          font-size: 11px;
          padding: 4px 9px;
          border-radius: 7px;
          cursor: pointer;
          align-items: center;
          gap: 5px;
        }
        .copy-btn.show {
          display: inline-flex;
        }
        .copy-btn:hover {
          background: rgba(255, 255, 255, 0.14);
          color: #fff;
        }
        .copy-btn svg {
          width: 12px;
          height: 12px;
        }
        .result {
          font-size: 13px;
          line-height: 1.68;
          color: #e4e4e7;
        }
        .result p {
          margin: 0 0 10px 0;
        }
        .result ul {
          margin: 0 0 10px 0;
          padding-inline-start: 18px;
        }
        .result li {
          margin-bottom: 6px;
        }
        .result strong {
          color: #ffffff;
          font-weight: 600;
        }
        .chip-btn.primary {
          border-color: rgba(0, 149, 246, 0.55);
          color: #ffffff;
          background: rgba(0, 149, 246, 0.16);
        }
        .ask-row {
          display: flex;
          gap: 8px;
          padding: 0 16px 12px;
        }
        .ask-input {
          flex: 1;
          min-width: 0;
          background: rgba(255, 255, 255, 0.06);
          border: 1px solid rgba(255, 255, 255, 0.12);
          border-radius: 10px;
          color: #f5f5f7;
          font: inherit;
          font-size: 13px;
          padding: 9px 12px;
          outline: none;
        }
        .ask-input:focus { border-color: rgba(0, 149, 246, 0.7); }
        .ask-send {
          flex: none;
          border: none;
          border-radius: 10px;
          background: #0095f6;
          color: #fff;
          font: inherit;
          font-size: 13px;
          font-weight: 600;
          padding: 0 14px;
          cursor: pointer;
        }
        .ask-send:disabled, .chip-btn:disabled { opacity: 0.5; cursor: default; }
        .result a { color: #4cb5f9; text-decoration: none; }
        .result a:hover { text-decoration: underline; }
        details.transcript {
          margin: 0 0 14px;
          border: 1px solid rgba(255, 255, 255, 0.1);
          border-radius: 10px;
          padding: 8px 12px;
          background: rgba(255, 255, 255, 0.03);
        }
        details.transcript summary {
          cursor: pointer;
          font-size: 12px;
          font-weight: 600;
          color: #c7c7cc;
        }
        details.transcript pre {
          white-space: pre-wrap;
          word-break: break-word;
          font: inherit;
          font-size: 12.5px;
          line-height: 1.6;
          color: #e5e5ea;
          margin: 8px 0 0;
          max-height: 240px;
          overflow: auto;
        }
        .sources {
          margin-top: 14px;
          padding-top: 12px;
          border-top: 1px solid rgba(255, 255, 255, 0.1);
        }
        .sources-title {
          font-size: 11px;
          font-weight: 600;
          letter-spacing: 0.3px;
          text-transform: uppercase;
          color: #8e8e93;
          margin-bottom: 8px;
        }
        .sources ol { margin: 0; padding-inline-start: 18px; }
        .sources li { margin: 0 0 6px; font-size: 12.5px; line-height: 1.45; word-break: break-word; }
        .sources .host { color: #8e8e93; font-size: 11px; }
        .empty {
          color: #71717a;
          font-size: 12px;
          text-align: center;
          margin-top: 48px;
        }
      </style>

      <div class="backdrop"></div>
      <aside class="sheet">
        <div class="head">
          <div class="head-title">
            ${Icons.sparkles}
            <span>${t.ai.resultTitle}</span>
            <span class="provider-tag">${provider}</span>
          </div>
          <button class="icon-action btn-close">${Icons.close}</button>
        </div>

        <div class="actions">
          <button class="chip-btn primary" data-action="video_deep">${isRtl ? 'تحليل الفيديو بالكامل' : 'Full video analysis'}</button>
          <button class="chip-btn primary" data-action="transcript_sources">${isRtl ? 'استخراج الكلام + المصادر' : 'Speech + sources'}</button>
          <button class="chip-btn primary" data-action="find_sources">${isRtl ? 'ما هذا الفيديو؟ المصادر' : 'What is this? Sources'}</button>
          <button class="chip-btn" data-action="analyze_ad">${t.ai.analyzeBtn}</button>
          <button class="chip-btn" data-action="summarize">${t.ai.summarizeBtn}</button>
          <button class="chip-btn" data-action="deception_audit">${t.ai.deceptionBtn}</button>
          <button class="chip-btn" data-action="suggest_comments">${t.ai.commentsBtn}</button>
        </div>

        <form class="ask-row">
          <input class="ask-input" type="text" maxlength="500" autocomplete="off"
            placeholder="${isRtl ? 'اسأل أي سؤال عن هذا الفيديو...' : 'Ask anything about this video...'}" />
          <button class="ask-send" type="submit">${isRtl ? 'اسأل' : 'Ask'}</button>
        </form>

        <div class="body">
          <div class="status-row">
            <span class="status"></span>
            <button class="copy-btn">${Icons.copy}<span>${isRtl ? 'نسخ' : 'Copy'}</span></button>
          </div>
          <div class="result">
            <div class="empty">${isRtl ? 'اختر نوع التحليل من الأزرار أعلاه' : 'Choose an analysis mode above'}</div>
          </div>
        </div>
      </aside>
    `;

    this.backdropEl = this.shadow!.querySelector('.backdrop');
    this.panelEl = this.shadow!.querySelector('.sheet');
    this.statusEl = this.shadow!.querySelector('.status');
    this.outputEl = this.shadow!.querySelector('.result');
    this.copyBtn = this.shadow!.querySelector('.copy-btn');

    this.backdropEl?.addEventListener('click', () => this.close());
    this.shadow!.querySelector('.btn-close')?.addEventListener('click', () => this.close());

    this.copyBtn?.addEventListener('click', () => {
      if (!this.lastRawOutput) return;
      navigator.clipboard.writeText(this.lastRawOutput).catch(() => {});
      const span = this.copyBtn!.querySelector('span');
      if (span) {
        span.textContent = isRtl ? 'تم النسخ' : 'Copied';
        setTimeout(() => {
          span.textContent = isRtl ? 'نسخ' : 'Copy';
        }, 1400);
      }
    });

    const buttons = this.shadow!.querySelectorAll<HTMLButtonElement>('.chip-btn');
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        buttons.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.run(btn.getAttribute('data-action') as AiAction);
      });
    });

    const form = this.shadow!.querySelector<HTMLFormElement>('.ask-row')!;
    const askInput = this.shadow!.querySelector<HTMLInputElement>('.ask-input')!;
    // Keep Instagram's global shortcuts (and ours) away from the text field
    askInput.addEventListener('keydown', (e) => e.stopPropagation());
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = askInput.value.trim();
      if (!q) return;
      buttons.forEach((b) => b.classList.remove('active'));
      this.run('ask', q);
    });
  }

  private static setBusy(on: boolean): void {
    this.busy = on;
    this.shadow?.querySelectorAll<HTMLButtonElement>('.chip-btn, .ask-send').forEach((b) => (b.disabled = on));
  }

  private static async run(action: AiAction, question?: string): Promise<void> {
    if (!this.currentMedia || this.busy) return;
    const isRtl = I18n.isRtl();
    const t = I18n.t();
    const settings = SettingsManager.get();

    this.setBusy(true);
    this.copyBtn!.classList.remove('show');
    this.outputEl!.innerHTML = '';

    try {
      let transcript: string | undefined;
      let transcriptVia = '';
      if (action === 'transcript_sources') {
        const res = await this.transcribeCurrent();
        transcript = res.transcript;
        transcriptVia = res.via;
      }

      let frames: string[] | undefined;
      const video = this.currentVideo;
      if (AiEngine.isVisualAction(action) && settings.ai.videoVision && video && video.isConnected) {
        frames = await FrameCapture.sample(video, 10, 640, (done, total) => {
          this.statusEl!.textContent = isRtl
            ? `جاري التقاط مشاهد الفيديو ${done}/${total}...`
            : `Capturing video frames ${done}/${total}...`;
        });
      }

      this.statusEl!.textContent = t.ai.analyzing;
      const result = await AiEngine.analyze(action, this.currentMedia, settings.ai, settings.language, {
        frames,
        videoUrl: this.currentMedia.videoUrl,
        question,
        durationSec: video && Number.isFinite(video.duration) ? video.duration : undefined,
        transcript,
      });

      const transcriptHeader = isRtl ? 'النص المنطوق في الفيديو' : 'Speech in the video';
      this.lastRawOutput =
        (transcript ? `${transcriptHeader}:\n${transcript}\n\n` : '') + result.text + this.sourcesAsText(result);
      const inputLabel =
        result.input === 'video'
          ? isRtl ? 'شاهد الفيديو كاملاً' : 'watched full video'
          : result.input === 'frames'
            ? isRtl ? `${frames?.length || 0} مشهد` : `${frames?.length || 0} frames`
            : isRtl ? 'نص فقط' : 'text only';
      // Show who actually answered (Auto routing may pick a different provider)
      const who = result.via || this.PROVIDER_LABELS[settings.ai.provider] || settings.ai.provider;
      this.statusEl!.textContent = `${who} • ${result.reason || inputLabel} • ${new Date().toLocaleTimeString(isRtl ? 'ar-u-nu-latn' : 'en-US')}`;
      const transcriptHtml = transcript
        ? `<details class="transcript"><summary>${transcriptHeader} · ${this.escapeHtml(transcriptVia)}</summary><pre>${this.escapeHtml(transcript)}</pre></details>`
        : '';
      this.outputEl!.innerHTML = transcriptHtml + this.formatMarkdown(result.text) + this.renderSources(result);
      this.copyBtn!.classList.add('show');
    } catch (err: any) {
      this.statusEl!.textContent = isRtl ? 'تعذر إتمام التحليل' : 'Analysis error';
      const hint = isRtl
        ? 'اربط حساباً من نافذة الإضافة ← الذكاء: ChatGPT، أو OpenRouter، أو Google Gemini (مجاني)، أو الذكاء على الجهاز.'
        : 'Connect an account in the extension popup → AI: ChatGPT, OpenRouter, Google Gemini (free), or On-device.';
      this.outputEl!.innerHTML = `${localizeError(err?.message || err, I18n.getLanguage())
        .split('\n')
        .map((line) => `<p>${this.escapeHtml(line)}</p>`)
        .join('')}<p style="color:#8e8e93">${hint}</p>`;
    } finally {
      this.setBusy(false);
    }
  }

  /** Captions if Instagram has them, otherwise audio → on-device extraction → speech-to-text. */
  private static async transcribeCurrent(): Promise<{ transcript: string; via: string }> {
    const isRtl = I18n.isRtl();
    const media = this.currentMedia!;
    let wavBase64: string | undefined;

    if (!media.subtitlesUrl) {
      if (!media.videoUrl) {
        throw new Error(
          isRtl
            ? 'لم يصل رابط الفيديو الأصلي بعد. مرّر للفيديو التالي ثم ارجع، أو أعد تحميل الصفحة، ثم حاول مرة أخرى.'
            : 'The original video link has not been captured yet. Scroll away and back, or reload, then try again.'
        );
      }
      this.statusEl!.textContent = isRtl ? 'جاري استخراج الصوت من الفيديو...' : 'Extracting audio from the video...';
      const audio = await MlClient.extractAudio(media.videoUrl, 180);
      wavBase64 = audio.wavBase64;
    }

    this.statusEl!.textContent = isRtl ? 'جاري تحويل الكلام إلى نص...' : 'Transcribing speech...';
    const res = await chrome.runtime.sendMessage({
      action: 'AI_TRANSCRIBE',
      request: { wavBase64, subtitlesUrl: media.subtitlesUrl, lang: I18n.getLanguage() },
    });
    if (!res?.ok) throw new Error(res?.error || 'Transcription failed');
    this.statusEl!.textContent = isRtl ? 'جاري البحث عن المصادر والتحقق...' : 'Searching sources and fact-checking...';
    return res.result;
  }

  private static renderSources(result: AiResult): string {
    if (!result.sources.length) return '';
    const isRtl = I18n.isRtl();
    const items = result.sources
      .map((s) => {
        let host = '';
        try {
          host = new URL(s.url).hostname.replace(/^www\./, '');
        } catch {
          return '';
        }
        return `<li><a href="${this.escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer">${this.escapeHtml(s.title || host)}</a> <span class="host">${this.escapeHtml(host)}</span></li>`;
      })
      .join('');
    return `<div class="sources"><div class="sources-title">${isRtl ? 'المصادر' : 'Sources'}</div><ol>${items}</ol></div>`;
  }

  private static sourcesAsText(result: AiResult): string {
    if (!result.sources.length) return '';
    return '\n\n' + result.sources.map((s, i) => `${i + 1}. ${s.title} - ${s.url}`).join('\n');
  }

  private static escapeHtml(str: string): string {
    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  private static formatMarkdown(raw: string): string {
    const safe = this.escapeHtml(raw);
    const lines = safe.split('\n');
    const out: string[] = [];
    let inList = false;

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        if (inList) {
          out.push('</ul>');
          inList = false;
        }
        continue;
      }

      const formatted = trimmed
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        // Markdown links: the text is already HTML-escaped, and only http(s) targets are allowed
        .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
      const bulletMatch = formatted.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);

      if (bulletMatch) {
        if (!inList) {
          out.push('<ul>');
          inList = true;
        }
        out.push(`<li>${bulletMatch[1]}</li>`);
      } else {
        if (inList) {
          out.push('</ul>');
          inList = false;
        }
        out.push(`<p>${formatted.replace(/^#{1,4}\s+/, '<strong>')}${/^#{1,4}\s+/.test(trimmed) ? '</strong>' : ''}</p>`);
      }
    }

    if (inList) out.push('</ul>');
    return out.join('');
  }
}
