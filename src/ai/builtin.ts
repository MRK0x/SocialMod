/**
 * Chrome's built-in model (Prompt API / Gemini Nano): no account, no key,
 * runs on the device. Docs: https://developer.chrome.com/docs/ai/prompt-api
 *
 * The LanguageModel global is exposed to extension window and worker scripts.
 * The first create() downloads the model and needs a user gesture, so the
 * popup's "Enable" button does that; afterwards the service worker can create
 * sessions on its own.
 */

export type BuiltinAvailability = 'unavailable' | 'downloadable' | 'downloading' | 'available' | 'unsupported';

export interface BuiltinStatus {
  state: BuiltinAvailability;
  /** Audio input needs a GPU; reported separately */
  audio: boolean;
  /** Output language actually supported for Arabic answers */
  arabic: boolean;
}

const api = (): any => (globalThis as any).LanguageModel;

// Nano accepts only en/ja/es/de/fr. Declaring 'ar' aborts the request outright, so we
// declare English; Arabic text still goes in, and answers are translated after.
const options = (_outLang: 'ar' | 'en', withImage: boolean, withAudio: boolean) => ({
  expectedInputs: [
    { type: 'text', languages: ['en'] },
    ...(withImage ? [{ type: 'image' }] : []),
    ...(withAudio ? [{ type: 'audio' }] : []),
  ],
  expectedOutputs: [{ type: 'text', languages: ['en'] }],
});

async function availability(opts: object): Promise<BuiltinAvailability> {
  const LM = api();
  if (!LM?.availability) return 'unsupported';
  try {
    return (await LM.availability(opts)) as BuiltinAvailability;
  } catch {
    return 'unavailable';
  }
}

async function translatorAvailable(): Promise<boolean> {
  const T = (globalThis as any).Translator;
  if (!T?.availability) return false;
  try {
    const a = await T.availability({ sourceLanguage: 'en', targetLanguage: 'ar' });
    return a === 'available' || a === 'downloadable' || a === 'downloading';
  } catch {
    return false;
  }
}

/** Chrome's on-device Translator API (en → ar); null when not available here. */
async function translateToArabic(text: string): Promise<string | null> {
  const T = (globalThis as any).Translator;
  if (!T?.create) return null;
  try {
    if ((await T.availability({ sourceLanguage: 'en', targetLanguage: 'ar' })) !== 'available') return null;
    const tr = await T.create({ sourceLanguage: 'en', targetLanguage: 'ar' });
    try {
      // Translate paragraph by paragraph to keep lists and line breaks
      const parts = await Promise.all(text.split(/\n{2,}/).map((p) => (p.trim() ? tr.translate(p) : '')));
      return parts.join('\n\n');
    } finally {
      tr.destroy?.();
    }
  } catch {
    return null;
  }
}

export class BuiltinAi {
  public static async status(): Promise<BuiltinStatus> {
    const base = await availability(options('en', true, false));
    const textOnly = base === 'unavailable' ? await availability(options('en', false, false)) : base;
    const state = base === 'unavailable' ? textOnly : base;
    const audio = (await availability(options('en', false, true))) === 'available';
    // Arabic answers come from Chrome's built-in Translator (en → ar) when present
    const arabic = await translatorAvailable();
    return { state, audio, arabic };
  }

  /**
   * Popup only (needs the click's user activation): starts or resumes the
   * model download and reports progress 0..1.
   */
  public static async enable(onProgress: (p: number) => void): Promise<void> {
    const LM = api();
    if (!LM?.create) throw new Error('This browser does not offer on-device AI (Chrome 148+ on desktop is needed).');
    const session = await LM.create({
      ...options('en', true, false),
      monitor(m: EventTarget) {
        m.addEventListener('downloadprogress', (e: any) => onProgress(Number(e.loaded) || 0));
      },
    });
    session.destroy?.();
  }

  /** Service worker: one prompt with optional frames and audio. */
  public static async prompt(
    text: string,
    lang: 'ar' | 'en',
    framesB64: string[] = [],
    wavB64?: string
  ): Promise<string> {
    const LM = api();
    if (!LM?.create) throw new Error('On-device AI is not available in this browser.');

    // Small context window: keep a few frames and clip long prompts
    const frames = framesB64.slice(0, 4);
    const withAudio = !!wavB64;
    const opts = options('en', frames.length > 0, withAudio);
    const state = await availability(opts);
    if (state !== 'available') {
      throw new Error(
        state === 'downloadable' || state === 'downloading'
          ? 'On-device AI is not downloaded yet. Open the extension popup → AI → On-device → Enable.'
          : withAudio
            ? 'On-device AI cannot listen to audio on this computer (it needs a GPU).'
            : 'On-device AI is not supported on this computer.'
      );
    }

    const content: any[] = [{ type: 'text', value: text.slice(0, 6000) }];
    for (const f of frames) content.push({ type: 'image', value: await (await fetch(`data:image/jpeg;base64,${f}`)).blob() });
    if (wavB64) content.push({ type: 'audio', value: await (await fetch(`data:audio/wav;base64,${wavB64}`)).blob() });

    const session = await LM.create(opts);
    try {
      const answer = String(await session.prompt([{ role: 'user', content }]));
      if (lang !== 'ar') return answer;
      const translated = await translateToArabic(answer);
      return translated ?? `${answer}\n\n(الذكاء المحلي في Chrome لا يكتب العربية بعد، فالإجابة بالإنجليزية.)`;
    } finally {
      session.destroy?.();
    }
  }
}
