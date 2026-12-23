/**
 * إقفالُ السنة — «ماذا أفعل ليلةَ آخر السنة، وكم كانت سنتي، وبمَ أبدأ التي بعدها؟»
 *
 * كلُّ شهرٍ له صفحةُ إقفاله، والسنةُ لا بابَ لها: وفيها ما لا يُستدرك — عدُّ البضاعة والنقد ليلةَ ٣١
 * ديسمبر يفصل ربحَ سنةٍ عن سنة، ومن فاته لم يعرفه بعدها إلّا تقديراً. فهنا الأعمالُ بمواعيدها
 * وحالُ كلٍّ منها من الدفاتر لا من علامةٍ يضعها أحد.
 *
 * دوالُّ خالصة. المالُ هللاتٌ صحيحة، والمجهولُ `null` ولا يُجمع صفراً.
 */
import { countNounGen, DAY } from "@/lib/arabic";
import { weekOf } from "@/lib/inventory/week";
import { addDays, formatDay, formatMonth, MS_PER_DAY } from "@/lib/riyadh-time";

export interface YearMonth {
  month: string;
  closed: boolean;
  /** لم ينتهِ بعد — أرقامُه حتى اليوم. */
  open: boolean;
  revenueMinor: number | null;
  cogsMinor: number | null;
  /** مصاريفُ المقهى — بلا تحويلات المالك لحسابه. */
  opexMinor: number;
  ownerMinor: number;
  /** ربحُ المقهى قبل تحويلات المالك. */
  profitMinor: number | null;
  /** ما ينقص رقمَ الشهر بعد أن انتهى (`Pnl.gaps`) — وما لم ينتهِ يُقال «حتى اليوم». */
  gap: string | null;
}

export interface YearTotals {
  revenueMinor: number;
  cogsMinor: number;
  opexMinor: number;
  profitMinor: number;
  ownerMinor: number;
  afterOwnerMinor: number;
  /** أشهرٌ لا يُعرف إيرادُها أو تكلفتُها — ليست في المجموع، وتُسمّى. */
  unknown: string[];
}

/** مجموعُ ما عُرف. شهرٌ نقص منه الإيرادُ أو التكلفة يخرج كلُّه: نصفُ شهرٍ في المجموع ربحٌ كاذب. */
export function yearTotals(rows: readonly YearMonth[]): YearTotals {
  const known = rows.filter((r) => r.revenueMinor !== null && r.cogsMinor !== null && r.profitMinor !== null);
  const sum = (f: (r: YearMonth) => number) => known.reduce((s, r) => s + f(r), 0);
  const profitMinor = sum((r) => r.profitMinor ?? 0);
  const ownerMinor = sum((r) => r.ownerMinor);
  return {
    revenueMinor: sum((r) => r.revenueMinor ?? 0), cogsMinor: sum((r) => r.cogsMinor ?? 0), opexMinor: sum((r) => r.opexMinor),
    profitMinor, ownerMinor, afterOwnerMinor: profitMinor - ownerMinor,
    unknown: rows.filter((r) => !known.includes(r)).map((r) => r.month),
  };
}

/** قبل آخر السنة بكم يوماً تُقال، وبعدها إلى متى: موعدُ إقرار الربع الرابع. */
export const YEAR_END_LEAD_DAYS = 14;

/** السنةُ التي حان إقفالُها: من منتصف ديسمبر حتى آخر يناير — وإلّا `null`. */
export function yearInClosing(today: string): number | null {
  const y = Number(today.slice(0, 4));
  if (today >= addDays(`${y}-12-31`, -YEAR_END_LEAD_DAYS)) return y;
  return today <= `${y}-01-31` ? y - 1 : null;
}

export type StepState = "DONE" | "NOW" | "LATER" | "LATE";

export interface YearStep {
  id: "count" | "foodics-count" | "till" | "bank" | "statements" | "months" | "vat";
  title: string;
  why: string;
  /** أوّلُ يومٍ يُعمل فيه وآخرُه. */
  from: string;
  by: string;
  state: StepState;
  /** ما وُجد في الدفاتر — «عُدّ 31 ديسمبر» أو من ينقص. */
  found: string | null;
  href: string;
  action: string;
}

export interface YearFacts {
  year: number;
  /** أيّامُ الجرد المعتمد: آخرُ يومٍ في كلّ عدّ. */
  ownCountDays: readonly string[];
  /** ويومُ البيع الذي سبق كلَّ عدٍّ في فودكس. */
  foodicsCountDays: readonly string[];
  /** أيّامُ صناديقَ كُتب في إغلاقها ما عُدّ من نقد. */
  tillCountedDays: readonly string[];
  bankLastDay: string | null;
  /** من يرسل كشوفاً وتعاملنا معه آخرَ السنة، وآخرُ يومٍ في كشفه. */
  statements: readonly { name: string; lastDay: string }[];
  /** أشهرُ السنة التي لم تُقفل بعد. */
  openMonths: readonly string[];
  vatFiled: boolean;
}

/** عدٌّ على بُعد ثلاثة أيامٍ من آخر السنة يكفي: ما بينهما يُحسب من البيع والشراء (`stockWindow`). */
const NEAR_DAYS = 3;
const nearYearEnd = (days: readonly string[], lastDay: string): string | null =>
  [...days].filter((d) => distance(d, lastDay) <= NEAR_DAYS * MS_PER_DAY).sort((a, b) => distance(a, lastDay) - distance(b, lastDay))[0] ?? null;
const distance = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b));

export function yearSteps(f: YearFacts, today: string): YearStep[] {
  const last = `${f.year}-12-31`;
  const jan = (d: number) => `${f.year + 1}-01-${String(d).padStart(2, "0")}`;
  const state = (done: boolean, from: string, by: string): StepState => (done ? "DONE" : today < from ? "LATER" : today <= by ? "NOW" : "LATE");
  /* الجردُ عندنا أسبوعيٌّ (الأحد ← السبت) ولا يُبدأ في وسطه: فالمطلوبُ أقربُ سبتٍ إلى آخر السنة */
  const thisWeek = weekOf(last).end;
  const saturday = distance(thisWeek, last) <= NEAR_DAYS * MS_PER_DAY ? thisWeek : addDays(thisWeek, -7);
  const own = nearYearEnd(f.ownCountDays, last);
  const foodics = nearYearEnd(f.foodicsCountDays, last);
  const till = f.tillCountedDays.includes(last);
  const bankUntil = jan(4);
  const bank = f.bankLastDay !== null && f.bankLastDay >= bankUntil;
  const behind = f.statements.filter((s) => s.lastDay < last);
  const step = (s: Omit<YearStep, "state"> & { done: boolean }): YearStep => {
    const { done, ...rest } = s;
    return { ...rest, state: state(done, s.from, s.by) };
  };
  return [
    step({
      id: "count", done: own !== null, from: saturday, by: addDays(saturday, 1), href: "/inventory", action: "ابدأ الجرد",
      title: `أتمّ جرد الأسبوع الذي ينتهي ${formatDay(saturday)} في يومه`,
      why: "هو أقرب جرد إلى آخر السنة، وبه تنفصل تكلفتها عن تكلفة السنة الجديدة. والأيام القليلة بينهما تُحسب من المبيعات والمشتريات.",
      found: own ? `اعتُمد جرد ${formatDay(own)}` : null,
    }),
    step({
      id: "foodics-count", done: foodics !== null, from: last, by: jan(2), href: "/inventory", action: "افتح الجرد",
      title: "اطلب ممن يعدّ في فودكس أن يعدّ كل المخزون بعد إغلاق ليلة 31 ديسمبر",
      why: "عدّ فودكس يُعمل في أي ليلة، ويشمل ما لا تعدّه أنت، فتُعرف قيمة المخزون كاملة في آخر السنة.",
      found: foodics ? `عُدّ ${formatDay(foodics)}` : null,
    }),
    step({
      id: "till", done: till, from: last, by: jan(1), href: "/finance/position", action: "افتح النقد",
      title: "عُدّ نقد الصندوق عند إغلاق وردية 31 ديسمبر",
      why: "النقد الذي في الدرج وعندك تلك الليلة هو نقد السنة، ولا يظهر في كشف البنك.",
      found: till ? "كُتب المعدود في إغلاق الصندوق" : null,
    }),
    step({
      id: "bank", done: bank, from: bankUntil, by: jan(7), href: "/bank#import", action: "استورد كشفاً",
      title: `استورد كشف البنك حتى ${formatDay(bankUntil)}`,
      why: "مبيعات الشبكة في آخر أيام ديسمبر تصل البنك في أول يناير، فالكشف حتى 31 ديسمبر وحده يُنقصها.",
      found: f.bankLastDay ? `آخر حركة عندنا ${formatDay(f.bankLastDay)}` : null,
    }),
    step({
      id: "statements", done: behind.length === 0, from: last, by: jan(10), href: "/statements", action: "افتح الكشوف",
      title: "اطلب من كل مورّد كشفه حتى 31 ديسمبر",
      why: "كشف المورّد وحده يكشف فاتورة سُجّلت عليك ولم تصلك. وما وصل بعد إقفال ديسمبر يدخل السنة التالية.",
      found: behind.length === 0
        ? f.statements.length > 0 ? "كشوفهم كلها تصل إلى آخر السنة" : null
        : `بقي: ${behind.map((s) => s.name).join("، ")}`,
    }),
    step({
      id: "months", done: f.openMonths.length === 0, from: jan(5), by: jan(20), href: f.openMonths.length > 0 ? `/close?month=${f.openMonths[0]}` : "/close", action: "افتح الإقفال",
      title: "أقفل ما بقي من أشهر السنة",
      why: "الشهر المقفل لا يتغيّر رقمه بعد أن تعطيه لمحاسبك.",
      found: f.openMonths.length === 0 ? "كل أشهرها مقفلة" : `بقي: ${f.openMonths.map(formatMonth).join("، ")}`,
    }),
    step({
      id: "vat", done: f.vatFiled, from: jan(1), by: jan(31), href: `/close/vat?period=${f.year}-Q4`, action: "افتح الإقرار",
      title: "قدّم إقرار ضريبة الربع الرابع وسدّده",
      why: `آخر موعد له ${formatDay(jan(31))}. قدّمه بعد أن تصل كشوف المورّدين، لتُخصم ضريبة فواتيرهم كلها.`,
      found: f.vatFiled ? "سُجّل تقديمه" : null,
    }),
  ];
}

/** قبل ليلة آخر السنة بكم يوماً يُنبَّه: يكفي لترتيب من يعدّ معه. */
export const YEAR_END_NOTICE_DAYS = 3;

/**
 * ما يُقال في «يحتاج قرارك» — ما لا يُستدرك وحده (العدُّ والنقدُ والكشوف). وللبنك والإقرار والأشهر
 * تنبيهاتُها، فلا يُسأل عن شيءٍ مرّتين. وما فات موعدُ عدِّه لا يُلحّ عليه: لا يُعمل بعده شيء.
 */
export function yearEndNow(year: number, steps: readonly YearStep[], today: string): { year: number; daysLeft: number; steps: { id: string; title: string }[] } | null {
  const last = `${year}-12-31`;
  const daysLeft = Math.round((Date.parse(last) - Date.parse(today)) / MS_PER_DAY);
  if (daysLeft > YEAR_END_NOTICE_DAYS) return null;
  const own = new Set<YearStep["id"]>(daysLeft > 0 ? ["count", "foodics-count", "till"] : ["count", "foodics-count", "till", "statements"]);
  const due = steps.filter((s) => own.has(s.id) && (s.state === "NOW" || (daysLeft > 0 && s.state === "LATER")));
  return due.length > 0 ? { year, daysLeft, steps: due.map((s) => ({ id: s.id, title: s.title })) } : null;
}

/** «بعد 8 أيام» لما لم يحن، و«الآن» لما حان. */
export function untilWords(today: string, day: string): string {
  const n = Math.round((Date.parse(day) - Date.parse(today)) / MS_PER_DAY);
  return n <= 0 ? "الآن" : n === 1 ? "غداً" : `بعد ${countNounGen(n, DAY)}`;
}
