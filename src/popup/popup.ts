import { sha256Hex } from '../modules/extras/focus/time';
import { SettingsManager } from '../core/settings';
import { localizeError } from '../core/error-i18n';
import {
  AI_KEYS_STORAGE,
  AIKeys,
  AIProvider,
  AISettings,
  CleanAudioModelStatus,
  DEFAULT_AI_KEYS,
  DEFAULT_MODELS,
  DEFAULT_SETTINGS,
  ExtrasSettings,
  DiagnosticsSnapshot,
  Language,
  MODEL_SUGGESTIONS,
  PlatformId,
  PolicySettings,
  RadarCommentMode,
  RadarCommentStyle,
  RadarSettings,
  ThemePreset,
  UserSettings,
} from '../types';
import { TOPICS, TOPIC_IDS, TopicId } from '../policy/topics';
import { mergePolicy } from '../policy/settings';
import { BuiltinAi, BuiltinStatus } from '../ai/builtin';
import type { Connections } from '../ai/router';
import type { ChatGptStatus } from '../ai/chatgpt';

const UI_COPY = {
  ar: {
    tagline: "تحكم متكامل وذكاء على جهازك",
    navPlayer: 'المشغل',
    navPrivacy: 'الخصوصية',
    navLook: 'المظهر',
    navAi: 'الذكاء',
    navTools: 'الأدوات',
    navStatus: 'الحالة',
    navFilters: 'الفلترة',
    lblMusicFilter: 'فلتر الموسيقى',
    tMusicEnabled: 'تفعيل فلتر الموسيقى',
    dMusicEnabled: 'التعامل مع الفيديوهات التي فيها موسيقى',
    tMusicAction: 'عند وجود موسيقى',
    optMute: 'كتم',
    optSkip: 'تخطٍّ',
    optHide: 'إخفاء',
    optBlur: 'ضبابية',
    tMusicLicensed: 'الموسيقى المرفقة من إنستقرام',
    dMusicLicensed: 'فوري ودقيق من بيانات الريل نفسه',
    tMusicInVideo: 'كشف الموسيقى داخل الفيديو',
    dMusicInVideo: 'نموذج صوتي يعمل على جهازك (أبطأ قليلاً)',
    tSensitivity: 'الحساسية',
    optLow: 'منخفضة',
    optMedium: 'متوسطة',
    optHigh: 'عالية',
    lblShield: 'درع المحتوى البصري',
    tShieldMode: 'وضع الحجب',
    optOff: 'إيقاف',
    optBlurAll: 'ضبابية للكل',
    optBlurPeople: 'صور الأشخاص',
    optBlurWomen: 'صور النساء',
    tReveal: 'الكشف بنقرة',
    dReveal: 'النقر على العنصر المحجوب يكشفه وحده',
    tStrict: 'ضبّب عند الشك',
    dStrict: 'يبقى العنصر محجوباً حتى يتأكد النموذج',
    shieldNote: 'التحليل يتم على جهازك ولا تُرفع أي صورة. تصنيف صور النساء ليس دقيقاً دائماً (الحجاب، الإضاءة، الوجه الجزئي)، لذلك يُفضّل إبقاء "ضبّب عند الشك" مفعلاً.',
    lblFeed: 'التحكم بالخوارزمية',
    tFollowingOnly: 'خلاصة المتابَعين فقط',
    dFollowingOnly: 'الصفحة الرئيسية تفتح على منشورات من تتابعهم بالترتيب الزمني',
    tExploreFilter: 'تطبيق قواعد المحتوى',
    dExploreFilter: 'على الإكسبلور والريلز والخلاصة',
    tScope: 'طريقة الفلترة',
    optBlacklist: 'كل شيء عدا الممنوع',
    optWhitelist: 'المسموح فقط',
    dScope: 'المسموح فقط = المواضيع المسموحة، والحسابات الموثوقة، ومن تتابعهم',
    tOnlyFollowedReels: 'ريلز المتابَعين فقط',
    dOnlyFollowedReels: 'تخطي الريلز من حسابات لا تتابعها',
    tFeedAction: 'ما يحدث للمحتوى الممنوع',
    lblBlockedTopics: 'مواضيع ممنوعة',
    lblAllowedTopics: 'مواضيع مسموحة',
    dAllowedTopics: 'تُستخدم في وضع "المسموح فقط"',
    lblBlockedKeywords: 'كلمات وهاشتاقات ممنوعة',
    lblBlockedAccounts: 'حسابات محظورة',
    lblTrustedAccounts: 'حسابات موثوقة (تظهر دائماً)',
    dLists: 'عنصر واحد في كل سطر. الحسابات بدون @. الحد 300 عنصر لكل قائمة.',
    btnSaveLists: 'حفظ القوائم',
    savedLists: 'تم حفظ القوائم',
    diagMusic: 'فيديوهات فيها موسيقى عولجت',
    diagShield: 'عناصر محجوبة بالدرع',
    diagPolicy: 'عناصر أخفتها القواعد',

    tScrubber: 'شريط التقديم والتأخير',
    dScrubber: 'خط زمني تفاعلي نحيف أسفل الريلز والفيديو',
    tVolume: 'حفظ مستوى الصوت',
    dVolume: 'مزامنة درجة الصوت تلقائياً بين المقاطع',
    tSpeed: 'تذكّر سرعة التشغيل',
    dSpeed: 'تطبيق آخر سرعة اخترتها على كل فيديو جديد',
    tShortcuts: 'اختصارات لوحة المفاتيح',
    dShortcuts: 'الأسهم، Space، J/L، M، P، D',
    tAutoAdvance: 'الانتقال التلقائي للريل التالي',
    dAutoAdvance: 'تخطي التكرار عند انتهاء المقطع',
    tDownload: 'زر التنزيل المباشر HD',
    dDownload: 'حفظ الفيديو الأصلي بدون علامة مائية',

    tGhostStory: 'مشاهدة الستوري بتخفٍ',
    dGhostStory: 'منع إرسال إشعار المشاهدة لصاحب الستوري',
    tGhostDm: 'تجميد مؤشر القراءة بالرسائل',
    dGhostDm: 'تجريبي: حجب إشارات القراءة في المحادثات',
    tHiddenTags: 'كشف التاق والمنشن المخفي',
    dHiddenTags: 'إظهار الإشارات المخفية أو المصغّرة بالستوري',
    tTimestamps: 'التوقيت الدقيق للنشر',
    dTimestamps: 'عرض التاريخ والساعة الدقيقة داخل بطاقة الكشف',
    tAvatar: 'تكبير الصورة الشخصية HD',
    dAvatar: 'نقر مزدوج على صورة الحساب لعرضها بالحجم الكامل',
    tBlockAds: 'إخفاء الإعلانات الممولة',
    dBlockAds: 'فلترة المنشورات الإعلانية من الخلاصة',
    tBlockSuggested: 'إخفاء المنشورات المقترحة',
    dBlockSuggested: 'إزالة أقسام "مقترحة لك" من الخلاصة',

    lblTheme: 'نمط الألوان',
    thDefault: 'الافتراضي',
    thAmoled: 'أسود AMOLED',
    thTokyo: 'طوكيو نايت',
    thMidnight: 'منتصف الليل',
    thDusk: 'غروب دافئ',
    thRose: 'وردي كوارتز',
    lblOrKey: 'مفتاح OpenRouter API',
    phOptional: 'اختياري',
    autoRouter: 'اختيار تلقائي (Auto Router)',
    lblFocus: 'وضع التركيز',
    tHideReels: 'إخفاء تبويب الريلز',
    dHideReels: 'إزالة رابط الريلز من القائمة الجانبية',
    tHideExplore: 'إخفاء تبويب الاستكشاف',
    dHideExplore: 'إزالة رابط الاستكشاف من القائمة الجانبية',
    lblCustomCss: 'تخصيص CSS متقدم',
    btnApplyCss: 'حفظ وتطبيق المظهر',
    appliedCss: 'تم الحفظ والتطبيق',

    aiIntro: 'اربط حساباً واحداً على الأقل، بدون أي مفتاح. في الوضع التلقائي تختار الإضافة أفضل حساب متصل لكل مهمة.',
    lblAccounts: 'الحسابات',
    cgDesc: 'استخدم اشتراكك في ChatGPT (Plus أو Pro) عبر برنامج OpenAI الرسمي. يدعم النص والصور والبحث في الويب، ولا يدعم الصوت.',
    btnCgLogin: 'تسجيل الدخول بـ ChatGPT',
    btnSignOut: 'تسجيل الخروج',
    stConnected: 'متصل',
    stDisconnected: 'غير متصل',
    stSigningIn: 'جاري تسجيل الدخول',
    stError: 'تعذر الاتصال',
    stChecking: 'جاري التحقق',
    cgSigningInHint: 'أكمل تسجيل الدخول في التبويب الذي فُتح، ثم ارجع هنا.',
    cgUsage: 'إدارة حدود الاستخدام في ChatGPT',
    cgLimited: 'وصلت لحد استخدام خطتك لهذا التطبيق.',
    cgSignedOut: 'تم تسجيل الخروج وإلغاء الجلسة.',
    cgSignedOutLocal: 'تم تسجيل الخروج محلياً. يمكنك أيضاً فصل التطبيق من إعدادات ChatGPT.',
    ggDesc: 'مجاني بحساب Google. يشاهد الفيديو كاملاً بالصوت، ويستخرج الكلام، ويجلب المصادر من بحث Google.',
    btnGgConnect: 'أو مفتاح مجاني (تلقائي)',
    ggStep1: 'في الصفحة التي فُتحت سجّل دخولك واضغط Create API key.',
    ggStep2: 'سيظهر شريط من SocialMod أسفل الصفحة: اضغط "استخدمه".',
    ggStep3: 'أو انسخ المفتاح والصقه هنا.',
    btnGgSignIn: 'تسجيل الدخول بـ Google',
    ggSetupTitle: 'إعداد تسجيل الدخول بـ Google (مرة واحدة)',
    ggSetupDesc: 'أنشئ عميل OAuth من نوع "Web application" في Google Cloud، وفعّل Generative Language API، وضع رابط إعادة التوجيه أدناه فيه، ثم ألصق Client ID هنا. الشرح الكامل في docs/google-signin-setup.md.',
    lblGgClientId: 'Client ID',
    lblGgRedirect: 'رابط إعادة التوجيه (انسخه إلى Google Cloud)',
    btnSaveClient: 'حفظ',
    ggNeedSetup: 'تسجيل الدخول بـ Google يحتاج إعداداً لمرة واحدة. افتح "إعداد تسجيل الدخول" بالأسفل.',
    ggSignedInAs: 'متصل بحساب',
    ggSigningIn: 'أكمل تسجيل الدخول في نافذة Google...',
    ggClientSaved: 'تم الحفظ. اضغط "تسجيل الدخول بـ Google".',
    btnPaste: 'لصق',
    ggInvalid: 'المفتاح غير صالح. انسخه من جديد من AI Studio.',
    ggNoKey: 'لم أجد مفتاح Google في الحافظة. انسخ المفتاح من صفحة AI Studio ثم اضغط لصق.',
    ggConnectedMsg: 'تم ربط Google Gemini',
    biTitle: 'على الجهاز (Chrome)',
    biDesc: 'نموذج Gemini Nano المدمج في Chrome: بدون حساب، ويعمل بدون إنترنت بعد التنزيل. أضعف من النماذج السحابية ولا يبحث في الويب.',
    btnBiEnable: 'تفعيل وتنزيل النموذج',
    biAvailable: 'جاهز',
    biDownloadable: 'غير منزّل',
    biDownloading: 'جاري التنزيل',
    biUnavailable: 'غير مدعوم',
    biUnsupported: 'غير متوفر',
    biUnavailableHint: 'جهازك لا يلبي متطلبات النموذج (ذاكرة 16GB أو معالج رسوميات بذاكرة أكبر من 4GB، ومساحة كافية).',
    biUnsupportedHint: 'يحتاج Chrome 148 أو أحدث على الكمبيوتر.',
    biDownloadHint: 'التنزيل الأول كبير (عدة غيغابايت) ويحتاج اتصالاً غير محدود.',
    biNoArabic: 'هذا الجهاز لا يكتب بالعربية بعد، فالإجابات ستكون بالإنجليزية.',
    biAudio: 'يسمع الصوت أيضاً لاستخراج الكلام.',
    policyNote: 'Anthropic وGoogle لا تسمحان باستخدام اشتراكات Claude وGemini في تطبيقات خارجية، لذلك تصل إلى Claude وGemini عبر OpenRouter أو مفتاح Google المجاني.',
    lblWhoAnswers: 'من يجيب',
    optAuto: 'تلقائي (موصى به)',
    optAutoBadge: 'أفضل حساب لكل مهمة',
    optOnDevice: 'على الجهاز',
    routeNone: 'لا يوجد حساب متصل بعد. اربط حساباً من الأعلى.',
    routeUsing: 'متصل: ',
    routeNotConnected: 'هذا الحساب غير متصل، فسيُستخدم أفضل بديل متصل.',
    lblAdvanced: 'متقدم: مفاتيح API وخادم مخصص (Endpoint)',
    bridgeNote: 'بديل: جسر ChatGPT المحلي في companion/chatgpt-bridge يعمل كخادم مخصص.',
    lblCleanAudio: 'إزالة الموسيقى مع إبقاء الأصوات',
    cleanDesc: 'نموذج فصل صوتي يعمل على جهازك: يحذف الموسيقى ويبقي الكلام، دون رفع أي شيء. يُنزَّل مرة واحدة.',
    optClean: 'إزالة الموسيقى',
    cleanAbsent: 'غير منزّل',
    cleanDownloading: 'جاري التنزيل',
    cleanReady: 'جاهز',
    cleanError: 'خطأ',
    btnCleanDownload: 'تنزيل النموذج',
    btnCleanDelete: 'حذف النموذج',
    cleanSize: 'الحجم',
    cleanBackend: 'المعالجة',
    cleanNoAnswer: 'خدمة الصوت لا تستجيب. أعد تحميل الإضافة ثم حاول مجدداً.',
    cleanGpuOff: 'كرت الشاشة غير مستخدم، والعمل على المعالج (أبطأ). السبب',
    lblExtras: 'مميزات إضافية',
    tConfirmLike: 'تأكيد قبل الإعجاب',
    dConfirm: 'يمنع الإعجاب أو المتابعة بالخطأ',
    tConfirmFollow: 'تأكيد قبل المتابعة',
    tConfirmCall: 'تأكيد قبل الاتصال',
    tHoldSpeed: 'اضغط مطولاً لتسريع الفيديو',
    dHoldSpeed: 'استمر بالضغط على الفيديو ليتسرّع، وارفع إصبعك ليعود',
    tHoldRate: 'سرعة الضغط المطوّل',
    tInlineInsights: 'إحصائيات تحت المنشورات',
    dInlineInsights: 'الإعجابات والتعليقات والمشاهدات والمشاركات',
    tStoryExpiry: 'شارة الستوري القريب من الانتهاء',
    dStoryExpiry: 'علامة على الستوري الذي ينتهي خلال 3 ساعات',
    tProfileTools: 'أدوات الحساب',
    dProfileTools: 'نسخ الاسم والبايو، وتصدير قائمة المتابعين والمتابَعين',
    tCommentTools: 'أدوات التعليقات',
    dCommentTools: 'بحث داخل التعليقات، وتحميلها كلها، والانتقال لتعليق',
    lblExtrasDm: 'الرسائل',
    tDmVoice: 'تنزيل الرسائل الصوتية',
    tDmNicknames: 'أسماء مستعارة',
    tDmBackground: 'خلفية مخصصة للمحادثة',
    dDmLocal: 'على جهازك فقط، ولا يراها أحد',
    lblExtrasFocus: 'التركيز',
    tReelsLock: 'قفل الريلز برمز',
    dReelsLock: 'لا تُفتح الريلز إلا بالرمز (لمدة 15 دقيقة)',
    lblReelsCode: 'الرمز',
    btnSaveCode: 'حفظ الرمز',
    codeSet: 'الرمز محفوظ',
    codeNotSet: 'لم يُحدَّد رمز بعد',
    codeTooShort: 'الرمز قصير جداً (4 أحرف على الأقل)',
    tQuietHours: 'الساعات الهادئة',
    dQuietHours: 'حجب تلقائي في وقت محدد يومياً',
    lblFrom: 'من',
    lblTo: 'إلى',
    optQuietReels: 'الريلز فقط',
    optQuietAll: 'كل شيء عدا الرسائل',
    optSmartShield: 'ذكي (AI)',
    dShieldMode: 'الذكي يكتشف الأشخاص ويفهم الحجاب والنقاب والعباءة والصور من الخلف والرسومات، ويحجب منطقة الشخص فقط.',
    tShieldTarget: 'مَن يُحجب',
    optTargetWomen: 'النساء',
    optTargetMen: 'الرجال',
    optTargetBoth: 'الجميع',
    tCoverStyle: 'شكل التغطية',
    optCoverBlur: 'ضبابية',
    optCoverMosaic: 'فسيفساء',
    optCoverGray: 'رمادي',
    optCoverBlack: 'أسود',
    optCoverWhite: 'أبيض',
    optCoverColor: 'لون',
    lblCoverColor: 'لون التغطية',
    tStrength: 'قوة التغطية',
    tShieldImages: 'الصور',
    tShieldVideos: 'الفيديو',
    tRegionOnly: 'حجب منطقة الشخص فقط',
    dRegionOnly: 'إيقافه يغطي الصورة أو الفيديو كاملاً',
    tPreBlur: 'تغطية مسبقة',
    dPreBlur: 'يغطي فوراً حتى ينتهي التحليل',
    lblShieldSites: 'مواقع يُوقف فيها الحجب (موقع في كل سطر)',
    btnSaveSites: 'حفظ المواقع',
    savedSites: 'تم حفظ المواقع',
    tShieldModels: 'نماذج الحجب الذكي',
    dShieldModels: 'تُنزّل مرة واحدة وتعمل على جهازك بدون إنترنت (حوالي 65MB مع كرت شاشة، 100MB بدونه).',
    btnShieldDownload: 'تنزيل النماذج',
    shieldReady: 'جاهز',
    shieldAbsent: 'غير مُنزّل',
    shieldDownloading: 'جاري التنزيل',
    shieldError: 'خطأ',
    lblProvider: 'مزود الذكاء الاصطناعي',
    optOpenrouterBadge: 'تسجيل دخول • نماذج مجانية',
    optCustom: 'مخصص',
    orDesc: 'سجّل الدخول بحسابك (Google أو غيره). يوصلك بـ Claude وGemini وGPT ونماذج مجانية، بدون نسخ أي مفتاح.',
    btnOrLogin: 'تسجيل الدخول بـ OpenRouter',
    btnOrLogout: 'تسجيل الخروج',
    orConnected: 'متصل بحساب OpenRouter',
    orDisconnected: 'غير متصل',
    orOpening: 'جاري فتح نافذة تسجيل الدخول...',
    orUseKey: 'استخدام مفتاح API بدلاً من ذلك',
    lblGeminiKey: 'مفتاح Gemini API',
    geminiFreeKey: 'احصل على مفتاح مجاني',
    lblOpenaiKey: 'مفتاح OpenAI API',
    lblClaudeKey: 'مفتاح Anthropic API',
    lblCustomBase: 'رابط الخادم المخصص (متوافق مع OpenAI)',
    customHint: 'يعمل مع OmniRoute و LiteLLM و Ollama و vLLM وأي خادم يدعم /chat/completions. سيطلب المتصفح إذن الوصول لهذا العنوان عند الحفظ.',
    lblCustomKey: 'مفتاح الخادم المخصص (اختياري)',
    lblModel: 'النموذج',
    modelHintLive: 'القائمة محدّثة من المزود مباشرة. النماذج التي تقرأ الصور تظهر أولاً.',
    modelHintStatic: 'اختر من الاقتراحات أو اكتب اسم أي نموذج.',
    modelLoading: 'جاري تحميل قائمة النماذج...',
    free: 'مجاني',
    tVideoVision: 'السماح للذكاء بمشاهدة الفيديو',
    dVideoVision: 'إرسال الفيديو نفسه أو إطارات منه لتحليل المحتوى المرئي',
    tWebSources: 'المصادر والاستشهادات من الويب',
    dWebSources: 'البحث في الويب وإرفاق روابط المصادر مع التحليل',
    btnSaveAi: 'حفظ إعدادات الذكاء الاصطناعي',
    savedAi: 'تم الحفظ',
    errInvalidUrl: 'رابط الخادم المخصص غير صالح. مثال: http://localhost:20128/v1',
    errPermDenied: 'لم يتم منح إذن الوصول لهذا العنوان، لن تعمل الطلبات بدونه.',
    errNoModel: 'اكتب اسم النموذج المطلوب.',

    lblStory: 'نشر الستوري',
    lblRadar: 'رادار الذكاء والتعليق التلقائي',
    tRadarEnabled: 'تفعيل رادار المنشورات الذكي',
    dRadarEnabled: 'يلتقط الصور والكاروسيل والريلز ويستخرج الأدوات ويفكك الخوارزمية',
    tRadarAuto: 'تحليل الذكاء تلقائياً أثناء التصفح',
    dRadarAuto: 'عند إطفائه (الافتراضي) يكون التحليل يدوياً بضغطة زر منك فقط',
    tRadarDwell: 'مدة التوقف قبل الفحص التلقائي',
    tRadarHover: 'أزرار سريعة على المنشورات (فحص + ستوريات)',
    dRadarHover: 'أزرار فورية فوق كل منشور وفي شريط الفيديو للفحص أو مشاهدة ستوريات المعلّقين',
    tRadarHarvest: 'سحب سريع للتعليقات عند التوقف',
    dRadarHarvest: 'يسحب تعليقات كل منشور تتوقف عليه فوراً حسب تصنيفه بدون انتظار AI',
    tRadarTrain: 'تدريب الذكاء على بنك التعليقات',
    dRadarTrain: 'يجعل الذكاء يتعلم أسلوب ونبرة تعليقات نفس التصنيف عند الرد',
    tRadarStoryDelay: 'الفاصل بين مشاهدات الستوري (ثانية)',
    dRadarStoryDelay: 'حدد عدد الثواني بين كل ستوري وآخر (بدون حد أقصى للعدد)',
    tRadarCommentMode: 'وضع التعليق الذكي',
    optCmSuggest: 'اقتراح بضغطة',
    optCmAuto: 'تلقائي كامل',
    optCmOff: 'متوقف',
    dRadarCommentMode: 'التلقائي يرسل بعد عدّاد 6 ثوانٍ قابل للإلغاء وبحدود حماية للحساب',
    tRadarCommentStyle: 'أسلوب التعليق الافتراضي',
    optCsAuto: 'تلقائي ✨',
    optCsInfo: 'معلومة 💡',
    optCsFunny: 'تحشيش 😂',
    optCsQuestion: 'سؤال 💬',
    btnOpenRadar: 'الرادار والأدوات',
    btnOpenBank: 'بنك التدريب',
    btnOpenStories: 'ستوري المعلّقين',
    radarOpened: 'تم فتح لوحة الرادار في صفحة إنستقرام',
    diagRadar: 'منشورات فحصها الرادار',
    diagComments: 'تعليقات ذكية منشورة',
    diagHarvested: 'تعليقات مسحوبة للتدريب',
    diagStories: 'ستوريات معلّقين مشاهدة',
    tStoryUploader: 'نشر ستوري من المتصفح',
    dStoryUploader: 'تجريبي: زر عائم في إنستقرام لرفع صورة أو فيديو كستوري',
    lblAgents: 'وكلاء الذكاء الاصطناعي (MCP)',
    tMcp: 'ربط الوكلاء (Claude Code، Codex…)',
    dMcp: 'يسمح لخادم SocialMod MCP المحلي على جهازك باستخدام إنستقرام من جلستك. لا شيء يغادر جهازك.',
    mcpOff: 'غير مفعّل',
    mcpWaiting: 'بانتظار خادم SocialMod MCP على المنفذ',
    mcpOn: 'متصل ✓',
    mcpErr: 'خطأ:',
    tMcpCode: 'رمز الربط',
    dMcpCode: 'شغّل الأمر node index.mjs --pair داخل companion/socialmod-mcp والصق الرمز هنا.',
    btnPostStory: 'نشر ستوري الآن',
    storyOpened: 'تم فتح نافذة النشر في صفحة إنستقرام',
    storyNotIg: 'افتح instagram.com في التبويب الحالي أولاً',
    storyNoAnswer: 'الإضافة غير محمّلة في هذه الصفحة. حدّث الصفحة (F5) ثم حاول مجدداً',
    storyDisabled: 'فعّل خيار "نشر ستوري من المتصفح" أولاً',
    lblGeneral: 'عام',
    tImageDl: 'تنزيل الصور بدقة أصلية',
    dImageDl: 'زر تنزيل عند المرور على صور المنشورات والستوري',
    tLauncher: 'الأيقونة العائمة',
    dLauncher: 'زر جانبي في الصفحة يفتح هذه الإعدادات مباشرة',
    lblOtherSites: 'مواقع أخرى',
    otherSitesNote: 'أدوات الفيديو والذكاء الاصطناعي تعمل في هذه المواقع أيضاً. ميزات إنستقرام الخاصة (التخفي، كشف التاقات، الستوري) تبقى في إنستقرام فقط.',
    dYoutube: 'الكبسولة فقط؛ يوتيوب له شريط تقديم واختصارات خاصة',

    lblDiag: 'حالة الصفحة الحالية',
    diagPlatform: 'المنصة',
    diagInterceptor: 'قارئ البيانات',
    diagMedia: 'وسائط تم التقاطها',
    diagStory: 'مشاهدات ستوري محجوبة',
    diagDm: 'إشعارات قراءة محجوبة',
    diagAds: 'إعلانات مخفية',
    diagSuggested: 'مقترحات مخفية',
    diagAdvance: 'انتقال تلقائي',
    diagVideos: 'فيديوهات في الصفحة',
    diagError: 'آخر خطأ',
    diagEmpty: 'افتح إنستقرام أو أحد المواقع المدعومة في التبويب الحالي لعرض الحالة. إن كانت الصفحة مفتوحة، حدّثها بعد تثبيت الإضافة.',
    active: 'يعمل',
    inactive: 'لا يعمل',
    notApplicable: 'غير مطلوب هنا',
    none: 'لا يوجد',
    lblBackup: 'النسخ الاحتياطي للإعدادات',
    btnExport: 'تصدير',
    btnImport: 'استيراد',
    exportOk: 'تم تصدير الإعدادات (بدون مفاتيح API)',
    importOk: 'تم استيراد الإعدادات',
    importBad: 'ملف غير صالح',
  },
  en: {
    tagline: 'Refined controls & intelligence for Web',
    navPlayer: 'Player',
    navPrivacy: 'Privacy',
    navLook: 'Look',
    navAi: 'AI',
    navTools: 'Tools',
    navStatus: 'Status',
    navFilters: 'Filters',
    lblMusicFilter: 'Music filter',
    tMusicEnabled: 'Enable music filter',
    dMusicEnabled: 'Handle videos that contain music',
    tMusicAction: 'When music is found',
    optMute: 'Mute',
    optSkip: 'Skip',
    optHide: 'Hide',
    optBlur: 'Blur',
    tMusicLicensed: 'Instagram music tracks',
    dMusicLicensed: 'Instant and exact, from the reel metadata',
    tMusicInVideo: 'Detect music inside the video',
    dMusicInVideo: 'On-device audio model (a little slower)',
    tSensitivity: 'Sensitivity',
    optLow: 'Low',
    optMedium: 'Medium',
    optHigh: 'High',
    lblShield: 'Visual content shield',
    tShieldMode: 'Shield mode',
    optOff: 'Off',
    optBlurAll: 'Blur everything',
    optBlurPeople: 'People',
    optBlurWomen: 'Women',
    tReveal: 'Reveal on click',
    dReveal: 'Clicking blurred media reveals that item only',
    tStrict: 'Blur when unsure',
    dStrict: 'Keep media blurred until the model is confident',
    shieldNote: 'Analysis runs on your device; no image is uploaded. Classifying women is not always accurate (hijab, lighting, partial faces), so keeping "Blur when unsure" on is recommended.',
    lblFeed: 'Algorithm control',
    tFollowingOnly: 'Following-only home feed',
    dFollowingOnly: 'Home opens on posts from people you follow, newest first',
    tExploreFilter: 'Apply content rules',
    dExploreFilter: 'On Explore, Reels and the feed',
    tScope: 'Filtering mode',
    optBlacklist: 'All except blocked',
    optWhitelist: 'Allowed only',
    dScope: 'Allowed only = allowed topics, trusted accounts and people you follow',
    tOnlyFollowedReels: 'Reels from followed only',
    dOnlyFollowedReels: 'Skip reels from accounts you do not follow',
    tFeedAction: 'What happens to blocked content',
    lblBlockedTopics: 'Blocked topics',
    lblAllowedTopics: 'Allowed topics',
    dAllowedTopics: 'Used by the "Allowed only" mode',
    lblBlockedKeywords: 'Blocked keywords & hashtags',
    lblBlockedAccounts: 'Blocked accounts',
    lblTrustedAccounts: 'Trusted accounts (always shown)',
    dLists: 'One entry per line. Accounts without @. Up to 300 entries per list.',
    btnSaveLists: 'Save lists',
    savedLists: 'Lists saved',
    diagMusic: 'Music videos handled',
    diagShield: 'Media shielded',
    diagPolicy: 'Items hidden by rules',

    tScrubber: 'Timeline Scrubber',
    dScrubber: 'Minimalist seek bar along the bottom of videos',
    tVolume: 'Persist Volume Level',
    dVolume: 'Sync audio volume seamlessly across Reels',
    tSpeed: 'Remember Playback Speed',
    dSpeed: 'Apply your last speed to every new video',
    tShortcuts: 'Keyboard Shortcuts',
    dShortcuts: 'Arrows, Space, J/L, M, P, D',
    tAutoAdvance: 'Auto-Advance Reels',
    dAutoAdvance: 'Scroll to the next Reel when playback finishes',
    tDownload: 'Direct HD Download',
    dDownload: 'Save original CDN stream without watermarks',

    tGhostStory: 'Ghost Story Viewing',
    dGhostStory: 'Do not tell the owner you viewed their story',
    tGhostDm: 'Freeze DM Seen Status',
    dGhostDm: 'Experimental: suppress read receipts in chats',
    tHiddenTags: 'Reveal Hidden Mentions',
    dHiddenTags: 'Surface off-screen or microscopic Story tags',
    tTimestamps: 'Exact Upload Time',
    dTimestamps: 'Show exact date and second inside tag popover',
    tAvatar: 'Full-HD Avatar Zoom',
    dAvatar: 'Double-click any profile photo to view full size',
    tBlockAds: 'Hide Sponsored Posts',
    dBlockAds: 'Filter promoted cards out of your feed',
    tBlockSuggested: 'Hide Suggested Posts',
    dBlockSuggested: 'Remove "Suggested for you" blocks from the feed',

    lblTheme: 'Color Theme',
    thDefault: 'Default',
    thAmoled: 'AMOLED',
    thTokyo: 'Tokyo Night',
    thMidnight: 'Midnight',
    thDusk: 'Warm Dusk',
    thRose: 'Rose Quartz',
    lblOrKey: 'OpenRouter API key',
    phOptional: 'optional',
    autoRouter: 'Auto Router',
    lblFocus: 'Focus mode',
    tHideReels: 'Hide Reels tab',
    dHideReels: 'Remove the Reels link from the sidebar',
    tHideExplore: 'Hide Explore tab',
    dHideExplore: 'Remove the Explore link from the sidebar',
    lblCustomCss: 'Custom CSS Override',
    btnApplyCss: 'Save & Apply Appearance',
    appliedCss: 'Appearance applied',

    aiIntro: 'Connect at least one account, no key needed. In Auto mode the extension picks the best connected account for each task.',
    lblAccounts: 'Accounts',
    cgDesc: 'Use your ChatGPT plan (Plus or Pro) through OpenAI\'s official program. Text, images and web search; no audio.',
    btnCgLogin: 'Sign in with ChatGPT',
    btnSignOut: 'Sign out',
    stConnected: 'Connected',
    stDisconnected: 'Not connected',
    stSigningIn: 'Signing in',
    stError: 'Could not connect',
    stChecking: 'Checking',
    cgSigningInHint: 'Finish signing in in the tab that opened, then come back here.',
    cgUsage: 'Manage ChatGPT usage limits',
    cgLimited: 'Your plan usage limit for this app was reached.',
    cgSignedOut: 'Signed out and session revoked.',
    cgSignedOutLocal: 'Signed out locally. You can also disconnect the app in ChatGPT settings.',
    ggDesc: 'Free with a Google account. Watches the whole video with sound, extracts speech, and cites Google Search sources.',
    btnGgConnect: 'Or a free key (automatic)',
    ggStep1: 'On the page that opened, sign in and click Create API key.',
    ggStep2: 'A SocialMod bar appears at the bottom: click "Use it".',
    ggStep3: 'Or copy the key and paste it here.',
    btnGgSignIn: 'Sign in with Google',
    ggSetupTitle: 'Set up Google sign-in (once)',
    ggSetupDesc: 'Create an OAuth client of type "Web application" in Google Cloud, enable the Generative Language API, add the redirect URI below to it, then paste the Client ID here. Full guide: docs/google-signin-setup.md.',
    lblGgClientId: 'Client ID',
    lblGgRedirect: 'Redirect URI (copy into Google Cloud)',
    btnSaveClient: 'Save',
    ggNeedSetup: 'Google sign-in needs a one-time setup. Open "Set up Google sign-in" below.',
    ggSignedInAs: 'Signed in as',
    ggSigningIn: 'Finish signing in in the Google window...',
    ggClientSaved: 'Saved. Now click "Sign in with Google".',
    btnPaste: 'Paste',
    ggInvalid: 'That key was rejected. Copy it again from AI Studio.',
    ggNoKey: 'No Google key found on the clipboard. Copy the key in AI Studio, then press Paste.',
    ggConnectedMsg: 'Google Gemini connected',
    biTitle: 'On-device (Chrome)',
    biDesc: 'Chrome\'s built-in Gemini Nano: no account, works offline after download. Weaker than cloud models and no web search.',
    btnBiEnable: 'Enable and download',
    biAvailable: 'Ready',
    biDownloadable: 'Not downloaded',
    biDownloading: 'Downloading',
    biUnavailable: 'Not supported',
    biUnsupported: 'Unavailable',
    biUnavailableHint: 'This computer does not meet the model requirements (16 GB RAM or a GPU with more than 4 GB, plus free disk space).',
    biUnsupportedHint: 'Needs Chrome 148 or newer on desktop.',
    biDownloadHint: 'The first download is large (several GB) and needs an unmetered connection.',
    biNoArabic: 'This computer cannot write Arabic yet, so answers will be in English.',
    biAudio: 'It can also listen to audio for speech extraction.',
    policyNote: 'Anthropic and Google do not allow Claude and Gemini subscriptions in other apps, so Claude and Gemini come through OpenRouter or a free Google key.',
    lblWhoAnswers: 'Who answers',
    optAuto: 'Auto (recommended)',
    optAutoBadge: 'best account per task',
    optOnDevice: 'On-device',
    routeNone: 'Nothing connected yet. Connect an account above.',
    routeUsing: 'Connected: ',
    routeNotConnected: 'This account is not connected, so the best connected alternative is used.',
    lblAdvanced: 'Advanced: API keys and custom endpoint',
    bridgeNote: 'Alternative: the local ChatGPT bridge in companion/chatgpt-bridge works as a custom endpoint.',
    lblCleanAudio: 'Remove music, keep voices',
    cleanDesc: 'A source-separation model that runs on your device: removes the music and keeps the speech, nothing is uploaded. Downloads once.',
    optClean: 'Remove music',
    cleanAbsent: 'Not downloaded',
    cleanDownloading: 'Downloading',
    cleanReady: 'Ready',
    cleanError: 'Error',
    btnCleanDownload: 'Download model',
    btnCleanDelete: 'Delete model',
    cleanSize: 'Size',
    cleanBackend: 'Runs on',
    cleanNoAnswer: 'The audio service did not respond. Reload the extension and try again.',
    cleanGpuOff: 'GPU not used, running on the CPU (slower). Reason',
    lblExtras: 'Extra features',
    tConfirmLike: 'Confirm before liking',
    dConfirm: 'Prevents accidental likes or follows',
    tConfirmFollow: 'Confirm before following',
    tConfirmCall: 'Confirm before calling',
    tHoldSpeed: 'Hold to speed up video',
    dHoldSpeed: 'Keep pressing on a video to speed it up, release to return',
    tHoldRate: 'Hold speed',
    tInlineInsights: 'Insights under posts',
    dInlineInsights: 'Likes, comments, plays and shares',
    tStoryExpiry: 'Expiring story badge',
    dStoryExpiry: 'Marks stories that expire within 3 hours',
    tProfileTools: 'Profile tools',
    dProfileTools: 'Copy name and bio, export followers and following',
    tCommentTools: 'Comment tools',
    dCommentTools: 'Search comments, load them all, jump to one',
    lblExtrasDm: 'Messages',
    tDmVoice: 'Download voice messages',
    tDmNicknames: 'Nicknames',
    tDmBackground: 'Custom chat background',
    dDmLocal: 'On your device only, nobody else sees it',
    lblExtrasFocus: 'Focus',
    tReelsLock: 'Lock Reels with a code',
    dReelsLock: 'Reels open only with the code (for 15 minutes)',
    lblReelsCode: 'Code',
    btnSaveCode: 'Save code',
    codeSet: 'Code saved',
    codeNotSet: 'No code set yet',
    codeTooShort: 'Code too short (at least 4 characters)',
    tQuietHours: 'Quiet hours',
    dQuietHours: 'Automatic block at a set time every day',
    lblFrom: 'From',
    lblTo: 'To',
    optQuietReels: 'Reels only',
    optQuietAll: 'Everything except messages',
    optSmartShield: 'Smart (AI)',
    dShieldMode: 'Smart detects people and understands hijab, niqab, abaya, back views and drawings, and covers only the person.',
    tShieldTarget: 'Who to cover',
    optTargetWomen: 'Women',
    optTargetMen: 'Men',
    optTargetBoth: 'Everyone',
    tCoverStyle: 'Cover style',
    optCoverBlur: 'Blur',
    optCoverMosaic: 'Mosaic',
    optCoverGray: 'Grayscale',
    optCoverBlack: 'Black',
    optCoverWhite: 'White',
    optCoverColor: 'Color',
    lblCoverColor: 'Cover color',
    tStrength: 'Cover strength',
    tShieldImages: 'Images',
    tShieldVideos: 'Videos',
    tRegionOnly: 'Cover the person only',
    dRegionOnly: 'Turn off to cover the whole image or video',
    tPreBlur: 'Pre-cover',
    dPreBlur: 'Cover immediately until analysis finishes',
    lblShieldSites: 'Sites where the shield is off (one per line)',
    btnSaveSites: 'Save sites',
    savedSites: 'Sites saved',
    tShieldModels: 'Smart shield models',
    dShieldModels: 'Downloaded once, then run on your device offline (about 65 MB with a GPU, 100 MB without).',
    btnShieldDownload: 'Download models',
    shieldReady: 'Ready',
    shieldAbsent: 'Not downloaded',
    shieldDownloading: 'Downloading',
    shieldError: 'Error',
    lblProvider: 'AI Provider',
    optOpenrouterBadge: 'Sign in • free models',
    optCustom: 'Custom',
    orDesc: 'Sign in with your account (Google or other). Gives you Claude, Gemini, GPT and free models, no key to copy.',
    btnOrLogin: 'Sign in with OpenRouter',
    btnOrLogout: 'Sign out',
    orConnected: 'Connected to OpenRouter',
    orDisconnected: 'Not connected',
    orOpening: 'Opening the sign-in window...',
    orUseKey: 'Use an API key instead',
    lblGeminiKey: 'Gemini API key',
    geminiFreeKey: 'Get a free key',
    lblOpenaiKey: 'OpenAI API key',
    lblClaudeKey: 'Anthropic API key',
    lblCustomBase: 'Endpoint URL (OpenAI-compatible)',
    customHint: 'Works with OmniRoute, LiteLLM, Ollama, vLLM or any server exposing /chat/completions. The browser will ask for access to this address on save.',
    lblCustomKey: 'Endpoint key (optional)',
    lblModel: 'Model',
    modelHintLive: 'Live list from the provider. Models that read images are listed first.',
    modelHintStatic: 'Pick a suggestion or type any model id.',
    modelLoading: 'Loading model list...',
    free: 'free',
    tVideoVision: 'Let AI watch the video',
    dVideoVision: 'Send the video itself or frames from it for visual analysis',
    tWebSources: 'Web sources & citations',
    dWebSources: 'Search the web and attach source links to answers',
    btnSaveAi: 'Save AI Configuration',
    savedAi: 'Saved',
    errInvalidUrl: 'Invalid endpoint URL. Example: http://localhost:20128/v1',
    errPermDenied: 'Access to this address was not granted; requests will fail without it.',
    errNoModel: 'Enter a model name.',

    lblStory: 'Stories',
    lblRadar: 'AI Post Radar & Smart Comment',
    tRadarEnabled: 'Enable AI Post Radar',
    dRadarEnabled: 'Scans photos, carousels, and Reels to extract tools and decode virality',
    tRadarAuto: 'Auto AI analysis while browsing',
    dRadarAuto: 'Off by default (Manual): AI only analyzes posts when you click Scan',
    tRadarDwell: 'Dwell time before auto-scan',
    tRadarHover: 'Quick post buttons (Scan + Stories)',
    dRadarHover: 'Instant buttons on posts and video HUD to scan or watch commenters’ stories',
    tRadarHarvest: 'Fast comment harvest on dwell',
    dRadarHarvest: 'Rapidly saves comments from every post you pause on without waiting for AI',
    tRadarTrain: 'Train AI with Comment Bank',
    dRadarTrain: 'Feeds top saved comments from the same niche into AI replies',
    tRadarStoryDelay: 'Story view delay (seconds)',
    dRadarStoryDelay: 'Exact seconds between each story view (unlimited commenters)',
    tRadarCommentMode: 'Smart comment mode',
    optCmSuggest: '1-click suggest',
    optCmAuto: 'Guarded auto',
    optCmOff: 'Off',
    dRadarCommentMode: 'Auto mode posts after a cancellable 6s countdown with strict account caps',
    tRadarCommentStyle: 'Default comment tone',
    optCsAuto: 'Auto ✨',
    optCsInfo: 'Insight 💡',
    optCsFunny: 'Witty 😂',
    optCsQuestion: 'Question 💬',
    btnOpenRadar: 'Radar & Tools',
    btnOpenBank: 'Training Bank',
    btnOpenStories: 'Story Viewer',
    radarOpened: 'Radar drawer opened on the Instagram page',
    diagRadar: 'Posts scanned by Radar',
    diagComments: 'Smart comments posted',
    diagHarvested: 'Comments harvested for training',
    diagStories: 'Commenter stories viewed',
    tStoryUploader: 'Post stories from the browser',
    dStoryUploader: 'Experimental: floating button on Instagram to upload a photo or video story',
    lblAgents: 'AI agents (MCP)',
    tMcp: 'Connect AI agents (Claude Code, Codex…)',
    dMcp: 'Lets the local SocialMod MCP server on this computer use Instagram through your session. Nothing leaves your machine.',
    mcpOff: 'Off',
    mcpWaiting: 'Waiting for the SocialMod MCP server on port',
    mcpOn: 'Connected ✓',
    mcpErr: 'Error:',
    tMcpCode: 'Pairing code',
    dMcpCode: 'Run node index.mjs --pair in companion/socialmod-mcp and paste the code here.',
    btnPostStory: 'Post a story now',
    storyOpened: 'The story composer is open on the Instagram page',
    storyNotIg: 'Open instagram.com in the current tab first',
    storyNoAnswer: 'The extension is not loaded on this page. Reload it (F5) and try again',
    storyDisabled: 'Turn on "Post stories from the browser" first',
    lblGeneral: 'General',
    tImageDl: 'Full-resolution image download',
    dImageDl: 'Download button when hovering post and story images',
    tLauncher: 'Floating launcher',
    dLauncher: 'A side button on the page that opens these settings',
    lblOtherSites: 'Other sites',
    otherSitesNote: 'Video tools and AI also work on these sites. Instagram-only features (ghost mode, hidden tags, stories) stay on Instagram.',
    dYoutube: 'Capsule only; YouTube has its own seek bar and shortcuts',

    lblDiag: 'Current page status',
    diagPlatform: 'Platform',
    diagInterceptor: 'Data reader',
    diagMedia: 'Media captured',
    diagStory: 'Story views blocked',
    diagDm: 'Read receipts blocked',
    diagAds: 'Ads hidden',
    diagSuggested: 'Suggestions hidden',
    diagAdvance: 'Auto-advanced',
    diagVideos: 'Videos on page',
    diagError: 'Last error',
    diagEmpty: 'Open Instagram or a supported site in the current tab to see its status. If it is already open, reload it after installing the extension.',
    active: 'Active',
    inactive: 'Inactive',
    notApplicable: 'Not needed here',
    none: 'None',
    lblBackup: 'Settings backup',
    btnExport: 'Export',
    btnImport: 'Import',
    exportOk: 'Settings exported (API keys excluded)',
    importOk: 'Settings imported',
    importBad: 'Invalid file',
  },
};

type CopyKey = keyof (typeof UI_COPY)['ar'];
type OtherPlatform = Exclude<PlatformId, 'instagram'>;

const PLATFORM_NAMES: Record<PlatformId, string> = {
  instagram: 'Instagram',
  twitter: 'X (Twitter)',
  facebook: 'Facebook',
  youtube: 'YouTube',
  tiktok: 'TikTok',
};

const PROVIDERS: AIProvider[] = ['auto', 'chatgpt', 'openrouter', 'gemini', 'builtin', 'openai', 'claude', 'custom'];
const MODEL_MEMORY_KEY = 'instamod_models_by_provider';
const INSTAGRAM_URL_RE = /^https:\/\/([a-z0-9-]+\.)*instagram\.com\//i;

// Embedded inside the in-page floating panel (iframe)
if (window.top !== window) {
  document.documentElement.classList.add('embedded');
}

document.addEventListener('DOMContentLoaded', async () => {
  const settings = await SettingsManager.init();
  let lang: Language = settings.language;
  const c = (key: CopyKey): string => UI_COPY[lang][key];

  // ── AI agents (MCP) status line ─────────────────────────────────────
  const paintMcp = async () => {
    const el = document.getElementById('mcp-status');
    if (!el) return;
    const { mcpStatus: st } = (await chrome.storage.local.get('mcpStatus')) as { mcpStatus?: any };
    const state = st?.state || 'off';
    el.textContent =
      state === 'connected' ? c('mcpOn') : state === 'error' ? `${c('mcpErr')} ${localizeError(st.error || '', lang)}` : state === 'connecting' ? `${c('mcpWaiting')} ${st.port || ''}` : c('mcpOff');
    el.classList.toggle('ok', state === 'connected');
  };
  paintMcp();
  const tokenInput = document.getElementById('mcp-token') as HTMLInputElement | null;
  if (tokenInput) {
    chrome.storage.local.get('mcpToken').then(({ mcpToken }) => (tokenInput.value = String(mcpToken || '')));
    tokenInput.addEventListener('change', () => chrome.storage.local.set({ mcpToken: tokenInput.value.trim() }));
  }
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'local' && ch.mcpStatus) paintMcp();
  });

  // ── Tabs ────────────────────────────────────────────────────────────
  const tabBtns = document.querySelectorAll<HTMLButtonElement>('.tab-btn');
  const panes = document.querySelectorAll<HTMLElement>('.pane');
  let activeTab = 'tab-player';

  const showTab = (id: string) => {
    activeTab = id;
    tabBtns.forEach((b) => {
      const on = b.dataset.tab === id;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
    panes.forEach((p) => p.classList.toggle('active', p.id === id));
    if (id === 'tab-status') startDiagnostics();
    else stopDiagnostics();
  };
  tabBtns.forEach((btn) => btn.addEventListener('click', () => showTab(btn.dataset.tab || 'tab-player')));

  // ── Locale ──────────────────────────────────────────────────────────
  const langBtn = document.getElementById('lang-toggle-btn') as HTMLButtonElement;

  const applyLocale = () => {
    const isAr = lang === 'ar';
    document.documentElement.lang = lang;
    document.documentElement.dir = isAr ? 'rtl' : 'ltr';
    langBtn.textContent = isAr ? 'EN' : 'عربي';
    document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
      const key = el.dataset.i18n as CopyKey;
      if (key in UI_COPY[lang]) el.textContent = c(key);
    });
    document.querySelectorAll<HTMLElement>('[data-i18n-placeholder]').forEach((el) => {
      const key = el.dataset.i18nPlaceholder as CopyKey;
      if (key in UI_COPY[lang]) el.setAttribute('placeholder', c(key));
    });
    renderOpenRouterState();
    renderModelHint();
    renderAccounts();
    renderCleanAudio();
  };

  langBtn.addEventListener('click', async () => {
    lang = lang === 'ar' ? 'en' : 'ar';
    await SettingsManager.set({ language: lang });
    applyLocale();
  });

  // ── Feedback helper ─────────────────────────────────────────────────
  const flash = (el: HTMLElement, text: string, kind: 'ok' | 'error' | 'warn' = 'ok', ms = 2200) => {
    el.textContent = text;
    el.classList.toggle('error', kind === 'error');
    el.classList.toggle('warn', kind === 'warn');
    const stamp = String(Date.now());
    el.dataset.stamp = stamp;
    if (ms > 0) {
      setTimeout(() => {
        if (el.dataset.stamp === stamp) el.textContent = '';
      }, ms);
    }
  };

  // ── Boolean settings ────────────────────────────────────────────────
  document.querySelectorAll<HTMLInputElement>('input[data-setting]').forEach((el) => {
    const key = el.dataset.setting as keyof UserSettings;
    el.checked = Boolean(settings[key]);
    el.addEventListener('change', () => {
      SettingsManager.set({ [key]: el.checked } as Partial<UserSettings>);
    });
  });

  document.querySelectorAll<HTMLInputElement>('input[data-platform]').forEach((el) => {
    const key = el.dataset.platform as OtherPlatform;
    el.checked = settings.platforms?.[key] ?? DEFAULT_SETTINGS.platforms[key];
    el.addEventListener('change', () => {
      const current = SettingsManager.get().platforms || DEFAULT_SETTINGS.platforms;
      SettingsManager.set({ platforms: { ...current, [key]: el.checked } });
    });
  });

  document.querySelectorAll<HTMLInputElement>('input[data-ai]').forEach((el) => {
    const key = el.dataset.ai as 'webSources' | 'videoVision';
    el.checked = Boolean(settings.ai[key]);
    el.addEventListener('change', () => {
      const current = SettingsManager.get().ai;
      SettingsManager.set({ ai: { ...current, [key]: el.checked } });
    });
  });

  // ── Filters (policy engine) ─────────────────────────────────────────
  const MAX_LIST = 300;
  const getPolicy = (): PolicySettings => mergePolicy(SettingsManager.get().policy);
  const savePolicy = (mutate: (p: PolicySettings) => void) => {
    const next = getPolicy();
    mutate(next);
    return SettingsManager.set({ policy: next });
  };
  const readPath = (p: PolicySettings, path: string): unknown => {
    const [section, key] = path.split('.') as [keyof PolicySettings, string];
    return (p[section] as Record<string, unknown>)[key];
  };
  const writePath = (p: PolicySettings, path: string, value: unknown) => {
    const [section, key] = path.split('.') as [keyof PolicySettings, string];
    (p[section] as Record<string, unknown>)[key] = value;
  };

  document.querySelectorAll<HTMLInputElement>('input[data-policy]').forEach((el) => {
    const path = el.dataset.policy || '';
    el.checked = Boolean(readPath(getPolicy(), path));
    el.addEventListener('change', () => savePolicy((p) => writePath(p, path, el.checked)));
  });

  const syncChoice = (group: HTMLElement) => {
    const value = String(readPath(getPolicy(), group.dataset.policyChoice || ''));
    group.querySelectorAll<HTMLButtonElement>('.seg-opt').forEach((b) => {
      const on = b.dataset.value === value;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-checked', String(on));
    });
  };
  document.querySelectorAll<HTMLElement>('[data-policy-choice]').forEach((group) => {
    syncChoice(group);
    group.querySelectorAll<HTMLButtonElement>('.seg-opt').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await savePolicy((p) => writePath(p, group.dataset.policyChoice || '', btn.dataset.value));
        syncChoice(group);
      });
    });
  });

  const renderTopicGrid = (containerId: string, listKey: 'blockedTopics' | 'allowedTopics') => {
    const grid = document.getElementById(containerId);
    if (!grid) return;
    const selected = new Set(getPolicy().feed[listKey]);
    grid.replaceChildren(
      ...TOPIC_IDS.map((id: TopicId) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'topic-chip';
        btn.textContent = TOPICS[id][lang];
        btn.setAttribute('aria-pressed', String(selected.has(id)));
        btn.classList.toggle('selected', selected.has(id));
        btn.addEventListener('click', async () => {
          await savePolicy((p) => {
            const set = new Set(p.feed[listKey]);
            if (set.has(id)) set.delete(id);
            else set.add(id);
            p.feed[listKey] = Array.from(set);
          });
          renderTopicGrids();
        });
        return btn;
      })
    );
  };
  function renderTopicGrids() {
    renderTopicGrid('topics-blocked', 'blockedTopics');
    renderTopicGrid('topics-allowed', 'allowedTopics');
  }
  renderTopicGrids();
  langBtn.addEventListener('click', () => renderTopicGrids());

  type ListKey = 'blockedKeywords' | 'blockedAccounts' | 'trustedAccounts';
  const listBoxes = document.querySelectorAll<HTMLTextAreaElement>('textarea[data-policy-list]');
  listBoxes.forEach((box) => {
    const key = box.dataset.policyList as ListKey;
    box.value = getPolicy().feed[key].join('\n');
  });
  const parseList = (raw: string, accounts: boolean): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const line of raw.split(/\r?\n/)) {
      let v = line.trim().slice(0, 80);
      if (accounts) v = v.replace(/^@/, '').toLowerCase();
      if (!v || seen.has(v)) continue;
      seen.add(v);
      out.push(v);
      if (out.length >= MAX_LIST) break;
    }
    return out;
  };
  const filtersMsg = document.getElementById('filters-msg') as HTMLElement;
  document.getElementById('btn-save-lists')?.addEventListener('click', async () => {
    await savePolicy((p) => {
      listBoxes.forEach((box) => {
        const key = box.dataset.policyList as ListKey;
        p.feed[key] = parseList(box.value, key !== 'blockedKeywords');
      });
    });
    listBoxes.forEach((box) => {
      box.value = getPolicy().feed[box.dataset.policyList as ListKey].join('\n');
    });
    flash(filtersMsg, c('savedLists'));
  });

  // ── Extra features (Beegram-inspired), nested under settings.extras ──
  const getExtras = (): ExtrasSettings => {
    const d = DEFAULT_SETTINGS.extras;
    const e = (SettingsManager.get().extras || {}) as Partial<ExtrasSettings>;
    return {
      ...d,
      ...e,
      reelsLock: { ...d.reelsLock, ...(e.reelsLock || {}) },
      quietHours: { ...d.quietHours, ...(e.quietHours || {}) },
    };
  };
  const saveExtras = (mutate: (x: ExtrasSettings) => void) => {
    const next = getExtras();
    mutate(next);
    return SettingsManager.set({ extras: next });
  };
  const readExtra = (x: ExtrasSettings, path: string): unknown =>
    path.split('.').reduce<any>((o, k) => (o == null ? o : o[k]), x);
  const writeExtra = (x: ExtrasSettings, path: string, value: unknown) => {
    const keys = path.split('.');
    const last = keys.pop()!;
    const obj = keys.reduce<any>((o, k) => o[k], x);
    obj[last] = value;
  };

  document.querySelectorAll<HTMLInputElement>('input[data-extra], input[data-extra-path]').forEach((el) => {
    const path = el.dataset.extra || el.dataset.extraPath || '';
    el.checked = Boolean(readExtra(getExtras(), path));
    el.addEventListener('change', () => saveExtras((x) => writeExtra(x, path, el.checked)));
  });
  const syncExtraChoice = (group: HTMLElement) => {
    const value = String(readExtra(getExtras(), group.dataset.extraChoice || ''));
    group.querySelectorAll<HTMLButtonElement>('.seg-opt').forEach((b) => {
      const on = b.dataset.value === value;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-checked', String(on));
    });
  };
  document.querySelectorAll<HTMLElement>('[data-extra-choice]').forEach((group) => {
    syncExtraChoice(group);
    group.querySelectorAll<HTMLButtonElement>('.seg-opt').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const path = group.dataset.extraChoice || '';
        const raw = btn.dataset.value || '';
        await saveExtras((x) => writeExtra(x, path, path === 'holdSpeedRate' ? Number(raw) : raw));
        syncExtraChoice(group);
      });
    });
  });

  const reelsCode = document.getElementById('reels-code') as HTMLInputElement;
  const reelsCodeState = document.getElementById('reels-code-state') as HTMLElement;
  const renderCodeState = () => {
    reelsCodeState.textContent = getExtras().reelsLock.codeHash ? c('codeSet') : c('codeNotSet');
  };
  renderCodeState();
  document.getElementById('btn-reels-code')?.addEventListener('click', async () => {
    const code = reelsCode.value.trim();
    if (code.length < 4) {
      reelsCodeState.textContent = c('codeTooShort');
      return;
    }
    const hash = await sha256Hex(code);
    await saveExtras((x) => {
      x.reelsLock.codeHash = hash;
    });
    reelsCode.value = '';
    renderCodeState();
  });

  const qhFrom = document.getElementById('qh-from') as HTMLInputElement;
  const qhTo = document.getElementById('qh-to') as HTMLInputElement;
  qhFrom.value = getExtras().quietHours.from;
  qhTo.value = getExtras().quietHours.to;
  qhFrom.addEventListener('change', () => saveExtras((x) => { x.quietHours.from = qhFrom.value || '23:00'; }));
  qhTo.addEventListener('change', () => saveExtras((x) => { x.quietHours.to = qhTo.value || '07:00'; }));

  // ── Smart shield controls ───────────────────────────────────────────
  // Legacy 'blur_women' becomes Smart + target women (one choice, one meaning)
  if (getPolicy().shield.mode === 'blur_women') {
    await savePolicy((p) => {
      p.shield.mode = 'blur_people';
      p.shield.target = 'women';
    });
    document.querySelectorAll<HTMLElement>('[data-policy-choice]').forEach(syncChoice);
  }

  const strengthInput = document.getElementById('shield-strength') as HTMLInputElement;
  const strengthVal = document.getElementById('shield-strength-val') as HTMLElement;
  const colorRow = document.getElementById('cover-color-row') as HTMLElement;
  const colorInput = document.getElementById('shield-color') as HTMLInputElement;
  const syncShieldExtras = () => {
    const sh = getPolicy().shield;
    strengthInput.value = String(sh.strength);
    strengthVal.textContent = `${sh.strength}/10`;
    colorInput.value = /^#[0-9a-f]{6}$/i.test(sh.coverColor) ? sh.coverColor : '#1c1c21';
    colorRow.hidden = sh.coverStyle !== 'color';
  };
  syncShieldExtras();
  strengthInput.addEventListener('input', () => {
    strengthVal.textContent = `${strengthInput.value}/10`;
  });
  strengthInput.addEventListener('change', () =>
    savePolicy((p) => {
      p.shield.strength = Math.max(1, Math.min(10, Number(strengthInput.value) || 6));
    })
  );
  colorInput.addEventListener('change', () =>
    savePolicy((p) => {
      p.shield.coverColor = colorInput.value;
    })
  );
  document
    .querySelectorAll<HTMLButtonElement>('[data-policy-choice="shield.coverStyle"] .seg-opt')
    .forEach((b) => b.addEventListener('click', () => setTimeout(syncShieldExtras, 0)));

  const sitesBox = document.getElementById('list-shield-sites') as HTMLTextAreaElement;
  sitesBox.value = getPolicy().shield.disabledSites.join('\n');
  document.getElementById('btn-save-shield-sites')?.addEventListener('click', async () => {
    const hosts: string[] = [];
    for (const line of sitesBox.value.split(/\r?\n/)) {
      let h = line.trim().toLowerCase();
      if (!h) continue;
      try {
        h = new URL(h.includes('://') ? h : `https://${h}`).hostname;
      } catch {
        continue;
      }
      h = h.replace(/^www\./, '');
      if (h && !hosts.includes(h)) hosts.push(h);
      if (hosts.length >= MAX_LIST) break;
    }
    await savePolicy((p) => {
      p.shield.disabledSites = hosts;
    });
    sitesBox.value = hosts.join('\n');
    flash(filtersMsg, c('savedSites'));
  });

  // Shield model download/status (same contract as Clean Audio, via the ML layer)
  const shieldDot = document.getElementById('shield-dot') as HTMLElement;
  const shieldState = document.getElementById('shield-state') as HTMLElement;
  const shieldDetail = document.getElementById('shield-detail') as HTMLElement;
  const shieldProgress = document.getElementById('shield-progress') as HTMLElement;
  const shieldProgressFill = document.getElementById('shield-progress-fill') as HTMLElement;
  const btnShieldDownload = document.getElementById('btn-shield-download') as HTMLButtonElement;
  const btnShieldDelete = document.getElementById('btn-shield-delete') as HTMLButtonElement;
  let shieldStatus: CleanAudioModelStatus | null = null;
  let shieldPoll: number | null = null;

  const queryShield = async (op: 'status' | 'download' | 'delete'): Promise<CleanAudioModelStatus | null> => {
    try {
      const res = await chrome.runtime.sendMessage({ action: 'ML_REQUEST', op: 'shieldModels', payload: { op } });
      const st = res?.result?.state ? res.result : res?.state ? res : null;
      return (st as CleanAudioModelStatus) || null;
    } catch {
      return null;
    }
  };
  const renderShield = () => {
    const st = shieldStatus;
    const state = st?.state || 'absent';
    shieldDot.className = `status-dot${state === 'ready' ? ' on' : state === 'downloading' ? ' busy' : state === 'error' ? ' err' : ''}`;
    shieldState.className = `acct-state${state === 'ready' ? ' on' : state === 'error' ? ' err' : ''}`;
    shieldState.textContent =
      state === 'ready'
        ? c('shieldReady')
        : state === 'downloading'
          ? `${c('shieldDownloading')} ${Math.round((st?.progress || 0) * 100)}%`
          : state === 'error'
            ? c('shieldError')
            : c('shieldAbsent');
    shieldProgress.hidden = state !== 'downloading';
    shieldProgressFill.style.width = `${Math.round((st?.progress || 0) * 100)}%`;
    const details: string[] = [];
    if (st?.sizeMB) details.push(`${c('cleanSize')}: ${Math.round(st.sizeMB)} MB`);
    if (st?.backend) details.push(`${c('cleanBackend')}: ${st.backend === 'webgpu' ? 'WebGPU' : st.backend.toUpperCase()}`);
    if (state === 'error' && st?.error) details.push(st.error);
    shieldDetail.textContent = details.join(' · ');
    shieldDetail.hidden = details.length === 0;
    shieldDetail.classList.toggle('err', state === 'error');
    btnShieldDownload.hidden = state === 'ready' || state === 'downloading';
    btnShieldDelete.hidden = state !== 'ready';
  };
  const pollShield = () => {
    if (shieldPoll !== null) return;
    shieldPoll = window.setInterval(async () => {
      shieldStatus = await queryShield('status');
      renderShield();
      if (shieldStatus?.state !== 'downloading' && shieldPoll !== null) {
        clearInterval(shieldPoll);
        shieldPoll = null;
      }
    }, 1000);
  };
  btnShieldDownload.addEventListener('click', async () => {
    btnShieldDownload.disabled = true;
    shieldStatus = (await queryShield('download')) || { state: 'downloading', progress: 0 };
    btnShieldDownload.disabled = false;
    renderShield();
    pollShield();
  });
  btnShieldDelete.addEventListener('click', async () => {
    shieldStatus = await queryShield('delete');
    renderShield();
  });
  queryShield('status').then((st) => {
    shieldStatus = st;
    renderShield();
    if (st?.state === 'downloading') pollShield();
  });

  // ── Clean Audio model (music removal, voices kept) ──────────────────
  const cleanDot = document.getElementById('clean-dot') as HTMLElement;
  const cleanState = document.getElementById('clean-state') as HTMLElement;
  const cleanDetail = document.getElementById('clean-detail') as HTMLElement;
  const cleanProgress = document.getElementById('clean-progress') as HTMLElement;
  const cleanProgressFill = document.getElementById('clean-progress-fill') as HTMLElement;
  const btnCleanDownload = document.getElementById('btn-clean-download') as HTMLButtonElement;
  const btnCleanDelete = document.getElementById('btn-clean-delete') as HTMLButtonElement;
  let cleanStatus: CleanAudioModelStatus | null = null;
  // Set by the ML layer when WebGPU failed on this device (see src/ml/ort-runtime.ts)
  let gpuFailure = '';
  chrome.storage.local.get('ortWebgpu').then((st) => {
    const rec = st.ortWebgpu as { broken?: boolean; error?: string } | undefined;
    gpuFailure = rec?.broken ? rec.error || '?' : '';
    renderCleanAudio();
  });
  let cleanPoll: number | null = null;

  const queryClean = async (op: 'status' | 'download' | 'delete'): Promise<CleanAudioModelStatus | null> => {
    try {
      const res = await chrome.runtime.sendMessage({ action: 'CLEAN_AUDIO_MODEL', op });
      const st = res?.state ? res : res?.status?.state ? res.status : null;
      return (st as CleanAudioModelStatus) || null;
    } catch {
      return null;
    }
  };

  function renderCleanAudio() {
    if (!cleanDot) return;
    const st = cleanStatus;
    const state = st?.state || 'absent';
    cleanDot.className = `status-dot${state === 'ready' ? ' on' : state === 'downloading' ? ' busy' : state === 'error' ? ' err' : ''}`;
    cleanState.className = `acct-state${state === 'ready' ? ' on' : state === 'error' ? ' err' : ''}`;
    cleanState.textContent =
      state === 'ready'
        ? c('cleanReady')
        : state === 'downloading'
          ? `${c('cleanDownloading')} ${Math.round((st?.progress || 0) * 100)}%`
          : state === 'error'
            ? c('cleanError')
            : c('cleanAbsent');
    cleanProgress.hidden = state !== 'downloading';
    cleanProgressFill.style.width = `${Math.round((st?.progress || 0) * 100)}%`;

    const details: string[] = [];
    if (st?.sizeMB) details.push(`${c('cleanSize')}: ${Math.round(st.sizeMB)} MB`);
    if (st?.backend) details.push(`${c('cleanBackend')}: ${st.backend === 'webgpu' ? 'WebGPU' : st.backend.toUpperCase()}`);
    if (state === 'error' && st?.error) details.push(st.error);
    if (gpuFailure) details.push(`${c('cleanGpuOff')}: ${gpuFailure}`);
    if (!st) details.push(c('cleanNoAnswer'));
    cleanDetail.textContent = details.join(' · ');
    cleanDetail.hidden = details.length === 0;
    cleanDetail.classList.toggle('err', state === 'error' || !st);

    btnCleanDownload.hidden = state === 'ready' || state === 'downloading';
    btnCleanDelete.hidden = state !== 'ready';
  }

  const pollClean = () => {
    if (cleanPoll !== null) return;
    cleanPoll = window.setInterval(async () => {
      cleanStatus = await queryClean('status');
      renderCleanAudio();
      if (cleanStatus?.state !== 'downloading' && cleanPoll !== null) {
        clearInterval(cleanPoll);
        cleanPoll = null;
      }
    }, 1000);
  };

  btnCleanDownload.addEventListener('click', async () => {
    btnCleanDownload.disabled = true;
    cleanStatus = (await queryClean('download')) || { state: 'downloading', progress: 0 };
    btnCleanDownload.disabled = false;
    renderCleanAudio();
    pollClean();
  });
  btnCleanDelete.addEventListener('click', async () => {
    cleanStatus = await queryClean('delete');
    renderCleanAudio();
  });
  queryClean('status').then((st) => {
    cleanStatus = st;
    renderCleanAudio();
    if (st?.state === 'downloading') pollClean();
  });

  // ── Appearance ──────────────────────────────────────────────────────
  const swatchCards = document.querySelectorAll<HTMLButtonElement>('.swatch-card');
  const textareaCss = document.getElementById('textarea-custom-css') as HTMLTextAreaElement;
  const btnApplyCss = document.getElementById('btn-apply-css') as HTMLButtonElement;

  const updateSelectedSwatch = (theme: ThemePreset) => {
    swatchCards.forEach((card) => card.classList.toggle('selected', card.dataset.theme === theme));
  };
  updateSelectedSwatch(settings.theme);
  textareaCss.value = settings.customCss || '';

  swatchCards.forEach((card) => {
    card.addEventListener('click', () => {
      const chosen = (card.dataset.theme || 'default') as ThemePreset;
      updateSelectedSwatch(chosen);
      SettingsManager.set({ theme: chosen });
    });
  });

  btnApplyCss.addEventListener('click', async () => {
    await SettingsManager.set({ customCss: textareaCss.value });
    btnApplyCss.textContent = c('appliedCss');
    setTimeout(() => {
      btnApplyCss.textContent = c('btnApplyCss');
    }, 1400);
  });

  // ── AI: accounts first, keys only under "Advanced" ──────────────────
  const provChips = document.querySelectorAll<HTMLButtonElement>('.prov-chip');
  const inputModel = document.getElementById('input-ai-model') as HTMLInputElement;
  const modelList = document.getElementById('model-list') as HTMLDataListElement;
  const modelHint = document.getElementById('model-hint') as HTMLElement;
  const modelField = document.getElementById('model-field') as HTMLElement;
  const routeHint = document.getElementById('route-hint') as HTMLElement;
  const inputBase = document.getElementById('input-custom-base') as HTMLInputElement;
  const aiMsg = document.getElementById('ai-status-msg') as HTMLElement;
  const btnSaveAi = document.getElementById('btn-save-ai') as HTMLButtonElement;

  const btnOrLogin = document.getElementById('btn-or-login') as HTMLButtonElement;
  const btnOrLogout = document.getElementById('btn-or-logout') as HTMLButtonElement;
  const orStatus = document.getElementById('or-status') as HTMLElement;
  const orDot = document.getElementById('or-dot') as HTMLElement;

  const btnCgLogin = document.getElementById('btn-cg-login') as HTMLButtonElement;
  const btnCgLogout = document.getElementById('btn-cg-logout') as HTMLButtonElement;
  const cgState = document.getElementById('cg-state') as HTMLElement;
  const cgDot = document.getElementById('cg-dot') as HTMLElement;
  const cgDetail = document.getElementById('cg-detail') as HTMLElement;
  const cgUsage = document.getElementById('cg-usage') as HTMLAnchorElement;

  const btnGgConnect = document.getElementById('btn-gg-connect') as HTMLButtonElement;
  const btnGgDisconnect = document.getElementById('btn-gg-disconnect') as HTMLButtonElement;
  const btnGgSignIn = document.getElementById('btn-gg-signin') as HTMLButtonElement;
  const ggAccount = document.getElementById('gg-account') as HTMLElement;
  const ggSetup = document.getElementById('gg-setup') as HTMLDetailsElement;
  const ggClientId = document.getElementById('gg-client-id') as HTMLInputElement;
  const ggRedirect = document.getElementById('gg-redirect') as HTMLInputElement;
  const btnGgSaveClient = document.getElementById('btn-gg-save-client') as HTMLButtonElement;
  type GgAuth = { configured: boolean; connected: boolean; email?: string; redirectUri: string };
  let ggAuth: GgAuth | null = null;
  const refreshGoogleAuth = async () => {
    try {
      const r = await chrome.runtime.sendMessage({ action: 'GOOGLE_STATUS' });
      if (r?.ok) ggAuth = r.status as GgAuth;
    } catch {
      // background asleep: keep the last state
    }
    renderGoogle();
  };
  const btnGgPaste = document.getElementById('btn-gg-paste') as HTMLButtonElement;
  const ggSteps = document.getElementById('gg-steps') as HTMLElement;
  const ggState = document.getElementById('gg-state') as HTMLElement;
  const ggDot = document.getElementById('gg-dot') as HTMLElement;

  const btnBiEnable = document.getElementById('btn-bi-enable') as HTMLButtonElement;
  const biState = document.getElementById('bi-state') as HTMLElement;
  const biDot = document.getElementById('bi-dot') as HTMLElement;
  const biDetail = document.getElementById('bi-detail') as HTMLElement;
  const biProgress = document.getElementById('bi-progress') as HTMLElement;
  const biProgressFill = document.getElementById('bi-progress-fill') as HTMLElement;

  type KeyField = Exclude<keyof AIKeys, 'geminiAccessToken'>;
  const keyInputs: Record<KeyField, HTMLInputElement> = {
    openrouterApiKey: document.getElementById('key-openrouter') as HTMLInputElement,
    geminiApiKey: document.getElementById('key-gemini') as HTMLInputElement,
    openaiApiKey: document.getElementById('key-openai') as HTMLInputElement,
    claudeApiKey: document.getElementById('key-claude') as HTMLInputElement,
    customApiKey: document.getElementById('key-custom') as HTMLInputElement,
  };

  let keys: AIKeys = { ...DEFAULT_AI_KEYS };
  let provider: AIProvider = PROVIDERS.includes(settings.ai.provider) ? settings.ai.provider : 'auto';
  let modelHintMode: 'live' | 'static' | 'loading' = 'static';
  let conn: Connections | null = null;
  let cgStatus: ChatGptStatus = { state: 'disconnected' };
  let ggChecking = false;
  let biStatus: BuiltinStatus | null = null;
  let biProgressValue: number | null = null;

  const setDot = (dot: HTMLElement, kind: 'on' | 'busy' | 'err' | 'off') => {
    dot.className = `status-dot${kind === 'off' ? '' : ` ${kind}`}`;
  };
  const setState = (el: HTMLElement, text: string, kind: 'on' | 'err' | 'off' = 'off') => {
    el.textContent = text;
    el.className = `acct-state${kind === 'off' ? '' : ` ${kind}`}`;
  };

  const readModelMemory = (): Partial<Record<AIProvider, string>> => {
    try {
      return JSON.parse(localStorage.getItem(MODEL_MEMORY_KEY) || '{}');
    } catch {
      return {};
    }
  };
  const rememberModel = (prov: AIProvider, model: string) => {
    const mem = readModelMemory();
    mem[prov] = model;
    try {
      localStorage.setItem(MODEL_MEMORY_KEY, JSON.stringify(mem));
    } catch {
      // Ignored
    }
  };

  const loadKeys = async () => {
    const stored = await chrome.storage.local.get(AI_KEYS_STORAGE);
    keys = { ...DEFAULT_AI_KEYS, ...(stored[AI_KEYS_STORAGE] || {}) };
    (Object.keys(keyInputs) as Array<KeyField>).forEach((k) => {
      // Don't clobber what the user is typing right now
      if (document.activeElement !== keyInputs[k]) keyInputs[k].value = keys[k] || '';
    });
    renderAccounts();
  };

  const saveKeyPatch = async (patch: Partial<AIKeys>) => {
    const stored = await chrome.storage.local.get(AI_KEYS_STORAGE);
    const next: AIKeys = { ...DEFAULT_AI_KEYS, ...(stored[AI_KEYS_STORAGE] || {}), ...patch };
    await chrome.storage.local.set({ [AI_KEYS_STORAGE]: next });
  };

  const refreshConnections = async () => {
    try {
      const res = await chrome.runtime.sendMessage({ action: 'AI_CONNECTIONS' });
      conn = res?.ok ? (res.conn as Connections) : null;
    } catch {
      conn = null;
    }
    renderRouteHint();
  };

  function renderOpenRouterState() {
    const connected = Boolean(keys.openrouterApiKey);
    setState(orStatus, connected ? c('stConnected') : c('stDisconnected'), connected ? 'on' : 'off');
    setDot(orDot, connected ? 'on' : 'off');
    btnOrLogin.hidden = connected;
    btnOrLogout.hidden = !connected;
    btnOrLogin.disabled = false;
  }

  function renderChatGpt() {
    const st = cgStatus;
    const connected = st.state === 'connected';
    setDot(cgDot, connected ? 'on' : st.state === 'signing_in' ? 'busy' : st.state === 'error' ? 'err' : 'off');
    setState(
      cgState,
      connected
        ? st.email || c('stConnected')
        : st.state === 'signing_in'
          ? c('stSigningIn')
          : st.state === 'error'
            ? c('stError')
            : c('stDisconnected'),
      connected ? 'on' : st.state === 'error' ? 'err' : 'off'
    );
    const detail =
      st.state === 'signing_in' ? c('cgSigningInHint') : st.state === 'error' ? localizeError(st.error || '', lang) : connected && st.limited ? c('cgLimited') : '';
    cgDetail.textContent = detail;
    cgDetail.hidden = !detail;
    cgDetail.classList.toggle('err', st.state === 'error' || !!st.limited);
    btnCgLogin.hidden = connected;
    btnCgLogout.hidden = !connected;
    cgUsage.hidden = !connected;
  }

  function renderGoogle() {
    const viaOAuth = !!ggAuth?.connected;
    const connected = Boolean(keys.geminiApiKey) || viaOAuth;
    ggAccount.hidden = !viaOAuth;
    ggAccount.textContent = viaOAuth ? `${c('ggSignedInAs')} ${ggAuth?.email || 'Google'}` : '';
    btnGgSignIn.hidden = connected;
    if (ggAuth) {
      ggRedirect.value = ggAuth.redirectUri;
      if (!ggClientId.matches(':focus')) ggClientId.value = ggClientId.value || '';
    }
    setDot(ggDot, ggChecking ? 'busy' : connected ? 'on' : 'off');
    setState(ggState, ggChecking ? c('stChecking') : connected ? c('stConnected') : c('stDisconnected'), connected && !ggChecking ? 'on' : 'off');
    btnGgConnect.hidden = connected;
    btnGgDisconnect.hidden = !connected;
    if (connected) ggSteps.hidden = true;
  }

  function renderBuiltin() {
    const st = biStatus;
    const state = biProgressValue !== null ? 'downloading' : st?.state || 'unsupported';
    setDot(biDot, state === 'available' ? 'on' : state === 'downloading' ? 'busy' : 'off');
    setState(
      biState,
      state === 'available'
        ? c('biAvailable')
        : state === 'downloading'
          ? `${c('biDownloading')}${biProgressValue !== null ? ` ${Math.round(biProgressValue * 100)}%` : ''}`
          : state === 'downloadable'
            ? c('biDownloadable')
            : state === 'unavailable'
              ? c('biUnavailable')
              : c('biUnsupported'),
      state === 'available' ? 'on' : 'off'
    );
    biProgress.hidden = state !== 'downloading';
    biProgressFill.style.width = `${Math.round((biProgressValue || 0) * 100)}%`;
    const notes: string[] = [];
    if (state === 'unavailable') notes.push(c('biUnavailableHint'));
    if (state === 'unsupported') notes.push(c('biUnsupportedHint'));
    if (state === 'downloadable') notes.push(c('biDownloadHint'));
    if ((state === 'available' || state === 'downloadable') && st && !st.arabic) notes.push(c('biNoArabic'));
    if (state === 'available' && st?.audio) notes.push(c('biAudio'));
    biDetail.textContent = notes.join(' ');
    biDetail.hidden = notes.length === 0;
    btnBiEnable.hidden = !(state === 'downloadable' || state === 'downloading');
    btnBiEnable.disabled = state === 'downloading';
  }

  function renderRouteHint() {
    const names: Array<[keyof Connections, string]> = [
      ['chatgpt', 'ChatGPT'],
      ['openrouter', 'OpenRouter'],
      ['gemini', 'Gemini'],
      ['builtin', c('optOnDevice')],
      ['openai', 'OpenAI'],
      ['claude', 'Claude'],
      ['custom', c('optCustom')],
    ];
    const connected = conn ? names.filter(([k]) => conn![k]).map(([, n]) => n) : [];
    if (provider === 'auto') {
      routeHint.textContent = connected.length ? `${c('routeUsing')}${connected.join(lang === 'ar' ? '، ' : ', ')}` : c('routeNone');
    } else if (conn && !conn[provider as keyof Connections]) {
      routeHint.textContent = c('routeNotConnected');
    } else {
      routeHint.textContent = '';
    }
    routeHint.classList.toggle('error', provider === 'auto' && conn !== null && connected.length === 0);
  }

  function renderAccounts() {
    renderOpenRouterState();
    renderChatGpt();
    renderGoogle();
    renderBuiltin();
    renderRouteHint();
  }

  function renderModelHint() {
    modelHint.textContent =
      modelHintMode === 'loading' ? c('modelLoading') : modelHintMode === 'live' ? c('modelHintLive') : c('modelHintStatic');
  }

  const setModelOptions = (options: Array<{ value: string; label?: string }>) => {
    modelList.replaceChildren(
      ...options.map((o) => {
        const opt = document.createElement('option');
        opt.value = o.value;
        const label = o.value === 'openrouter/auto' ? c('autoRouter') : o.label;
        if (label) opt.label = label;
        return opt;
      })
    );
  };

  let openRouterCache: Array<{ value: string; label?: string }> | null = null;

  const loadOpenRouterModels = async () => {
    if (openRouterCache) {
      setModelOptions(openRouterCache);
      modelHintMode = 'live';
      renderModelHint();
      return;
    }
    modelHintMode = 'loading';
    renderModelHint();
    try {
      const res = await fetch('https://openrouter.ai/api/v1/models');
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      const models: any[] = Array.isArray(data?.data) ? data.data : [];
      const rows = models
        .filter((m) => typeof m?.id === 'string')
        .map((m) => {
          const vision = Array.isArray(m.architecture?.input_modalities) && m.architecture.input_modalities.includes('image');
          const free = m.pricing?.prompt === '0' && (m.pricing?.completion ?? '0') === '0';
          const name = typeof m.name === 'string' ? m.name : m.id;
          return { id: m.id as string, name, vision, free };
        })
        .sort((a, b) => Number(b.vision) - Number(a.vision) || Number(b.free) - Number(a.free) || a.id.localeCompare(b.id));
      openRouterCache = [
        { value: 'openrouter/auto' },
        ...rows
          .filter((r) => r.id !== 'openrouter/auto')
          .map((r) => ({ value: r.id, label: `${r.name}${r.free ? ` — ${c('free')}` : ''}${r.vision ? ' · vision' : ''}` })),
      ];
      if (provider === 'openrouter') {
        setModelOptions(openRouterCache);
        modelHintMode = 'live';
      }
    } catch {
      if (provider === 'openrouter') {
        setModelOptions(MODEL_SUGGESTIONS.openrouter.map((value) => ({ value })));
        modelHintMode = 'static';
      }
    }
    renderModelHint();
  };

  const loadChatGptModels = async () => {
    modelHintMode = 'loading';
    renderModelHint();
    try {
      const res = await chrome.runtime.sendMessage({ action: 'CHATGPT_MODELS' });
      if (!res?.ok) throw new Error(res?.error || 'failed');
      if (provider === 'chatgpt') {
        setModelOptions((res.models as Array<{ id: string; name: string }>).map((m) => ({ value: m.id, label: m.name })));
        modelHintMode = 'live';
      }
    } catch {
      if (provider === 'chatgpt') setModelOptions([]);
      modelHintMode = 'static';
    }
    renderModelHint();
  };

  const normalizeBase = (raw: string): URL | null => {
    try {
      const url = new URL(raw.trim());
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
      return url;
    } catch {
      return null;
    }
  };

  const loadCustomModels = async () => {
    setModelOptions([]);
    modelHintMode = 'static';
    renderModelHint();
    const base = normalizeBase(inputBase.value);
    if (!base) return;
    try {
      const originPattern = `${base.protocol}//${base.hostname}/*`;
      const granted = await chrome.permissions.contains({ origins: [originPattern] });
      if (!granted) return;
      modelHintMode = 'loading';
      renderModelHint();
      const headers: Record<string, string> = {};
      const key = keyInputs.customApiKey.value.trim();
      if (key) headers.Authorization = `Bearer ${key}`;
      const url = `${base.href.replace(/\/+$/, '').replace(/\/chat\/completions$/, '')}/models`;
      const res = await fetch(url, { headers });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      const ids: string[] = (Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [])
        .map((m: any) => (typeof m === 'string' ? m : m?.id))
        .filter((id: unknown): id is string => typeof id === 'string');
      if (provider === 'custom') {
        setModelOptions(ids.map((value) => ({ value })));
        modelHintMode = ids.length ? 'live' : 'static';
      }
    } catch {
      modelHintMode = 'static';
    }
    renderModelHint();
  };

  const refreshModelList = () => {
    if (provider === 'openrouter') loadOpenRouterModels();
    else if (provider === 'custom') loadCustomModels();
    else if (provider === 'chatgpt') {
      if (cgStatus.state === 'connected') loadChatGptModels();
      else setModelOptions([]);
    } else {
      setModelOptions(MODEL_SUGGESTIONS[provider].map((value) => ({ value })));
      modelHintMode = 'static';
      renderModelHint();
    }
  };

  // Auto and On-device choose their model themselves
  const hasModelChoice = (prov: AIProvider) => prov !== 'auto' && prov !== 'builtin';

  const selectProvider = (prov: AIProvider, initial = false) => {
    provider = prov;
    provChips.forEach((chip) => {
      const on = chip.dataset.provChoice === prov;
      chip.classList.toggle('selected', on);
      chip.setAttribute('aria-checked', String(on));
    });
    modelField.hidden = !hasModelChoice(prov);
    if (!initial) {
      inputModel.value = hasModelChoice(prov) ? readModelMemory()[prov] ?? DEFAULT_MODELS[prov] : '';
    }
    inputModel.placeholder = DEFAULT_MODELS[prov] || 'model-id';
    if (hasModelChoice(prov)) refreshModelList();
    renderRouteHint();
  };

  provChips.forEach((chip) => {
    chip.addEventListener('click', () => selectProvider((chip.dataset.provChoice || 'auto') as AIProvider));
  });

  inputBase.value = settings.ai.customBaseUrl || '';
  inputModel.value = hasModelChoice(provider) ? settings.ai.modelName || DEFAULT_MODELS[provider] : '';
  inputModel.addEventListener('change', () => rememberModel(provider, inputModel.value.trim()));
  inputBase.addEventListener('change', () => {
    if (provider === 'custom') loadCustomModels();
  });

  // OpenRouter (OAuth PKCE, handled by the background)
  btnOrLogin.addEventListener('click', () => {
    btnOrLogin.disabled = true;
    flash(aiMsg, c('orOpening'), 'warn', 0);
    // The popup may close when the auth window takes focus; storage.onChanged
    // below updates the UI whenever this page is open again.
    chrome.runtime
      .sendMessage({ action: 'OPENROUTER_LOGIN' })
      .then((res) => {
        btnOrLogin.disabled = false;
        if (res?.ok) {
          flash(aiMsg, c('orConnected'));
          loadKeys();
          refreshConnections();
        } else {
          flash(aiMsg, localizeError(res?.error || 'Sign-in failed', lang), 'error', 6000);
        }
      })
      .catch((err) => {
        btnOrLogin.disabled = false;
        flash(aiMsg, localizeError(err?.message || err, lang), 'error', 6000);
      });
  });

  btnOrLogout.addEventListener('click', async () => {
    await saveKeyPatch({ openrouterApiKey: '' });
    keyInputs.openrouterApiKey.value = '';
  });

  // ChatGPT (official Sign in with ChatGPT; the sign-in continues in a tab)
  const loadChatGptStatus = async () => {
    const stored = await chrome.storage.local.get('chatgptStatus');
    cgStatus = (stored.chatgptStatus as ChatGptStatus) || { state: 'disconnected' };
    renderChatGpt();
  };

  btnCgLogin.addEventListener('click', async () => {
    btnCgLogin.disabled = true;
    try {
      const res = await chrome.runtime.sendMessage({ action: 'CHATGPT_LOGIN' });
      if (!res?.ok) flash(aiMsg, localizeError(res?.error || 'Sign-in failed', lang), 'error', 6000);
    } catch (err: any) {
      flash(aiMsg, localizeError(err?.message || err, lang), 'error', 6000);
    } finally {
      btnCgLogin.disabled = false;
    }
  });

  btnCgLogout.addEventListener('click', async () => {
    btnCgLogout.disabled = true;
    try {
      const res = await chrome.runtime.sendMessage({ action: 'CHATGPT_LOGOUT' });
      flash(aiMsg, res?.revoked ? c('cgSignedOut') : c('cgSignedOutLocal'), res?.revoked ? 'ok' : 'warn', 5000);
    } finally {
      btnCgLogout.disabled = false;
    }
  });

  // Google Gemini: guided free key, no typing
  const GEMINI_KEY_RE = /AIza[0-9A-Za-z_\-]{30,}/;

  const acceptGeminiKey = async (raw: string): Promise<void> => {
    const match = (raw || '').match(GEMINI_KEY_RE);
    if (!match) {
      flash(aiMsg, c('ggNoKey'), 'error', 6000);
      return;
    }
    const key = match[0];
    keyInputs.geminiApiKey.value = key;
    ggChecking = true;
    renderGoogle();
    let valid = false;
    try {
      const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', {
        headers: { 'x-goog-api-key': key },
      });
      valid = res.ok;
    } catch {
      valid = false;
    }
    ggChecking = false;
    if (valid) {
      await saveKeyPatch({ geminiApiKey: key });
      flash(aiMsg, c('ggConnectedMsg'));
    } else {
      renderGoogle();
      flash(aiMsg, c('ggInvalid'), 'error', 6000);
    }
  };

  btnGgConnect.addEventListener('click', async () => {
    ggSteps.hidden = false;
    // Lets the aistudio content script pick up the key the user creates (15 min window)
    await chrome.storage.local.set({ geminiConnectUntil: Date.now() + 15 * 60_000 });
    chrome.tabs.create({ url: 'https://aistudio.google.com/apikey' });
  });

  btnGgPaste.addEventListener('click', async () => {
    try {
      acceptGeminiKey(await navigator.clipboard.readText());
    } catch {
      flash(aiMsg, c('ggNoKey'), 'error', 6000);
    }
  });

  keyInputs.geminiApiKey.addEventListener('paste', (e: ClipboardEvent) => {
    const text = e.clipboardData?.getData('text') || '';
    if (GEMINI_KEY_RE.test(text)) {
      e.preventDefault();
      acceptGeminiKey(text);
    }
  });
  keyInputs.geminiApiKey.addEventListener('change', () => {
    const v = keyInputs.geminiApiKey.value.trim();
    if (GEMINI_KEY_RE.test(v) && v !== keys.geminiApiKey) acceptGeminiKey(v);
  });

  btnGgSignIn.addEventListener('click', async () => {
    if (!ggAuth?.configured) {
      ggSetup.open = true;
      flash(aiMsg, c('ggNeedSetup'), 'warn', 6000);
      return;
    }
    btnGgSignIn.disabled = true;
    flash(aiMsg, c('ggSigningIn'), 'ok', 4000);
    // The sign-in window may close this popup: the result also lands in storage
    const r = await chrome.runtime.sendMessage({ action: 'GOOGLE_LOGIN' }).catch((e) => ({ ok: false, error: String(e) }));
    btnGgSignIn.disabled = false;
    if (r?.ok) {
      ggAuth = r.status as GgAuth;
      renderGoogle();
      refreshConnections();
      flash(aiMsg, c('ggConnectedMsg'));
    } else {
      flash(aiMsg, localizeError(r?.error || '', lang), 'error', 9000);
    }
  });

  btnGgSaveClient.addEventListener('click', async () => {
    const r = await chrome.runtime
      .sendMessage({ action: 'GOOGLE_SET_CLIENT_ID', clientId: ggClientId.value })
      .catch((e) => ({ ok: false, error: String(e) }));
    if (r?.ok) {
      ggAuth = r.status as GgAuth;
      renderGoogle();
      flash(aiMsg, c('ggClientSaved'));
    } else {
      flash(aiMsg, localizeError(r?.error || '', lang), 'error', 8000);
    }
  });

  chrome.storage.local.get('googleOAuthClientId').then((st) => {
    ggClientId.value = String(st.googleOAuthClientId || '');
  });
  refreshGoogleAuth();

  btnGgDisconnect.addEventListener('click', async () => {
    if (ggAuth?.connected) {
      await chrome.runtime.sendMessage({ action: 'GOOGLE_LOGOUT' }).catch(() => undefined);
      await refreshGoogleAuth();
    }
    await saveKeyPatch({ geminiApiKey: '' });
    keyInputs.geminiApiKey.value = '';
  });

  // Chrome on-device model: the download needs this click's user activation
  const loadBuiltinStatus = async () => {
    try {
      biStatus = await BuiltinAi.status();
    } catch {
      biStatus = { state: 'unsupported', audio: false, arabic: false };
    }
    renderBuiltin();
  };

  btnBiEnable.addEventListener('click', async () => {
    biProgressValue = 0;
    renderBuiltin();
    try {
      await BuiltinAi.enable((p) => {
        biProgressValue = p;
        renderBuiltin();
      });
    } catch (err: any) {
      flash(aiMsg, localizeError(err?.message || err, lang), 'error', 6000);
    }
    biProgressValue = null;
    await loadBuiltinStatus();
    refreshConnections();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes[AI_KEYS_STORAGE]) {
      loadKeys();
      refreshConnections();
    }
    if (changes.googleAuth) refreshGoogleAuth().then(() => refreshConnections());
    if (changes.chatgptStatus) {
      cgStatus = (changes.chatgptStatus.newValue as ChatGptStatus) || { state: 'disconnected' };
      renderChatGpt();
      refreshConnections();
      if (provider === 'chatgpt') refreshModelList();
    }
  });

  btnSaveAi.addEventListener('click', () => {
    const model = hasModelChoice(provider) ? inputModel.value.trim() : '';
    const baseRaw = inputBase.value.trim();

    if (provider === 'custom' && !baseRaw) {
      flash(aiMsg, c('errInvalidUrl'), 'error', 5000);
      return;
    }
    if (baseRaw) {
      const url = normalizeBase(baseRaw);
      if (!url) {
        flash(aiMsg, c('errInvalidUrl'), 'error', 5000);
        return;
      }
      // Must run synchronously inside the click (user gesture) before any await
      const originPattern = `${url.protocol}//${url.hostname}/*`;
      chrome.permissions
        .request({ origins: [originPattern] })
        .then((granted) => {
          persistAi(model, url.href.replace(/\/+$/, ''));
          if (granted) {
            if (provider === 'custom') loadCustomModels();
          } else flash(aiMsg, c('errPermDenied'), 'error', 6000);
        })
        .catch((err) => flash(aiMsg, localizeError(err?.message || err, lang), 'error', 6000));
      return;
    }

    persistAi(model, '');
  });

  async function persistAi(model: string, customBaseUrl: string) {
    // Keys: chrome.storage.local only, merged so nothing else is lost
    const patch: Partial<AIKeys> = {};
    (Object.keys(keyInputs) as Array<KeyField>).forEach((k) => {
      patch[k] = keyInputs[k].value.trim();
    });
    await saveKeyPatch(patch);

    const current = SettingsManager.get().ai;
    const nextAi: AISettings = {
      provider,
      modelName: model,
      customBaseUrl,
      webSources: current.webSources,
      videoVision: current.videoVision,
    };
    await SettingsManager.set({ ai: nextAi });
    if (model) rememberModel(provider, model);
    inputModel.value = model;
    refreshConnections();
    if (!aiMsg.classList.contains('error')) flash(aiMsg, c('savedAi'));
  }

  await Promise.all([loadKeys(), loadChatGptStatus(), loadBuiltinStatus()]);
  selectProvider(provider, true);
  refreshConnections();

  // ── Tools ───────────────────────────────────────────────────────────
  const toolsMsg = document.getElementById('tools-msg') as HTMLElement;
  const btnPostStory = document.getElementById('btn-post-story') as HTMLButtonElement;
  const btnOpenRadar = document.getElementById('btn-open-radar') as HTMLButtonElement | null;
  const btnOpenBank = document.getElementById('btn-open-bank') as HTMLButtonElement | null;
  const btnOpenStories = document.getElementById('btn-open-stories') as HTMLButtonElement | null;

  const getRadar = (): RadarSettings => ({
    ...DEFAULT_SETTINGS.radar,
    ...(SettingsManager.get().radar || {}),
  });
  const saveRadar = (mutate: (r: RadarSettings) => void) => {
    const next = getRadar();
    mutate(next);
    return SettingsManager.set({ radar: next });
  };

  document.querySelectorAll<HTMLInputElement>('input[data-radar]').forEach((el) => {
    const key = el.dataset.radar as
      | 'enabled'
      | 'autoScan'
      | 'manualButton'
      | 'autoHarvestComments'
      | 'useTrainedBank';
    el.checked = Boolean(getRadar()[key]);
    el.addEventListener('change', () => saveRadar((r) => { r[key] = el.checked; }));
  });

  const storyDelayInput = document.getElementById('radar-story-delay') as HTMLInputElement | null;
  if (storyDelayInput) {
    storyDelayInput.value = String(getRadar().storyDelaySeconds ?? 2);
    storyDelayInput.addEventListener('change', () => {
      const n = Number(storyDelayInput.value);
      const clamped = Number.isFinite(n) ? Math.max(0, Math.min(60, Math.round(n * 10) / 10)) : 2;
      storyDelayInput.value = String(clamped);
      void saveRadar((r) => { r.storyDelaySeconds = clamped; });
    });
  }

  const syncRadarChoice = (group: HTMLElement) => {
    const key = group.dataset.radarChoice as keyof RadarSettings;
    const value = String(getRadar()[key]);
    group.querySelectorAll<HTMLButtonElement>('.seg-opt').forEach((b) => {
      const on = b.dataset.value === value;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-checked', String(on));
    });
  };
  document.querySelectorAll<HTMLElement>('[data-radar-choice]').forEach((group) => {
    syncRadarChoice(group);
    group.querySelectorAll<HTMLButtonElement>('.seg-opt').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const key = group.dataset.radarChoice as 'dwellSeconds' | 'commentMode' | 'commentStyle';
        const raw = btn.dataset.value || '';
        await saveRadar((r) => {
          if (key === 'dwellSeconds') {
            r.dwellSeconds = Math.max(2, Math.min(15, Number(raw) || 4));
          } else if (key === 'commentMode') {
            r.commentMode = raw as RadarCommentMode;
          } else if (key === 'commentStyle') {
            r.commentStyle = raw as RadarCommentStyle;
          }
        });
        syncRadarChoice(group);
      });
    });
  });

  const getActiveTab = async (): Promise<chrome.tabs.Tab | undefined> => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab;
  };

  const openRadarTab = async (panelTab: 'live' | 'tools' | 'bank' | 'stories' | 'history') => {
    const tab = await getActiveTab();
    if (!tab?.id || (tab.url && !INSTAGRAM_URL_RE.test(tab.url))) {
      flash(toolsMsg, c('storyNotIg'), 'warn', 3500);
      return;
    }
    try {
      const res = await chrome.tabs.sendMessage(tab.id, { action: 'OPEN_RADAR_PANEL', tab: panelTab });
      if (res?.ok) {
        flash(toolsMsg, c('radarOpened'));
        if (window.top === window) setTimeout(() => window.close(), 500);
      } else {
        flash(toolsMsg, res?.error ? localizeError(res.error, lang) : c('storyNoAnswer'), 'error', 5000);
      }
    } catch {
      flash(toolsMsg, c('storyNoAnswer'), 'error', 5000);
    }
  };

  btnOpenRadar?.addEventListener('click', () => void openRadarTab('tools'));
  btnOpenBank?.addEventListener('click', () => void openRadarTab('bank'));
  btnOpenStories?.addEventListener('click', () => void openRadarTab('stories'));

  btnPostStory.addEventListener('click', async () => {
    if (!SettingsManager.get().storyUploader) {
      flash(toolsMsg, c('storyDisabled'), 'warn', 3500);
      return;
    }
    const tab = await getActiveTab();
    if (!tab?.id || (tab.url && !INSTAGRAM_URL_RE.test(tab.url))) {
      flash(toolsMsg, c('storyNotIg'), 'warn', 3500);
      return;
    }
    try {
      const res = await chrome.tabs.sendMessage(tab.id, { action: 'OPEN_STORY_COMPOSER' });
      if (res?.ok) {
        flash(toolsMsg, c('storyOpened'));
        if (window.top === window) setTimeout(() => window.close(), 600);
      } else {
        flash(toolsMsg, res?.error ? localizeError(res.error, lang) : c('storyNoAnswer'), 'error', 5000);
      }
    } catch {
      flash(toolsMsg, c('storyNoAnswer'), 'error', 5000);
    }
  });

  // ── Status / diagnostics ────────────────────────────────────────────
  const diagCard = document.getElementById('diag-card') as HTMLElement;
  const diagEmpty = document.getElementById('diag-empty') as HTMLElement;
  let diagTimer: ReturnType<typeof setInterval> | null = null;

  const setStat = (id: string, text: string, tone?: 'ok' | 'bad') => {
    const el = document.getElementById(`diag-${id}`);
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('ok', tone === 'ok');
    el.classList.toggle('bad', tone === 'bad');
  };

  const pollDiagnostics = async () => {
    if (document.hidden || activeTab !== 'tab-status') return;
    let snap: (DiagnosticsSnapshot & { platform?: PlatformId }) | undefined;
    try {
      const tab = await getActiveTab();
      if (tab?.id) snap = await chrome.tabs.sendMessage(tab.id, { action: 'GET_DIAGNOSTICS' });
    } catch {
      snap = undefined;
    }

    diagEmpty.hidden = Boolean(snap);
    diagCard.hidden = !snap;
    if (!snap) return;

    const platform = snap.platform || 'instagram';
    const nf = new Intl.NumberFormat(lang === 'ar' ? 'ar' : 'en');
    setStat('platform', PLATFORM_NAMES[platform] || platform);
    if (platform === 'instagram') {
      setStat('interceptorAlive', snap.interceptorAlive ? c('active') : c('inactive'), snap.interceptorAlive ? 'ok' : 'bad');
    } else {
      setStat('interceptorAlive', c('notApplicable'));
    }
    ([
      'mediaCaptured',
      'storySeenBlocked',
      'dmSeenBlocked',
      'adsHidden',
      'suggestedHidden',
      'autoAdvanced',
      'videosTracked',
      'musicFiltered',
      'imagesShielded',
      'policyHidden',
      'radarScanned',
      'commentsPosted',
      'commentsHarvested',
      'storiesViewed',
    ] as const).forEach(
      (k) => setStat(k, nf.format(Number(snap?.[k] || 0)))
    );
    setStat('lastError', snap.lastError || c('none'));
  };

  function startDiagnostics() {
    if (diagTimer) return;
    pollDiagnostics();
    diagTimer = setInterval(pollDiagnostics, 1000);
  }

  function stopDiagnostics() {
    if (diagTimer) clearInterval(diagTimer);
    diagTimer = null;
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && activeTab === 'tab-status') pollDiagnostics();
  });

  // ── Export / import ─────────────────────────────────────────────────
  const backupMsg = document.getElementById('backup-msg') as HTMLElement;
  const fileImport = document.getElementById('file-import') as HTMLInputElement;

  document.getElementById('btn-export')?.addEventListener('click', () => {
    const snapshot = JSON.parse(JSON.stringify(SettingsManager.get())) as Record<string, any>;
    // Belt and braces: never export anything that looks like a secret
    if (snapshot.ai && typeof snapshot.ai === 'object') {
      for (const k of Object.keys(snapshot.ai)) if (/apikey/i.test(k)) delete snapshot.ai[k];
    }
    const blob = new Blob([JSON.stringify({ app: 'SocialMod', version: 1, settings: snapshot }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `instamod-settings-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    flash(backupMsg, c('exportOk'));
  });

  document.getElementById('btn-import')?.addEventListener('click', () => fileImport.click());

  fileImport.addEventListener('change', async () => {
    const file = fileImport.files?.[0];
    fileImport.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const source = parsed && typeof parsed === 'object' && parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : parsed;
      const partial = sanitizeImportedSettings(source);
      if (!partial || Object.keys(partial).length === 0) throw new Error('empty');
      await SettingsManager.set(partial);
      flash(backupMsg, c('importOk'));
      setTimeout(() => location.reload(), 700);
    } catch {
      flash(backupMsg, c('importBad'), 'error', 4000);
    }
  });

  applyLocale();
});

const THEMES: ThemePreset[] = ['default', 'amoled', 'cyberpunk', 'tokyo_night', 'sunset', 'sakura', 'custom'];

/** Keeps only known keys whose value type matches the defaults. */
function sanitizeImportedSettings(raw: unknown): Partial<UserSettings> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  for (const [key, def] of Object.entries(DEFAULT_SETTINGS)) {
    if (!(key in src)) continue;
    const val = src[key];

    if (key === 'language') {
      if (val === 'ar' || val === 'en') out.language = val;
    } else if (key === 'theme') {
      if (typeof val === 'string' && THEMES.includes(val as ThemePreset)) out.theme = val;
    } else if (key === 'platforms') {
      if (val && typeof val === 'object') {
        const p: Record<string, boolean> = { ...DEFAULT_SETTINGS.platforms };
        for (const k of Object.keys(p)) {
          const v = (val as Record<string, unknown>)[k];
          if (typeof v === 'boolean') p[k] = v;
        }
        out.platforms = p;
      }
    } else if (key === 'ai') {
      if (val && typeof val === 'object') {
        const a = val as Record<string, unknown>;
        const ai: AISettings = { ...DEFAULT_SETTINGS.ai };
        if (typeof a.provider === 'string' && PROVIDERS.includes(a.provider as AIProvider)) ai.provider = a.provider as AIProvider;
        if (typeof a.modelName === 'string') ai.modelName = a.modelName.slice(0, 200);
        if (typeof a.customBaseUrl === 'string') ai.customBaseUrl = a.customBaseUrl.slice(0, 500);
        if (typeof a.webSources === 'boolean') ai.webSources = a.webSources;
        if (typeof a.videoVision === 'boolean') ai.videoVision = a.videoVision;
        out.ai = ai;
      }
    } else if (key === 'radar') {
      if (val && typeof val === 'object') {
        const r = val as Record<string, unknown>;
        const radar: RadarSettings = { ...DEFAULT_SETTINGS.radar };
        if (typeof r.enabled === 'boolean') radar.enabled = r.enabled;
        if (typeof r.autoScan === 'boolean') radar.autoScan = r.autoScan;
        if (typeof r.dwellSeconds === 'number' && Number.isFinite(r.dwellSeconds)) {
          radar.dwellSeconds = Math.max(2, Math.min(15, Math.round(r.dwellSeconds)));
        }
        if (typeof r.manualButton === 'boolean') radar.manualButton = r.manualButton;
        if (r.commentMode === 'off' || r.commentMode === 'suggest' || r.commentMode === 'auto') {
          radar.commentMode = r.commentMode;
        }
        if (r.commentStyle === 'auto' || r.commentStyle === 'info' || r.commentStyle === 'funny' || r.commentStyle === 'question') {
          radar.commentStyle = r.commentStyle;
        }
        if (typeof r.maxPerHour === 'number' && Number.isFinite(r.maxPerHour)) {
          radar.maxPerHour = Math.max(1, Math.min(20, Math.round(r.maxPerHour)));
        }
        if (typeof r.maxPerDay === 'number' && Number.isFinite(r.maxPerDay)) {
          radar.maxPerDay = Math.max(1, Math.min(60, Math.round(r.maxPerDay)));
        }
        if (typeof r.cooldownSeconds === 'number' && Number.isFinite(r.cooldownSeconds)) {
          radar.cooldownSeconds = Math.max(20, Math.min(600, Math.round(r.cooldownSeconds)));
        }
        if (typeof r.autoHarvestComments === 'boolean') radar.autoHarvestComments = r.autoHarvestComments;
        if (typeof r.useTrainedBank === 'boolean') radar.useTrainedBank = r.useTrainedBank;
        if (typeof r.storyMaxUsersPerPost === 'number' && Number.isFinite(r.storyMaxUsersPerPost)) {
          radar.storyMaxUsersPerPost = Math.max(5, Math.min(60, Math.round(r.storyMaxUsersPerPost)));
        }
        if (typeof r.storyMaxPerHour === 'number' && Number.isFinite(r.storyMaxPerHour)) {
          radar.storyMaxPerHour = Math.max(10, Math.min(200, Math.round(r.storyMaxPerHour)));
        }
        if (typeof r.storyMaxPerDay === 'number' && Number.isFinite(r.storyMaxPerDay)) {
          radar.storyMaxPerDay = Math.max(0, Math.min(10000, Math.round(r.storyMaxPerDay)));
        }
        if (typeof r.storyDelaySeconds === 'number' && Number.isFinite(r.storyDelaySeconds)) {
          radar.storyDelaySeconds = Math.max(0, Math.min(60, Math.round(r.storyDelaySeconds * 10) / 10));
        }
        out.radar = radar;
      }
    } else if (typeof val === typeof def) {
      if (typeof val === 'number' && !Number.isFinite(val)) continue;
      out[key] = typeof val === 'string' ? (val as string).slice(0, 20000) : val;
    }
  }
  return out as Partial<UserSettings>;
}
