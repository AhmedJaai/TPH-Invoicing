/**
 * كلامُ «النموّ» — الحكمُ وسببُه وموضعُه بجملٍ تُقرأ، من مكانٍ واحد: الصفحةُ والرئيسيّةُ والطابورُ
 * والمستشارُ تقول الشيءَ نفسَه بالكلمات نفسها. ولا يُقال سببٌ لا يعرفه الرقم: البياناتُ تقول
 * «طلباتٌ أقلّ مساء الخميس» ولا تقول «لأنّ الطلبة في الاختبارات».
 */
import { hourLabel } from "@/lib/finance/sales-heatmap";
import { WEEKDAY_LABEL } from "@/lib/sales/weekday-habit";
import { SLIDE_BP, TREND_BP, mainSegments, type Trend } from "./trend";
import type { Scope, Verdict } from "./experiment";

/** «16٪» — نسبةٌ صحيحة بلا كسرٍ ولا إشارة؛ الجملةُ تقول الجهة. */
export const pct = (bp: number) => `${Math.abs(Math.round(bp / 100))}٪`;

export type Mood = "bad" | "good" | "calm";

export function moodOf(t: Trend): Mood {
  if (t.direction === "FALLING" || t.slide) return "bad";
  return t.direction === "RISING" ? "good" : "calm";
}

export function headline(t: Trend): string {
  if (t.direction === "FALLING") return `المبيعات تنزل ${pct(t.deltaBp ?? 0)}`;
  if (t.direction === "RISING") return `المبيعات ترتفع ${pct(t.deltaBp ?? 0)}`;
  if (t.slide) return `المبيعات ثابتة، لكنها أقل من أفضل مستوى بلغته بـ${pct(t.vsBestBp ?? 0)}`;
  return "المبيعات ثابتة";
}

/** ما يُخفيه متوسّطُ أربعة أسابيع: انكسارٌ أو تحسّنٌ في آخر أسبوعين. `null` هما كما يقول العنوان. */
export function latestLine(t: Trend): string | null {
  if (t.latestBp === null) return null;
  const said = t.direction === "STEADY" ? 0 : t.deltaBp ?? 0;
  if (t.latestBp <= -SLIDE_BP && t.latestBp <= said - TREND_BP) return `والنزول أشد في آخر أسبوعين: أقل بـ${pct(t.latestBp)} من الأسابيع الأربعة قبلهما.`;
  if (said < 0 && t.latestBp >= TREND_BP) return `وفي آخر أسبوعين تحسنت: أعلى بـ${pct(t.latestBp)} من الأسابيع الأربعة قبلهما.`;
  return null;
}

/** زبائنُ أقلّ أم طلباتٌ أصغر؟ — `null` لا فرقَ يُفسَّر. */
export function causeOf(t: Trend): string | null {
  if (t.direction === "STEADY" || t.deltaMinor === 0) return null;
  const down = t.deltaMinor < 0;
  const byOrders = Math.round((t.ordersEffectMinor * 100) / t.deltaMinor);
  if (byOrders >= 80) return down ? "السبب عدد الطلبات: الطلب الواحد بقي بحجمه، وقلّ من يطلب." : "السبب عدد الطلبات: زاد من يطلب، والطلب الواحد بقي بحجمه.";
  if (byOrders <= 20) return down ? "السبب حجم الطلب: عدد الطلبات قريب مما كان، والطلب الواحد صار أصغر." : "السبب حجم الطلب: عدد الطلبات قريب مما كان، والطلب الواحد صار أكبر.";
  return down ? "السبب الاثنان معاً: طلبات أقل، وكل طلب أصغر." : "السبب الاثنان معاً: طلبات أكثر، وكل طلب أكبر.";
}

/** «الليل، الخميس والجمعة» ثمّ ما يليه — أسماءُ الأوقات التي تفسّر معظم الفرق. */
export function whereOf(t: Trend): string | null {
  if (t.direction === "STEADY") return null;
  const names = mainSegments(t).map((s) => s.label);
  return names.length === 0 ? null : names.join("؛ ثم ");
}

export const VERDICT_LABEL: Record<Verdict, string> = {
  RUNNING: "يُقاس الآن",
  UNKNOWN: "لا يمكن الحكم",
  UP: "زادت المبيعات",
  LIKELY_UP: "زادت على الأرجح",
  NONE: "لا أثر واضح",
  LIKELY_DOWN: "نقصت على الأرجح",
  DOWN: "نقصت المبيعات",
};

/** «من 1 ص إلى 3 ص، الأحد والإثنين…» — وقتُ التجربة وأيّامُها. */
export function scopeLabel(s: Scope): string {
  const days = [...s.weekdays].sort((a, b) => a - b);
  const missing = [0, 1, 2, 3, 4, 5, 6].filter((d) => !days.includes(d));
  const dayText = days.length === 0 || days.length === 7
    ? "كل الأيام"
    : missing.length <= 2
      ? `كل الأيام إلا ${missing.map((d) => WEEKDAY_LABEL[d]).join(" و")}`
      : days.map((d) => WEEKDAY_LABEL[d]).join(" و");
  if (s.hourFrom === null || s.hourTo === null) return dayText === "كل الأيام" ? "المقهى كله" : dayText;
  return `من ${hourLabel(s.hourFrom)} إلى ${hourLabel(s.hourTo)}، ${dayText}`;
}
