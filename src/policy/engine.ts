import { ExtractedMediaData, PolicySettings } from '../types';
import { TopicId, TOPICS, hasTerm, matchTopics, prepareText, normalizeText } from './topics';
import type { MusicVerdict } from './music-cache';

export type Surface = 'feed' | 'explore' | 'reels' | 'story' | 'other';
/** clean = remove the music, keep the voices (Clean Audio), applied at playback */
export type PolicyAction = 'show' | 'hide' | 'blur' | 'mute' | 'skip' | 'clean';

export type ReasonKey =
  | 'blocked_account'
  | 'blocked_keyword'
  | 'blocked_topic'
  | 'not_allowed'
  | 'not_followed'
  | 'music_licensed'
  | 'music_detected';

export interface PolicyContext {
  surface: Surface;
  musicVerdict?: MusicVerdict;
  /** Which rule families to apply (default: both) */
  parts?: { content?: boolean; music?: boolean };
}

export interface PolicyDecision {
  action: PolicyAction;
  reasons: ReasonKey[];
  /** Topic ids that matched blocked topics (for the label) */
  topics: TopicId[];
  /** True while an async verdict (in-video music) is still pending */
  pending: boolean;
}

const SHOW: PolicyDecision = { action: 'show', reasons: [], topics: [], pending: false };

export const REASON_LABELS: Record<ReasonKey, { ar: string; en: string }> = {
  blocked_account: { ar: 'حساب محظور', en: 'Blocked account' },
  blocked_keyword: { ar: 'كلمة محظورة', en: 'Blocked keyword' },
  blocked_topic: { ar: 'موضوع محظور', en: 'Blocked topic' },
  not_allowed: { ar: 'خارج اهتماماتك', en: 'Outside your interests' },
  not_followed: { ar: 'من حساب لا تتابعه', en: 'Not from an account you follow' },
  music_licensed: { ar: 'موسيقى مرفقة', en: 'Attached music' },
  music_detected: { ar: 'موسيقى في الفيديو', en: 'Music in video' },
};

/** Human label for a decision: first reason, plus the matched topic when relevant. */
export function describeDecision(d: PolicyDecision, lang: 'ar' | 'en'): string {
  if (!d.reasons.length) return '';
  const first = d.reasons[0];
  let label = REASON_LABELS[first][lang];
  if (first === 'blocked_topic' && d.topics.length) {
    label += `: ${TOPICS[d.topics[0]][lang]}`;
  }
  return label;
}

const normUser = (u: string) => normalizeText(u).replace(/^@/, '').trim();

/** Per-policy derived lookups, cached by object identity. */
const prepCache = new WeakMap<PolicySettings, { blocked: Set<string>; trusted: Set<string> }>();
function accountSets(p: PolicySettings) {
  let v = prepCache.get(p);
  if (!v) {
    v = {
      blocked: new Set(p.feed.blockedAccounts.map(normUser).filter(Boolean)),
      trusted: new Set(p.feed.trustedAccounts.map(normUser).filter(Boolean)),
    };
    prepCache.set(p, v);
  }
  return v;
}

/** Maps the configured content action onto what a surface can actually do. */
function contentAction(p: PolicySettings, surface: Surface): PolicyAction {
  if (surface === 'reels' || surface === 'story') return 'skip';
  return p.feed.action === 'blur' ? 'blur' : 'hide';
}

function musicAction(p: PolicySettings, surface: Surface): PolicyAction {
  const a = p.music.action;
  // Clean Audio keeps the post visible; the playing video is cleaned. Feed/Explore
  // treat it like a mute (shown, handled on playback by MusicFilter).
  if (a === 'clean') return surface === 'feed' || surface === 'explore' ? 'mute' : 'clean';
  if (surface === 'reels' || surface === 'story') return a === 'mute' ? 'mute' : 'skip';
  // Feed / Explore tiles cannot be "skipped": hide them, or mute when they play
  return a === 'mute' ? 'mute' : 'hide';
}

/**
 * Decision order:
 *  1. Blocked account → content action (never shown).
 *  2. Trusted account → content rules bypassed (music still applies).
 *  3. Content rules (when feed.exploreFilter): blocked keywords → blocked topics →
 *     whitelist scope → onlyFollowedReels on reels.
 *  4. Music (when music.enabled): licensed metadata, then in-video verdict.
 * A content action (hide/blur/skip) outranks a music mute.
 */
export function evaluate(item: ExtractedMediaData | null | undefined, p: PolicySettings, ctx: PolicyContext): PolicyDecision {
  if (!item) return SHOW;
  const doContent = ctx.parts?.content !== false;
  const doMusic = ctx.parts?.music !== false;
  const owner = normUser(item.owner?.username || '');
  const { blocked, trusted } = accountSets(p);

  // 1. Blocked accounts apply even without the explore filter: the user named them explicitly
  if (doContent && owner && blocked.has(owner)) {
    return { action: contentAction(p, ctx.surface), reasons: ['blocked_account'], topics: [], pending: false };
  }

  const isTrusted = !!owner && trusted.has(owner);

  // 3. Content rules
  if (doContent && !isTrusted && p.feed.exploreFilter) {
    const text = [item.caption || '', item.audioTitle || '', item.audioArtist || '', item.locations.join(' ')].join(' \n ');
    const prep = prepareText(text, item.hashtags);

    if (p.feed.blockedKeywords.some((k) => hasTerm(prep, k))) {
      return { action: contentAction(p, ctx.surface), reasons: ['blocked_keyword'], topics: [], pending: false };
    }

    const blockedTopics = p.feed.blockedTopics as TopicId[];
    if (blockedTopics.length) {
      const hits = matchTopics(prep, blockedTopics);
      if (hits.length) {
        return { action: contentAction(p, ctx.surface), reasons: ['blocked_topic'], topics: hits, pending: false };
      }
    }

    if (p.feed.scope === 'whitelist') {
      // Home feed items without friendship data are almost always from followed accounts
      const followed = item.ownerFollowed === true || (ctx.surface === 'feed' && item.ownerFollowed === undefined);
      const allowed = (p.feed.allowedTopics as TopicId[]).length
        ? matchTopics(prep, p.feed.allowedTopics as TopicId[]).length > 0
        : false;
      if (!followed && !allowed) {
        return { action: contentAction(p, ctx.surface), reasons: ['not_allowed'], topics: [], pending: false };
      }
    }

    if (p.feed.onlyFollowedReels && ctx.surface === 'reels' && item.ownerFollowed === false) {
      return { action: 'skip', reasons: ['not_followed'], topics: [], pending: false };
    }
  }

  // 4. Music
  if (doMusic && p.music.enabled && item.mediaType !== 'image') {
    if (p.music.licensed && item.audioType === 'licensed') {
      return { action: musicAction(p, ctx.surface), reasons: ['music_licensed'], topics: [], pending: false };
    }
    if (p.music.inVideo) {
      if (ctx.musicVerdict === 'music') {
        return { action: musicAction(p, ctx.surface), reasons: ['music_detected'], topics: [], pending: false };
      }
      if (ctx.musicVerdict === 'pending') return { ...SHOW, pending: true };
    }
  }

  return SHOW;
}

export const PolicyEngine = { evaluate, describeDecision };
