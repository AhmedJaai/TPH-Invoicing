/**
 * أيشبه هذا الرقمُ أرقامَ فواتير المورّد كما يكتبها هو في كشفه؟
 *
 * ZED يسلّم ورقةَ طلبٍ («Order # S16742») ثمّ يصدر فاتورتَه الضريبيّة بعد أيّام
 * («INV/2026/03175»). فكانت صورةُ الورقة تُرفع، والنموذجُ يسمّيها «مبسّطة» ويترك
 * الرقمَ فارغاً، فيكتب الرافعُ رقمَ الطلب ليجتاز المانع — فتُقيَّد التوريدةُ مرّتين
 * حين تصل الفاتورة (S16742 و٩٢ ريالاً، نوفمبر ٢٠٢٦). والقرار ١١٣ كان يعوّل على أن
 * يختار النموذجُ «سند تسليم»، ولم يختره.
 *
 * والشاهدُ الذي لا يُخطئ كشفُ المورّد نفسُه: يرقّم فيه فواتيرَه كلَّها بصيغةٍ واحدة.
 * فرقمٌ ببادئةٍ أخرى ليس من فواتيره — أغلبُ الظنّ سندُ تسليم. دالّةٌ خالصة.
 */

/** كم مرجعَ فاتورةٍ في كشوفه قبل أن تُعدّ صيغتُه معروفة. */
const KNOWN_AFTER = 3;

/*
  الكلمةُ المفصولة بمسافةٍ قبل الرقم عنوانٌ لا جزءٌ منه: «Invoice 1001» و«Inv No. 1001» و«فاتورة رقم ١٠٠١»
  رقمُها «1001». كانت تُلصق به فتصير الصيغةُ «INVOICE» ويُمنع كلُّ رقمٍ حقيقيّ للمورّد (١٠٠٥ ليست منها).
  أمّا «INV/2026/03398» و«SI-0204» فالحروفُ موصولةٌ بالرقم — جزءٌ منه.
  والكلمةُ العربيّة الملصقة بلا مسافة («رقم1001» · «فاتورةINV-7») عنوانٌ كذلك: لا يرقّم مورّدٌ فواتيرَه بها،
  وكانت تصير صيغةً فتُمنع «1004».
*/
const ARABIC_LEAD = /^(?:(?=\p{L})\p{Script=Arabic})+(?=\p{N}|\P{Script=Arabic})/u;
const core = (n: string) => {
  const tokens = n.normalize("NFKC").trim().split(/\s+/);
  while (tokens.length > 1 && !/\p{N}/u.test(tokens[0])) tokens.shift();
  tokens[0] = tokens[0].replace(ARABIC_LEAD, "");
  return tokens.join(" ");
};
const key = (n: string) => core(n).replace(/[^\p{L}\p{N}]/gu, "").toUpperCase();
/** بادئةُ الحروف («INV» · «SI») — فارغةٌ إن بدأ الرقمُ برقم. */
const prefix = (n: string) => key(n).match(/^\p{L}+/u)?.[0] ?? "";

export interface StatementNumbering {
  /** البادئةُ التي يرقّم بها فواتيره، مثل «INV» */
  prefix: string;
  /** آخرُ مرجعٍ بها كما طُبع — يُعرض مثالاً */
  example: string;
}

/**
 * صيغةُ فواتير المورّد من مراجع أسطر كشوفه **المدينة** (فواتيره لا سداداتُنا)، الأقدمُ أوّلاً.
 * تُعرف إن حملت تسعةُ أعشارها فأكثر بادئةً واحدةً من حرفين فأكثر.
 */
export function statementNumbering(refs: readonly (string | null | undefined)[]): StatementNumbering | null {
  const clean = refs.map((r) => (r ?? "").trim()).filter((r) => key(r).length > 0);
  if (clean.length < KNOWN_AFTER) return null;
  const counts = new Map<string, number>();
  for (const r of clean) counts.set(prefix(r), (counts.get(prefix(r)) ?? 0) + 1);
  const [top, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (top.length < 2 || n * 10 < clean.length * 9) return null;
  const example = [...clean].reverse().find((r) => prefix(r) === top) ?? top;
  return { prefix: top, example };
}

/**
 * سببُ الشكّ في أنّ الرقمَ رقمُ فاتورةٍ لهذا المورّد — أو `null`.
 * والرقمُ الذي ورد في كشفه نفسِه ليس موضعَ شكّ مهما كانت صيغتُه.
 */
export function notSupplierInvoiceNumber(
  invoiceNumber: string | null | undefined,
  statementRefs: readonly (string | null | undefined)[],
): string | null {
  const n = (invoiceNumber ?? "").trim();
  if (!key(n)) return null;
  if (statementRefs.some((r) => r && key(r) === key(n))) return null;
  const known = statementNumbering(statementRefs);
  if (!known || prefix(n) === known.prefix) return null;
  return `كشف المورّد يرقّم فواتيره بـ«${known.prefix}» (آخرها ${known.example})، و«${n}» ليس منها — أغلب الظنّ أنّها ورقة طلب أو سند تسليم لا فاتورة. غيّر نوعها إلى «سند تسليم» من أعلى البطاقة فتُحفظ ولا تُسجَّل مرّتين، أو أقرّ بأنّها فاتورة إن كانت كذلك`;
}
