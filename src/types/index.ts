export type Language = 'ar' | 'en';

export type ThemePreset =
  | 'default'
  | 'amoled'
  | 'cyberpunk'
  | 'tokyo_night'
  | 'sunset'
  | 'sakura'
  | 'custom'
  | (string & {});

export interface ThemeScheduleSettings {
  mode: 'off' | 'system' | 'time';
  light: string;
  dark: string;
  from: string;
  to: string;
}

export interface ThemeExtrasSettings {
  hideLikeCounts: boolean;
  roundedMedia: boolean;
  largerCaptions: boolean;
  accentStoryRings: boolean;
  reduceMotion: boolean;
}

/** Content policy: the "algorithm" the user controls (see ROADMAP.md). */
export interface PolicySettings {
  music: {
    enabled: boolean;
    /** clean = remove the music, keep voices (on-device source separation) */
    action: 'clean' | 'mute' | 'skip' | 'hide';
    /** Instagram music-library track attached (metadata, instant) */
    licensed: boolean;
    /** On-device audio classifier for music inside the video */
    inVideo: boolean;
    sensitivity: 'low' | 'medium' | 'high';
  };
  shield: {
    mode: 'off' | 'blur_all' | 'blur_people' | 'blur_women';
    revealOnClick: boolean;
    /** Blur when the classifier is unsure */
    strict: boolean;
    /** Who the smart mode covers (PordaAI-style class choice) */
    target: 'women' | 'men' | 'both';
    coverStyle: 'blur' | 'mosaic' | 'black' | 'white' | 'grayscale' | 'color';
    /** '#rrggbb' for coverStyle 'color' */
    coverColor: string;
    /** 1..10: blur radius / mosaic block size */
    strength: number;
    images: boolean;
    videos: boolean;
    /** Cover while the analysis is still running */
    preBlur: boolean;
    /** Cover only the person regions (false = the whole media) */
    regionOnly: boolean;
    /** Hostnames where the shield is off */
    disabledSites: string[];
  };
  feed: {
    /** Home opens the chronological "Following" feed */
    followingOnly: boolean;
    exploreFilter: boolean;
    /** blacklist: show all except blocked; whitelist: show only allowed topics/trusted/followed */
    scope: 'blacklist' | 'whitelist';
    onlyFollowedReels: boolean;
    blockedTopics: string[];
    allowedTopics: string[];
    blockedKeywords: string[];
    blockedAccounts: string[];
    trustedAccounts: string[];
    action: 'hide' | 'blur';
  };
}

/**
 * Small, synced flags only. Larger per-user data (DM nicknames map, chat
 * background image) lives in chrome.storage.local under the module's own keys.
 */
export interface ExtrasSettings {
  confirmLike: boolean;
  confirmFollow: boolean;
  confirmCall: boolean;
  /** Press and hold on a video to play faster, release to return */
  holdToSpeed: boolean;
  holdSpeedRate: number;
  /** Likes / comments / plays / shares line under posts and reels */
  inlineInsights: boolean;
  /** Badge on story rings that expire within the next hours */
  storyExpiryBadge: boolean;
  /** Copy username / name / bio, export followers & following as TXT */
  profileTools: boolean;
  /** Search inside comments, load all, jump to a comment */
  commentTools: boolean;
  dmVoiceDownload: boolean;
  /** Local-only nicknames for people in DM threads */
  dmNicknames: boolean;
  /** Local-only custom chat background (image kept in storage.local) */
  dmBackground: boolean;
  /** Reels behind a passcode (SHA-256 hex of the code; '' = not set) */
  reelsLock: { enabled: boolean; codeHash: string };
  /** Time window ("HH:MM", local time) where Reels or the whole site is blocked */
  quietHours: { enabled: boolean; from: string; to: string; mode: 'block_reels' | 'block_all' };
}

export type PlatformId = 'instagram' | 'twitter' | 'facebook' | 'youtube' | 'tiktok';

/** Marker appended to the story uploader's own requests; background gives only those a mobile User-Agent. */
export const STORY_UPLOAD_MARKER = '__instamod_story=1';

/**
 * auto     = pick the best connected provider per task (smart routing)
 * chatgpt  = user's ChatGPT plan via OpenAI "Sign in with ChatGPT" (no key)
 * builtin  = Chrome's on-device model (Prompt API / Gemini Nano): no account, no key
 */
export type AIProvider = 'auto' | 'chatgpt' | 'openrouter' | 'gemini' | 'builtin' | 'openai' | 'claude' | 'custom';

/** Synced across devices (no secrets). */
export interface AISettings {
  provider: AIProvider;
  modelName: string;
  /** OpenAI-compatible base URL for the custom provider (OmniRoute, LiteLLM, Ollama, vLLM...), e.g. http://localhost:20128/v1 */
  customBaseUrl: string;
  /** Let the model search the web and return source links */
  webSources: boolean;
  /** Send the video itself (or frames) to the model for visual actions */
  videoVision: boolean;
}

/** Stored ONLY in chrome.storage.local so keys never sync to the Google account. */
export interface AIKeys {
  openrouterApiKey: string;
  geminiApiKey: string;
  openaiApiKey: string;
  claudeApiKey: string;
  customApiKey: string;
  /** Runtime only: Google sign-in access token for Gemini (never stored with the keys) */
  geminiAccessToken?: string;
}

export const AI_KEYS_STORAGE = 'aiKeys';

export const DEFAULT_AI_KEYS: AIKeys = {
  openrouterApiKey: '',
  customApiKey: '',
  geminiApiKey: '',
  openaiApiKey: '',
  claudeApiKey: '',
};

export const DEFAULT_MODELS: Record<AIProvider, string> = {
  auto: '',
  chatgpt: '',
  builtin: '',
  openrouter: 'openrouter/auto',
  custom: '',
  gemini: 'gemini-flash-latest',
  openai: 'gpt-5.4-mini',
  claude: 'claude-opus-5-5',
};

/** Static fallbacks; the popup replaces OpenRouter/custom lists with the live /models catalogue. */
export const MODEL_SUGGESTIONS: Record<AIProvider, string[]> = {
  auto: [],
  chatgpt: [],
  builtin: [],
  openrouter: ['openrouter/auto'],
  custom: [],
  gemini: ['gemini-flash-latest', 'gemini-3.8-flash', 'gemini-3.5-flash-lite'],
  openai: ['gpt-5.4-mini', 'gpt-5.4-nano', 'gpt-5.6-luna'],
  claude: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
};

export type RadarCommentMode = 'off' | 'suggest' | 'auto';
export type RadarCommentStyle = 'auto' | 'info' | 'funny' | 'question';

export interface RadarSettings {
  enabled: boolean;
  /** Automatically scan posts/reels after dwelling on them */
  autoScan: boolean;
  /** Dwell threshold in seconds before auto-scanning (2..15) */
  dwellSeconds: number;
  /** Show quick Radar scan button on hovered posts/carousels/reels */
  manualButton: boolean;
  /** off | suggest (1-click send/edit) | auto (guarded auto-comment) */
  commentMode: RadarCommentMode;
  /** Default style: auto | info | funny (witty/Iraqi-Arabic) | question */
  commentStyle: RadarCommentStyle;
  /** Max auto-comments per rolling hour */
  maxPerHour: number;
  /** Max auto-comments per rolling 24h */
  maxPerDay: number;
  /** Minimum cooldown seconds between auto-comments */
  cooldownSeconds: number;
  /** Automatically harvest top comments from scanned posts into the niche Training Bank */
  autoHarvestComments: boolean;
  /** Inject trained niche comments as few-shot style memory for AI comments */
  useTrainedBank: boolean;
  /** Default max commenters to scan for stories per post (0 = unlimited) */
  storyMaxUsersPerPost: number;
  /** Rolling hourly story-slide view cap (0 = unlimited) */
  storyMaxPerHour: number;
  /** Rolling 24h story-slide view cap (0 = unlimited) */
  storyMaxPerDay: number;
  /** User-chosen delay in seconds between each story view (0..60) */
  storyDelaySeconds: number;
  /** normal = sequential with storyDelaySeconds; turbo = parallel views with a tiny gap */
  storySpeed: 'normal' | 'turbo';
  /** Whose stories to watch: commenters, likers, or both */
  storySource: 'commenters' | 'likers' | 'both';
  /** Max accounts checked per post (1..3000) */
  storyAudienceLimit: number;
  /** Slides watched per account (0 = all) */
  storySlidesPerAccount: number;
  /** Which slides come first when only some are watched */
  storySlideOrder: 'oldest' | 'newest';
  /** Story likes while watching: none, the first story of each account, or every story */
  storyLikeMode: 'off' | 'one' | 'all';
  /** Commenters whose comment gets a like per run (0 = every commenter) */
  commentLikeLimit: number;
  /** Delay in seconds between comment likes (0.5..120) */
  commentLikeDelaySeconds: number;
}

export interface UserSettings {
  language: Language;
  reelsScrubber: boolean;
  volumePersistence: boolean;
  savedVolume: number;
  playbackSpeed: number;
  enableShortcuts: boolean;
  autoAdvance: boolean;
  rememberSpeed: boolean;
  detectHiddenMentions: boolean;
  showExactTimestamps: boolean;
  showProfileFullRes: boolean;
  ghostModeStory: boolean;
  ghostModeDM: boolean;
  blockAds: boolean;
  blockSuggestedPosts: boolean;
  theme: ThemePreset;
  themeSchedule: ThemeScheduleSettings;
  themeExtras: ThemeExtrasSettings;
  customCss: string;
  enableDownload: boolean;
  imageDownload: boolean;
  storyUploader: boolean;
  /** Let local AI agents (Claude Code, Codex…) use Instagram through the SocialMod MCP server */
  mcpBridge: boolean;
  hideReelsTab: boolean;
  hideExploreTab: boolean;
  floatingLauncher: boolean;
  policy: PolicySettings;
  /** Beegram-inspired tools (see docs/research/instagram-ios-454-analysis.md) */
  extras: ExtrasSettings;
  /** AI Post Radar + Smart AI Auto-Comment */
  radar: RadarSettings;
  /** Generic video tools + AI on other platforms (Instagram is always on) */
  platforms: Record<Exclude<PlatformId, 'instagram'>, boolean>;
  seekStepSeconds: number;
  ai: AISettings;
}

export const DEFAULT_SETTINGS: UserSettings = {
  language: 'ar',
  reelsScrubber: true,
  volumePersistence: true,
  savedVolume: 0.8,
  playbackSpeed: 1.0,
  enableShortcuts: true,
  autoAdvance: false,
  rememberSpeed: true,
  detectHiddenMentions: true,
  showExactTimestamps: true,
  showProfileFullRes: true,
  ghostModeStory: false,
  ghostModeDM: false,
  blockAds: true,
  blockSuggestedPosts: false,
  theme: 'default',
  themeSchedule: {
    mode: 'off',
    light: 'paper',
    dark: 'amoled',
    from: '07:00',
    to: '19:00',
  },
  themeExtras: {
    hideLikeCounts: false,
    roundedMedia: false,
    largerCaptions: false,
    accentStoryRings: false,
    reduceMotion: false,
  },
  customCss: '',
  enableDownload: true,
  imageDownload: true,
  storyUploader: true,
  mcpBridge: false,
  hideReelsTab: false,
  hideExploreTab: false,
  floatingLauncher: true,
  extras: {
    confirmLike: false,
    confirmFollow: false,
    confirmCall: true,
    holdToSpeed: true,
    holdSpeedRate: 2,
    inlineInsights: true,
    storyExpiryBadge: true,
    profileTools: true,
    commentTools: true,
    dmVoiceDownload: true,
    dmNicknames: true,
    dmBackground: false,
    reelsLock: { enabled: false, codeHash: '' },
    quietHours: { enabled: false, from: '23:00', to: '07:00', mode: 'block_reels' },
  },
  radar: {
    enabled: true,
    autoScan: false,
    dwellSeconds: 4,
    manualButton: true,
    commentMode: 'suggest',
    commentStyle: 'auto',
    maxPerHour: 6,
    maxPerDay: 20,
    cooldownSeconds: 90,
    autoHarvestComments: true,
    useTrainedBank: true,
    storyMaxUsersPerPost: 0,
    storyMaxPerHour: 0,
    storyMaxPerDay: 0,
    storyDelaySeconds: 2,
    storySpeed: 'normal',
    storySource: 'commenters',
    storyAudienceLimit: 1000,
    storySlidesPerAccount: 0,
    storySlideOrder: 'oldest',
    storyLikeMode: 'one',
    commentLikeLimit: 100,
    commentLikeDelaySeconds: 3,
  },
  policy: {
    music: { enabled: false, action: 'mute', licensed: true, inVideo: false, sensitivity: 'medium' },
    shield: {
      mode: 'off',
      revealOnClick: true,
      strict: true,
      target: 'women',
      coverStyle: 'blur',
      coverColor: '#1c1c21',
      strength: 6,
      images: true,
      videos: true,
      preBlur: true,
      regionOnly: true,
      disabledSites: [],
    },
    feed: {
      followingOnly: false,
      exploreFilter: false,
      scope: 'blacklist',
      onlyFollowedReels: false,
      blockedTopics: [],
      allowedTopics: [],
      blockedKeywords: [],
      blockedAccounts: [],
      trustedAccounts: [],
      action: 'hide',
    },
  },
  platforms: { twitter: true, facebook: true, youtube: true, tiktok: true },
  seekStepSeconds: 5,
  ai: {
    provider: 'auto',
    modelName: '',
    customBaseUrl: '',
    webSources: true,
    videoVision: true,
  },
};

/** Live counters a page reports to the popup's Status tab. */
export interface DiagnosticsSnapshot {
  interceptorAlive: boolean;
  mediaCaptured: number;
  storySeenBlocked: number;
  dmSeenBlocked: number;
  adsHidden: number;
  suggestedHidden: number;
  autoAdvanced: number;
  videosTracked: number;
  musicFiltered: number;
  imagesShielded: number;
  policyHidden: number;
  radarScanned: number;
  commentsPosted: number;
  commentsHarvested: number;
  storiesViewed: number;
  commentsLiked: number;
  lastError: string;
}

export interface TaggedUser {
  pk: string;
  username: string;
  fullName: string;
  profilePicUrl?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  isHidden: boolean;
  hiddenReason?: string;
}

export interface ExtractedMediaData {
  id: string;
  shortcode?: string;
  code?: string;
  takenAt?: number;
  mediaType: 'image' | 'video' | 'carousel';
  videoUrl?: string;
  imageUrl?: string;
  /** High-resolution slide image URLs when mediaType is 'carousel' */
  carouselUrls?: string[];
  caption?: string;
  owner?: {
    pk: string;
    username: string;
    fullName?: string;
    profilePicUrl?: string;
  };
  taggedUsers: TaggedUser[];
  hashtags: string[];
  locations: string[];
  audioTitle?: string;
  audioArtist?: string;
  audioUrl?: string;
  isSponsored?: boolean;
  /** 'licensed' = a track from Instagram's music library was attached */
  audioType?: 'licensed' | 'original' | 'none';
  /** Viewer already follows the author (from friendship_status when present) */
  ownerFollowed?: boolean;
  /** Auto-generated captions (WebVTT) when Instagram provides them */
  subtitlesUrl?: string;
  /**
   * Audio-only rendition from the DASH manifest. Instagram often serves the
   * progressive video_versions file WITHOUT sound and ships audio separately.
   */
  audioTrackUrl?: string;
  /** Engagement numbers when the payload has them (inline insights) */
  extraCounts?: { likes?: number; comments?: number; plays?: number; shares?: number; saves?: number };
}

export interface InterceptedPayloadMessage {
  source: 'INSTAMOD_MAIN';
  action: 'MEDIA_DATA_CAPTURED' | 'STORY_DATA_CAPTURED' | 'GHOST_TRIGGERED' | 'PONG' | 'STORY_TRAY';
  data: ExtractedMediaData;
}

export type AiAction =
  | 'analyze_ad'
  | 'summarize'
  | 'deception_audit'
  | 'suggest_comments'
  | 'video_deep'
  | 'find_sources'
  | 'transcript_sources'
  | 'ask';

/** Everything the background needs to run one AI request. */
export interface AiRequest {
  provider: AIProvider;
  model: string;
  prompt: string;
  /** JPEG frames (base64, no data: prefix) sampled across the video */
  frames?: string[];
  /** Direct CDN image URLs (photos / carousel slides) fetched & downscaled in background */
  imageUrls?: string[];
  /** Direct CDN mp4, for models that can watch + listen to the whole video */
  videoUrl?: string;
  webSources: boolean;
}

export interface AiSource {
  title: string;
  url: string;
}

export interface AiResult {
  text: string;
  sources: AiSource[];
  /** What the model actually received: 'video' | 'frames' | 'text' */
  input: 'video' | 'frames' | 'text';
}

/** chrome.tabs.sendMessage contracts handled by the content script. */
export type TabMessage =
  | { action: 'GET_DIAGNOSTICS' } // -> DiagnosticsSnapshot & { platform: PlatformId }
  | { action: 'OPEN_STORY_COMPOSER' } // -> { ok: boolean; error?: string }
  | { action: 'OPEN_STUDIO'; mode: 'post' | 'reel' | 'viewers' } // -> { ok: boolean; error?: string }
  | { action: 'OPEN_RADAR_PANEL'; tab?: 'live' | 'tools' | 'bank' | 'stories' | 'history' } // -> { ok: boolean; error?: string }
  | { action: 'CLOSE_FLOATING_PANEL' }; // -> { ok: true }

/** Speech-to-text request handled by the background (provider chosen automatically). */
export interface TranscribeRequest {
  /** 16 kHz mono WAV, base64 (from MlClient.extractAudio) */
  wavBase64?: string;
  /** Instagram auto-captions (WebVTT) when available: free and exact */
  subtitlesUrl?: string;
  lang: 'ar' | 'en';
}

export interface TranscribeResult {
  transcript: string;
  /** Which service produced it, for the status line */
  via: string;
}

/**
 * Clean Audio (music removal, voices kept). Runtime message handled by background-ml:
 *   { action: 'CLEAN_AUDIO_MODEL', op: 'status' | 'download' | 'delete' } -> CleanAudioModelStatus
 */
export interface CleanAudioModelStatus {
  state: 'absent' | 'downloading' | 'ready' | 'error';
  /** 0..1 while downloading */
  progress?: number;
  sizeMB?: number;
  /** 'webgpu' | 'wasm' once probed */
  backend?: string;
  error?: string;
}
