import { localizeError } from '../core/error-i18n';
import type { Language } from '../types';

export interface ViewedStoryLogEntry {
  userId: string;
  username: string;
  picUrl?: string;
  slidesViewed: number;
  postShortcode?: string;
  postUrl?: string;
  via: 'graphql' | 'rest';
  at: number;
}

export interface StoryViewerTarget {
  idOrCode: string;
  shortcode?: string;
  postUrl?: string;
  ownerUsername?: string;
  /** Optional override for delay in seconds between each story view */
  delaySeconds?: number;
}

/**
 * Status text is stored as a code + numbers, never as a finished sentence, so switching
 * the UI language re-renders it correctly (a stored Arabic sentence would leak into the
 * English UI and vice versa).
 */
export type StoryNote =
  | { code: 'signIn' }
  | { code: 'fetchingComments' }
  | { code: 'fetchingCommentsProgress'; fetched: number; page: number }
  | { code: 'foundCommenters'; count: number }
  | { code: 'noCommenters' }
  | { code: 'checking'; done: number; total: number; found: number; failed: number }
  | { code: 'checkFailed'; reason: string }
  | { code: 'allSeen'; checked: number; seenAccounts: number }
  | { code: 'noneActive'; checked: number; total: number; failed: number }
  | { code: 'viewing'; slides: number; accounts: number }
  | { code: 'completed'; slides: number; accounts: number }
  | { code: 'raw'; text: string };

export interface StoryViewerStatus {
  phase: 'idle' | 'fetching_comments' | 'checking_stories' | 'viewing' | 'paused' | 'done' | 'stopped' | 'error';
  targetLabel: string;
  commentsFetched: number;
  commentersFound: number;
  commentersChecked: number;
  /** Commenters whose story check failed (unknown, NOT "no story") */
  commentersFailed: number;
  activeAccounts: number;
  totalSlides: number;
  accountsDone: number;
  slidesViewed: number;
  delaySeconds: number;
  currentUser?: {
    id: string;
    username: string;
    picUrl?: string;
    slideIndex: number;
    slideTotal: number;
  };
  ghostBypassed: boolean;
  /** Progress/result note, rendered in the CURRENT UI language by `formatStoryNote` */
  note?: StoryNote;
  /** Failure note (phase 'error'), also rendered at display time */
  errorNote?: StoryNote;
}

export function formatStoryNote(note: StoryNote | undefined, lang: Language): string {
  if (!note) return '';
  const ar = lang === 'ar';
  switch (note.code) {
    case 'signIn':
      return ar ? 'سجّل الدخول إلى إنستقرام أولاً.' : 'Please sign in to Instagram first.';
    case 'fetchingComments':
      return ar ? 'جاري سحب كل المعلّقين على المنشور…' : 'Fetching all post commenters…';
    case 'fetchingCommentsProgress':
      return ar
        ? `جاري سحب كل المعلّقين… (${note.fetched} تعليق · دفعة ${note.page})`
        : `Fetching all commenters… (${note.fetched} comments · batch ${note.page})`;
    case 'foundCommenters':
      return ar
        ? `تم العثور على ${note.count} معلّق — جاري فحص الستوريات النشطة…`
        : `Found ${note.count} commenters — checking active stories…`;
    case 'noCommenters':
      return ar ? 'لم يتم العثور على معلّقين في هذا المنشور.' : 'No commenters found on this post.';
    case 'checking':
      return ar
        ? `فحص الستوريات: ${note.done} / ${note.total} معلّق · ${note.found} لديهم ستوري${note.failed ? ` · فشل ${note.failed}` : ''}`
        : `Checking stories: ${note.done} / ${note.total} commenters · ${note.found} with stories${note.failed ? ` · ${note.failed} failed` : ''}`;
    case 'checkFailed': {
      const reason = localizeError(note.reason, lang) || (ar ? 'خطأ غير معروف' : 'unknown error');
      return ar
        ? `تعذّر فحص الستوريات (${reason}). حدّث صفحة إنستقرام وحاول مرة ثانية.`
        : `Could not check stories (${reason}). Reload Instagram and try again.`;
    }
    case 'allSeen':
      return ar
        ? `تم فحص ${note.checked} معلّق · ${note.seenAccounts} لديهم ستوري لكنها مشاهدة مسبقاً (اضغط مسح السجل لإعادة المشاهدة).`
        : `Checked ${note.checked} commenters · ${note.seenAccounts} have stories you already viewed (press Clear to view again).`;
    case 'noneActive':
      return ar
        ? `تم فحص ${note.checked} من ${note.total} معلّق — لا أحد منهم لديه ستوري ظاهر لك حالياً${note.failed ? ` (فشل فحص ${note.failed})` : ''}.`
        : `Checked ${note.checked} of ${note.total} commenters — none has a story visible to you right now${note.failed ? ` (${note.failed} failed)` : ''}.`;
    case 'viewing':
      return ar
        ? `جاري مشاهدة ${note.slides} ستوري لـ ${note.accounts} معلّق…`
        : `Viewing ${note.slides} stories across ${note.accounts} commenters…`;
    case 'completed':
      return ar
        ? `اكتملت المشاهدة: ${note.slides} ستوري لـ ${note.accounts} معلّق ✓`
        : `Completed: viewed ${note.slides} stories across ${note.accounts} commenters ✓`;
    case 'raw':
      return localizeError(note.text, lang);
  }
}
