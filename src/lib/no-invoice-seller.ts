/**
 * صنفٌ يُباع ولا شراءَ له، ومورّدٌ دُفع له ولا فاتورةَ منه — الأرجحُ أنّ أحدهما جوابُ الآخر.
 *
 * ٧٥٦ حبّةَ براوني بيعت بلا شراءٍ مسجَّل، وفي الدفتر نفسِه ٣٬١٢٠ ريالاً لمورّدٍ في اسمه «براونيز» لا يعطي
 * فواتير. كانت الشاشةُ تقول عن الصنف «لا بند فاتورة مربوط به» وتسكت عن الحوالات. فيُقرأ الاسمان معاً،
 * ويُقال كم تكون كلفةُ الحبّة لو كان ما دُفع ثمنَها — بجانب الكلفة المحسوبة في الربح.
 *
 * قرينةٌ تُعرض ولا يُكتب بها شيء: لا فاتورةَ تُنشأ من تشابه اسمين.
 */
import { foldArabicLetters } from "./arabic-letters";
import { normalizeArabic } from "./search";

export interface PaidWithoutInvoice {
  supplierId: string;
  name: string;
  slug: string;
  paidMinor: number;
  transfers: number;
  firstDay: string;
  lastDay: string;
}

/** أقلُّ من هذا من الحروف يجمع كلماتٍ لا صلةَ بينها. */
const STEM = 4;
/** كلماتٌ تصف التجارةَ لا الصنف. */
const COMMON = new Set(["قهوه", "محمصه", "مخبز", "مخابز", "حلويات", "مؤسسه", "شركه", "كافيه", "coffee", "bakery", "company", "trading"]);

const words = (s: string): string[] =>
  normalizeArabic(foldArabicLetters(s)).toLowerCase().split(/[^\p{L}]+/u).map((w) => w.replace(/^ال(?=.{4})/u, "")).filter((w) => w.length >= STEM && !COMMON.has(w));

/** كلمتان من أصلٍ واحد: يتّفق أوّلُهما كلُّه إلّا حرفاً أو حرفين من أقصرهما («براوني» و«براونيز»). */
function sameStem(a: string, b: string): boolean {
  const short = Math.min(a.length, b.length);
  let i = 0;
  while (i < short && a[i] === b[i]) i++;
  return i >= Math.max(STEM, short - 1);
}

export function likelySeller(itemName: string, paid: readonly PaidWithoutInvoice[]): PaidWithoutInvoice | null {
  const item = words(itemName);
  const hits = paid.filter((p) => p.paidMinor > 0 && words(p.name).some((w) => item.some((x) => sameStem(w, x))));
  /* اثنان يشبهانه: لا يُختار بينهما */
  return hits.length === 1 ? hits[0] : null;
}

/** ما دُفع ÷ ما صُرف — كلفةُ الحبّة (أو الكيلو أو اللتر) لو كان الدفعُ كلُّه ثمنَ هذا الصنف. */
export function impliedUnitMinor(paidMinor: number, usedMilli: number, perMilli: number): number | null {
  return usedMilli <= 0 ? null : Math.round((paidMinor * perMilli) / usedMilli);
}
