/**
 * «هذه تدفعها بنفسك عادةً» — ما يدفعه صاحبُ المقهى عند الباب (الحليب، الماء، البقالة) يُختار له سدادُه
 * في بطاقة الفاتورة، ويراه ويغيّره قبل الاعتماد.
 *
 * كانت البطاقةُ تبدأ كلَّ مرّةٍ من «لم تُسدَّد»: ثماني عشرة فاتورةً متتاليةً من مورّد الحليب، كلُّها دفعها من
 * تحويلات المقهى إليه، ويُسأل في التاسعة عشرة كأنّها الأولى. ومن نسي بقيت عليه ديناً ثمّ عاد يصلحها بيده
 * (٣٢ مرّةً في خمسةٍ وأربعين يوماً، قيس ٢٤ ديسمبر ٢٠٢٦).
 *
 * والعادةُ لا تُستنتج من قليل: خمسُ فواتير متتاليةٍ آخرُها هذه، من البابِ نفسه بلا استثناء. وما زاد مبلغُه
 * على ضِعف أكبرها ليس منها — فاتورةُ معدّاتٍ من مورّد البقالة تُسأل كغيرها.
 */
export type OwnerPaidChoice = "TRANSFERS" | "PERSONAL";

export interface PaidHow {
  /** من أيِّ بابٍ دفعها صاحبُ المقهى كلَّها — `null`: لم تُسدَّد، أو سُدّدت بحوالة المقهى ولو بعضُها. */
  source: OwnerPaidChoice | null;
  totalMinor: number | null;
}

export interface OwnerPaidHabit { choice: OwnerPaidChoice; run: number }

export const HABIT_RUN = 5;
/** الفاتورةُ وحدها تُسأل «من أين سُدّدت» — لا كشفَ ولا إيصالَ ولا عرضَ سعر. */
const ASKED_KINDS = new Set(["TAX_INVOICE", "SIMPLIFIED_INVOICE"]);
export const asksWhoPaid = (documentKind: string): boolean => ASKED_KINDS.has(documentKind);
const LARGEST_TIMES = 2;

/** @param latestFirst فواتيرُ المورّد نفسِه، الأحدثُ أوّلاً. */
export function ownerPaidHabit(latestFirst: readonly PaidHow[], totalMinor: number | null): OwnerPaidHabit | null {
  const choice = latestFirst[0]?.source ?? null;
  if (choice === null) return null;
  const end = latestFirst.findIndex((i) => i.source !== choice);
  const run = end === -1 ? latestFirst : latestFirst.slice(0, end);
  if (run.length < HABIT_RUN) return null;
  const largest = Math.max(...run.map((i) => i.totalMinor ?? 0));
  if (totalMinor !== null && totalMinor > largest * LARGEST_TIMES) return null;
  return { choice, run: run.length };
}

/** ما وصل من الخادم — يُقرأ بفحصٍ لا بـ`as`. */
export function readOwnerPaidHabit(raw: unknown): OwnerPaidHabit | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { choice, run } = raw as Record<string, unknown>;
  return (choice === "TRANSFERS" || choice === "PERSONAL") && typeof run === "number" ? { choice, run } : null;
}
