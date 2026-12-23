/**
 * قرارُ صاحب المقهى في ملاحظةٍ يحسبها النظام — «أسكِتها» أو «ذكّرني لاحقاً».
 *
 * الملاحظاتُ الجديدة (تسويةٌ لم تصل · خصمٌ ارتفع · وثيقةٌ تنتهي · رصيدٌ ينزل
 * تحت حدّه) تحذيراتٌ لا أحكام: يُسكتها صاحبُها بسببٍ يكتبه أو يؤجّلها، ولا
 * يُمنع بها فعل. والقرارُ يُحفظ في `alert_resolutions` بمفتاحٍ **يُشتقّ من
 * الحدث** (اليوم · الجهة · الشهر): فإن تغيّر الحدث تغيّر المفتاح وعاد السؤال.
 *
 * والتأجيلُ ينتهي من نفسه: `SNOOZED:YYYY-MM-DD` يُقرأ صامتاً حتى يومه وحده.
 */

/** بوادئُ المفاتيح التي يقبلها مسارُ القرار — وما عداها يُردّ. */
export const SIGNAL_PREFIXES = [
  "pos-missing",
  "pos-fee-rise",
  "recurring-suggest",
  "recurring-twice",
  "recurring-rose",
  "recurring-missing",
  "obligation",
  "cash-floor",
  "qty-outlier",
  "item-misread",
  "foodics-card",
  "foodics-purchase",
  "foodics-till",
  "stock-gap",
  "repeat-delivery",
  "price-rise",
  "statement-gap",
  "statement-missing",
  "statement-paid",
  "statement-credit",
  "vat-risk",
  "payroll-tx",
  "foodics-unsold",
  "foodics-cost",
  "no-file",
  "proforma",
  "foodics-supplier",
  "bank-payee",
  "drive-name",
  "recipe-batch",
  "item-absent",
  "past-empty",
] as const;

export type SignalPrefix = (typeof SIGNAL_PREFIXES)[number];

export const SIGNAL_LABEL: Record<SignalPrefix, string> = {
  "pos-missing": "تسوية الشبكة لم تصل",
  "pos-fee-rise": "ارتفاع رسوم الشبكة",
  "recurring-suggest": "اقتراح مصروف متكرّر",
  "recurring-twice": "خصم تكرر مرتين في الشهر",
  "recurring-rose": "خصم ارتفع عن المعتاد",
  "recurring-missing": "خصم معتاد لم يحدث هذا الشهر",
  obligation: "وثيقة قارب انتهاؤها",
  "cash-floor": "الرصيد تحت حده",
  "qty-outlier": "كمية غير معتادة",
  "item-misread": "اسم صنف قُرئ بصيغة أخرى",
  "foodics-card": "فرق بين بطاقات فودكس ودفعة البنك",
  "foodics-purchase": "فرق بين مشتريات فودكس وفواتيرنا",
  "foodics-till": "فرق بين النقد المعدود في الصندوق والمتوقع",
  "stock-gap": "فرق متكرر في صنف مخزون",
  "repeat-delivery": "توريد يبدو مسجّلاً مرتين",
  "price-rise": "ارتفاع سعر صنف عند مورّده",
  "statement-gap": "فرق بين كشف المورّد وسجلاتنا",
  "statement-missing": "فاتورة في كشف المورّد ليست عندنا",
  "statement-paid": "سداد لم يقيّده المورّد في كشفه",
  "statement-credit": "إشعار دائن أو سداد في كشف المورّد لم نسجّله",
  "foodics-unsold": "صنف يُشترى ولا يصرفه فودكس عند البيع",
  "foodics-cost": "تكلفة صنف في فودكس تخالف آخر فاتورة",
  "no-file": "فاتورة سُجّلت بلا ورقة",
  proforma: "فاتورة مبدئية بلا فاتورتها الضريبية",
  "vat-risk": "ضريبة فاتورة لا تُخصم",
  "payroll-tx": "حوالة راتب ليست لموظف",
  "foodics-supplier": "اسم عام في فودكس لا يقابله مورّد واحد",
  "bank-payee": "مستفيد في الكشف ليس موظفاً",
  "drive-name": "رقم في اسم الملف يخالف رقم الفاتورة",
  "recipe-batch": "وصفات تغيّرت في فودكس",
  "item-absent": "صنف غاب عن البيع",
  "past-empty": "صنف يُباع ورفه فارغ في الحساب",
};

/*
  «علمتُ، لا تُظهرها» لما يحسبه «يحتاج قرارك» (أحمد، ٢٣ أكتوبر ٢٠٢٦): حليبُ نادك ٩٫١٠ ← ٢٧٫٣٠،
  وكشفُ هنقري مان بثمانين ريالاً. والمفتاحُ يحمل الأرقام: إن ارتفع السعرُ ثانيةً أو تغيّر
  الفرقُ عاد السؤال — فالإسكاتُ لما رآه صاحبه لا لما لم يره.
*/
export function priceRiseKey(supplierId: string, normalizedDescription: string, nowPriceMinor: number): string {
  return `price-rise:${supplierId}:${shortHash(normalizedDescription)}:${nowPriceMinor}`;
}

/** ما زاد على السعر الذي قيل فيه «علمت» بأقلّ من هذا ليس ارتفاعاً ثانياً — حدُّ الارتفاع نفسُه (٥٪). */
const PRICE_AGAIN_PERCENT = 5;

/**
 * أيُغطّي قرارٌ سابق هذا السعر؟ — نعم إن كان للصنف نفسِه عند المورّد نفسِه، ولم يزد السعرُ على ما قُرّر
 * فيه ٥٪. كان المفتاحُ بالهللة: ‏٣٧٣٫٩١ أُسكتت ثمّ عادت ٣٧٤٫٠٠، ومن حُسم عند ٢٢٠ يعود حين **ينزل** إلى ٢١٥.
 */
export function priceDecisionCovers(decidedKey: string, currentKey: string): boolean {
  const cut = (key: string) => { const i = key.lastIndexOf(":"); return { item: key.slice(0, i), minor: Number(key.slice(i + 1)) }; };
  const decided = cut(decidedKey);
  const current = cut(currentKey);
  if (!decided.item.startsWith("price-rise:") || decided.item !== current.item) return false;
  return Number.isSafeInteger(decided.minor) && current.minor * 100 < decided.minor * (100 + PRICE_AGAIN_PERCENT);
}

/** فاتورةٌ سجّلناها من كشف المورّد ولم تصل ورقتُها — بالفاتورة. */
export function noFileKey(invoiceId: string): string {
  return `no-file:${invoiceId}`;
}

/** مبدئيّةٌ لم تصل ضريبيّتُها — بمستندها. */
export function proformaKey(documentId: string): string {
  return `proforma:${documentId}`;
}

/** فاتورةٌ في كشفه ليست عندنا — بمرجعها ويومها ومبلغها: إن تغيّر شيءٌ منها عاد السؤال. */
export function statementMissingKey(slug: string, ref: string | null, day: string, amountMinor: number): string {
  return `statement-missing:${encodeURIComponent(slug).slice(0, 80)}:${encodeURIComponent(ref ?? "-").slice(0, 60)}:${day}:${amountMinor}`;
}

/** سدادٌ لم يقيّده المورّد — بالدفعة وكشفِه: كشفٌ أحدث يعيد السؤال إن بقيت غائبة عنه. */
/** بندُ فاتورةٍ سعرُ وحدته ضعفا المعتاد أو نصفُه — كمّيّةٌ أو وحدةٌ قُرئت خطأً على الأرجح. */
export function qtyOutlierKey(lineId: string): string {
  return `qty-outlier:${lineId.slice(0, 80)}`;
}

/** صنفُ مخزونٍ يُشترى ولا يصرفه فودكس عند البيع — منتجُه أو إضافتُه بلا مكوّنات. بالصنف. */
export function foodicsUnsoldKey(productId: string): string {
  return `foodics-unsold:${productId.slice(0, 80)}`;
}

/** تكلفةُ صنفٍ في فودكس تخالف آخر فاتورة — بالصنف والسعرين: سعرٌ جديد يعيد السؤال. */
export function foodicsCostKey(productId: string, foodicsMinor: number, invoiceMinor: number): string {
  return `foodics-cost:${productId.slice(0, 80)}:${foodicsMinor}:${invoiceMinor}`;
}

/** سطرُ دائنٍ في كشف المورّد لا نعرفه — بكشفه ويومه ومبلغه. */
export function statementCreditKey(statementId: string, day: string, amountMinor: number): string {
  return `statement-credit:${statementId.slice(0, 60)}:${day}:${amountMinor}`;
}

export function statementPaidKey(paymentId: string, statementId: string): string {
  return `statement-paid:${paymentId.slice(0, 60)}:${statementId.slice(0, 60)}`;
}

export function statementGapKey(slug: string, day: string, theirsMinor: number, oursMinor: number): string {
  return `statement-gap:${encodeURIComponent(slug).slice(0, 80)}:${day}:${theirsMinor}:${oursMinor}`;
}

/**
 * «علمتُ أنّ ضريبة هذه الفاتورة لا تُخصم» — بالفاتورة وضريبتها. لا يغيّر حكمها ولا الإقرار:
 * يُخرجها من «يحتاج قرارك» وحده، وتعود إن تغيّرت ضريبتُها. ويُبنى في SQL بالصيغة نفسها
 * (`vatRiskKeySql` في `attention-facts.ts`) — واختبارٌ يقابلهما.
 */
export function vatRiskKey(invoiceId: string, vatMinor: number): string {
  return `vat-risk:${invoiceId}:${vatMinor}`;
}

/** بصمةٌ قصيرة ثابتة لنصٍّ قد يحوي مسافاتٍ وحروفاً عربيّة — FNV-1a، لا للأمان بل للمفتاح. */
function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (const ch of text) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

/** اسمٌ عامّ في فودكس («مورد حبوب قهوة») يجمع مورّدين — لا يقابله واحد. */
export function foodicsSupplierKey(foodicsSupplierId: string): string {
  return `foodics-supplier:${foodicsSupplierId.slice(0, 80)}`;
}

/** مستفيدٌ حُوِّل له «راتب» وليس موظّفاً — ببصمة رقمه لا برقمه، فالمفتاحُ يُكتب في سجلّ التدقيق. */
export function bankPayeeKey(beneficiaryId: string): string {
  return `bank-payee:${shortHash(beneficiaryId)}`;
}

/** رقمٌ في اسم الملفّ يخالف المسجَّل وقيل «المسجَّل صحيح» — بالرقمين: إن تغيّر أحدُهما عاد السؤال. */
export function driveNameKey(driveFileId: string, inName: string, recorded: string): string {
  return `drive-name:${driveFileId.slice(0, 80)}:${shortHash(`${inName}|${recorded}`)}`;
}

/** وصفاتٌ تغيّرت في فودكس معاً وقيل «تغيّرت فعلاً ذلك اليوم» — بيومها. */
export function recipeBatchKey(day: string): string {
  return `recipe-batch:${day}`;
}

/** صنفٌ يُباع ورفُّه فارغٌ في الحساب — بيوم عدّه: عدٌّ جديد يعيد السؤال إن بقي. */
export function pastEmptyKey(productId: string, countDay: string): string {
  return `past-empty:${productId.slice(0, 80)}:${countDay}`;
}

/** صنفٌ غاب عن البيع — باسمه ليُقرأ في «الاختيارات»، وبيوم آخر بيعٍ له: إن عاد ثمّ غاب ثانيةً فالسؤالُ جديد. */
export function itemAbsentKey(item: string, lastDay: string): string {
  return `item-absent:${encodeURIComponent(item).slice(0, 120)}:${lastDay}`;
}


const KEY_RE = /^[a-z-]{3,24}:[^\s]{1,160}$/;

export function signalPrefix(key: string): SignalPrefix | null {
  if (!KEY_RE.test(key)) return null;
  const head = key.slice(0, key.indexOf(":"));
  return SIGNAL_PREFIXES.find((p) => p === head) ?? null;
}

export const DISMISSED = "DISMISSED";

export function snoozedUntil(day: string): string {
  return `SNOOZED:${day}`;
}

/** يومُ انتهاء التأجيل من نصّ القرار — `null` لما ليس تأجيلاً. */
export function snoozeDay(decision: string): string | null {
  const m = /^SNOOZED:(\d{4}-\d{2}-\d{2})$/.exec(decision);
  return m ? m[1] : null;
}

/**
 * أصامتةٌ الملاحظةُ اليوم؟ — المُسكَتةُ دائماً، والمؤجَّلةُ حتى يومها (داخلاً).
 * وقرارٌ لا يُفهم نصُّه لا يُسكت شيئاً: الصمتُ عن غير علمٍ يُخفي تحذيراً.
 */
export function isSilenced(decision: string | null | undefined, today: string): boolean {
  if (!decision) return false;
  if (decision === DISMISSED) return true;
  const until = snoozeDay(decision);
  return until !== null && today <= until;
}

/** المفاتيحُ الصامتةُ اليوم من صفوف القرارات. */
export function silencedKeys(
  rows: readonly { key: string; decision: string }[],
  today: string,
): Set<string> {
  return new Set(rows.filter((r) => isSilenced(r.decision, today)).map((r) => r.key));
}

