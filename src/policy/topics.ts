/**
 * Built-in topic dictionary for the policy engine (Arabic + English).
 * Matching runs on normalized text: lowercase, Arabic diacritics/tatweel removed,
 * alef/ya/ta-marbuta variants unified. Single words match whole tokens or
 * hashtags; multi-word phrases match as padded substrings.
 */

export type TopicId =
  | 'music'
  | 'dance'
  | 'gambling'
  | 'alcohol'
  | 'violence'
  | 'gossip'
  | 'fashion_beauty'
  | 'dating'
  | 'politics'
  | 'religion'
  | 'science_education'
  | 'technology'
  | 'sports'
  | 'cooking'
  | 'travel'
  | 'comedy'
  | 'news'
  | 'kids'
  | 'health_fitness'
  | 'finance_business';

export interface TopicDef {
  ar: string;
  en: string;
  terms: string[];
}

export const TOPICS: Record<TopicId, TopicDef> = {
  music: {
    ar: 'موسيقى وأغاني',
    en: 'Music & songs',
    terms: [
      'music', 'song', 'songs', 'singer', 'singing', 'album', 'concert', 'remix', 'beat', 'beats', 'rap', 'rapper',
      'hiphop', 'dj', 'playlist', 'lyrics', 'cover song', 'guitar', 'piano', 'violin', 'drums', 'spotify',
      'موسيقى', 'موسيقي', 'اغنيه', 'اغاني', 'اغنية', 'مطرب', 'مطربه', 'غناء', 'حفله', 'البوم', 'ريمكس', 'راب',
      'طرب', 'جيتار', 'بيانو', 'شيله', 'شيلات', 'مهرجانات', 'كليب',
    ],
  },
  dance: {
    ar: 'رقص',
    en: 'Dance',
    terms: [
      'dance', 'dancing', 'dancer', 'choreography', 'tiktokdance', 'belly dance', 'twerk', 'salsa', 'dancechallenge',
      'رقص', 'رقصه', 'راقصه', 'راقص', 'دبكه', 'رقص شرقي',
    ],
  },
  gambling: {
    ar: 'قمار ومراهنات',
    en: 'Gambling & betting',
    terms: [
      'casino', 'betting', 'bet', 'poker', 'slots', 'jackpot', 'roulette', 'blackjack', 'sportsbetting', '1xbet',
      'gambling', 'lottery',
      'قمار', 'مراهنات', 'مراهنه', 'رهان', 'كازينو', 'يانصيب', 'بوكر',
    ],
  },
  alcohol: {
    ar: 'كحول',
    en: 'Alcohol',
    terms: [
      'alcohol', 'beer', 'wine', 'vodka', 'whiskey', 'whisky', 'cocktail', 'cocktails', 'tequila', 'champagne', 'bar crawl',
      'خمر', 'خمور', 'كحول', 'بيره', 'نبيذ', 'ويسكي', 'فودكا',
    ],
  },
  violence: {
    ar: 'عنف ودماء',
    en: 'Violence & gore',
    terms: [
      'fight', 'fights', 'streetfight', 'gore', 'blood', 'murder', 'killing', 'shooting', 'brutal', 'accident footage',
      'beating',
      'عنف', 'دماء', 'دم', 'قتل', 'جريمه', 'مضاربه', 'هوشه', 'طعن', 'اطلاق نار', 'حادث مروع',
    ],
  },
  gossip: {
    ar: 'شائعات ومشاهير',
    en: 'Gossip & celebrities',
    terms: [
      'gossip', 'drama', 'celebrity', 'celebrities', 'scandal', 'exposed', 'rumors', 'paparazzi',
      'فضيحه', 'فضائح', 'شائعات', 'اشاعه', 'مشاهير', 'دراما', 'فاشنيستا',
    ],
  },
  fashion_beauty: {
    ar: 'موضة وتجميل',
    en: 'Fashion & beauty',
    terms: [
      'fashion', 'outfit', 'ootd', 'makeup', 'beauty', 'skincare', 'lipstick', 'modeling', 'nails',
      'hairstyle', 'grwm',
      'موضه', 'ازياء', 'مكياج', 'ميكب', 'تجميل', 'بشره', 'عنايه بالبشره', 'فاشن', 'ستايل', 'اظافر', 'عارضه',
    ],
  },
  dating: {
    ar: 'مواعدة وعلاقات',
    en: 'Dating & romance',
    terms: [
      'dating', 'date night', 'boyfriend', 'girlfriend', 'crush', 'flirt', 'flirting', 'tinder', 'romance', 'couple goals',
      'couplegoals',
      'مواعده', 'حبيبي', 'حبيبتي', 'غزل', 'رومانسي', 'رومانسيه', 'تعارف', 'كابل',
    ],
  },
  politics: {
    ar: 'سياسة',
    en: 'Politics',
    terms: [
      'politics', 'election', 'elections', 'government', 'president', 'parliament', 'minister', 'protest', 'campaign',
      'سياسه', 'انتخابات', 'حكومه', 'رئيس', 'برلمان', 'وزير', 'مظاهره', 'احتجاج',
    ],
  },
  religion: {
    ar: 'دين',
    en: 'Religion',
    terms: [
      'islam', 'quran', 'hadith', 'dua', 'prayer', 'mosque', 'ramadan', 'sunnah', 'tafsir', 'faith', 'bible', 'church',
      'اسلام', 'قران', 'حديث', 'دعاء', 'صلاه', 'مسجد', 'رمضان', 'تفسير', 'اذكار', 'فقه', 'سيره',
      'موعظه', 'خطبه', 'تلاوه', 
    ],
  },
  science_education: {
    ar: 'علم وتعليم',
    en: 'Science & education',
    terms: [
      'science', 'physics', 'chemistry', 'biology', 'math', 'mathematics', 'education', 'learn', 'learning', 'lesson',
      'study', 'history', 'space', 'astronomy', 'research', 'university', 'facts',
      'علم', 'علوم', 'فيزياء', 'كيمياء', 'احياء', 'رياضيات', 'تعليم', 'تعلم', 'درس', 'دروس', 'دراسه', 'تاريخ',
      'فضاء', 'فلك', 'بحث علمي', 'جامعه', 'معلومه', 'معلومات',
    ],
  },
  technology: {
    ar: 'تقنية',
    en: 'Technology',
    terms: [
      'tech', 'technology', 'programming', 'coding', 'developer', 'ai', 'software', 'gadget', 'gadgets', 'iphone',
      'android', 'computer', 'cybersecurity', 'startup', 'python', 'javascript',
      'تقنيه', 'تكنولوجيا', 'برمجه', 'مبرمج', 'ذكاء اصطناعي', 'حاسوب', 'كمبيوتر', 'جوال', 'امن سيبراني', 
    ],
  },
  sports: {
    ar: 'رياضة',
    en: 'Sports',
    terms: [
      'football', 'soccer', 'basketball', 'goal', 'goals', 'match', 'fifa', 'nba', 'tennis', 'boxing', 'ufc', 'mma',
      'champions league', 'worldcup', 'sports',
      'كره قدم', 'رياضه', 'اهداف', 'مباراه', 'دوري', 'ملاكمه', 'تنس', 'كاس العالم', 'منتخب',
    ],
  },
  cooking: {
    ar: 'طبخ',
    en: 'Cooking',
    terms: [
      'recipe', 'recipes', 'cooking', 'food', 'foodie', 'baking', 'chef', 'kitchen', 'dessert', 'dinner', 'breakfast',
      'وصفه', 'وصفات', 'طبخ', 'طبخه', 'اكل', 'مطبخ', 'حلويات', 'شيف', 'عشاء', 'فطور', 'غداء',
    ],
  },
  travel: {
    ar: 'سفر',
    en: 'Travel',
    terms: [
      'travel', 'trip', 'vacation', 'tourism', 'hotel', 'beach', 'adventure', 'wanderlust', 'flight', 'resort',
      'سفر', 'سياحه', 'رحله', 'فندق', 'شاطئ', 'مغامره', 'طيران', 'منتجع',
    ],
  },
  comedy: {
    ar: 'كوميديا',
    en: 'Comedy',
    terms: [
      'funny', 'comedy', 'meme', 'memes', 'prank', 'pranks', 'lol', 'humor', 'joke', 'jokes', 'standup',
      'ضحك', 'مضحك', 'كوميديا', 'نكته', 'نكت', 'مقلب', 'مقالب', 'ميمز', 'فكاهه', 'تحشيش',
    ],
  },
  news: {
    ar: 'أخبار',
    en: 'News',
    terms: [
      'news', 'breaking', 'breakingnews', 'headlines', 
      'اخبار', 'خبر', 'عاجل', 'تقرير', 'تغطيه',
    ],
  },
  kids: {
    ar: 'أطفال',
    en: 'Kids',
    terms: [
      'kids', 'children', 'toddler', 'baby', 'parenting', 'cartoon', 'cartoons', 'toys',
      'اطفال', 'طفل', 'طفله', 'رضيع', 'تربيه', 'كرتون', 'العاب اطفال',
    ],
  },
  health_fitness: {
    ar: 'صحة ولياقة',
    en: 'Health & fitness',
    terms: [
      'fitness', 'gym', 'workout', 'health', 'diet', 'nutrition', 'bodybuilding', 'yoga', 'running', 'weightloss',
      'صحه', 'لياقه', 'جيم', 'تمارين', 'تمرين', 'رجيم', 'تغذيه', 'كمال اجسام', 'رشاقه',
    ],
  },
  finance_business: {
    ar: 'مال وأعمال',
    en: 'Finance & business',
    terms: [
      'business', 'finance', 'money', 'investing', 'investment', 'stocks', 'crypto', 'bitcoin', 'trading', 'forex',
      'entrepreneur', 'marketing',
      'اعمال', 'تجاره', 'مال', 'استثمار', 'اسهم', 'تداول', 'عملات رقميه', 'بيتكوين', 'فوركس', 'ريادة اعمال', 'تسويق',
    ],
  },
};

export const TOPIC_IDS = Object.keys(TOPICS) as TopicId[];

/** Lowercase + Arabic orthographic normalization so spelling variants match. */
export function normalizeText(input: string): string {
  return (input || '')
    .toLowerCase()
    .replace(/[ً-ٰٟۖ-ۭ]/g, '') // tashkeel & Quranic marks
    .replace(/ـ/g, '') // tatweel
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ئ/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ة/g, 'ه');
}

export interface PreparedText {
  /** Space-padded normalized text with punctuation collapsed, for phrase lookups */
  padded: string;
  tokens: Set<string>;
  /** Normalized hashtags without '#' */
  hashtags: string[];
}

export function prepareText(text: string, hashtags: string[] = []): PreparedText {
  const norm = normalizeText(text);
  const inlineTags = (norm.match(/#[\p{L}\p{N}_]+/gu) || []).map((h) => h.slice(1));
  const words = norm.replace(/[^\p{L}\p{N}_#\s]+/gu, ' ').replace(/#/g, ' ');
  const tokens = new Set(words.split(/\s+/).filter(Boolean));
  const allTags = Array.from(new Set([...inlineTags, ...hashtags.map((h) => normalizeText(h).replace(/^#/, ''))]));
  return { padded: ` ${words.replace(/\s+/g, ' ').trim()} `, tokens, hashtags: allTags };
}

/** True when the prepared text contains the (normalized) term. */
export function hasTerm(prep: PreparedText, rawTerm: string): boolean {
  const term = normalizeText(rawTerm).trim().replace(/^#/, '');
  if (!term) return false;
  const compact = term.replace(/\s+/g, '');
  if (term.includes(' ')) {
    if (prep.padded.includes(` ${term} `)) return true;
  } else if (prep.tokens.has(term)) {
    return true;
  }
  for (const tag of prep.hashtags) {
    if (tag === compact) return true;
    // Long terms inside compound hashtags (#footballskills, #وصفات_سهله)
    if (compact.length >= 5 && tag.includes(compact)) return true;
  }
  return false;
}

/** Topics whose terms appear in the text or hashtags. */
export function matchTopics(prep: PreparedText, only?: TopicId[]): TopicId[] {
  const ids = only && only.length ? only : TOPIC_IDS;
  const hits: TopicId[] = [];
  for (const id of ids) {
    const def = TOPICS[id];
    if (def && def.terms.some((t) => hasTerm(prep, t))) hits.push(id);
  }
  return hits;
}
