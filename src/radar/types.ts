import { AiSource, RadarCommentStyle } from '../types';

export type RadarToolKind =
  | 'tool'
  | 'ai_model'
  | 'website'
  | 'app'
  | 'repo'
  | 'prompt'
  | 'product'
  | 'trend';

export interface RadarToolItem {
  name: string;
  kind: RadarToolKind;
  summary: string;
  /** Verified https:// URL when visible on screen, in caption, or confirmed via web grounding */
  url?: string;
  /** Exact search query / handle so the user can find the tool in 1 click even without a direct URL */
  searchQuery: string;
}

export interface RadarViralBreakdown {
  isTrending: boolean;
  /** 0..100 estimated viral / algorithm momentum score */
  viralScore: number;
  topicTag: string;
  /** What grabs attention in the first 1-3 seconds or visual frame */
  hook: string;
  /** 2-4 concrete reasons the algorithm / audience rewarded this post */
  whyItWorked: string[];
  /** 1-sentence replicable formula for creators */
  formula: string;
}

export interface RadarCommentsPack {
  /** True when auto-commenting should be suppressed (grief, death, tragedy, sponsored ad, sensitive) */
  skipAuto: boolean;
  skipReason?: string;
  recommendedStyle: Exclude<RadarCommentStyle, 'auto'>;
  auto: string;
  info: string;
  funny: string;
  question: string;
}

export interface RadarMetrics {
  likes?: number;
  comments?: number;
  plays?: number;
  shares?: number;
  saves?: number;
  ageHours?: number;
  viewsPerHour?: number;
  engagementPct?: number;
}

export interface RadarReport {
  /** Canonical key: shortcode when available, otherwise clean numeric pk */
  key: string;
  mediaId: string;
  shortcode?: string;
  postUrl: string;
  mediaType: 'image' | 'video' | 'carousel';
  ownerUsername: string;
  ownerFullName?: string;
  thumbUrl?: string;
  captionSnippet: string;
  scannedAt: number;
  via: string;
  headline: string;
  visualSummary: string;
  keyTakeaways: string[];
  tools: RadarToolItem[];
  viral: RadarViralBreakdown;
  metrics?: RadarMetrics;
  /** Detected content category / niche (e.g. 'comedy', 'football', 'tech', or custom) */
  nicheId?: string;
  /** Human-readable niche label */
  nicheLabel?: string;
  /** Number of trained comments from CommentBank injected into this analysis */
  trainedExamplesUsed?: number;
  /** Number of comments harvested from this post into CommentBank */
  harvestedCount?: number;
  comments: RadarCommentsPack;
  sources: AiSource[];
  commented?: {
    text: string;
    at: number;
    mode: 'manual' | 'auto';
    style: RadarCommentStyle;
  };
}

export interface SavedRadarTool extends RadarToolItem {
  id: string;
  postKey: string;
  postUrl: string;
  ownerUsername: string;
  savedAt: number;
  starred?: boolean;
}

export interface CommentLogEntry {
  key: string;
  mediaId: string;
  postUrl: string;
  ownerUsername: string;
  text: string;
  style: RadarCommentStyle;
  mode: 'manual' | 'auto';
  at: number;
}
