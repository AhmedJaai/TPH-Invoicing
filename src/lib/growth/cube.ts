/**
 * مكعّبُ البيع — كلُّ ما يُسأل عنه في «النموّ» يُقرأ من شبكةٍ واحدة: كم دُفع وكم طلبٍ في كلّ ساعةٍ من كلّ يوم عمل.
 *
 * كان كلُّ سؤالٍ عن المبيعات صفحةً باستعلامها ونافذتها: شهرٌ مقابل شهر، ويومٌ مقابل نظيره. والسؤالُ
 * الأهمّ — «أين نقص المال بالضبط؟ وهل زاد ما جرّبتُه؟» — لا يُجاب إلّا إن قُطّع المالُ نفسُه
 * بالوقت والأيّام ثمّ جُمعت القطعُ فعادت إلى الرقم الذي بدأنا منه. لذلك المصدرُ واحد، والقطعُ تُجمع هللةً بهللة.
 *
 * خالصٌ بلا قاعدة. والمالُ هللاتٌ صحيحة، ويومٌ بلا أيّ طلبٍ **يومُ إغلاقٍ أو قراءةٍ ناقصة** لا يومُ صفر.
 */
import { weekdayOf } from "@/lib/sales/weekday-habit";
import { addDays, daysBetween } from "@/lib/riyadh-time";

export interface Cell {
  /** يومُ العمل `YYYY-MM-DD` — الواحدةُ فجراً تتبع أمسِها (`business_date`). */
  day: string;
  /** ساعةُ فتح الطلب بتوقيت الرياض ٠–٢٣. */
  hour: number;
  orders: number;
  /** ما دفعه الزبائن شاملاً الضريبة، بعد المرتجع وبلا مشروبات الموظّفين. */
  paidMinor: number;
}

export interface Tally { orders: number; paidMinor: number }

/** أربعةُ أسابيع: في كلّ نافذةٍ أربعةٌ من كلّ يوم، فلا يغلب شهرٌ فيه خمسُ جُمَعٍ شهراً فيه أربع. */
export const WINDOW_DAYS = 28;

/** أوقاتُ اليوم كما يعيشها المقهى، بترتيب يوم العمل. */
export const DAYPARTS = [
  { id: "MORNING", label: "الصباح", from: 5, to: 12, span: "حتى 12 ظهراً" },
  { id: "AFTERNOON", label: "الظهر والعصر", from: 12, to: 17, span: "12 ظهراً إلى 5 مساءً" },
  { id: "EVENING", label: "المغرب والعشاء", from: 17, to: 21, span: "5 إلى 9 مساءً" },
  { id: "NIGHT", label: "الليل", from: 21, to: 24, span: "9 إلى 12 ليلاً" },
  { id: "LATE", label: "بعد منتصف الليل", from: 0, to: 5, span: "من 12 ليلاً" },
] as const;

export type DaypartId = (typeof DAYPARTS)[number]["id"];

export function daypartOf(hour: number): DaypartId {
  const p = DAYPARTS.find((d) => hour >= d.from && hour < d.to);
  return p ? p.id : "LATE";
}

export const inRange = (day: string, from: string, to: string) => day >= from && day <= to;

/** أيّامٌ فُتح فيها المقهى: فيها طلبٌ مدفوع. */
export function openDays(cells: readonly Cell[]): Set<string> {
  return new Set(cells.filter((c) => c.orders > 0).map((c) => c.day));
}

/** كلُّ يومٍ بين يومين، بهما. */
export function eachDay(from: string, to: string): string[] {
  const n = daysBetween(from, to);
  return n < 0 ? [] : Array.from({ length: n + 1 }, (_, i) => addDays(from, i));
}

/** مجموعُ كلّ يوم — مرّةً واحدة، ثمّ تُجمع منه النوافذ. */
export function byDay(cells: readonly Cell[]): Map<string, Tally> {
  const out = new Map<string, Tally>();
  for (const c of cells) {
    const t = out.get(c.day) ?? { orders: 0, paidMinor: 0 };
    t.orders += c.orders;
    t.paidMinor += c.paidMinor;
    out.set(c.day, t);
  }
  return out;
}

export function sumDays(days: ReadonlyMap<string, Tally>, from: string, to: string): Tally & { openDays: number } {
  let orders = 0;
  let paidMinor = 0;
  let open = 0;
  for (const d of eachDay(from, to)) {
    const t = days.get(d);
    if (!t) continue;
    orders += t.orders;
    paidMinor += t.paidMinor;
    if (t.orders > 0) open++;
  }
  return { orders, paidMinor, openDays: open };
}

/** نسبةُ التغيّر بنقاط الأساس (١٠٠ = ١٪) — `null` لا قبلَ يُقاس به. */
export function changeBp(now: number, before: number): number | null {
  return before > 0 ? Math.round(((now - before) * 10_000) / before) : null;
}

export { weekdayOf };
