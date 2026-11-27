import { AIProvider, AiResult } from '../types';

/** What the user has connected right now (computed in the background). */
export interface Connections {
  chatgpt: boolean;
  openrouter: boolean;
  gemini: boolean;
  openai: boolean;
  claude: boolean;
  builtin: boolean;
  builtinAudio: boolean;
  custom: boolean;
}

/**
 * video        = the model should watch + listen to the whole clip
 * vision       = frames attached
 * sources      = answer must come with web sources
 * text         = plain prompt
 * transcribe   = speech to text
 */
export type AiTask = 'video' | 'vision' | 'sources' | 'text' | 'transcribe';

/** A routed answer: which provider actually answered and why. */
export interface RoutedAiResult extends AiResult {
  via: string;
  reason: string;
}

export const PROVIDER_LABEL: Record<AIProvider, string> = {
  auto: 'Auto',
  chatgpt: 'ChatGPT',
  openrouter: 'OpenRouter',
  gemini: 'Gemini',
  builtin: 'On-device',
  openai: 'OpenAI',
  claude: 'Claude',
  custom: 'Custom',
};

/** Providers that can search the web and cite sources. */
export const SEARCH_CAPABLE = new Set<AIProvider>(['gemini', 'chatgpt', 'openrouter', 'claude']);

const ORDER: Record<AiTask, AIProvider[]> = {
  // Gemini watches the whole video; OpenRouter routes to a Google model; then frames
  video: ['gemini', 'openrouter', 'chatgpt', 'claude', 'openai', 'builtin', 'custom'],
  vision: ['chatgpt', 'openrouter', 'gemini', 'claude', 'openai', 'builtin', 'custom'],
  sources: ['gemini', 'chatgpt', 'openrouter', 'claude', 'openai', 'builtin', 'custom'],
  text: ['chatgpt', 'openrouter', 'gemini', 'claude', 'openai', 'builtin', 'custom'],
  // ChatGPT plan usage has no audio input, Claude has none either
  transcribe: ['gemini', 'openai', 'openrouter', 'builtin', 'custom'],
};

export class AiRouter {
  /**
   * Ordered candidates for a task. `preferred` (an explicitly chosen provider)
   * goes first when it is connected and able to do the task.
   */
  public static pick(task: AiTask, conn: Connections, preferred: AIProvider = 'auto'): AIProvider[] {
    const ok = (p: AIProvider): boolean => {
      if (p === 'auto') return false;
      if (p === 'builtin') return task === 'transcribe' ? conn.builtinAudio : conn.builtin;
      return Boolean(conn[p as keyof Connections]);
    };
    let list = ORDER[task].filter(ok);
    if (preferred !== 'auto') {
      list = ok(preferred) && ORDER[task].includes(preferred) ? [preferred, ...list.filter((p) => p !== preferred)] : list;
    }
    return list;
  }

  public static noneConnectedMessage(lang: 'ar' | 'en', task: AiTask): string {
    if (task === 'transcribe') {
      return lang === 'ar'
        ? 'لاستخراج الكلام اربط حساباً يسمع الصوت: Google Gemini (مجاني) أو OpenRouter. اشتراك ChatGPT لا يدعم الصوت.'
        : 'To extract speech, connect an account that can listen: Google Gemini (free) or OpenRouter. ChatGPT plan usage has no audio.';
    }
    return lang === 'ar'
      ? 'اربط حساباً واحداً من نافذة الإضافة ← الذكاء: ChatGPT، أو OpenRouter، أو Google Gemini (مجاني)، أو الذكاء على الجهاز.'
      : 'Connect one account in the extension popup → AI: ChatGPT, OpenRouter, Google Gemini (free), or On-device.';
  }

  /** Short human reason for the drawer status line. */
  public static reason(task: AiTask, result: AiResult, provider: AIProvider): string {
    const parts: string[] = [];
    if (result.input === 'video') parts.push('watched video');
    else if (result.input === 'frames') parts.push('frames');
    if (result.sources.length) parts.push('sources');
    else if (task === 'sources' && !SEARCH_CAPABLE.has(provider)) parts.push('no web search');
    return parts.join(' · ');
  }
}
