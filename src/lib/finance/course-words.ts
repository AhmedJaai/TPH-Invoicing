/**
 * مسارُ الشهر بجملةٍ تُقرأ — واحدةٌ للرئيسيّة والصفحة والإشعار، فلا تقول كلٌّ منها قولاً (`month-course.ts`).
 */
import { DAY, countNoun } from "@/lib/arabic";
import { formatMonth, formatWeekday } from "@/lib/riyadh-time";
import type { MonthCourse } from "./month-course";

/** المقدَّرُ لا يُكتب بهللاته: دقّةٌ لا نملكها. لأقرب مئة ريال، ودون الألف لأقرب عشرة. */
export function roughMinor(minor: number): number {
  const step = Math.abs(minor) >= 100_000 ? 10_000 : 1_000;
  return Math.round(minor / step) * step;
}

const monthName = (m: string) => formatMonth(m).replace(/\s+\d{4}$/, "");

export type CourseMood = "good" | "tight" | "bad";

/** خاسرٌ كما يتّجه · يغطّي بهامشٍ ضيّق · يغطّي براحة. */
export const TIGHT_CUSHION_BP = 1_500;
export function courseMood(c: MonthCourse): CourseMood {
  if (c.landing.expectedMinor < 0) return "bad";
  return (c.cushionBp ?? 0) < TIGHT_CUSHION_BP ? "tight" : "good";
}

/** لم يبقَ من الشهر يومٌ يأتي — ولو بقي منه ما لم يُقرأ. */
export const monthPassed = (c: MonthCourse): boolean => c.days.every((d) => !d.partial && (d.paidMinor !== null || d.unread));

export function courseHeadline(c: MonthCourse): string {
  const m = monthName(c.month);
  if (c.covered && !c.covered.estimated) return `غطّى المقهى مصاريف ${m} يوم ${formatWeekday(c.covered.day)}`;
  if (c.covered) return `يغطّي المقهى مصاريف ${m} نحو يوم ${formatWeekday(c.covered.day)}`;
  if (monthPassed(c) && !c.ended) return `مبيعات ${m} المقروءة لا تغطّي مصاريفه، وفيه أيام لم تُقرأ`;
  return c.ended ? `لم تغطِّ مبيعات ${m} مصاريفه` : `مبيعات ${m} لا تكفي مصاريفه إن بقيت كما هي`;
}

/** كم يوماً تأخّر يومُ التعادل عن الشهر الذي قبله — موجبٌ تأخّر. `null` لم يُغطَّ أحدُهما. */
export function coverShift(now: MonthCourse, before: MonthCourse | undefined): number | null {
  if (!now.covered || !before?.covered) return null;
  return Number(now.covered.day.slice(8)) - Number(before.covered.day.slice(8));
}

export function shiftWords(days: number, before: MonthCourse): string {
  const m = monthName(before.month);
  if (days === 0) return `في اليوم نفسه من ${m}`;
  return days > 0 ? `متأخراً ${countNoun(days, DAY)} عن ${m}` : `أبكر من ${m} بـ${countNoun(-days, DAY)}`;
}

/** الأيّامُ الباقية من الشهر بعد يوم العمل الجاري — وما مضى ولم يُقرأ ليس منها. */
export function daysLeft(c: MonthCourse): number {
  return c.days.filter((d) => d.paidMinor === null && !d.unread).length;
}

/** قبل هذا العدد من الأيّام لا يُحكم على الشهر: يومان هادئان ليسا شهراً خاسراً. */
export const WARN_FROM_DAY = 8;

export interface MonthWarning {
  month: string;
  /** `LOSS` أحسنُ المدى خاسر · `RISK` الأرجحُ خاسر ومدى الربح ما زال ممكناً. */
  kind: "LOSS" | "RISK";
  expectedMinor: number;
  needPerDayMinor: number;
  /** ما يلزم في كلّ يومٍ باقٍ كي لا يخسر الشهر — `null` لم يبقَ يوم. */
  restNeedPerDayMinor: number | null;
  daysLeft: number;
}

/**
 * شهرٌ يتّجه إلى خسارة المقهى نفسِه — يُقال وفيه بقيّة. وتحويلاتُ المالك ليست خسارة: قرارُه، فلا يُنذَر بها.
 */
export function monthWarning(c: MonthCourse): MonthWarning | null {
  const today = c.days.findIndex((d) => d.partial);
  if (c.ended || today + 1 < WARN_FROM_DAY || c.landing.expectedMinor >= 0) return null;
  const left = c.days.length - today;
  const restMinor = Math.max(0, c.needMonthMinor - c.soldMinor);
  return {
    month: c.month, kind: (c.landing.highMinor ?? 0) < 0 ? "LOSS" : "RISK",
    expectedMinor: roughMinor(c.landing.expectedMinor), needPerDayMinor: c.needPerDayMinor,
    restNeedPerDayMinor: left > 0 ? Math.round(restMinor / left) : null, daysLeft: left,
  };
}
