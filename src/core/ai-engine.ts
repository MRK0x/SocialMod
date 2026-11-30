import {
  AIKeys,
  AIProvider,
  AiAction,
  AiRequest,
  AiResult,
  AiSource,
  AISettings,
  DEFAULT_MODELS,
  ExtractedMediaData,
  TranscribeRequest,
  TranscribeResult,
} from '../types';
import { AiRouter, AiTask, Connections, PROVIDER_LABEL, RoutedAiResult } from '../ai/router';
import { callChatGpt } from '../ai/chatgpt';
import { BuiltinAi } from '../ai/builtin';

/** Background-side context for one request. */
export interface EngineContext {
  keys: AIKeys;
  customBaseUrl: string;
  conn: Connections;
  lang: 'ar' | 'en';
}

export interface AnalyzeExtras {
  frames?: string[];
  videoUrl?: string;
  question?: string;
  durationSec?: number;
  /** Speech extracted from the video, injected into the prompt */
  transcript?: string;
}

/** Inline video limit: 14 MB binary ≈ 18.7 MB Base64, safely under Gemini's 20 MB ceiling. */
const MAX_INLINE_VIDEO_BYTES = 14 * 1024 * 1024;
const MAX_INLINE_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_MEDIA_HOST_RE =
  /(^|\.)(cdninstagram\.com|fbcdn\.net|instagram\.com|twimg\.com|tiktokcdn\.com|tiktokcdn-us\.com|ytimg\.com|googlevideo\.com)$/i;

function isAllowedMediaUrl(raw?: string): boolean {
  if (!raw || typeof raw !== 'string') return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && ALLOWED_MEDIA_HOST_RE.test(u.hostname);
  } catch {
    return false;
  }
}
const VISUAL_ACTIONS: AiAction[] = ['video_deep', 'find_sources', 'transcript_sources', 'ask'];
/** Long transcripts are clipped so the analysis request stays small and fast. */
const MAX_TRANSCRIPT_CHARS = 12000;

/**
 * Prompts are built in the page (content script). The request itself runs in
 * the background service worker, which holds the keys (chrome.storage.local),
 * can download the CDN video, and has host permissions so CORS never applies.
 */
export class AiEngine {
  public static isVisualAction(action: AiAction): boolean {
    return VISUAL_ACTIONS.includes(action);
  }

  // ───────────────────────── content-script side ─────────────────────────

  public static async analyze(
    action: AiAction,
    media: ExtractedMediaData,
    settings: AISettings,
    lang: 'ar' | 'en',
    extras: AnalyzeExtras = {}
  ): Promise<RoutedAiResult> {
    const visual = this.isVisualAction(action) && settings.videoVision;
    const prompt = this.buildPrompt(action, media, lang, {
      question: extras.question,
      visual,
      durationSec: extras.durationSec,
      webSources: settings.webSources || action === 'transcript_sources',
      transcript: extras.transcript,
    });
    const request: AiRequest = {
      provider: settings.provider,
      model: settings.modelName,
      prompt,
      frames: visual ? extras.frames : undefined,
      videoUrl: visual ? extras.videoUrl : undefined,
      // Sources are the whole point of find_sources; elsewhere follow the toggle
      webSources:
        action === 'find_sources' || action === 'transcript_sources'
          ? true
          : settings.webSources && action !== 'suggest_comments',
    };
    const res = await chrome.runtime.sendMessage({ action: 'AI_COMPLETE', request });
    if (!res) throw new Error('Background worker did not respond. Reload the extension.');
    if (!res.ok) throw new Error(res.error || 'AI request failed');
    return res.result as RoutedAiResult;
  }

  public static buildPrompt(
    action: AiAction,
    media: ExtractedMediaData,
    lang: 'ar' | 'en',
    opts: { question?: string; visual?: boolean; durationSec?: number; webSources?: boolean; transcript?: string } = {}
  ): string {
    const isAr = lang === 'ar';
    const postDetails = `
Account: @${media.owner?.username || 'unknown'} (${media.owner?.fullName || ''})
Caption: """${media.caption || 'No caption'}"""
Type: ${media.mediaType}
Posted: ${media.takenAt ? new Date(media.takenAt * 1000).toISOString() : 'unknown'}
Hashtags: ${media.hashtags.join(', ') || 'None'}
Tagged Users: ${media.taggedUsers.map((u) => '@' + u.username).join(', ') || 'None'}
Locations: ${media.locations.join(', ') || 'None'}
Audio: ${media.audioTitle ? `${media.audioTitle} by ${media.audioArtist || 'unknown'}` : 'None'}
Link: ${media.shortcode ? `https://www.instagram.com/reel/${media.shortcode}/` : 'unknown'}
    `.trim();

    const visualNote = opts.visual
      ? isAr
        ? `\n\nمرفق مع هذا الطلب الفيديو نفسه أو مجموعة إطارات متسلسلة مأخوذة منه${
            opts.durationSec ? ` (مدة الفيديو ${Math.round(opts.durationSec)} ثانية)` : ''
          }. اعتمد على ما تراه وتسمعه فعلاً، وفرّق بوضوح بين ما شاهدته وما تستنتجه.`
        : `\n\nThe video itself, or a sequence of frames sampled from it${
            opts.durationSec ? ` (duration ${Math.round(opts.durationSec)}s)` : ''
          }, is attached. Base your answer on what you actually see and hear, and clearly separate observation from inference.`
      : '';

    const privacyNote = isAr
      ? '\nلا تحاول التعرف على هوية أشخاص حقيقيين من ملامح وجوههم. اذكر اسم الشخص فقط إذا ظهر مكتوباً في الفيديو أو الوصف أو كان صاحب الحساب.'
      : "\nDo not identify real people from their facial features. Name a person only if the name is written on screen, in the caption, or they own the account.";

    const sourcesNote = opts.webSources
      ? isAr
        ? '\nاستخدم البحث في الويب عند الحاجة، واستند إلى مصادر حقيقية. لا تختلق روابط أبداً؛ إن لم تجد مصدراً فقل ذلك صراحة.'
        : '\nUse web search where helpful and ground claims in real sources. Never invent links; if you find no source, say so plainly.'
      : '';

    const transcript = (opts.transcript || '').trim().slice(0, MAX_TRANSCRIPT_CHARS);
    const transcriptBlock = transcript
      ? isAr
        ? `\n\nالكلام المنطوق في الفيديو (تفريغ آلي قد يحتوي أخطاء بسيطة):\n"""\n${transcript}\n"""`
        : `\n\nSpeech in the video (automatic transcript, may contain small errors):\n"""\n${transcript}\n"""`
      : '';
    const ctx = `${postDetails}${transcriptBlock}${visualNote}`;

    switch (action) {
      case 'analyze_ad':
        return isAr
          ? `أنت خبير تسويق رقمي واستخبارات إعلانية. قم بتحليل هذا المنشور/الإعلان تحليلاً دقيقاً واحترافياً:\n\n${ctx}\n\nالمطلوب:\n1. الهدف الإعلاني والتسويقي الخفي أو الصريح.\n2. الجمهور المستهدف بدقة.\n3. تحليل الخطاف النفسي (Hook) ونبرة الإقناع.\n4. نقاط القوة والضعف في الرسالة.\nاجعل الرد بنقاط واضحة ومباشرة.${sourcesNote}`
          : `You are a digital marketing and ad intelligence analyst. Thoroughly analyze this Instagram post/ad:\n\n${ctx}\n\nProvide:\n1. Direct/covert marketing goal.\n2. Target audience persona.\n3. Psychological hook & persuasion technique.\n4. Strengths & weaknesses of the copy.\nDeliver crisp, formatted bullet points.${sourcesNote}`;

      case 'summarize':
        return isAr
          ? `أنت مساعد تلخيص فوري. لخص الفكرة الجوهرية والرسائل الأساسية لهذا المنشور في 3 إلى 5 نقاط مكثفة:\n\n${ctx}`
          : `Summarize the core takeaways and key message of this Instagram post in 3-5 high-density bullet points:\n\n${ctx}`;

      case 'deception_audit':
        return isAr
          ? `أنت خبير تدقيق محتوى وتحري مصداقية. افحص هذا المنشور بحثاً عن أي مبالغات تسويقية، خداع إعلاني، إعلانات غير معلنة (Undisclosed Sponsorship)، أو ادعاءات مشكوك في صحتها:\n\n${ctx}\n\nقيّم درجة المصداقية من 10 واذكر التبرير.${sourcesNote}`
          : `You are a content auditor and consumer protection analyst. Audit this post for marketing exaggerations, undisclosed sponsorship signals, or misleading claims:\n\n${ctx}\n\nRate credibility from 1 to 10 with direct rationale.${sourcesNote}`;

      case 'suggest_comments':
        return isAr
          ? `أنت صانع محتوى محترف. اقترح 3 تعليقات ذكية ومميزة (واحد تفاعلي، واحد عميق، وواحد ذكي ومرح) لزيادة الظهور والوصول عند التعليق على هذا المنشور:\n\n${ctx}`
          : `Suggest 3 high-engagement comments (one insightful, one engaging question, one witty) to maximize profile visibility when commenting on this post:\n\n${ctx}`;

      case 'video_deep':
        return isAr
          ? `أنت محلل فيديو محترف. حلّل هذا الريل تحليلاً كاملاً:\n\n${ctx}\n\nالمطلوب:\n1. ماذا يحدث في الفيديو مشهداً بمشهد باختصار.\n2. الأماكن والأشياء والعلامات التجارية الظاهرة.\n3. أي نص يظهر على الشاشة (انقله كما هو).\n4. الكلام المنطوق أو الموسيقى إن أمكن سماعها.\n5. الرسالة الأساسية والهدف من الفيديو.\n6. ملاحظات المصداقية: هل يبدو مقتطعاً أو معدلاً أو قديماً أو مولداً بالذكاء الاصطناعي؟${privacyNote}${sourcesNote}`
          : `You are a professional video analyst. Fully analyze this Reel:\n\n${ctx}\n\nProvide:\n1. What happens, scene by scene, briefly.\n2. Places, objects and brands visible.\n3. Any on-screen text (verbatim).\n4. Spoken words or music, if audible.\n5. The core message and purpose.\n6. Credibility notes: does it look cut, edited, old, or AI-generated?${privacyNote}${sourcesNote}`;

      case 'find_sources':
        return isAr
          ? `أنت باحث تحقق من المحتوى (OSINT). مهمتك معرفة حقيقة هذا الفيديو ومصادره:\n\n${ctx}\n\nالمطلوب:\n1. ما هو هذا الفيديو بالضبط، وما الحدث أو الموضوع الذي يتناوله؟\n2. أصل الفيديو: أين ومتى ظهر أول مرة إن أمكن، وهل هو منقول أو معاد نشره من مصدر آخر؟\n3. هل السياق الذي يُعرض فيه صحيح أم مضلل أو قديم؟\n4. معلومات موثوقة إضافية عن الموضوع.\n5. قائمة المصادر التي اعتمدت عليها.${privacyNote}${sourcesNote}`
          : `You are an OSINT content verifier. Find out what this video really is and where it comes from:\n\n${ctx}\n\nProvide:\n1. What exactly this video is and what event/topic it covers.\n2. Its origin: where and when it first appeared if possible, and whether it is reposted from another source.\n3. Whether the context it is presented in is accurate, misleading, or outdated.\n4. Extra reliable facts about the topic.\n5. The sources you relied on.${privacyNote}${sourcesNote}`;

      case 'transcript_sources':
        return isAr
          ? `أنت باحث تحقق (Fact-checker). لديك تفريغ الكلام المنطوق في هذا الفيديو:\n\n${ctx}\n\nالمطلوب بالترتيب:\n1. **ملخص ما قيل** في 3 إلى 5 نقاط.\n2. **كل ما ذُكر في الكلام** ويمكن التحقق منه: ادعاءات، أرقام وإحصاءات، آيات أو أحاديث أو أقوال منسوبة، كتب ودراسات، أشخاص، أماكن، منتجات، أحداث. ضع كل عنصر في سطر.\n3. لكل عنصر: هل هو صحيح، أو غير دقيق، أو خاطئ، أو لم يُعثر على مصدر، مع **رابط المصدر** بجانبه مباشرة بصيغة [العنوان](الرابط).\n4. **الحكم العام** على مصداقية الفيديو.\nاعتمد فقط على مصادر حقيقية من البحث. لا تختلق روابط، وإذا لم تجد مصدراً لعنصر فاكتب ذلك صراحة.${privacyNote}`
          : `You are a fact-checker. You have the transcript of what is said in this video:\n\n${ctx}\n\nIn order:\n1. **Summary of what is said** in 3-5 bullets.\n2. **Everything mentioned that can be checked**: claims, numbers and statistics, quotes or scripture attributed to someone, books and studies, people, places, products, events. One item per line.\n3. For each item: true / inaccurate / false / no source found, with the **source link** right next to it as [title](url).\n4. **Overall verdict** on the video's credibility.\nRely only on real sources from search. Never invent links; if you find no source for an item, say so.${privacyNote}`;

      case 'ask':
      default: {
        const q = (opts.question || '').trim() || (isAr ? 'ما هذا الفيديو؟' : 'What is this video?');
        return isAr
          ? `أجب عن سؤال المستخدم حول هذا الريل بدقة واختصار:\n\nالسؤال: ${q}\n\nمعلومات الريل:\n${ctx}${privacyNote}${sourcesNote}`
          : `Answer the user's question about this Reel accurately and concisely:\n\nQuestion: ${q}\n\nReel details:\n${ctx}${privacyNote}${sourcesNote}`;
      }
    }
  }

  // ───────────────────────── background side ─────────────────────────

  /**
   * Smart routing: picks the best CONNECTED provider for the task and falls
   * back to the next one when a provider fails (limit reached, model refused...).
   * An explicitly chosen provider is tried first.
   */
  public static async complete(req: AiRequest, ctx: EngineContext): Promise<RoutedAiResult> {
    if ((!req.frames || req.frames.length === 0) && req.imageUrls?.length) {
      const fetched = await this.fetchImagesAsJpegBase64(req.imageUrls.slice(0, 4));
      if (fetched.length > 0) req = { ...req, frames: fetched };
    }
    const task: AiTask = req.videoUrl ? 'video' : req.frames?.length ? 'vision' : req.webSources ? 'sources' : 'text';
    const candidates = AiRouter.pick(task, ctx.conn, req.provider);
    if (!candidates.length) throw new Error(AiRouter.noneConnectedMessage(ctx.lang, task));

    const errors: string[] = [];
    for (const provider of candidates.slice(0, 3)) {
      const explicit = provider === req.provider;
      try {
        const { result, model } = await this.callProvider(provider, req, ctx, task, explicit ? req.model : '');
        const via = model ? `${PROVIDER_LABEL[provider]} · ${model}` : PROVIDER_LABEL[provider];
        const fellBack = req.provider !== 'auto' && provider !== req.provider;
        const reason = [
          fellBack ? `${PROVIDER_LABEL[req.provider]} unavailable` : '',
          AiRouter.reason(task, result, provider),
        ]
          .filter(Boolean)
          .join(' · ');
        return { ...result, sources: this.dedupeSources(result.sources), via, reason };
      } catch (err: any) {
        errors.push(`${PROVIDER_LABEL[provider]}: ${err?.message || err}`);
      }
    }
    throw new Error(errors.join('\n'));
  }

  private static async callProvider(
    provider: AIProvider,
    req: AiRequest,
    ctx: EngineContext,
    task: AiTask,
    explicitModel: string
  ): Promise<{ result: AiResult; model: string }> {
    const keys = ctx.keys;
    switch (provider) {
      case 'chatgpt': {
        const r = await callChatGpt(req.prompt, req.frames, req.webSources, explicitModel);
        return { result: r, model: r.model };
      }
      case 'builtin': {
        const text = await BuiltinAi.prompt(req.prompt, ctx.lang, req.frames || []);
        return { result: { text, sources: [], input: req.frames?.length ? 'frames' : 'text' }, model: '' };
      }
      case 'gemini': {
        const model = explicitModel || DEFAULT_MODELS.gemini;
        return { result: await this.callGemini(req, model, this.geminiCred(keys)), model };
      }
      case 'claude': {
        const model = explicitModel || DEFAULT_MODELS.claude;
        return { result: await this.callClaude(req, model, keys.claudeApiKey), model };
      }
      case 'openai': {
        const model = explicitModel || DEFAULT_MODELS.openai;
        return {
          result: await this.callOpenAICompatible(req, model, 'https://api.openai.com/v1', keys.openaiApiKey, 'openai'),
          model,
        };
      }
      case 'openrouter': {
        const model =
          explicitModel ||
          (task === 'video'
            ? await this.openRouterPick('video')
            : task === 'vision'
              ? await this.openRouterPick('image')
              : DEFAULT_MODELS.openrouter);
        return {
          result: await this.callOpenAICompatible(req, model, 'https://openrouter.ai/api/v1', keys.openrouterApiKey, 'openrouter'),
          model,
        };
      }
      case 'custom': {
        if (!ctx.customBaseUrl) throw new Error('Custom endpoint URL is not set.');
        const model = explicitModel || (await this.customDefaultModel(ctx.customBaseUrl, keys.customApiKey));
        return {
          result: await this.callOpenAICompatible(req, model, ctx.customBaseUrl, keys.customApiKey, 'custom'),
          model,
        };
      }
      default:
        throw new Error(`Unsupported AI provider: ${provider}`);
    }
  }

  private static customModelCache: { base: string; id: string } | null = null;

  /** In Auto mode the custom endpoint has no chosen model: use the first one it lists. */
  private static async customDefaultModel(base: string, apiKey: string): Promise<string> {
    if (this.customModelCache?.base === base) return this.customModelCache.id;
    const headers: Record<string, string> = {};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const res = await fetch(`${base.replace(/\/+$/, '').replace(/\/chat\/completions$/, '')}/models`, { headers });
    if (!res.ok) throw new Error('No model selected for the custom endpoint.');
    const data = await res.json();
    const first = (Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [])
      .map((m: any) => (typeof m === 'string' ? m : m?.id))
      .find((id: unknown) => typeof id === 'string');
    if (!first) throw new Error('The custom endpoint lists no models.');
    this.customModelCache = { base, id: first };
    return first;
  }

  /**
   * Speech-to-text. Order: Instagram auto-captions (free, exact) → the active
   * provider if it can listen → any other provider the user has a key for.
   * Claude has no audio input, so it borrows Gemini/OpenAI/OpenRouter when present.
   */
  public static async transcribe(req: TranscribeRequest, ctx: EngineContext, preferred: AIProvider = 'auto'): Promise<TranscribeResult> {
    if (req.subtitlesUrl) {
      const vtt = await this.fetchSubtitles(req.subtitlesUrl);
      if (vtt) return { transcript: vtt, via: 'Instagram captions' };
    }
    if (!req.wavBase64) throw new Error('No audio could be extracted from this video.');

    const instruction =
      req.lang === 'ar'
        ? 'فرّغ الكلام المنطوق في هذا المقطع الصوتي حرفياً وبلغته الأصلية، مع طابع زمني [mm:ss] في بداية كل جملة. لا تترجم ولا تلخص. إذا لم يكن فيه كلام فاكتب: (لا يوجد كلام).'
        : 'Transcribe the speech in this audio verbatim in its original language, with a [mm:ss] timestamp at the start of each sentence. Do not translate or summarize. If there is no speech, write: (no speech).';

    const keys = ctx.keys;
    const wav = req.wavBase64;
    const runners: Partial<Record<AIProvider, () => Promise<string>>> = {
      gemini: () => this.transcribeGemini(wav, instruction, DEFAULT_MODELS.gemini, this.geminiCred(keys)),
      openai: () => this.transcribeWhisperApi(wav, 'https://api.openai.com/v1', keys.openaiApiKey, 'gpt-4o-transcribe'),
      openrouter: async () =>
        this.transcribeOpenRouter(wav, instruction, await this.openRouterPick('audio'), keys.openrouterApiKey),
      builtin: () => BuiltinAi.prompt(instruction, req.lang, [], wav),
      custom: () => this.transcribeWhisperApi(wav, ctx.customBaseUrl, keys.customApiKey, 'whisper-1'),
    };

    const candidates = AiRouter.pick('transcribe', ctx.conn, preferred);
    if (!candidates.length) throw new Error(AiRouter.noneConnectedMessage(req.lang, 'transcribe'));

    const errors: string[] = [];
    for (const p of candidates) {
      const run = runners[p];
      if (!run) continue;
      try {
        const text = (await run()).trim();
        if (text) return { transcript: text, via: PROVIDER_LABEL[p] };
      } catch (err: any) {
        errors.push(`${PROVIDER_LABEL[p]}: ${err?.message || err}`);
      }
    }
    throw new Error(errors.join('\n') || AiRouter.noneConnectedMessage(req.lang, 'transcribe'));
  }

  private static catalogue: { at: number; models: Array<{ id: string; mods: string[] }> } | null = null;

  /**
   * Picks a model from OpenRouter's live catalogue that accepts the modality
   * (no guessed slugs). Google Flash models first: cheap, multilingual, and
   * the ones OpenRouter forwards video/audio to.
   */
  private static async openRouterPick(modality: 'image' | 'video' | 'audio'): Promise<string> {
    if (!this.catalogue || Date.now() - this.catalogue.at > 6 * 3600_000) {
      const res = await fetch('https://openrouter.ai/api/v1/models');
      if (!res.ok) throw new Error(`OpenRouter model list (${res.status})`);
      const data = await res.json();
      this.catalogue = {
        at: Date.now(),
        models: (data.data || []).map((m: any) => ({ id: String(m.id), mods: m.architecture?.input_modalities || [] })),
      };
    }
    const ids = this.catalogue.models.filter((m) => m.mods.includes(modality)).map((m) => m.id);
    const pick =
      ids.find((id) => /^google\/gemini.*flash/.test(id) && !/lite|preview|exp/.test(id)) ||
      ids.find((id) => /^google\//.test(id)) ||
      ids[0];
    if (!pick) throw new Error(`OpenRouter has no model that accepts ${modality}.`);
    return pick;
  }

  private static async fetchSubtitles(url: string): Promise<string | null> {
    if (!isAllowedMediaUrl(url)) return null;
    try {
      const res = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(15_000) });
      if (!res.ok) return null;
      const raw = (await res.text()).slice(0, 500_000);
      const lines: string[] = [];
      let stamp = '';
      for (const line of raw.split(/\r?\n/)) {
        const t = line.match(/^(?:(\d+):)?(\d{2}):(\d{2})[.,]\d{3}\s+-->/);
        if (t) {
          const mins = Number(t[1] || 0) * 60 + Number(t[2]);
          stamp = `[${String(mins).padStart(2, '0')}:${t[3]}] `;
          continue;
        }
        const text = line.replace(/<[^>]+>/g, '').trim();
        if (!text || text === 'WEBVTT' || /^\d+$/.test(text) || /^(NOTE|STYLE|Kind:|Language:)/.test(text)) continue;
        lines.push(`${stamp}${text}`);
        stamp = '';
      }
      return lines.length ? lines.join('\n') : null;
    } catch {
      return null;
    }
  }

  /** Gemini credential: the API key, or 'oauth:<token>' from Google sign-in. */
  private static geminiCred(keys: AIKeys): string {
    if (keys.geminiApiKey) return keys.geminiApiKey;
    return keys.geminiAccessToken ? `oauth:${keys.geminiAccessToken}` : '';
  }

  private static geminiAuthHeader(cred: string): Record<string, string> {
    return cred.startsWith('oauth:') ? { Authorization: `Bearer ${cred.slice(6)}` } : { 'x-goog-api-key': cred };
  }

  private static async transcribeGemini(wav: string, instruction: string, model: string, apiKey: string): Promise<string> {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...this.geminiAuthHeader(apiKey) },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ inline_data: { mime_type: 'audio/wav', data: wav } }, { text: instruction }] }],
        }),
      }
    );
    if (!res.ok) throw new Error(`(${res.status}) ${await res.text()}`);
    const data = await res.json();
    return (data.candidates?.[0]?.content?.parts || [])
      .filter((p: any) => p.text && !p.thought)
      .map((p: any) => p.text)
      .join('');
  }

  private static async transcribeOpenRouter(wav: string, instruction: string, model: string, apiKey: string): Promise<string> {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`, 'X-Title': 'SocialMod' },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: instruction },
              { type: 'input_audio', input_audio: { data: wav, format: 'wav' } },
            ],
          },
        ],
      }),
    });
    if (!res.ok) throw new Error(`(${res.status}) ${await res.text()}`);
    const data = await res.json();
    const c = data.choices?.[0]?.message?.content;
    return Array.isArray(c) ? c.map((p: any) => p.text || '').join('') : c || '';
  }

  /** OpenAI-style /audio/transcriptions (OpenAI, or a compatible local server). */
  private static async transcribeWhisperApi(wav: string, baseUrl: string, apiKey: string, model: string): Promise<string> {
    const bin = atob(wav);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: 'audio/wav' }), 'audio.wav');
    form.append('model', model);
    const headers: Record<string, string> = {};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/audio/transcriptions`, { method: 'POST', headers, body: form });
    if (!res.ok) throw new Error(`(${res.status}) ${await res.text()}`);
    const data = await res.json();
    return data.text || '';
  }

  /** Downloads & downscales photo/carousel slides in the SW so CORS never taints canvases. */
  private static async fetchImagesAsJpegBase64(urls: string[]): Promise<string[]> {
    const out: string[] = [];
    for (const url of urls) {
      if (!isAllowedMediaUrl(url)) continue;
      try {
        const res = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(15_000) });
        if (!res.ok) continue;
        const declared = Number(res.headers.get('content-length') || 0);
        if (declared > MAX_INLINE_IMAGE_BYTES) continue;
        const rawBuf = new Uint8Array(await res.arrayBuffer());
        if (!rawBuf.byteLength || rawBuf.byteLength > MAX_INLINE_IMAGE_BYTES) continue;

        if (typeof createImageBitmap === 'function' && typeof OffscreenCanvas !== 'undefined') {
          const blob = new Blob([rawBuf], { type: res.headers.get('content-type') || 'image/jpeg' });
          const bmp = await createImageBitmap(blob);
          try {
            const maxSide = 896;
            const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
            const w = Math.max(1, Math.round(bmp.width * scale));
            const h = Math.max(1, Math.round(bmp.height * scale));
            const cv = new OffscreenCanvas(w, h);
            const ctx = cv.getContext('2d');
            if (ctx) {
              ctx.drawImage(bmp, 0, 0, w, h);
              const jpegBlob = await cv.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
              out.push(this.bytesToBase64(new Uint8Array(await jpegBlob.arrayBuffer())));
              continue;
            }
          } finally {
            bmp.close();
          }
        }
        out.push(this.bytesToBase64(rawBuf));
      } catch {
        // Skip unreadable slide
      }
    }
    return out;
  }

  /** Downloads the reel from Instagram's CDN for models that watch video natively. */
  private static async fetchVideoBase64(url?: string): Promise<string | null> {
    if (!isAllowedMediaUrl(url)) return null;
    try {
      const res = await fetch(url!, { credentials: 'omit', signal: AbortSignal.timeout(25_000) });
      if (!res.ok) return null;
      const declared = Number(res.headers.get('content-length') || 0);
      if (declared > MAX_INLINE_VIDEO_BYTES) return null;
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.byteLength > MAX_INLINE_VIDEO_BYTES) return null;
      return this.bytesToBase64(buf);
    } catch {
      return null;
    }
  }

  private static bytesToBase64(bytes: Uint8Array): string {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
    }
    return btoa(binary);
  }

  private static dedupeSources(list: AiSource[]): AiSource[] {
    const seen = new Set<string>();
    const out: AiSource[] = [];
    for (const s of list) {
      if (!s.url || !/^https?:\/\//.test(s.url) || seen.has(s.url)) continue;
      seen.add(s.url);
      out.push({ url: s.url, title: (s.title || s.url).slice(0, 160) });
      if (out.length >= 12) break;
    }
    return out;
  }

  // 1. Google Gemini (native video + Google Search grounding)
  private static async callGemini(req: AiRequest, model: string, apiKey: string): Promise<AiResult> {
    if (!apiKey) throw new Error('Gemini is not connected. Open the extension → AI → Google Gemini → Sign in with Google.');

    const parts: any[] = [];
    let input: AiResult['input'] = 'text';
    const video = await this.fetchVideoBase64(req.videoUrl);
    if (video) {
      parts.push({ inline_data: { mime_type: 'video/mp4', data: video } });
      input = 'video';
    } else if (req.frames?.length) {
      for (const f of req.frames) parts.push({ inline_data: { mime_type: 'image/jpeg', data: f } });
      input = 'frames';
    }
    parts.push({ text: req.prompt });

    const body: Record<string, unknown> = { contents: [{ role: 'user', parts }] };
    if (req.webSources) body.tools = [{ google_search: {} }];

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...this.geminiAuthHeader(apiKey) },
        body: JSON.stringify(body),
      }
    );
    if (!res.ok) throw new Error(`Gemini API Error (${res.status}): ${await res.text()}`);

    const data = await res.json();
    const cand = data.candidates?.[0];
    const text = (cand?.content?.parts || [])
      .filter((p: any) => p.text && !p.thought)
      .map((p: any) => p.text)
      .join('')
      .trim();
    const sources: AiSource[] = (cand?.groundingMetadata?.groundingChunks || [])
      .map((c: any) => ({ url: c.web?.uri, title: c.web?.title }))
      .filter((s: AiSource) => s.url);
    return { text: text || 'No response returned from Gemini.', sources: this.dedupeSources(sources), input };
  }

  // 2. OpenAI, OpenRouter and any OpenAI-compatible endpoint (OmniRoute, LiteLLM, Ollama...)
  private static async callOpenAICompatible(
    req: AiRequest,
    model: string,
    baseUrl: string,
    apiKey: string,
    flavor: 'openai' | 'openrouter' | 'custom'
  ): Promise<AiResult> {
    if (!apiKey && flavor !== 'custom') {
      throw new Error(
        flavor === 'openrouter'
          ? 'Not signed in to OpenRouter. Open the extension popup → AI → Sign in.'
          : 'OpenAI API Key is missing. Please set it in extension options.'
      );
    }

    const base = baseUrl.replace(/\/+$/, '');
    const url = /\/chat\/completions$/.test(base) ? base : `${base}/chat/completions`;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    if (flavor === 'openrouter') headers['X-Title'] = 'SocialMod';
    // Opt-in signal for local bridges (e.g. the ChatGPT bridge) that can enable web search
    if (flavor === 'custom' && req.webSources) headers['X-SocialMod-Web-Search'] = '1';

    const buildBody = (mode: 'video' | 'frames' | 'text', videoB64?: string) => {
      let content: any = req.prompt;
      if (mode === 'video' && videoB64) {
        content = [
          { type: 'text', text: req.prompt },
          { type: 'video_url', video_url: { url: `data:video/mp4;base64,${videoB64}` } },
        ];
      } else if (mode === 'frames' && req.frames?.length) {
        content = [
          { type: 'text', text: req.prompt },
          ...req.frames.map((f) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${f}` } })),
        ];
      }
      const body: Record<string, unknown> = {
        model,
        messages: [
          { role: 'system', content: 'You are an expert social media, video and open-source intelligence analyst.' },
          { role: 'user', content },
        ],
      };
      // OpenRouter web search; citations come back as url_citation annotations
      if (flavor === 'openrouter' && req.webSources) body.plugins = [{ id: 'web', max_results: 5 }];
      return body;
    };

    const send = async (body: Record<string, unknown>) => {
      const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(`${flavor === 'openrouter' ? 'OpenRouter' : flavor === 'openai' ? 'OpenAI' : 'Endpoint'} Error (${res.status}): ${await res.text()}`);
      return res.json();
    };

    // Whole-video input only where OpenRouter can route it (Google models); frames everywhere else
    let mode: AiResult['input'] = req.frames?.length ? 'frames' : 'text';
    let data: any;
    if (flavor === 'openrouter' && /^google\//.test(model) && req.videoUrl) {
      const video = await this.fetchVideoBase64(req.videoUrl);
      if (video) {
        try {
          data = await send(buildBody('video', video));
          mode = 'video';
        } catch {
          data = undefined; // provider refused video: fall back to frames below
        }
      }
    }
    if (!data) data = await send(buildBody(mode));

    const msg = data.choices?.[0]?.message || {};
    const text = Array.isArray(msg.content)
      ? msg.content.map((p: any) => p.text || '').join('')
      : msg.content || '';
    const sources: AiSource[] = (msg.annotations || [])
      .filter((a: any) => a.type === 'url_citation')
      .map((a: any) => ({ url: a.url_citation?.url, title: a.url_citation?.title }));
    return { text: text.trim() || 'No response returned.', sources: this.dedupeSources(sources), input: mode };
  }

  // 3. Anthropic Claude (frames + server-side web search with citations)
  private static readonly CLAUDE_FALLBACK_MODELS = new Set([
    'claude-fable-5-2',
    'claude-fable-5-1',
    'claude-opus-5-5',
    'claude-opus-5',
    'claude-sonnet-5-5',
  ]);

  private static async callClaude(req: AiRequest, model: string, apiKey: string): Promise<AiResult> {
    if (!apiKey) throw new Error('Claude API Key is missing. Please set it in extension options.');

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    };

    const userContent: any[] = [];
    const input: AiResult['input'] = req.frames?.length ? 'frames' : 'text';
    for (const f of req.frames || []) {
      userContent.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: f } });
    }
    userContent.push({ type: 'text', text: req.prompt });

    const messages: any[] = [{ role: 'user', content: userContent }];
    const body: Record<string, unknown> = {
      model,
      // Thinking is always on for current models and counts toward max_tokens
      max_tokens: 16000,
      messages,
    };
    if (req.webSources) {
      // The dynamic-filtering variant needs Opus/Sonnet-class models; Haiku keeps the basic one
      const type = /haiku/.test(model) ? 'web_search_20250305' : 'web_search_20260209';
      body.tools = [{ type, name: 'web_search', max_uses: 5 }];
    }
    if (this.CLAUDE_FALLBACK_MODELS.has(model)) {
      headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
      body.fallbacks = 'default';
    }

    const textParts: string[] = [];
    const sources: AiSource[] = [];
    // Server tools may pause a long turn; resend to let it continue
    for (let round = 0; round < 4; round++) {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`Claude API Error (${res.status}): ${await res.text()}`);
      const data = await res.json();

      if (data.stop_reason === 'refusal') {
        throw new Error(
          `Claude declined this request${data.stop_details?.explanation ? `: ${data.stop_details.explanation}` : '.'}`
        );
      }

      for (const block of data.content || []) {
        if (block.type === 'text') {
          textParts.push(block.text);
          for (const c of block.citations || []) {
            if (c.url) sources.push({ url: c.url, title: c.title });
          }
        } else if (block.type === 'web_search_tool_result' && Array.isArray(block.content)) {
          for (const r of block.content) if (r.url) sources.push({ url: r.url, title: r.title });
        }
      }

      if (data.stop_reason !== 'pause_turn') break;
      messages.push({ role: 'assistant', content: data.content });
    }

    const text = textParts.join('').trim();
    return { text: text || 'No response returned from Claude.', sources: this.dedupeSources(sources), input };
  }
}
