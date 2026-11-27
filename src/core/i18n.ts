import { Language } from '../types';

export const TRANSLATIONS = {
  ar: {
    appName: 'InstaMod Pro',
    tagline: 'حزمة القوة المتكاملة لإنستقرام ويب',
    tabs: {
      player: 'المشغل والريلز',
      ai: 'الذكاء الاصطناعي',
      themes: 'الثيمات والـ CSS',
      stealth: 'الخصوصية والتنقية',
    },
    player: {
      scrubber: 'تفعيل شريط التقديم والتأخير للريلز',
      volume: 'تثبيت وتوريث مستوى الصوت تلقائياً',
      shortcuts: 'اختصارات لوحة المفاتيح (YouTube style)',
      autoAdvance: 'الانتقال التلقائي للريل التالي عند انتهائه',
      download: 'زر تنزيل الفيديو بضغطة واحدة (Original HD)',
    },
    ai: {
      provider: 'مزود الذكاء الاصطناعي',
      apiKey: 'مفتاح الـ API',
      model: 'النموذج المختار',
      analyzeBtn: 'تحليل الإعلان والمنشور',
      summarizeBtn: 'تلخيص الريل',
      deceptionBtn: 'كشف الخدع الإعلانية والمصداقية',
      commentsBtn: 'اقتراح تعليقات ذكية',
      keyPlaceholder: 'أدخل مفتاح الـ API هنا...',
      saveKey: 'حفظ المفتاح',
      savedSuccess: 'تم حفظ إعدادات الذكاء الاصطناعي بنجاح',
      noKeyWarning: 'يرجى إدخال مفتاح الـ API في نافذة الإضافة أولاً لاستخدام التحليل',
      analyzing: 'جاري التحليل بواسطة الذكاء الاصطناعي...',
      resultTitle: 'تقرير التحليل الذكي',
    },
    themes: {
      selectTheme: 'اختر الثيم',
      default: 'الافتراضي (Instagram Classic)',
      amoled: 'أسود مطلق (Pure AMOLED Black)',
      cyberpunk: 'سايبر بانك (Cyberpunk Neon)',
      tokyoNight: 'طوكيو نايت (Tokyo Night)',
      sunset: 'غروب الشمس (Sunset Gold)',
      sakura: 'ساكورا روز (Sakura Rose)',
      custom: 'كود CSS مخصص (Custom CSS)',
      customCssLabel: 'محرر CSS المباشر:',
      customCssPlaceholder: 'اكتب قواعد الـ CSS الخاصة بك هنا وسيتم حقنها فوراً...',
      applyCss: 'تطبيق التنسيق',
    },
    stealth: {
      hiddenTags: 'كشف التاقات والمنشن المخفي في الستوري',
      timestamps: 'إظهار التوقيت الدقيق للنشر بالثواني',
      profileHd: 'فتح الصورة الشخصية بالحجم والوضوح الكامل',
      ghostStory: 'مشاهدة الستوري بدون علم الطرف الآخر (Ghost Story)',
      ghostDm: 'تجميد إشعار القراءة والكتابة في الرسائل (Ghost DM)',
      blockAds: 'حجب الإعلانات والمنشورات الممولة نهائياً',
      blockSuggested: 'إخفاء المنشورات المقترحة (Suggested Posts)',
    },
    osd: {
      seekForward: '+5 ثوانٍ',
      seekBackward: '-5 ثوانٍ',
      speed: 'السرعة: ',
      volume: 'الصوت: ',
      muted: 'كتم الصوت',
      unmuted: 'تشغيل الصوت',
      downloading: 'جاري بدء التنزيل...',
    },
    tags: {
      badgeTitle: 'التاقات والمنشن',
      hidden: 'مخفي',
      visible: 'ظاهر',
      exactTime: 'تاريخ النشر الدقيق:',
      audio: 'المسار الصوتي:',
      noTags: 'لا يوجد تاقات أو منشن مسجل في هذا المنشور',
      downloadMedia: 'تنزيل هذا الملف',
    },
  },
  en: {
    appName: 'InstaMod Pro',
    tagline: 'Ultimate Instagram Web Power Suite',
    tabs: {
      player: 'Player & Reels',
      ai: 'AI Intelligence',
      themes: 'Themes & CSS',
      stealth: 'Stealth & Filters',
    },
    player: {
      scrubber: 'Enable Timeline Scrubber on Reels',
      volume: 'Persist and Sync Volume Globally',
      shortcuts: 'YouTube-style Keyboard Shortcuts',
      autoAdvance: 'Auto-advance to Next Reel on End',
      download: '1-Click Original Quality HD Download',
    },
    ai: {
      provider: 'AI Provider',
      apiKey: 'API Key',
      model: 'Model',
      analyzeBtn: 'Analyze Ad & Post Strategy',
      summarizeBtn: 'Summarize Reel Takeaways',
      deceptionBtn: 'Audit Deception & Sponsored Signals',
      commentsBtn: 'Generate Viral Engagement Responses',
      keyPlaceholder: 'Enter your API key here...',
      saveKey: 'Save Key',
      savedSuccess: 'AI settings saved successfully',
      noKeyWarning: 'Please configure your API key in extension popup first',
      analyzing: 'Analyzing with AI...',
      resultTitle: 'AI Intelligence Report',
    },
    themes: {
      selectTheme: 'Select Visual Theme',
      default: 'Default (Instagram Classic)',
      amoled: 'Pure AMOLED Pitch Black',
      cyberpunk: 'Cyberpunk Neon Glow',
      tokyoNight: 'Tokyo Night Deep Blue',
      sunset: 'Sunset Amber & Purple',
      sakura: 'Sakura Dark Rose',
      custom: 'Custom Live CSS Injection',
      customCssLabel: 'Live CSS Editor:',
      customCssPlaceholder: 'Type custom CSS rules here, applied in real-time...',
      applyCss: 'Apply CSS',
    },
    stealth: {
      hiddenTags: 'Reveal Hidden Mentions & Stickers in Stories',
      timestamps: 'Show Exact Upload Timestamp (to the second)',
      profileHd: 'View Full-Resolution HD Avatar on Click',
      ghostStory: 'Anonymous Story Viewing (Ghost Mode)',
      ghostDm: 'Freeze Seen & Typing Indicators in DMs',
      blockAds: 'Eliminate Sponsored Posts & Ads',
      blockSuggested: 'Hide Suggested Posts Clutter',
    },
    osd: {
      seekForward: '+5s',
      seekBackward: '-5s',
      speed: 'Speed: ',
      volume: 'Volume: ',
      muted: 'Muted',
      unmuted: 'Unmuted',
      downloading: 'Starting download...',
    },
    tags: {
      badgeTitle: 'Tags & Mentions',
      hidden: 'Hidden',
      visible: 'Visible',
      exactTime: 'Exact Timestamp:',
      audio: 'Audio Track:',
      noTags: 'No tags or mentions detected on this media',
      downloadMedia: 'Download Media',
    },
  },
};

export class I18n {
  private static currentLang: Language = 'ar';

  public static setLanguage(lang: Language) {
    this.currentLang = lang;
  }

  public static getLanguage(): Language {
    return this.currentLang;
  }

  public static isRtl(): boolean {
    return this.currentLang === 'ar';
  }

  public static t(): typeof TRANSLATIONS['ar'] {
    return TRANSLATIONS[this.currentLang] || TRANSLATIONS['en'];
  }
}
