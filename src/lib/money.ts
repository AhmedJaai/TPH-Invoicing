/**
 * كل المبالغ في النظام أعداد صحيحة بالهللات.
 * السبب: خطأ «فاتورة بـ٣٬٤٠٠ قُيّدت ١٬٧٠٠» لا يجوز أن يتكرر من جهة النظام،
 * والفاصلة العائمة في جافاسكربت تُنتج 0.1 + 0.2 = 0.30000000000000004.
 */
import { latinDigits } from "./digits";

export const HALALAS_PER_RIYAL = 100;

/** أقصى ما يتّسع له عمود المال (`integer`) بالهللات. */
export const MAX_AMOUNT_MINOR = 2_147_483_647;

/**
 * مِلّي‑الهللة: ألفٌ منها هللةٌ واحدة.
 *
 * ── ولماذا تلزم مقياساً وسيطاً ──
 *
 * **المبلغُ المحفوظ هللةٌ صحيحة دائماً** — هذا لم يتغيّر. لكنّ بعض
 * **المعدّلات** لا تُمثَّل بهللة: كرتونُ المصّاصات ٨٥ ريالاً لأربعة
 * آلاف، فالمصّاصةُ ‏٢٫١٢٥ هللة. فمن حفظ المعدّل هللتين أسقط ٦٪ من
 * كلفتها، ومن حفظه ثلاثاً زادها ٤١٪ — وعلى أربعة آلافٍ يصير الفرقُ
 * خمسةَ ريالاتٍ في كرتونٍ ثمنُه خمسةٌ وثمانون.
 *
 * فالمعدّلُ يُحفَظ بمِلّي‑الهللة عدداً صحيحاً، ويُضرَب في الكمّيّة،
 * **ولا يُقرَّب إلّا عند آخر خطوة** — كما تُجمَع الكمّيّةُ بالمِلّي
 * ثمّ تُعرَض. والقاعدةُ واحدة: التقريبُ مرّةً في النهاية، لا مرّةً في
 * كلّ ضرب.
 */
export const MILLI_MINOR = 1_000;

/**
 * معدَّلٌ بمِلّي‑الهللة ← مبلغاً بالهللات، بتقريبٍ واحد.
 *
 * والنصفُ بعيداً عن الصفر: `Math.round` يقرّب السالبَ نحو الأعلى (‎−١٫٥ ← ‎−١)،
 * فكان مرتجعٌ بنصف هللةٍ يُقرَّب بغير ما قُرِّب به شراؤه، وما دون النصف يعود
 * «سالبَ صفر». كشفه `money.property.test.ts`.
 */
export function milliMinorToMinor(milliMinor: number): number {
  const rounded = Math.round(Math.abs(milliMinor) / MILLI_MINOR);
  return milliMinor < 0 && rounded !== 0 ? -rounded : rounded;
}

/**
 * ما يُتسامح فيه بين (الصافي + الضريبة) والإجمالي المطبوع.
 *
 * وُجد في فواتير حقيقية أنّ المورّد يُسقط كسور الريال من الإجمالي:
 * «ملتقى الأواني» ٥٢٥٫٠٠ + ٧٨٫٧٥ = ٦٠٣٫٧٥ والمطبوع ٦٠٣٫٠٠، و«مختبرات
 * القهوة» ٥٧٤٫٠٠ + ٨٦٫١٠ = ٦٦٠٫١٠ والمطبوع ٦٦٠٫٠٠.
 *
 * والمطبوع هو الملزِم. فيُتسامح بريالٍ واحد — وهو أقصى ما يُنتجه
 * التقريب إلى الريال — وما جاوزه خطأُ قراءةٍ لا تقريب.
 */
export const TOTAL_ROUNDING_TOLERANCE_MINOR = HALALAS_PER_RIYAL;

/**
 * ما دون هللةٍ واحدة تقريبٌ لا دَين ولا فائض — فاتورة ١٥٠٠٫٠١ سُدّدت بـ١٥٠٠٫٠٠.
 *
 * كانت القاعدةُ مكتوبةً في أربعة مواضع (`SETTLED_TOLERANCE_MINOR` ·
 * `SETTLE_TOLERANCE_MINOR` · `remaining <= 1` · `tolerance = 1`): تُستورَد من هنا
 * ولا تُنسَخ، فلا يقول موضعٌ «مسدَّدة» وآخرُ «عليك هللتان».
 */
export const HALALA_TOLERANCE_MINOR = 1;

/** هل الفرق بين المجموع والإجمالي تقريبُ مورّد لا خطأ قراءة؟ */
export function isSupplierRounding(
  subtotalMinor: number,
  vatMinor: number,
  totalMinor: number,
): boolean {
  const diff = Math.abs(subtotalMinor + vatMinor - totalMinor);
  return diff > 0 && diff <= TOTAL_ROUNDING_TOLERANCE_MINOR;
}

/**
 * أيستقيم حسابُ الفاتورة؟ — وما بعد الضريبة جزءٌ منه.
 *
 * «الصافي + الضريبة − الخصم + الرسوم = المستحقّ».
 *
 * - **الخصمُ** نوعان (هيئة الزكاة): قبل الضريبة يُنقص الوعاء فيُطبع الصافي بعده
 *   ولا يُطرح ثانية؛ وبعدها (نقديّ أو تقريبيّ) يُنقص المستحقَّ وحده والضريبةُ كما طُبعت.
 * - **الرسومُ بعد الضريبة** (توصيلٌ أو شحنٌ أو خدمة لم تدخل الصافي) تزيد المستحقّ.
 *   وُجدت في الإنتاج: رونة ٩٢٥ + ١٣٨٫٧٥ ضريبة + ٢٥ توصيل = ١٬٠٨٨٫٧٥، فقُيّدت بلا
 *   صافٍ ولا ضريبة («مجهولة») وضاعت ضريبتُها من الخصم.
 *
 * والحكمُ هنا لا في قراءة النموذج: المقروءُ يُعدّ بعد الضريبة إن كان هو الذي يفسّر
 * الفرق — الأقلُّ أوّلاً: لا شيء، ثمّ الخصمُ وحده، ثمّ الرسومُ وحدها، ثمّ هما معاً.
 */
export type TotalsVerdict = "EXACT" | "ROUNDING" | "ADJUSTED" | "MISMATCH";

export interface PostVatAdjustments {
  /** خصمٌ بعد الضريبة — `null` لا خصم */
  discountMinor?: number | null;
  /** رسومٌ بعد الضريبة (توصيل · شحن · خدمة) — `null` لا رسوم */
  chargesMinor?: number | null;
}

export interface TotalsCheck {
  verdict: TotalsVerdict;
  /** ما يُحفظ على الفاتورة — ما فسّر الفرقَ وحده، وإلّا `null` */
  discountMinor: number | null;
  chargesMinor: number | null;
}

export function checkInvoiceTotals(
  subtotalMinor: number,
  vatMinor: number,
  totalMinor: number,
  read: PostVatAdjustments = {},
): TotalsCheck {
  const none: TotalsCheck = { verdict: "MISMATCH", discountMinor: null, chargesMinor: null };
  const diff = subtotalMinor + vatMinor - totalMinor;
  if (diff === 0) return { ...none, verdict: "EXACT" };
  if (Math.abs(diff) <= TOTAL_ROUNDING_TOLERANCE_MINOR) return { ...none, verdict: "ROUNDING" };
  const d = read.discountMinor != null && read.discountMinor > 0 ? read.discountMinor : null;
  const c = read.chargesMinor != null && read.chargesMinor > 0 ? read.chargesMinor : null;
  const tries: [number | null, number | null][] = [[d, null], [null, c], [d, c]];
  for (const [td, tc] of tries) {
    if (td === null && tc === null) continue;
    if (Math.abs(diff - (td ?? 0) + (tc ?? 0)) <= TOTAL_ROUNDING_TOLERANCE_MINOR) {
      return { verdict: "ADJUSTED", discountMinor: td, chargesMinor: tc };
    }
  }
  return none;
}

/** يحوّل نصاً مثل "410.00" أو "410" أو "١٬٢٣٤٫٥٠" إلى هللات. */
export function parseRiyals(input: string): number | null {
  // الأرقام العربية الهندية إلى اللاتينية
  const normalized = latinDigits(input.trim())
    /*
      رمزُ العملة يُسقَط.

      المورّدون يكتبون المبلغ ومعه عملتُه: «1,151.15 SR». وكان يُردّ
      `null` — أي «لم يُقرأ» — فلا تُنشَأ فاتورةٌ لمستندٍ قُرئ كاملاً،
      فيبقى في الأرشيف بلا رقمٍ ولا اسمٍ ولا ظهورٍ في البحث.

      والإسقاط مقصورٌ على رموزٍ معلومة: ما ليس منها يبقى فيُردّ المبلغ،
      فالحرفُ الغريب في رقمٍ ماليّ خبرٌ لا يُتجاهَل.
    */
    .replace(/\b(?:SAR|SR)\b/gi, "")
    /*
      والعربيّ بلا `\b`.

      حدُّ الكلمة في JS مبنيٌّ على `\w` وهي محارف لاتينية، فلا يقع بين
      فراغٍ وحرفٍ عربيّ — و`\bريال\b` لا تطابق «1250 ريال» أبداً.
      مصيدةٌ وقعت في `bank/parsers/detect.ts` من قبل ومكتوبةٌ في
      CLAUDE.md، فتُتجنَّب هنا بالمطابقة المباشرة.
    */
    .replace(/(?:ريالات|ريالاً|ريالا|ريال|ر\.?\s?س|﷼)/g, "")
    .replace(/\s/g, "");

  /*
    فاصلةُ الآلاف تُقبل في موضعها وحده: كلُّ مجموعةٍ بعدها ثلاثُ خانات.

    كان كلُّ «,» يُسقَط، فـ«12,50» (فاصلةٌ عشرية في لوحة جوّالٍ أوروبيّ
    الإعداد، أو في فاتورة مورّدٍ أجنبيّ) تُقرأ ١٬٢٥٠٫٠٠ ريالاً — مئة ضعف
    بلا رسالة. فما لا تصحّ مجموعاته يُردّ `null`: المجهول يُعلَن ولا يُخمَّن.
  */
  const grouped = normalized.replace(/٬/g, ",");
  if (grouped.includes(",") && !/^-?\d{1,3}(?:,\d{3})+(?:[.٫]\d+)?$/.test(grouped)) return null;
  const ungrouped = grouped
    // فاصلة الآلاف العربية واللاتينية
    .replace(/,/g, "")
    // الفاصلة العشرية العربية
    .replace(/٫/g, ".");

  /*
    ثلاث منازلٍ آخرُها صفر — «437.000».

    بعض أنظمة الفوترة تطبع ثلاث منازل. و«437.000» ريالاً هو «437.00»
    يقيناً، لا تقريباً. فتُقبَل المنزلة الثالثة **إن كانت صفراً وحدها**،
    ويُردّ ما سواها: «437.005» مبلغٌ لا يُمثَّل بالهللات، وحسمُه تخمين
    — والمجهول يُعلَن ولا يُقرَّب.
  */
  const threeDecimals = /^(-?\d+\.\d{2})0$/.exec(ungrouped);
  const cleaned = threeDecimals ? threeDecimals[1] : ungrouped;

  if (!/^-?\d+(\.\d{1,2})?$/.test(cleaned)) return null;

  const negative = cleaned.startsWith("-");
  const [whole, fraction = ""] = cleaned.replace("-", "").split(".");
  const halalas = Number(whole) * HALALAS_PER_RIYAL + Number(fraction.padEnd(2, "0"));
  /*
    والمبلغ الذي لا يتّسع له عمودُ المال لا يُقبل.

    أعمدة المال `integer` (أقصاها ٢١٬٤٧٤٬٨٣٦٫٤٧ ريالاً). وكان «99999999999999999»
    يُقرأ ثمّ يُسقط الخادم بـ500 عند الكتابة — أصفارٌ زائدة من لوحة الجوّال
    تصير عطباً بلا رسالة. فيُردّ `null` («لم يُقرأ») وتقول الشاشة لماذا.
  */
  if (!Number.isSafeInteger(halalas) || halalas > MAX_AMOUNT_MINOR) return null;
  return negative ? -halalas : halalas;
}

/** يحوّل الهللات إلى نص بمنزلتين عشريتين دائماً — "410.00" لا "410". */
export function formatRiyals(minor: number): string {
  const negative = minor < 0;
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / HALALAS_PER_RIYAL);
  const fraction = String(abs % HALALAS_PER_RIYAL).padStart(2, "0");
  return `${negative ? "-" : ""}${whole}.${fraction}`;
}

/** لأقرب ريال بلا هللات: «17,572» — لرقمٍ مقدَّر أو خانةٍ ضيّقة، لا لمبلغٍ مقيَّد. */
export function formatWholeRiyals(minor: number, { plus = false }: { plus?: boolean } = {}): string {
  const whole = Math.round(Math.abs(minor) / HALALAS_PER_RIYAL);
  const sign = whole === 0 ? "" : minor < 0 ? "\u2212" : plus ? "+" : "";
  return `${sign}${String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
}

/**
 * مبلغٌ بإشارته للعرض في نصّ: «−1,416.69» بعلامة الطرح لا بالشَّرطة، معزولاً كي لا تقفز
 * الإشارةُ في سطرٍ عربيّ. `formatRiyalsDisplay` يبقى بالشَّرطة لما يُنسخ ويُصدَّر.
 */
export function formatSignedRiyalsDisplay(minor: number, { plus = false }: { /** فرقٌ لا رصيد: «+99.22». */ plus?: boolean } = {}): string {
  const body = formatRiyalsDisplay(Math.abs(minor));
  return `\u2066${minor < 0 ? "\u2212" : plus && minor > 0 ? "+" : ""}${body}\u2069`;
}

/** للعرض في الواجهة مع فواصل الآلاف: "17,572.00" */
export function formatRiyalsDisplay(minor: number): string {
  const [whole, fraction] = formatRiyals(minor).split(".");
  const sign = whole.startsWith("-") ? "-" : "";
  const digits = whole.replace("-", "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${sign}${digits}.${fraction}`;
}
