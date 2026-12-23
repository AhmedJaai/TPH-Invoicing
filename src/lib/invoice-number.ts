/**
 * رقم الفاتورة موحَّداً للمقارنة — لا للعرض ولا للحفظ.
 *
 * كان كشفُ «الفاتورة مسجّلة مسبقاً» يقارن النصّ حرفاً بحرف. والمزامنة
 * تأخذ الرقم من اسم الملفّ («04»)، والنموذج يقرؤه من الورقة بلا أصفار
 * («4»). فصورةٌ ثانية للفاتورة نفسها مرّت فاتورةً ثانية، وخُصم رصيد
 * المورّد عليها: دَينٌ وهميّ بقيمتها.
 *
 * فيُوحَّد: الأرقام العربية لاتينيّة، والحروف كبيرة، والفواصل (فراغ · -
 * _ / . #) حدٌّ واحد، والحرف والرقم المتلاصقان مقطعان، والأصفار البادئة
 * في المقطع الرقميّ تسقط. فـ«04»=«4»، و«INV/2026/00124»=«INV-2026-124»،
 * و«SI0051»=«SI-51».
 */
import { latinDigits } from "./digits";
import { daysBetween } from "./riyadh-time";
/**
 * رقمٌ قُرئ مقلوباً من ورقةٍ عربيّة — «0059-SI» وهو «SI-0059» (لوريفا، سبتمبر ٢٠٢٦):
 * اتّجاهُ السطر من اليمين قدّم الأرقامَ على الحروف، فلم يطابق الرقمُ سطرَه في كشف
 * المورّد وقيل «ناقصة» و«ليست في كشفه» عن فاتورةٍ واحدة. ولا مورّدَ عندنا يُقدّم
 * الأرقامَ على حروف رقمه — فمقطعان: أرقامٌ ثمّ حروف، يُقلبان.
 */
export function unreverseInvoiceNumber(raw: string): string {
  const m = raw.trim().match(/^(\d+)([-/_ ])([A-Za-z]+)$/);
  return m ? `${m[3]}${m[2]}${m[1]}` : raw;
}

/*
 * ── ثلاثُ صيغٍ لثلاثة أسئلة، وأساسُها واحد ──
 *
 * كانت ثلاثَ دوالّ في ثلاثة ملفّات لا تتّفق حتّى على الأرقام العربيّة: «٠٤»
 * مفتاحُه غيرُ «04» عند التوأم ومطابقة الكشف. فصار أساسُها واحداً هنا
 * (`latinDigits` + `unreverseInvoiceNumber`)، ويبقى الفرقُ المقصود وحده:
 *
 *   `normalizeInvoiceNumber` — **للتنبيه** («مسجّلة مسبقاً»): تُسقط الأصفار
 *     البادئة، فـ«04»=«4». إنسانٌ يرى التنبيه ويقرّر.
 *   `invoiceNumberKey` (`invoice-twin.ts`) — **للحكم الآليّ** (رفضُ نسخة، تبنّي
 *     ملفّ، استبدالُ قيد): الأصفارُ تبقى، فـ«05297» غيرُ «5297» — دمجُ فاتورتين
 *     آلياً أسوأ من تنبيهٍ فائت.
 *   `normalizeRef` (`statement-match.ts`) — **للاحتواء** في مرجع كشفٍ طويل.
 */
export function normalizeInvoiceNumber(raw: string | null | undefined): string {
  if (!raw) return "";
  return latinDigits(unreverseInvoiceNumber(raw)
    .trim())
    .toUpperCase()
    .replace(/([A-Z؀-ۿ])(\d)/g, "$1 $2")
    .replace(/(\d)([A-Z؀-ۿ])/g, "$1 $2")
    .split(/[\s\-_/.#\\]+/)
    .filter(Boolean)
    .map((part) => (/^\d+$/.test(part) ? part.replace(/^0+(?=\d)/, "") : part))
    .join("-");
}

/** رقمان لفاتورةٍ واحدة؟ — والفارغ لا يساوي شيئاً. */
export function sameInvoiceNumber(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = normalizeInvoiceNumber(a);
  return x !== "" && x === normalizeInvoiceNumber(b);
}

/** ما يُعرف به أنّ رقمين متساويين لفاتورتين: اليومُ (YYYY-MM-DD) والإجماليّ. */
export interface NumberedPaper {
  date: string | null | undefined;
  totalMinor: number | null | undefined;
}

/** فاتورةٌ في الدفتر برقمها — لسؤال «أمسجّلةٌ من قبل؟». */
export interface RecordedNumber extends NumberedPaper {
  number: string;
}

/** أدنى ما بين فاتورتين برقمٍ واحد ليُقال «بدأ ترقيمَه من جديد»: دونه يومٌ قُرئ خطأً حول رأس السنة. */
const RENUMBER_MIN_DAYS = 60;

/**
 * الرقمُ نفسُه والفاتورةُ غيرُها: المورّدُ بدأ العدَّ من جديد مع سنةٍ جديدة.
 *
 * رقمُ «85» من فبراير ٢٠٢٦ ورقمُ «85» من فبراير ٢٠٢٧ ورقتان، وكان الثاني يُردّ «مسجّلة مسبقاً»
 * بلا مخرج، ويُعرض أن يحلّ محلَّ الأوّل فيمحوه. ولا يُقال إلّا بثلاثٍ معاً: سنتان، وشهران بينهما
 * على الأقلّ، ومبلغان. ما تساوى مبلغُه أو جُهل يومُه يبقى تكراراً يراه إنسان. ورقمٌ يحمل سنتَه
 * («INV/2026/00294») لا يعود في غيرها: هي نفسُها عُدّلت وأُعيد إصدارُها.
 */
export function renumbered(number: string | null | undefined, a: NumberedPaper, b: NumberedPaper): boolean {
  if (/(^|\D)20\d{2}(\D|$)/.test(latinDigits(number ?? ""))) return false;
  if (!a.date || !b.date || a.totalMinor == null || b.totalMinor == null) return false;
  return a.date.slice(0, 4) !== b.date.slice(0, 4)
    && Math.abs(daysBetween(a.date, b.date)) >= RENUMBER_MIN_DAYS
    && a.totalMinor !== b.totalMinor;
}
