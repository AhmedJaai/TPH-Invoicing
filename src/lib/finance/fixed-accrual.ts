/**
 * نصيبُ ما مضى من الشهر من إيجاره واشتراكاته — كما تدخله الرواتبُ يوماً بيوم (`salary-accrual.ts`).
 *
 * كان إيجارُ ديسمبر كلُّه (٨٬٥٢٨ ريالاً) يُطرح من بيع اثنين وعشرين يوماً والرواتبُ بنصيبها، فيُقرأ ربحُ
 * «حتى اليوم» أقلَّ من حقيقته بنصيب تسعة أيّامٍ لم تأتِ. فالمصروفُ الذي وُزّع على أشهره يُحسب بأيّامه، وباقيه
 * يُقال باسمه في «الربح بعد كل ما عليك» ولا يضيع. والشهرُ الذي انتهى كاملٌ كما كان: لا يتغيّر رقمُه.
 *
 * والمرافقُ خارجه: فاتورتُها تُنسب إلى شهرها بعد أن تصل. دالّةٌ خالصة؛ المالُ هللات.
 */
import { addDays, daysInMonth, monthEndDay } from "../riyadh-time";
import type { OpexCategory, OpexSource } from "./pnl";

export interface FixedAccrual {
  /** أيّامُ الشهر التي انقضت، ومجموعُ أيّامه. */
  days: number;
  monthDays: number;
  /** ما بقي من كلّ بابٍ لأيّامٍ لم تأتِ — خارجَ الربح حتى اليوم، وداخلَ مصاريف الشهر كلِّه. */
  heldByCategory: Partial<Record<OpexCategory, number>>;
  heldMinor: number;
}

/** يُحسب بأيّامه: ما أقرّه المالكُ لشهره (إيجارٌ موزَّع، اشتراك)، لا فاتورةُ مرافقَ وصلت. */
export function accruesByDay(category: OpexCategory, source: OpexSource): boolean {
  return category !== "UTILITY" && (source === "SPREAD" || source === "OFF_BOOK");
}

/**
 * نصيبُ ما مضى من مبلغ شهر. `span` مدى الدفعة بأيّامها: إيجارٌ يبدأ في العاشر لا يُحسب من أوّل الشهر.
 * اليومُ الجاري لم ينقضِ — كالرواتب.
 */
export function elapsedShare(monthMinor: number, month: string, today: string, span?: { fromDay: string; toDay: string } | null): number {
  const first = `${month}-01`;
  const last = monthEndDay(month);
  if (today > last) return monthMinor;
  const from = span && span.fromDay > first ? span.fromDay : first;
  const to = span && span.toDay < last ? span.toDay : last;
  const through = addDays(today, -1) < to ? addDays(today, -1) : to;
  if (to < from || through < from) return 0;
  const day = (iso: string) => Number(iso.slice(8, 10));
  return Math.round((monthMinor * (day(through) - day(from) + 1)) / (day(to) - day(from) + 1));
}

interface Row { category: OpexCategory; source: OpexSource; amountMinor: number }

/** صفوفُ الشهر الجاري بنصيب ما مضى، وما أُخِّر منها. `null` شهرٌ انتهى أو لا شيءَ فيه يُحسب بأيّامه. */
export function accrueFixed<R extends Row>(
  rows: readonly R[], month: string, today: string,
  spanOf: (row: R) => { fromDay: string; toDay: string } | null, relabel: (row: R, days: number, monthDays: number) => R,
): { rows: R[]; accrual: FixedAccrual } | null {
  if (today > monthEndDay(month)) return null;
  const monthDays = daysInMonth(month);
  const days = today.slice(0, 7) === month ? Math.max(0, Number(today.slice(8, 10)) - 1) : 0;
  const heldByCategory: FixedAccrual["heldByCategory"] = {};
  let heldMinor = 0;
  const out = rows.map((r) => {
    if (!accruesByDay(r.category, r.source)) return r;
    const elapsed = elapsedShare(r.amountMinor, month, today, spanOf(r));
    const held = r.amountMinor - elapsed;
    if (held === 0) return r;
    heldByCategory[r.category] = (heldByCategory[r.category] ?? 0) + held;
    heldMinor += held;
    return { ...relabel(r, days, monthDays), amountMinor: elapsed };
  });
  return heldMinor === 0 ? null : { rows: out, accrual: { days, monthDays, heldByCategory, heldMinor } };
}
