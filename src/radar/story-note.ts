import { localizeError } from '../core/error-i18n';
import type { Language } from '../types';

/** How a view was sent: web GraphQL, the app seen endpoint (www or app host), or the old web beacon */
export type StorySeenMethod = 'graphql' | 'v2' | 'v2host' | 'webroot';

export function seenMethodLabel(m: StorySeenMethod | 'rest' | undefined): string {
  switch (m) {
    case 'graphql':
      return 'GraphQL';
    case 'v2':
      return 'App API (www)';
    case 'v2host':
      return 'App API (i.instagram.com)';
    case 'webroot':
      return 'Web beacon';
    default:
      return 'REST';
  }
}

export interface ViewedStoryLogEntry {
  userId: string;
  username: string;
  picUrl?: string;
  slidesViewed: number;
  postShortcode?: string;
  postUrl?: string;
  via: StorySeenMethod | 'rest';
  at: number;
  /** Story likes sent to this account in the run */
  liked?: number;
  /** Instagram's own seen record checked after viewing */
  verify?: 'confirmed' | 'unconfirmed' | 'unknown';
}

/** Whose stories to watch for a post */
export type StoryAudienceSource = 'commenters' | 'likers' | 'both';
/** normal = one slide at a time with your delay; turbo = parallel views with a tiny gap */
export type StorySpeed = 'normal' | 'turbo';
/** Which slides to take first when only N slides per account are watched */
export type StorySlideOrder = 'oldest' | 'newest';

export const STORY_AUDIENCE_MAX = 3000;

export interface StoryViewerTarget {
  idOrCode: string;
  shortcode?: string;
  postUrl?: string;
  ownerUsername?: string;
  /** Optional override for delay in seconds between each story view */
  delaySeconds?: number;
  source?: StoryAudienceSource;
  /** Max accounts to check for this post (1..3000) */
  audienceLimit?: number;
  /** Slides to watch per account (0 = all) */
  slidesPerAccount?: number;
  slideOrder?: StorySlideOrder;
  likeMode?: 'off' | 'one' | 'all';
  /** Watch these accounts instead of a post's audience */
  usernames?: string[];
  /** Seen test: each story of the account gets a different method, for a viewers-list check */
  lab?: boolean;
}

export interface JobQueueEntry {
  id: string;
  label: string;
  addedAt: number;
}

/**
 * Status text is stored as a code + numbers, never as a finished sentence, so switching
 * the UI language re-renders it correctly (a stored Arabic sentence would leak into the
 * English UI and vice versa).
 */
export type StoryNote =
  | { code: 'signIn' }
  | { code: 'queued'; position: number }
  | { code: 'fetchingLikers'; fetched: number }
  | { code: 'foundAudience'; count: number; commenters: number; likers: number }
  | { code: 'turboDownshift' }
  | { code: 'rateLimited'; reason: string }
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
  | { code: 'completedLiked'; slides: number; accounts: number; liked: number }
  | { code: 'likesPaused' }
  | { code: 'verifying'; done: number; total: number }
  | { code: 'calibrating'; method: StorySeenMethod }
  | { code: 'calibrated'; method: StorySeenMethod }
  | { code: 'calibrationFailed' }
  | { code: 'resolvingUsers'; done: number; total: number }
  | { code: 'labDone'; slides: number; username: string }
  | { code: 'calibrationUnverifiable' }
  | { code: 'retryingUnconfirmed'; accounts: number }
  | { code: 'verified'; slides: number; accounts: number; confirmed: number; unconfirmed: number; unknown: number }
  | { code: 'raw'; text: string };

export interface StoryViewerStatus {
  phase: 'idle' | 'fetching_comments' | 'checking_stories' | 'viewing' | 'verifying' | 'paused' | 'done' | 'stopped' | 'error';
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
  source?: StoryAudienceSource;
  speed?: StorySpeed;
  /** Turbo fell back to normal speed after Instagram slowed it down */
  downshifted?: boolean;
  likersFetched?: number;
  /** Story likes sent in this run */
  storiesLiked?: number;
  /** Instagram limited likes: viewing went on without them */
  likesPaused?: boolean;
  /** Accounts whose view Instagram confirmed / did not record / could not be checked */
  verifyConfirmed?: number;
  verifyUnconfirmed?: number;
  verifyUnknown?: number;
  /** Seen method Instagram confirmed for this job (tested on the first story) */
  seenMethod?: StorySeenMethod;
  calibration?: 'confirmed' | 'failed' | 'unverifiable';
  /** Raw evidence (no cookies/tokens) when Instagram did not confirm a test view */
  diagnosticReport?: string;
  /** Jobs waiting for the current one to finish */
  queue?: JobQueueEntry[];
  queueHeld?: boolean;
  /** Confirmation shown after adding a job while another one runs */
  queuedNote?: StoryNote;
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
    case 'queued':
      return ar
        ? `أُضيفت المهمة للطابور (رقم ${note.position}) وستبدأ تلقائياً بعد انتهاء الحالية.`
        : `Added to the queue (#${note.position}); it starts automatically when the current task ends.`;
    case 'fetchingLikers':
      return ar ? `جاري سحب المعجبين… (${note.fetched})` : `Fetching likers… (${note.fetched})`;
    case 'foundAudience':
      return ar
        ? `${note.count} حساب للفحص (${note.commenters} معلّق · ${note.likers} معجب) — جاري فحص الستوريات النشطة…`
        : `${note.count} accounts to check (${note.commenters} commenters · ${note.likers} likers) — checking active stories…`;
    case 'turboDownshift':
      return ar
        ? 'إنستقرام أبطأ الطلبات — تم التحويل تلقائياً للسرعة العادية لإكمال المهمة بأمان.'
        : 'Instagram slowed requests down — switched to normal speed automatically to finish safely.';
    case 'rateLimited':
      // The raw server text adds nothing for the user; the cause is always "too many actions"
      return ar
        ? 'أوقف إنستقرام الإجراءات مؤقتاً لأن الحساب نفّذ طلبات كثيرة في وقت قصير. أرِح الحساب ساعة أو أكثر، ثم استأنف الطابور بالسرعة العادية.'
        : 'Instagram paused actions for now because the account sent many requests in a short time. Rest the account for an hour or more, then resume the queue at normal speed.';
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
      return ar ? 'لم يتم العثور على حسابات (معلّقين أو معجبين) في هذا المنشور.' : 'No commenters or likers found on this post.';
    case 'checking':
      return ar
        ? `فحص الستوريات: ${note.done} / ${note.total} حساب · ${note.found} لديهم ستوري${note.failed ? ` · فشل ${note.failed}` : ''}`
        : `Checking stories: ${note.done} / ${note.total} accounts · ${note.found} with stories${note.failed ? ` · ${note.failed} failed` : ''}`;
    case 'checkFailed': {
      const reason = localizeError(note.reason, lang) || (ar ? 'خطأ غير معروف' : 'unknown error');
      return ar
        ? `تعذّر فحص الستوريات (${reason}). حدّث صفحة إنستقرام وحاول مرة ثانية.`
        : `Could not check stories (${reason}). Reload Instagram and try again.`;
    }
    case 'allSeen':
      return ar
        ? `تم فحص ${note.checked} حساب · ${note.seenAccounts} لديهم ستوري لكنها مشاهدة مسبقاً (اضغط مسح السجل لإعادة المشاهدة).`
        : `Checked ${note.checked} accounts · ${note.seenAccounts} have stories you already viewed (press Clear to view again).`;
    case 'noneActive':
      return ar
        ? `تم فحص ${note.checked} من ${note.total} حساب — لا أحد منهم لديه ستوري ظاهر لك حالياً${note.failed ? ` (فشل فحص ${note.failed})` : ''}.`
        : `Checked ${note.checked} of ${note.total} accounts — none has a story visible to you right now${note.failed ? ` (${note.failed} failed)` : ''}.`;
    case 'viewing':
      return ar
        ? `جاري مشاهدة ${note.slides} ستوري لـ ${note.accounts} حساب…`
        : `Viewing ${note.slides} stories across ${note.accounts} accounts…`;
    case 'completed':
      return ar
        ? `اكتملت المشاهدة: ${note.slides} ستوري لـ ${note.accounts} حساب ✓`
        : `Completed: viewed ${note.slides} stories across ${note.accounts} accounts ✓`;
    case 'calibrating':
      return ar
        ? `اختبار طريقة المشاهدة (${seenMethodLabel(note.method)}) والتأكد من إنستقرام أنها تُسجَّل…`
        : `Testing the view method (${seenMethodLabel(note.method)}) and checking with Instagram that it counts…`;
    case 'calibrated':
      return ar
        ? `أكّد إنستقرام أن المشاهدة تُسجَّل بطريقة ${seenMethodLabel(note.method)} — جاري الإكمال بها.`
        : `Instagram confirmed views count via ${seenMethodLabel(note.method)} — continuing with it.`;
    case 'resolvingUsers':
      return ar ? `جاري البحث عن الحسابات… (${note.done} / ${note.total})` : `Looking up accounts… (${note.done} / ${note.total})`;
    case 'labDone':
      return ar
        ? `انتهى الاختبار على ${note.slides} ستوري. افتح حساب @${note.username} من الجوال، وفي كل ستوري افتح قائمة المشاهدين: الستوري التي يظهر فيها اسمك تعني أن طريقتها تعمل. انسخ التقرير وأرسله مع أرقام الستوريات التي ظهرت فيها.`
        : `Test finished on ${note.slides} stories. Open @${note.username} on your phone and check each story's viewers: every story that lists you means its method works. Copy the report and send it with the story numbers that listed you.`;
    case 'calibrationFailed':
      return ar
        ? 'لم يسجّل إنستقرام مشاهدة الاختبار بأي طريقة، فتم إيقاف المهمة لتجنّب طلبات بلا فائدة. انسخ تقرير التشخيص وأرسله.'
        : 'Instagram did not record the test view with either method, so the job stopped to avoid useless requests. Copy the diagnostic report and send it.';
    case 'calibrationUnverifiable':
      return ar
        ? 'تعذّر قراءة سجل المشاهدة من إنستقرام للاختبار (اختفت الستوري أو لم يرد) — المتابعة بالطريقة التلقائية، وسيُفحص كل حساب في النهاية.'
        : 'Could not read Instagram\'s seen record for the test (story gone or no answer) — continuing with the automatic method; every account is checked at the end.';
    case 'completedLiked':
      return ar
        ? `اكتمل: شوهد ${note.slides} ستوري لـ ${note.accounts} حساب · ${note.liked} لايك ✓`
        : `Completed: viewed ${note.slides} stories across ${note.accounts} accounts · ${note.liked} likes ✓`;
    case 'likesPaused':
      return ar
        ? 'أوقف إنستقرام اللايكات مؤقتاً على حسابك — أُوقفت اللايكات لبقية المهمة وتستمر المشاهدة.'
        : 'Instagram limited likes on your account for now — likes are off for the rest of this job; viewing continues.';
    case 'verifying':
      return ar
        ? `جاري التأكد من إنستقرام أن المشاهدات سُجّلت… (${note.done} / ${note.total} حساب)`
        : `Confirming with Instagram that the views were recorded… (${note.done} / ${note.total} accounts)`;
    case 'retryingUnconfirmed':
      return ar
        ? `${note.accounts} حساب لم تُسجّل مشاهدته بعد — إعادة المشاهدة مرة واحدة ثم إعادة التأكد…`
        : `${note.accounts} accounts not recorded yet — viewing them once more, then checking again…`;
    case 'verified': {
      const extra = ar
        ? `${note.unconfirmed ? ` · ${note.unconfirmed} لم يسجّلها إنستقرام` : ''}${note.unknown ? ` · ${note.unknown} تعذّر التأكد (انتهت أو لم يرد إنستقرام)` : ''}`
        : `${note.unconfirmed ? ` · ${note.unconfirmed} not recorded by Instagram` : ''}${note.unknown ? ` · ${note.unknown} could not be checked (expired or no answer)` : ''}`;
      return ar
        ? `اكتمل: ${note.slides} ستوري لـ ${note.accounts} حساب · مؤكَّد من إنستقرام: ${note.confirmed} / ${note.accounts}${extra}`
        : `Completed: ${note.slides} stories across ${note.accounts} accounts · confirmed by Instagram: ${note.confirmed} / ${note.accounts}${extra}`;
    }
    case 'raw':
      return localizeError(note.text, lang);
  }
}

// ───────────────────────── comment liker (shared with the panel) ─────────────────────────

export interface CommentLikeTarget {
  idOrCode: string;
  shortcode?: string;
  postUrl?: string;
  ownerUsername?: string;
  /** Commenters to like (0 = every commenter) */
  limit: number;
}

export type LikeNote =
  | { code: 'signIn' }
  | { code: 'queued'; position: number }
  | { code: 'fetching'; fetched: number }
  | { code: 'liking'; total: number }
  | { code: 'noneToLike'; alreadyLiked: number }
  | { code: 'completed'; liked: number; failed: number }
  | { code: 'rateLimited'; reason: string; liked: number }
  | { code: 'raw'; text: string };

export interface CommentLikerStatus {
  phase: 'idle' | 'fetching' | 'liking' | 'paused' | 'done' | 'stopped' | 'error';
  targetLabel: string;
  commentsFetched: number;
  /** Commenters that will get a like this run */
  eligible: number;
  alreadyLiked: number;
  liked: number;
  failed: number;
  limit: number;
  delaySeconds: number;
  currentUser?: string;
  note?: LikeNote;
  errorNote?: LikeNote;
  queuedNote?: LikeNote;
  queue?: JobQueueEntry[];
  queueHeld?: boolean;
}

export function formatLikeNote(note: LikeNote | undefined, lang: Language): string {
  if (!note) return '';
  const ar = lang === 'ar';
  switch (note.code) {
    case 'signIn':
      return ar ? 'سجّل الدخول إلى إنستقرام أولاً.' : 'Please sign in to Instagram first.';
    case 'queued':
      return ar
        ? `أُضيفت المهمة للطابور (رقم ${note.position}) وستبدأ تلقائياً بعد انتهاء الحالية.`
        : `Added to the queue (#${note.position}); it starts automatically when the current task ends.`;
    case 'fetching':
      return ar ? `جاري سحب التعليقات… (${note.fetched})` : `Fetching comments… (${note.fetched})`;
    case 'liking':
      return ar ? `جاري الإعجاب بتعليقات ${note.total} معلّق…` : `Liking comments from ${note.total} commenters…`;
    case 'noneToLike':
      return ar
        ? `لا توجد تعليقات جديدة للإعجاب${note.alreadyLiked ? ` (${note.alreadyLiked} معجب بها مسبقاً)` : ''}.`
        : `No new comments to like${note.alreadyLiked ? ` (${note.alreadyLiked} already liked)` : ''}.`;
    case 'completed':
      return ar
        ? `اكتمل: تم الإعجاب بتعليقات ${note.liked} معلّق${note.failed ? ` · فشل ${note.failed}` : ''} ✓`
        : `Completed: liked comments from ${note.liked} commenters${note.failed ? ` · ${note.failed} failed` : ''} ✓`;
    case 'rateLimited': {
      const reason = localizeError(note.reason, lang);
      return ar
        ? `أوقف إنستقرام الإعجابات مؤقتاً بعد ${note.liked}${reason ? ` (${reason})` : ''}. انتظر ثم استأنف الطابور.`
        : `Instagram paused likes after ${note.liked}${reason ? ` (${reason})` : ''}. Wait, then resume the queue.`;
    }
    case 'raw':
      return localizeError(note.text, lang);
  }
}
