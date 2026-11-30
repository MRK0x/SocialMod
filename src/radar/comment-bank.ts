import type { ExtractedMediaData } from '../types';
import type { IgCommentItem } from '../core/ig/web';

export interface NicheDefinition {
  id: string;
  emoji: string;
  labelAr: string;
  labelEn: string;
  /** Keywords used by the fast local pre-classifier before AI runs */
  keywords: string[];
  custom?: boolean;
}

export interface TrainedCommentEntry {
  id: string;
  nicheId: string;
  text: string;
  normalized: string;
  likeCount: number;
  lang: 'ar' | 'en' | 'other';
  author?: string;
  sourceShortcode?: string;
  pinned: boolean;
  source: 'harvest' | 'manual';
  savedAt: number;
}

interface StoredCommentBank {
  version: number;
  customNiches: NicheDefinition[];
  comments: TrainedCommentEntry[];
}

const STORAGE_KEY = 'socialmodCommentBank';
const MAX_TOTAL_COMMENTS = 1600;
const MAX_PER_NICHE = 160;

export const BUILT_IN_NICHES: NicheDefinition[] = [
  {
    id: 'comedy',
    emoji: '😂',
    labelAr: 'تحشيش وكوميديا',
    labelEn: 'Comedy & Memes',
    keywords: [
      'تحشيش', 'ضحك', 'مقلب', 'مقالب', 'نكتة', 'نكت', 'ميمز', 'ميم', 'كوميديا', 'طقطقة', 'خربانة', 'ميت ضحك',
      'سوالف', 'فشلة', 'عراقي', 'تحشيشات', 'ضحكني', 'شر البلية', 'مضحك', 'هبل', 'مسخرة',
      'meme', 'memes', 'funny', 'comedy', 'prank', 'lol', 'lmao', 'skit', 'relatable', 'humor', 'joke', 'fail', 'shitpost',
    ],
  },
  {
    id: 'football',
    emoji: '⚽',
    labelAr: 'كرة قدم',
    labelEn: 'Football',
    keywords: [
      'كرة قدم', 'كرة', 'كورة', 'ريال مدريد', 'مدريد', 'برشلونة', 'برشا', 'ميسي', 'رونالدو', 'كريستيانو', 'مبابي',
      'هالاند', 'دوري الابطال', 'الأبطال', 'دوري ابطال', 'كأس العالم', 'المونديال', 'هدف', 'اهداف', 'الحكم', 'تسلل',
      'ملعب', 'منتخب', 'العراق', 'الهلال', 'النصر', 'الاهلي', 'ليفربول', 'سيتي', 'ارسنال', 'يونايتد', 'تشيلسي', 'بايرن', 'ميلان', 'انتر',
      'football', 'soccer', 'messi', 'ronaldo', 'cr7', 'ucl', 'champions league', 'fifa', 'goal', 'madrid', 'barca', 'barcelona', 'premier league', 'laliga', 'mbappe', 'yamal',
    ],
  },
  {
    id: 'sports',
    emoji: '🏋️',
    labelAr: 'رياضة ولياقة',
    labelEn: 'Sports & Fitness',
    keywords: [
      'جيم', 'حديد', 'كمال اجسام', 'تمرين', 'تمارين', 'دايت', 'بروتين', 'لياقة', 'ملاكمة', 'مصارعة', 'قتال', 'سلة', 'تنس', 'جري',
      'gym', 'workout', 'fitness', 'bodybuilding', 'ufc', 'mma', 'boxing', 'nba', 'basketball', 'calisthenics', 'protein', 'gains',
    ],
  },
  {
    id: 'tech',
    emoji: '🤖',
    labelAr: 'تقنية وذكاء اصطناعي',
    labelEn: 'Tech & AI',
    keywords: [
      'ذكاء اصطناعي', 'برمجة', 'مبرمج', 'تطبيق', 'تطبيقات', 'اداة', 'أداة', 'ادوات', 'أدوات', 'موقع', 'مواقع', 'تقنية', 'تكنولوجيا',
      'ايفون', 'أيفون', 'اندرويد', 'لابتوب', 'كمبيوتر', 'كود', 'سيرفر', 'أمن سيبراني', 'اختراق',
      'ai', 'chatgpt', 'claude', 'gemini', 'openai', 'cursor', 'github', 'coding', 'programming', 'developer', 'saas', 'app', 'tool', 'tools', 'tech', 'iphone', 'macbook', 'linux', 'python', 'javascript', 'workflow', 'automation',
    ],
  },
  {
    id: 'gaming',
    emoji: '🎮',
    labelAr: 'ألعاب',
    labelEn: 'Gaming',
    keywords: [
      'ببجي', 'بوبجي', 'فيفا', 'فورتنايت', 'ماينكرافت', 'بلايستيشن', 'سوني', 'قيمنق', 'جيمر', 'العاب', 'ألعاب', 'كود', 'قراند', 'ستريم', 'كلاچ',
      'gaming', 'gamer', 'pubg', 'gta', 'minecraft', 'valorant', 'fortnite', 'ps5', 'xbox', 'pcgaming', 'esports', 'cod', 'warzone', 'twitch', 'eafc',
    ],
  },
  {
    id: 'cars',
    emoji: '🏎️',
    labelAr: 'سيارات ودراجات',
    labelEn: 'Cars & Bikes',
    keywords: [
      'سيارة', 'سيارات', 'تفحيط', 'درفت', 'دريفت', 'محرك', 'تيربو', 'مرسيدس', 'بي ام', 'تشارجر', 'كمارو', 'موستانج', 'دراجة', 'دراجات', 'تويوتا', 'لاندكروزر', 'جيكسار',
      'car', 'cars', 'supercar', 'drift', 'jdm', 'bmw', 'mercedes', 'porsche', 'ferrari', 'lamborghini', 'gtr', 'motorcycle', 'biker', 'turbo', 'v8', 'tuning',
    ],
  },
  {
    id: 'food',
    emoji: '🍔',
    labelAr: 'أكل وطبخ',
    labelEn: 'Food & Cooking',
    keywords: [
      'طبخ', 'وصفة', 'وصفات', 'مطعم', 'مطاعم', 'اكل', 'أكل', 'دولمة', 'برياني', 'شاورما', 'برغر', 'برجر', 'بيتزا', 'كباب', 'مشاوي', 'قهوة', 'حلى', 'حلويات', 'كيك',
      'food', 'recipe', 'cooking', 'chef', 'foodie', 'burger', 'pizza', 'pasta', 'coffee', 'dessert', 'steak', 'streetfood', 'mukbang',
    ],
  },
  {
    id: 'cinema',
    emoji: '🎬',
    labelAr: 'أفلام وأنمي',
    labelEn: 'Movies & Anime',
    keywords: [
      'فيلم', 'افلام', 'أفلام', 'مسلسل', 'مسلسلات', 'انمي', 'أنمي', 'ون بيس', 'ناروتو', 'لوفي', 'ايديت', 'مونتاج', 'نتفلكس', 'سينما', 'مشهد',
      'movie', 'movies', 'cinema', 'series', 'netflix', 'anime', 'manga', 'onepiece', 'naruto', 'jjk', 'aot', 'edit', 'scene', 'film',
    ],
  },
  {
    id: 'education',
    emoji: '💡',
    labelAr: 'معلومات وثقافة',
    labelEn: 'Facts & Education',
    keywords: [
      'معلومة', 'معلومات', 'هل تعلم', 'تاريخ', 'علوم', 'فضاء', 'علم نفس', 'نفسي', 'تفسير', 'قصة', 'حقائق', 'ثقافة', 'طب', 'صحة', 'نصيحة', 'نصائح',
      'facts', 'science', 'history', 'psychology', 'didyouknow', 'learn', 'education', 'space', 'physics', 'explained', 'tips',
    ],
  },
  {
    id: 'motivation',
    emoji: '🚀',
    labelAr: 'تطوير وحياة',
    labelEn: 'Mindset & Life',
    keywords: [
      'تطوير', 'نجاح', 'بزنس', 'تجارة', 'مشروع', 'فلوس', 'ربح', 'تحفيز', 'عادات', 'انتاجية', 'حكمة', 'اقتباس', 'تطوير الذات', 'شغل',
      'mindset', 'motivation', 'business', 'entrepreneur', 'productivity', 'habits', 'discipline', 'wealth', 'success', 'quote', 'lifestyle',
    ],
  },
  {
    id: 'fashion',
    emoji: '✨',
    labelAr: 'ستايل وأناقة',
    labelEn: 'Style & Fashion',
    keywords: [
      'ستايل', 'موضة', 'ملابس', 'اوتفيت', 'أوتفيت', 'عطر', 'عطور', 'ساعة', 'ساعات', 'اناقة', 'أناقة', 'حلاقة', 'تنسيق',
      'fashion', 'outfit', 'ootd', 'style', 'streetwear', 'perfume', 'fragrance', 'watches', 'menswear', 'grooming',
    ],
  },
  {
    id: 'general',
    emoji: '💬',
    labelAr: 'عام',
    labelEn: 'General',
    keywords: [],
  },
];

const SPAM_PATTERNS = [
  /https?:\/\//i,
  /\b(?:www\.|t\.me\/|wa\.me\/|bit\.ly|linktr\.ee)\b/i,
  /(?:تابعني|تابعوني|ضيفوني|فولو\s*باك|رد\s*الفولو|حسابي|للإعلان|للاعلان|تواصل\s*خاص|الرابط\s*بالبايو|رابط\s*البايو|ابيع|للبيع|اسعار|سعر)/i,
  /\b(?:follow\s*back|f4f|l4l|check\s*my\s*(?:page|bio|profile)|link\s*in\s*bio|dm\s*for\s*(?:promo|collab)|promote\s*it\s*on|buy\s*followers|crypto\s*signal|whatsapp)\b/i,
  /^(?:@[a-z0-9._]+\s*)+$/i,
];

function detectLang(text: string): 'ar' | 'en' | 'other' {
  const arCount = (text.match(/[\u0600-\u06FF]/g) || []).length;
  const enCount = (text.match(/[A-Za-z]/g) || []).length;
  if (arCount >= 2 && arCount >= enCount * 0.5) return 'ar';
  if (enCount >= 3) return 'en';
  return 'other';
}

function normalizeForKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, '') // Arabic diacritics
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/(.)\1{2,}/g, '$1$1') // Collapse "ههههههه" -> "هه" for dedupe
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenSet(norm: string): Set<string> {
  return new Set(
    norm
      .replace(/[^\u0600-\u06FFa-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2)
  );
}

function isNearDuplicate(a: Set<string>, b: Set<string>): boolean {
  if (!a.size || !b.size) return false;
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  const union = a.size + b.size - inter;
  return union > 0 && inter / union >= 0.72;
}

/** Filters out spam, URLs, pure @mentions, and empty emoji-only noise while keeping real humor/slang. */
export function cleanCommentForBank(raw: string): string | null {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!text || text.length < 4 || text.length > 220) return null;

  for (const re of SPAM_PATTERNS) {
    if (re.test(text)) return null;
  }

  // Strip leading/trailing @mentions so the comment phrasing itself is reusable
  const strippedMentions = text.replace(/@[a-zA-Z0-9._]{2,30}/g, '').replace(/\s+/g, ' ').trim();
  const letters = (strippedMentions.match(/[\u0600-\u06FFa-zA-Z]/g) || []).length;
  if (letters < 4) return null;

  // Reject single repeated words like "واو واو واو"
  const words = strippedMentions.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length >= 3 && new Set(words).size === 1) return null;

  return strippedMentions.slice(0, 200);
}

export class CommentBank {
  private static data: StoredCommentBank = { version: 1, customNiches: [], comments: [] };
  private static loaded = false;
  private static initPromise: Promise<void> | null = null;
  private static listeners: Array<() => void> = [];

  public static async init(): Promise<void> {
    if (this.loaded) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        const stored = await chrome.storage.local.get(STORAGE_KEY);
        const raw = stored?.[STORAGE_KEY] as Partial<StoredCommentBank> | undefined;
        if (raw && typeof raw === 'object') {
          this.data = {
            version: 1,
            customNiches: Array.isArray(raw.customNiches) ? raw.customNiches.slice(0, 20) : [],
            comments: Array.isArray(raw.comments) ? raw.comments.slice(0, MAX_TOTAL_COMMENTS) : [],
          };
        }
      } catch {
        // Keep defaults
      }

      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local' || !changes[STORAGE_KEY]?.newValue) return;
        const raw = changes[STORAGE_KEY].newValue as Partial<StoredCommentBank>;
        this.data = {
          version: 1,
          customNiches: Array.isArray(raw.customNiches) ? raw.customNiches.slice(0, 20) : [],
          comments: Array.isArray(raw.comments) ? raw.comments.slice(0, MAX_TOTAL_COMMENTS) : [],
        };
        this.emit();
      });

      this.loaded = true;
      this.emit();
    })();

    return this.initPromise;
  }

  public static onChange(cb: () => void): () => void {
    this.listeners.push(cb);
    return () => {
      this.listeners = this.listeners.filter((fn) => fn !== cb);
    };
  }

  private static emit(): void {
    for (const cb of this.listeners) {
      try {
        cb();
      } catch {
        // Ignored
      }
    }
  }

  private static async persist(): Promise<void> {
    try {
      await chrome.storage.local.set({ [STORAGE_KEY]: this.data });
    } catch {
      // Trim unpinned oldest comments on quota pressure
      const pinned = this.data.comments.filter((c) => c.pinned);
      const rest = this.data.comments.filter((c) => !c.pinned).slice(0, 600);
      this.data.comments = [...pinned, ...rest];
      try {
        await chrome.storage.local.set({ [STORAGE_KEY]: this.data });
      } catch {
        // Ignored
      }
    }
    this.emit();
  }

  // ───────────────────────── niches ─────────────────────────

  public static getNiches(): NicheDefinition[] {
    return [...BUILT_IN_NICHES, ...this.data.customNiches];
  }

  public static getNiche(id: string): NicheDefinition {
    const clean = String(id || '').trim().toLowerCase();
    return this.getNiches().find((n) => n.id === clean) || BUILT_IN_NICHES[BUILT_IN_NICHES.length - 1];
  }

  public static normalizeNicheId(raw: string): string {
    const clean = String(raw || '').trim().toLowerCase();
    const all = this.getNiches();
    const direct = all.find((n) => n.id === clean);
    if (direct) return direct.id;
    // Match by Arabic/English label or keyword substring
    const byLabel = all.find(
      (n) =>
        n.labelAr.toLowerCase().includes(clean) ||
        n.labelEn.toLowerCase().includes(clean) ||
        (clean.length >= 3 && n.keywords.some((k) => k.toLowerCase() === clean))
    );
    return byLabel ? byLabel.id : 'general';
  }

  public static async createCustomNiche(
    labelAr: string,
    labelEn: string,
    keywordsRaw = '',
    emoji = '🏷️'
  ): Promise<NicheDefinition> {
    await this.init();
    const cleanAr = labelAr.trim().slice(0, 32);
    const cleanEn = (labelEn.trim() || cleanAr).slice(0, 32);
    const slug =
      'custom_' +
      (cleanEn
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 20) || String(Date.now()).slice(-6));
    const keywords = keywordsRaw
      .split(/[,،\n]+/)
      .map((k) => k.trim().toLowerCase())
      .filter((k) => k.length >= 2)
      .slice(0, 25);
    if (cleanAr && !keywords.includes(cleanAr.toLowerCase())) keywords.push(cleanAr.toLowerCase());
    if (cleanEn && !keywords.includes(cleanEn.toLowerCase())) keywords.push(cleanEn.toLowerCase());

    const niche: NicheDefinition = {
      id: slug,
      emoji: emoji.trim().slice(0, 4) || '🏷️',
      labelAr: cleanAr || cleanEn,
      labelEn: cleanEn || cleanAr,
      keywords,
      custom: true,
    };
    this.data.customNiches = [
      ...this.data.customNiches.filter((n) => n.id !== niche.id),
      niche,
    ].slice(0, 20);
    await this.persist();
    return niche;
  }

  public static async deleteCustomNiche(nicheId: string): Promise<void> {
    await this.init();
    this.data.customNiches = this.data.customNiches.filter((n) => n.id !== nicheId);
    this.data.comments = this.data.comments.map((c) =>
      c.nicheId === nicheId ? { ...c, nicheId: 'general' } : c
    );
    await this.persist();
  }

  /**
   * Fast zero-network niche pre-classifier using caption, hashtags, audio, author,
   * and scraped crowd comments so trained style memory can be injected into the first AI call.
   */
  public static classifyNicheFast(
    media: ExtractedMediaData,
    crowdComments: string[] = []
  ): { nicheId: string; confidence: number } {
    const haystackParts = [
      media.caption || '',
      (media.hashtags || []).join(' '),
      media.audioTitle || '',
      media.audioArtist || '',
      media.owner?.username || '',
      media.owner?.fullName || '',
      crowdComments.slice(0, 6).join(' '),
    ];
    const haystack = haystackParts.join(' ').toLowerCase();
    const normHaystack = normalizeForKey(haystack);

    let bestId = 'general';
    let bestScore = 0;

    for (const niche of this.getNiches()) {
      if (niche.id === 'general' || !niche.keywords.length) continue;
      let score = 0;
      for (const kw of niche.keywords) {
        const k = kw.toLowerCase();
        const nk = normalizeForKey(k);
        const isAscii = /^[a-z0-9\s]+$/.test(k);
        if (isAscii && k.length <= 4) {
          const re = new RegExp(`(?:^|[^a-z0-9])${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^a-z0-9])`, 'i');
          if (re.test(haystack)) score += 2;
        } else if (haystack.includes(k) || (nk.length >= 3 && normHaystack.includes(nk))) {
          score += k.length >= 5 ? 3 : 2;
        }
      }
      // Bonus for comedy laugh emojis in crowd comments
      if (niche.id === 'comedy') {
        const laughs = (haystack.match(/[😂🤣💀😭]/g) || []).length + (haystack.match(/ههه+/g) || []).length;
        if (laughs >= 3) score += 2;
      }
      if (score > bestScore) {
        bestScore = score;
        bestId = niche.id;
      }
    }

    const confidence = bestScore >= 5 ? 0.9 : bestScore >= 3 ? 0.65 : bestScore >= 2 ? 0.45 : 0;
    return { nicheId: bestScore >= 2 ? bestId : 'general', confidence };
  }

  // ───────────────────────── comment harvesting & storage ─────────────────────────

  /**
   * Ingests real harvested comments from Instagram into the specified niche,
   * cleaning spam, deduplicating, and preserving highest-signal entries.
   */
  public static async ingestComments(
    nicheId: string,
    rawItems: IgCommentItem[],
    meta: { shortcode?: string; ownerUsername?: string } = {}
  ): Promise<{ added: number; updated: number; totalInNiche: number }> {
    await this.init();
    const targetNiche = this.normalizeNicheId(nicheId);
    const ownerLower = (meta.ownerUsername || '').toLowerCase();

    // Sort by engagement so best crowd comments win when trimming
    const sorted = [...rawItems].sort((a, b) => (b.likeCount || 0) - (a.likeCount || 0));

    let added = 0;
    let updated = 0;

    for (const item of sorted) {
      // Skip post author's own pinned/self-promo comments
      if (ownerLower && item.user?.username?.toLowerCase() === ownerLower) continue;
      const cleaned = cleanCommentForBank(item.text);
      if (!cleaned) continue;

      const norm = normalizeForKey(cleaned);
      if (!norm || norm.length < 4) continue;

      const existing = this.data.comments.find(
        (c) => c.nicheId === targetNiche && c.normalized === norm
      );
      if (existing) {
        if ((item.likeCount || 0) > existing.likeCount) {
          existing.likeCount = item.likeCount || 0;
          updated++;
        }
        continue;
      }

      this.data.comments.unshift({
        id: `cb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        nicheId: targetNiche,
        text: cleaned,
        normalized: norm,
        likeCount: Math.max(0, Number(item.likeCount) || 0),
        lang: detectLang(cleaned),
        author: item.user?.username || undefined,
        sourceShortcode: meta.shortcode,
        pinned: false,
        source: 'harvest',
        savedAt: Date.now(),
      });
      added++;
    }

    this.pruneNiche(targetNiche);
    if (added > 0 || updated > 0) {
      await this.persist();
    }

    const totalInNiche = this.data.comments.filter((c) => c.nicheId === targetNiche).length;
    return { added, updated, totalInNiche };
  }

  public static async addManualComment(nicheId: string, rawText: string): Promise<TrainedCommentEntry | null> {
    await this.init();
    const text = rawText.replace(/\s+/g, ' ').trim().slice(0, 220);
    if (text.length < 2) return null;
    const targetNiche = this.normalizeNicheId(nicheId);
    const norm = normalizeForKey(text);

    const existing = this.data.comments.find((c) => c.nicheId === targetNiche && c.normalized === norm);
    if (existing) {
      existing.pinned = true;
      existing.savedAt = Date.now();
      await this.persist();
      return existing;
    }

    const entry: TrainedCommentEntry = {
      id: `cb_m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      nicheId: targetNiche,
      text,
      normalized: norm,
      likeCount: 0,
      lang: detectLang(text),
      pinned: true,
      source: 'manual',
      savedAt: Date.now(),
    };
    this.data.comments.unshift(entry);
    this.pruneNiche(targetNiche);
    await this.persist();
    return entry;
  }

  public static async togglePin(id: string): Promise<void> {
    await this.init();
    const item = this.data.comments.find((c) => c.id === id);
    if (!item) return;
    item.pinned = !item.pinned;
    await this.persist();
  }

  public static async deleteComment(id: string): Promise<void> {
    await this.init();
    const prev = this.data.comments.length;
    this.data.comments = this.data.comments.filter((c) => c.id !== id);
    if (this.data.comments.length !== prev) await this.persist();
  }

  public static async clearNiche(nicheId: string): Promise<void> {
    await this.init();
    const target = this.normalizeNicheId(nicheId);
    this.data.comments = this.data.comments.filter((c) => c.nicheId !== target);
    await this.persist();
  }

  private static pruneNiche(nicheId: string): void {
    const inNiche = this.data.comments.filter((c) => c.nicheId === nicheId);
    if (inNiche.length > MAX_PER_NICHE) {
      const keepIds = new Set(
        [...inNiche]
          .sort((a, b) => {
            if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
            if (b.likeCount !== a.likeCount) return b.likeCount - a.likeCount;
            return b.savedAt - a.savedAt;
          })
          .slice(0, MAX_PER_NICHE)
          .map((c) => c.id)
      );
      this.data.comments = this.data.comments.filter((c) => c.nicheId !== nicheId || keepIds.has(c.id));
    }

    if (this.data.comments.length > MAX_TOTAL_COMMENTS) {
      const keepIds = new Set(
        [...this.data.comments]
          .sort((a, b) => {
            if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
            if (b.likeCount !== a.likeCount) return b.likeCount - a.likeCount;
            return b.savedAt - a.savedAt;
          })
          .slice(0, MAX_TOTAL_COMMENTS)
          .map((c) => c.id)
      );
      this.data.comments = this.data.comments.filter((c) => keepIds.has(c.id));
    }
  }

  // ───────────────────────── reads & AI few-shot retrieval ─────────────────────────

  public static getAll(): TrainedCommentEntry[] {
    return this.data.comments;
  }

  public static getByNiche(nicheId: string): TrainedCommentEntry[] {
    const target = this.normalizeNicheId(nicheId);
    return [...this.data.comments.filter((c) => c.nicheId === target)].sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (b.likeCount !== a.likeCount) return b.likeCount - a.likeCount;
      return b.savedAt - a.savedAt;
    });
  }

  public static getCounts(): Record<string, number> {
    const map: Record<string, number> = {};
    for (const c of this.data.comments) {
      map[c.nicheId] = (map[c.nicheId] || 0) + 1;
    }
    return map;
  }

  public static getTotalCount(): number {
    return this.data.comments.length;
  }

  /**
   * Selects up to `limit` diverse, highest-signal training comments for a niche
   * to inject into the AI prompt as few-shot style memory.
   */
  public static getTrainingSamples(
    nicheId: string,
    limit = 12,
    preferLang?: 'ar' | 'en'
  ): TrainedCommentEntry[] {
    const target = this.normalizeNicheId(nicheId);
    const pool = this.data.comments.filter((c) => c.nicheId === target);
    if (!pool.length) return [];

    const scored = [...pool].sort((a, b) => {
      const scoreOf = (x: TrainedCommentEntry) => {
        let s = Math.log10((x.likeCount || 0) + 1) * 18;
        if (x.pinned) s += 100;
        if (x.source === 'manual') s += 40;
        if (preferLang && x.lang === preferLang) s += 24;
        // Slight freshness boost
        const ageDays = Math.max(0, (Date.now() - x.savedAt) / 86_400_000);
        s += Math.max(0, 10 - ageDays * 0.3);
        return s;
      };
      return scoreOf(b) - scoreOf(a);
    });

    const picked: TrainedCommentEntry[] = [];
    const pickedTokens: Set<string>[] = [];

    for (const cand of scored) {
      const toks = tokenSet(cand.normalized);
      if (pickedTokens.some((prev) => isNearDuplicate(prev, toks))) continue;
      picked.push(cand);
      pickedTokens.push(toks);
      if (picked.length >= limit) break;
    }

    return picked;
  }

  public static exportJson(): string {
    return JSON.stringify(
      {
        app: 'SocialModCommentBank',
        version: 1,
        exportedAt: new Date().toISOString(),
        customNiches: this.data.customNiches,
        comments: this.data.comments,
      },
      null,
      2
    );
  }

  public static async importJson(rawText: string): Promise<{ added: number; nichesAdded: number }> {
    await this.init();
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object') throw new Error('Invalid JSON');

    let nichesAdded = 0;
    if (Array.isArray(parsed.customNiches)) {
      for (const n of parsed.customNiches.slice(0, 20)) {
        if (!n || typeof n.id !== 'string' || typeof n.labelAr !== 'string') continue;
        if (!this.getNiches().some((x) => x.id === n.id)) {
          this.data.customNiches.push({
            id: String(n.id).slice(0, 32),
            emoji: String(n.emoji || '🏷️').slice(0, 4),
            labelAr: String(n.labelAr).slice(0, 32),
            labelEn: String(n.labelEn || n.labelAr).slice(0, 32),
            keywords: Array.isArray(n.keywords) ? n.keywords.map(String).slice(0, 25) : [],
            custom: true,
          });
          nichesAdded++;
        }
      }
    }

    let added = 0;
    if (Array.isArray(parsed.comments)) {
      for (const item of parsed.comments.slice(0, MAX_TOTAL_COMMENTS)) {
        if (!item || typeof item.text !== 'string') continue;
        const nicheId = this.normalizeNicheId(String(item.nicheId || 'general'));
        const text = item.text.replace(/\s+/g, ' ').trim().slice(0, 220);
        if (text.length < 2) continue;
        const norm = normalizeForKey(text);
        if (this.data.comments.some((c) => c.nicheId === nicheId && c.normalized === norm)) continue;
        this.data.comments.push({
          id: `cb_i_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          nicheId,
          text,
          normalized: norm,
          likeCount: Math.max(0, Number(item.likeCount) || 0),
          lang: detectLang(text),
          author: typeof item.author === 'string' ? item.author.slice(0, 40) : undefined,
          sourceShortcode: typeof item.sourceShortcode === 'string' ? item.sourceShortcode.slice(0, 20) : undefined,
          pinned: Boolean(item.pinned),
          source: item.source === 'manual' ? 'manual' : 'harvest',
          savedAt: Number(item.savedAt) || Date.now(),
        });
        added++;
      }
    }

    if (added > 0 || nichesAdded > 0) {
      await this.persist();
    }
    return { added, nichesAdded };
  }
}
