import type { Language } from '../types';

/**
 * One place that turns error text into the current UI language.
 *
 * Errors are thrown deep in the stack (Instagram web API, AI providers, uploads) where
 * the UI language is not known, and most of them are English. Instead of threading a
 * language into every `throw`, every UI surface that shows an error passes it through
 * `localizeError(message, lang)` right before rendering it.
 *
 * - English UI: the text is returned unchanged.
 * - Arabic UI: each line is matched against the rules below; dynamic parts (status
 *   codes, usernames, provider bodies) are kept. Text that already contains Arabic and
 *   unknown server text are returned as-is (Instagram already answers in the account's
 *   language).
 */

type Rule = [RegExp, string | ((m: RegExpMatchArray) => string)];

const AR_RULES: Rule[] = [
  // ── Instagram session / web API ───────────────────────────────────────
  [/^Not signed in to Instagram\.?$/i, 'لم تسجّل الدخول إلى إنستقرام.'],
  [/^Please sign in to Instagram first\.?$/i, 'سجّل الدخول إلى إنستقرام أولاً.'],
  [/^Could not read the Instagram session token \([^)]+\)\. Reload Instagram and try again\.?$/i, 'تعذّرت قراءة رمز جلسة إنستقرام. حدّث صفحة إنستقرام وحاول مرة ثانية.'],
  [/^Network error during upload\.?$/i, 'انقطع الاتصال أثناء الرفع.'],
  [/^Instagram did not finish processing the video in time\. Try again in a minute\.?$/i, 'إنستقرام لم يكمل معالجة الفيديو في الوقت المحدد. حاول بعد دقيقة.'],
  [/^Invalid username\.?$/i, 'اسم المستخدم غير صالح.'],
  [/^User @(.+) not found\.?$/i, (m) => `المستخدم @${m[1]} غير موجود.`],
  [/^Profile not found\.?$/i, 'الحساب غير موجود.'],
  [/^Open an Instagram profile first\.?$/i, 'افتح صفحة حساب في إنستقرام أولاً.'],
  [/^Could not load the profile\.?$/i, 'تعذّر جلب بيانات الحساب.'],
  [/^Nothing to copy\.?$/i, 'لا يوجد نص لنسخه.'],
  [/^Paused by Instagram rate limit\.?$/i, 'توقّف مؤقتاً بسبب حد إنستقرام.'],
  [/^Focus any video or post on the page first\.?$/i, 'شغّل أو توقّف على أي فيديو أو منشور في الصفحة أولاً.'],
  [/^The original video link has not been captured yet\. Scroll away and back, or reload, then try again\.?$/i, 'لم يصل رابط الفيديو الأصلي بعد. مرّر للفيديو التالي ثم ارجع، أو أعد تحميل الصفحة، ثم حاول مرة أخرى.'],
  [/^Direct stream not cached yet\.?$/i, 'لم يتم العثور على رابط وسائط مباشر بعد.'],
  [/^Post not found\.?$/i, 'المنشور غير موجود.'],
  [/^Invalid shortcode\.?$/i, 'رابط المنشور غير صالح.'],
  [/^Conversation not found\.?$/i, 'المحادثة غير موجودة.'],
  [/^Could not load this track\.?$/i, 'تعذّر تحميل هذا المقطع الصوتي.'],
  [/^Missing post identifier\.?$/i, 'معرّف المنشور مفقود.'],
  [/^Could not resolve numeric post ID for commenting\.?$/i, 'تعذّر تحديد رقم المنشور لإضافة التعليق.'],
  [/^Comment text cannot be empty\.?$/i, 'لا يمكن أن يكون التعليق فارغاً.'],
  [/^Empty comment\.?$/i, 'التعليق فارغ.'],
  [/^Comment exceeds 2,200 characters\.?$/i, 'التعليق أطول من 2,200 حرف.'],
  [/^Invalid story or owner ID\.?$/i, 'معرّف الستوري أو صاحبها غير صالح.'],
  [/^Instagram temporarily restricted commenting\.?$/i, 'إنستقرام قيّد التعليق مؤقتاً.'],
  [/^Instagram temporarily rate-limited comments loading\.?$/i, 'إنستقرام أوقف تحميل التعليقات مؤقتاً بسبب كثرة الطلبات.'],
  [/^Instagram rate-limited story (?:checks|views)\.?$/i, 'إنستقرام أوقف فحص الستوريات مؤقتاً بسبب كثرة الطلبات.'],
  [/^Instagram temporarily restricted story views\.?$/i, 'إنستقرام قيّد مشاهدة الستوريات مؤقتاً.'],
  [/^stories request failed$/i, 'فشل طلب الستوريات'],
  [/^no usable stories query id$/i, 'لم يُعثر على معرّف استعلام الستوريات الحالي'],
  [/^Please wait a few minutes before you try again\.?$/i, 'انتظر بضع دقائق ثم حاول مرة أخرى.'],
  [/^(?:feedback_required|challenge_required|checkpoint_required)$/i, 'إنستقرام يطلب التحقق من الحساب. افتح إنستقرام وأكمل التحقق ثم حاول مرة أخرى.'],
  [/^Sorry, (?:something went wrong|we're sorry, but something went wrong)\.?.*$/i, 'حدث خطأ في إنستقرام. حاول مرة أخرى.'],
  [/^We're sorry, but something went wrong\. Please try again\.?$/i, 'حدث خطأ في إنستقرام. حاول مرة أخرى.'],
  [/^(.+): GraphQL error$/i, (m) => `${m[1]}: خطأ في GraphQL`],
  [/^HTTP (\d{3})(?:: (.*))?$/i, (m) => `خطأ من الخادم (HTTP ${m[1]})${m[2] ? `: ${m[2]}` : ''}`],

  // ── Story / video upload ──────────────────────────────────────────────
  [/^This image format cannot be read by the browser\.?$/i, 'المتصفح لا يستطيع قراءة صيغة هذه الصورة.'],
  [/^Could not encode the image\.?$/i, 'تعذّر تجهيز الصورة.'],
  [/^Canvas is not available\.?$/i, 'لوحة الرسم غير متاحة في هذا المتصفح.'],
  [/^Timed out reading the video\.?$/i, 'انتهت المهلة أثناء قراءة الفيديو.'],
  [/^This video cannot be decoded by the browser \(use H\.264 MP4\)\.?$/i, 'المتصفح لا يستطيع فك هذا الفيديو (استخدم H.264 MP4).'],
  [/^Could not read the video dimensions\.?$/i, 'تعذّرت قراءة أبعاد الفيديو.'],
  [/^Could not read the video\.?$/i, 'تعذّرت قراءة الفيديو.'],
  [/^Video is longer than (\d+) seconds\.?$/i, (m) => `الفيديو أطول من ${m[1]} ثانية.`],
  [/^This browser cannot record H\.264 MP4 video\.?$/i, 'هذا المتصفح لا يستطيع تسجيل فيديو H.264 MP4.'],
  [/^(?:encode failed|cover failed)$/i, 'تعذّر تجهيز الصورة.'],
  [/^bad video$/i, 'تعذّرت قراءة الفيديو.'],
  [/^timeout$/i, 'انتهت المهلة.'],
  [/^download failed$/i, 'فشل التنزيل.'],
  [/^Download failed$/i, 'فشل التنزيل.'],

  // ── Extension plumbing ────────────────────────────────────────────────
  [/^Background worker did not respond\.?(?: Reload the extension\.?)?$/i, 'لم يستجب محرك الخلفية. أعد تحميل الإضافة.'],
  [/^ML worker did not respond$/i, 'لم يستجب محرك الذكاء المحلي.'],
  [/^ML request failed$/i, 'فشل طلب الذكاء المحلي.'],
  [/^ML (\w+) timed out$/i, (m) => `انتهت مهلة عملية الذكاء المحلي (${m[1]}).`],
  [/^Invalid JSON$/i, 'ملف JSON غير صالح.'],
  [/^The extension is not loaded on this page\. Reload it \(F5\) and try again\.?$/i, 'الإضافة غير محمّلة في هذه الصفحة. حدّث الصفحة (F5) ثم حاول مجدداً.'],
  [/^Open Instagram or a supported site first\.?$/i, 'افتح إنستقرام أو أحد المواقع المدعومة أولاً.'],
  [/^Tab (?:disconnected|switched)\.?$/i, 'تغيّر التبويب النشط.'],
  [/^Failed to load comments\.?$/i, 'تعذّر جلب التعليقات.'],

  // ── AI providers ──────────────────────────────────────────────────────
  [/^AI request failed$/i, 'فشل طلب الذكاء الاصطناعي.'],
  [/^AI radar request failed$/i, 'فشل طلب تحليل الرادار.'],
  [/^Failed to regenerate comments$/i, 'تعذّر توليد تعليقات جديدة.'],
  [/^Transcription failed$/i, 'فشل استخراج الكلام.'],
  [/^Custom endpoint URL is not set\.?$/i, 'لم يتم تعيين رابط الخادم المخصص.'],
  [/^Unsupported AI provider: (.+)$/i, (m) => `مزوّد ذكاء غير مدعوم: ${m[1]}`],
  [/^No model selected for the custom endpoint\.?$/i, 'لم يتم اختيار نموذج للخادم المخصص.'],
  [/^The custom endpoint lists no models\.?$/i, 'الخادم المخصص لا يعرض أي نموذج.'],
  [/^No audio could be extracted from this video\.?$/i, 'تعذّر استخراج الصوت من هذا الفيديو.'],
  [/^OpenRouter model list \((\d+)\)$/i, (m) => `تعذّر جلب قائمة نماذج OpenRouter (${m[1]})`],
  [/^OpenRouter has no model that accepts (.+)\.$/i, (m) => `لا يوجد في OpenRouter نموذج يقبل ${m[1]}.`],
  [/^Gemini is not connected\. Open the extension → AI → Google Gemini → Sign in with Google\.?$/i, 'Gemini غير مربوط. افتح الإضافة ← الذكاء ← Google Gemini ← تسجيل الدخول بحساب Google.'],
  [/^Gemini API Error \((\d+)\): ([\s\S]*)$/i, (m) => `خطأ من Gemini (${m[1]}): ${m[2]}`],
  [/^Gemini API refused the sign-in \(403\)\. Enable "Generative Language API" in the same Google Cloud project as the OAuth client\.\s*([\s\S]*)$/i, (m) => `رفض Gemini تسجيل الدخول (403). فعّل "Generative Language API" في نفس مشروع Google Cloud الخاص بعميل OAuth. ${m[1]}`.trim()],
  [/^Gemini API answered (\d+): ([\s\S]*)$/i, (m) => `ردّ Gemini بالرمز ${m[1]}: ${m[2]}`],
  [/^No response returned from (Gemini|Claude)\.?$/i, (m) => `لم يصل أي رد من ${m[1]}.`],
  [/^No response returned\.?$/i, 'لم يصل أي رد.'],
  [/^Not signed in to OpenRouter\. Open the extension popup → AI → Sign in\.?$/i, 'لم تسجّل الدخول إلى OpenRouter. افتح نافذة الإضافة ← الذكاء ← تسجيل الدخول.'],
  [/^OpenAI API Key is missing\. Please set it in extension options\.?$/i, 'مفتاح OpenAI API غير موجود. أضفه من إعدادات الإضافة.'],
  [/^Claude API Key is missing\. Please set it in extension options\.?$/i, 'مفتاح Claude API غير موجود. أضفه من إعدادات الإضافة.'],
  [/^(OpenRouter|OpenAI|Endpoint|Claude API) Error \((\d+)\): ([\s\S]*)$/i, (m) => `خطأ من ${m[1] === 'Endpoint' ? 'الخادم المخصص' : m[1]} (${m[2]}): ${m[3]}`],
  [/^Claude declined this request(?:: ([\s\S]*)|\.)$/i, (m) => `رفض Claude هذا الطلب${m[1] ? `: ${m[1]}` : '.'}`],
  [/^\((\d{3})\) ([\s\S]*)$/, (m) => `خطأ (${m[1]}): ${m[2]}`],
  [/^This browser does not offer on-device AI \(Chrome 148\+ on desktop is needed\)\.?$/i, 'هذا المتصفح لا يوفّر الذكاء على الجهاز (يلزم Chrome 148 أو أحدث على الكمبيوتر).'],
  [/^On-device AI is not available in this browser\.?$/i, 'الذكاء على الجهاز غير متاح في هذا المتصفح.'],
  [/^On-device AI is not downloaded yet\. Open the extension popup → AI → On-device → Enable\.?$/i, 'الذكاء على الجهاز لم يُنزَّل بعد. افتح نافذة الإضافة ← الذكاء ← على الجهاز ← تفعيل.'],
  [/^On-device AI cannot listen to audio on this computer \(it needs a GPU\)\.?$/i, 'الذكاء على الجهاز لا يستطيع سماع الصوت على هذا الكمبيوتر (يحتاج كرت شاشة).'],
  [/^On-device AI is not supported on this computer\.?$/i, 'الذكاء على الجهاز غير مدعوم على هذا الكمبيوتر.'],

  // ── ChatGPT ───────────────────────────────────────────────────────────
  [/^ChatGPT is not connected\. Sign in from the extension popup\.?$/i, 'ChatGPT غير مربوط. سجّل الدخول من نافذة الإضافة.'],
  [/^Sign-in state mismatch\. Please try again\.?$/i, 'عدم تطابق حالة تسجيل الدخول. حاول مرة أخرى.'],
  [/^OpenAI did not issue a client id\. Please try again\.?$/i, 'OpenAI لم يُصدر معرّف العميل. حاول مرة أخرى.'],
  [/^Plan usage was not authorized for this account\.?$/i, 'لم يُصرَّح باستخدام الاشتراك لهذا الحساب.'],
  [/^Sign-in took too long\. Please try again\.?$/i, 'استغرق تسجيل الدخول وقتاً طويلاً. حاول مرة أخرى.'],
  [/^Your ChatGPT session ended\. Please sign in again\.?$/i, 'انتهت جلسة ChatGPT. سجّل الدخول مرة أخرى.'],
  [/^ChatGPT finished without any text\. Try again, or pick another model in Settings\.?$/i, 'أنهى ChatGPT بدون أي نص. حاول مرة أخرى أو اختر نموذجاً آخر من الإعدادات.'],
  [/^ChatGPT model list failed \((\d+)\)$/i, (m) => `تعذّر جلب قائمة نماذج ChatGPT (${m[1]})`],
  [/^No ChatGPT models are available to this account\.?$/i, 'لا توجد نماذج ChatGPT متاحة لهذا الحساب.'],
  [/^ChatGPT: the response ended before completing\.?$/i, 'ChatGPT: انقطع الرد قبل أن يكتمل.'],
  [/^ChatGPT: Your ChatGPT plan usage limit for this app was reached\. Manage usage: (\S+)$/i, (m) => `ChatGPT: وصلت إلى حد استخدام اشتراكك لهذا التطبيق. إدارة الاستخدام: ${m[1]}`],
  [/^ChatGPT: ChatGPT plan usage is temporarily unavailable\. Try again shortly\.?$/i, 'ChatGPT: استخدام الاشتراك غير متاح مؤقتاً. حاول بعد قليل.'],
  [/^ChatGPT: This ChatGPT account is not eligible to use its plan in other apps\.?$/i, 'ChatGPT: هذا الحساب غير مؤهل لاستخدام اشتراكه في تطبيقات أخرى.'],
  [/^ChatGPT: ChatGPT plan usage does not support part of this request \((.*)\)\.?$/i, (m) => `ChatGPT: الاشتراك لا يدعم جزءاً من هذا الطلب (${m[1]}).`],
  [/^ChatGPT: ChatGPT request failed$/i, 'ChatGPT: فشل الطلب.'],
  [/^ID token (?:nonce|audience) mismatch$/i, 'فشل التحقق من رمز تسجيل الدخول. حاول مرة أخرى.'],

  // ── Google / OpenRouter sign-in ───────────────────────────────────────
  [/^Sign-in failed$/i, 'فشل تسجيل الدخول'],
  [/^Sign-in was cancelled\.?$/i, 'تم إلغاء تسجيل الدخول.'],
  [/^GOOGLE_NOT_CONFIGURED$/, 'لم يتم إعداد معرّف عميل Google بعد.'],
  [/^GOOGLE_NOT_SIGNED_IN$/, 'لم تسجّل الدخول بحساب Google.'],
  [/^Google: (.+)$/i, (m) => `Google: ${m[1]}`],
  [/^Google sign-in state mismatch\.?$/i, 'عدم تطابق حالة تسجيل الدخول بحساب Google.'],
  [/^Google did not return a token\.?$/i, 'Google لم يُرجع رمز الدخول.'],
  [/^Google answered (\d+)$/i, (m) => `ردّ Google بالرمز ${m[1]}`],
  [/^That does not look like a Google OAuth client ID \(…apps\.googleusercontent\.com\)\.?$/i, 'هذا لا يبدو معرّف عميل Google OAuth (…apps.googleusercontent.com).'],
  [/^Google session expired\. Open the extension → AI → Google Gemini → Sign in again\.?$/i, 'انتهت جلسة Google. افتح الإضافة ← الذكاء ← Google Gemini ← سجّل الدخول من جديد.'],
  [/^OpenRouter did not return an authorization code\.?$/i, 'OpenRouter لم يُرجع رمز التفويض.'],
  [/^OpenRouter key exchange failed \((\d+)\): ([\s\S]*)$/i, (m) => `فشل استبدال مفتاح OpenRouter (${m[1]}): ${m[2]}`],
  [/^OpenRouter returned no key\.?$/i, 'OpenRouter لم يُرجع أي مفتاح.'],
];

const ARABIC = /[؀-ۿ]/;

function localizeLine(line: string): string {
  const text = line.trim();
  if (!text || ARABIC.test(text)) return line;
  for (const [re, out] of AR_RULES) {
    const m = text.match(re);
    if (m) return typeof out === 'string' ? out : out(m);
  }
  return line;
}

/** Returns `message` in the given UI language (see module doc). Safe for any input. */
export function localizeError(message: unknown, lang: Language): string {
  const text = message instanceof Error ? message.message : String(message ?? '');
  if (lang !== 'ar' || !text) return text;
  return text.split('\n').map(localizeLine).join('\n');
}
