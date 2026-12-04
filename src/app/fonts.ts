import localFont from "next/font/local";
import { IBM_Plex_Sans_Arabic, Noto_Kufi_Arabic, Tajawal } from "next/font/google";

/**
 * خطّ ثمانية سانس — الخطّ الأساسيّ للواجهة كلّها.
 *
 * الأوزانُ المستعملة وحدها: كانت الخفيفةُ (٣٠٠) تُحمَّل في كلّ صفحة ولا
 * يستعملها صنفٌ واحد — ٧٢ ك.ب بلا أثر.
 * وكذا السوداء (٩٠٠، ٧٧ ك.ب): خمسةُ عناوين طلبت ٨٠٠ فسقطت عليها، وكلُّ
 * ما سواها غامقٌ (٧٠٠) — فصارت الخمسةُ غامقةً مثله ولم يعد يُحمَّل ملفٌّ لأجلها.
 */
export const thmanyahSans = localFont({
  src: [
    { path: "../fonts/thmanyahsans-Regular.woff2", weight: "400", style: "normal" },
    { path: "../fonts/thmanyahsans-Medium.woff2", weight: "500", style: "normal" },
    { path: "../fonts/thmanyahsans-Bold.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-thmanyah",
  display: "swap",
});

/**
 * ثمانية سيرف ديسبلاي — عنوانُ كلّ صفحة (سبتمبر ٢٠٢٦).
 *
 * العنوانُ بخطٍّ تحريريّ كما تفعل المنتجاتُ الماليّة التي تُقرأ كبيانٍ مرتَّب
 * (Mercury)، والمتنُ والأرقامُ بخطّ الواجهة. وزنٌ واحد (٨٢ ك.ب) **يُحمَّل
 * مسبقاً** لأنّه في كلّ صفحة: بلا ذلك يُرسم العنوانُ بخطّ الواجهة ثمّ يتبدّل
 * فيقفز ما تحته. وكان يُحمَّل وزنان (١٦٠ ك.ب) لعنوانين في صفحتين.
 */
export const thmanyahDisplay = localFont({
  src: [{ path: "../fonts/thmanyahserifdisplay-Bold.woff2", weight: "700", style: "normal" }],
  variable: "--font-thmanyah-display",
  display: "swap",
});

/*
 * ── خطوطُ المظهر البديلة (ديسمبر ٢٠٢٦) ──
 *
 * يختارها صاحبُ الجهاز من «المظهر» في الإعدادات. `next/font` يحمّلها وقتَ البناء
 * ويخدمها من نطاقنا — فلا طلبَ إلى جوجل من متصفّح أحد. و`preload: false`: المتصفّحُ
 * لا يطلب ملفَّ خطٍّ لا يرسم به شيئاً، فمن بقي على ثمانية لا يدفع بايتاً لأجلها.
 * والأوزانُ ثلاثةٌ كثمانية (٤٠٠ · ٥٠٠ · ٧٠٠) فلا يُصطنَع وزنٌ.
 */
export const plexArabic = IBM_Plex_Sans_Arabic({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "700"],
  variable: "--font-plex",
  display: "swap",
  preload: false,
});

export const tajawal = Tajawal({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "700"],
  variable: "--font-tajawal",
  display: "swap",
  preload: false,
});

export const kufiArabic = Noto_Kufi_Arabic({
  subsets: ["arabic", "latin"],
  weight: ["400", "500", "700"],
  variable: "--font-kufi",
  display: "swap",
  preload: false,
});
