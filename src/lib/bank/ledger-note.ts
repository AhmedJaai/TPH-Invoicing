/**
 * سطرٌ يُقرأ تحت اسم الجهة: **غرضُ الحوالة** كما كتبه البنك، أو رقمُ السداد.
 *
 * كان تحت الاسم نصُّ الكشف كما هو، فيُقرأ «BEN ID:… ١١١٠٠… مرجع…» والغرضُ مقصوصٌ في آخره. والنصُّ
 * كاملاً في ملفّ الحركة؛ وما لا يُعرف شكلُه `null` فيُعرض كما كتبه البنك — لا يُخمَّن.
 */
/**
 * الغرضُ يصل بلغتين: من التطبيق عربيّاً، ومن قالبٍ محفوظ برمزه وإنجليزيّته («BB:Buying Goods»). فيُقرأ
 * الغرضُ الواحد بكلمةٍ واحدة؛ وما لا نعرفه يبقى كما كتبه البنك.
 */
const PURPOSE: Record<string, string> = {
  "buying goods": "شراء بضاعة",
  "monthly salary": "رواتب شهرية",
  "operating expenses": "مصاريف تشغيلية",
  "transfer to family and friends": "تحويل إلى الأهل والأصدقاء",
  "تحويل الى الاهل والاصدقاء": "تحويل إلى الأهل والأصدقاء",
};
const purposeOf = (raw: string) => PURPOSE[raw.trim().toLowerCase()] ?? raw.trim();

export function ledgerNote(description: string | null): string | null {
  const text = (description ?? "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  const sadad = /رقم السداد\s*(\d+)/.exec(text);
  if (sadad) return `سداد برقم ${sadad[1]}`;
  /* حوالةٌ داخل البنك: «الاسم BEN ID:رقم [رمز:]الغرض رقمُ الحساب …» */
  const local = /BEN ID:\s*\d+\s+(?:[A-Z]{2}:)?\s*(\D.*?)\s+\d{8,}/.exec(text);
  if (local) return purposeOf(local[1]);
  /* وإلى بنكٍ آخر: «… Business contracts-Trade الغرض SAUDI ARABIA …» */
  const remote = /contracts-Trade\s+(\D.*?)\s+SAUDI ARABIA/i.exec(text);
  return remote ? purposeOf(remote[1]) : null;
}
