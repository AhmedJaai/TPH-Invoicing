/**
 * مدخلاتُ «مسار الشهر» (`lib/finance/month-course.ts`) من أبوابها القائمة — لا حسابٌ ثانٍ:
 * الإيرادُ والتكلفةُ والمصروفات من `loadPnlSeries`، والرواتبُ والخصومُ الباقية من `loadOutstanding`،
 * ومبيعاتُ الأيّام من مكعّب البيع (`loadCube`) الذي يقرؤه «النموّ».
 *
 * وما لا يُعرف بعدُ من مصاريف الشهر يُقدَّر بمعتاده **ويُسمّى تقديراً**: فواتيرُ مرافقَ لم تُنسب إليه،
 * ومتفرّقاتٌ لم تظهر. بلاها يبدو أوّلُ كلّ شهرٍ أرخصَ ممّا سيكون.
 */
import { cache } from "react";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { appSettings } from "@/db/schema";
import { monthWarning, type MonthWarning } from "@/lib/finance/course-words";
import { isTxCategory } from "@/lib/bank/rules";
import { opexLabel } from "@/lib/finance/pnl";
import { byDay } from "@/lib/growth/cube";
import { buildMonthCourse, type CourseCost, type MonthCourse, type WhatIfBase } from "@/lib/finance/month-course";
import { currentBusinessDay } from "@/lib/pulse";
import { currentMonthRiyadh, daysInMonth, monthEndDay } from "@/lib/riyadh-time";
import { loadCube } from "./growth.service";
import { loadOutstanding } from "./outstanding.service";
import { loadPnlSeries, type PnlView } from "./profit.service";

/** ما يكبر مع البيع: رسومُ الشبكة فوق تكلفة المبيعات. */
const VARIABLE = new Set<string>(["POS_FEE"]);
/** تحويلاتُ المالك لحسابه — درجةٌ ثانية لا تكلفةٌ للمقهى. */
const OWNER = "PERSONAL";
/** ما له سطرُه في التقدير، والباقي «متفرّقات». */
const NAMED = new Set<string>(["SALARY", "RENT", "UTILITY"]);
/** على كم شهرٍ مكتملٍ يُبنى المعتاد. */
const USUAL_MONTHS = 3;

const amountOf = (v: PnlView, pick: (category: string) => boolean): number =>
  v.pnl.opexByCategory.filter((c) => pick(c.category)).reduce((s, c) => s + c.amountMinor, 0);
const isMisc = (c: string) => !VARIABLE.has(c) && c !== OWNER && !NAMED.has(c);
const average = (values: readonly number[]): number => (values.length === 0 ? 0 : Math.round(values.reduce((a, b) => a + b, 0) / values.length));

/** أشهرٌ انتهت وتكلفتُها بالجرد — منها وحدها تُعرف نسبةُ ما يكبر مع البيع. */
function settledBefore(series: readonly PnlView[], month: string): PnlView[] {
  return series.filter((v) => v.month < month && !v.input.open && v.pnl.cogsMethod === "STOCK" && v.pnl.revenueMinor && v.pnl.cogsMinor !== null).slice(0, USUAL_MONTHS);
}

/** نسبةُ المكوّنات ورسوم الشبكة من الإيراد في الأشهر المكتملة — `null` لا شهرَ يُقاس عليه. */
function usualVariableBp(settled: readonly PnlView[]): number | null {
  const net = settled.reduce((s, v) => s + (v.pnl.revenueMinor ?? 0), 0);
  const cost = settled.reduce((s, v) => s + (v.pnl.cogsMinor ?? 0) + amountOf(v, (c) => VARIABLE.has(c)), 0);
  return net > 0 ? Math.round((cost * 10_000) / net) : null;
}

async function costsOf(view: PnlView, settled: readonly PnlView[]): Promise<CourseCost[]> {
  /* الشهرُ كلُّه هنا: رواتبُه الباقية سطرٌ واحد كامل، فيُخرَج ما دخل الربحَ منها نصيباً لما مضى */
  const accruedMinor = view.input.salaryAccrual?.accruedMinor ?? 0;
  /* والإيجارُ كاملٌ كذلك: يُردّ إليه ما أُخِّر لأيّامٍ لم تأتِ */
  const held = new Map(Object.entries(view.input.fixedAccrual?.heldByCategory ?? {}));
  const known: CourseCost[] = [...view.pnl.opexByCategory, ...[...held.keys()].filter((k) => !view.pnl.opexByCategory.some((c) => c.category === k))
    .flatMap((category) => (isTxCategory(category) ? [{ category, label: opexLabel(category), amountMinor: 0 }] : []))]
    .filter((c) => !VARIABLE.has(c.category) && c.category !== OWNER)
    .map((c): CourseCost => ({ id: c.category, label: c.label, amountMinor: c.amountMinor + (held.get(c.category) ?? 0) - (c.category === "SALARY" ? accruedMinor : 0), kind: "KNOWN" }))
    .filter((c) => c.amountMinor !== 0);
  if (view.closed) return known;

  const due: CourseCost[] = (await loadOutstanding(view.month, view.pnl.profitMinor)).lines.map((l) => ({
    id: l.id, label: l.label, amountMinor: l.amountMinor, kind: l.estimate ? "ESTIMATE" : "DUE",
  }));
  const estimates: CourseCost[] = [];
  const has = (category: string) => amountOf(view, (c) => c === category) + (held.get(category) ?? 0);
  const usual = (pick: (c: string) => boolean, from = settled) => average(from.map((v) => amountOf(v, pick)));

  /* فواتيرُ المرافق تُدفع بعد شهرها: ما نقص عن معتادها يُقدَّر */
  if (view.pnl.gaps.some((g) => g.id === "UTILITY_PENDING")) {
    const full = settled.filter((v) => !v.pnl.gaps.some((g) => g.id === "UTILITY_PENDING"));
    const missing = usual((c) => c === "UTILITY", full) - has("UTILITY");
    if (missing > 0) estimates.push({ id: "usual-utility", label: "باقي الكهرباء والمياه والاتصالات بمعتادها", amountMinor: missing, kind: "ESTIMATE" });
  }
  for (const [category, label] of [["RENT", "إيجار بمعتاده"], ["SALARY", "رواتب بمعتادها"]] as const) {
    if (has(category) > 0 || (category === "SALARY" && due.some((d) => d.id === "payroll"))) continue;
    const amountMinor = usual((c) => c === category);
    if (amountMinor > 0) estimates.push({ id: `usual-${category}`, label, amountMinor, kind: "ESTIMATE" });
  }
  if (view.input.open) {
    const heldMisc = [...held].filter(([c]) => isMisc(c)).reduce((s, [, v]) => s + v, 0);
    const missing = usual(isMisc) - amountOf(view, isMisc) - heldMisc - due.filter((d) => d.id !== "payroll").reduce((s, d) => s + d.amountMinor, 0);
    if (missing > 0) estimates.push({ id: "usual-misc", label: "مصاريف متفرقة معتادة لم تظهر بعد", amountMinor: missing, kind: "ESTIMATE" });
  }
  return [...known, ...due, ...estimates];
}

async function courseOf(view: PnlView, series: readonly PnlView[], daily: ReadonlyMap<string, number>, today: string): Promise<MonthCourse | null> {
  const revenue = view.input.revenue;
  if (!revenue || view.pnl.revenueMinor === null) return null;
  const settled = settledBefore(series, view.month);
  const byStock = view.pnl.cogsMethod === "STOCK" && view.pnl.cogsMinor !== null;
  const usual = usualVariableBp(settled);
  const own = view.pnl.cogsMinor === null ? null : view.pnl.cogsMinor + amountOf(view, (c) => VARIABLE.has(c));
  /* أوّلُ أشهر المقهى لا سابقَ له يُقاس عليه: نسبتُه هو إن انتهى */
  const variableBp = usual ?? (view.input.open || own === null || view.pnl.revenueMinor <= 0 ? null : Math.round((own * 10_000) / view.pnl.revenueMinor));
  if (variableBp === null) return null;
  return buildMonthCourse({
    month: view.month, today, daily,
    netRevenueMinor: view.pnl.revenueMinor,
    paidMinor: revenue.paidMinor, paidNetMinor: revenue.paidMinor - revenue.vatMinor,
    /* شهرٌ انتهى تكلفتُه المعتمَدة هي هي؛ والجاري بلا جردٍ يُقدَّر بالمعتاد لا بمشترياته */
    variableMinor: byStock || !view.input.open ? own : null,
    usualVariableBp: variableBp,
    costs: await costsOf(view, settled),
    ownerMinor: amountOf(view, (c) => c === OWNER),
  });
}

export interface CourseView {
  course: MonthCourse;
  /** كلُّ الأشهر المعروفة، الأحدثُ أوّلاً — للمقارنة. */
  months: MonthCourse[];
  /** قاعدةُ «ماذا لو؟»: الشهرُ كما يتّجه. */
  base: WhatIfBase;
}

const loadDaily = cache(async (): Promise<ReadonlyMap<string, number>> => {
  const cube = await loadCube();
  return new Map(cube ? [...byDay(cube.cells)].map(([day, t]) => [day, t.paidMinor]) : []);
});

/** مسارُ شهرٍ واحد — للرئيسيّة والتنبيه. `null` لا يُعرف ما يكفي. */
export const loadMonthCourse = cache(async (month: string = currentMonthRiyadh()): Promise<MonthCourse | null> => {
  const [series, daily] = await Promise.all([loadPnlSeries(), loadDaily()]);
  const view = series.find((v) => v.month === month);
  return view ? courseOf(view, series, daily, currentBusinessDay()) : null;
});

export async function loadCourseView(month: string): Promise<CourseView | null> {
  const [series, daily, cube] = await Promise.all([loadPnlSeries(), loadDaily(), loadCube()]);
  const today = currentBusinessDay();
  const months = (await Promise.all(series.map((v) => courseOf(v, series, daily, today)))).filter((c): c is MonthCourse => c !== null);
  const course = months.find((c) => c.month === month);
  const view = series.find((v) => v.month === month);
  if (!course || !view) return null;
  const inMonth = (cube?.cells ?? []).filter((c) => c.day >= `${month}-01` && c.day <= monthEndDay(month));
  const orders = inMonth.reduce((s, c) => s + c.orders, 0);
  const paid = inMonth.reduce((s, c) => s + c.paidMinor, 0);
  const revenue = view.input.revenue;
  const sales = course.salesLanding.expectedMinor;
  return {
    course, months,
    base: {
      salesMinor: sales,
      netMinor: revenue && revenue.paidMinor > 0 ? Math.round((sales * (revenue.paidMinor - revenue.vatMinor)) / revenue.paidMinor) : sales,
      keepBp: course.keepBp, fixedMinor: course.fixedMinor, ownerMinor: course.ownerMinor,
      days: daysInMonth(month), ticketMinor: orders > 0 ? Math.round(paid / orders) : null,
    },
  };
}

/* ── حكمُ الشهر محفوظاً: القائمةُ تُحمَّل مع كلّ صفحة فلا تُحسب فيها قائمةُ دخل (كالفروق المتكرّرة) ── */
const VERDICT_KEY = "finance.month-warning";
const Stored = z.object({
  month: z.string(), kind: z.enum(["LOSS", "RISK"]), expectedMinor: z.number().int(), needPerDayMinor: z.number().int(),
  restNeedPerDayMinor: z.number().int().nullable(), daysLeft: z.number().int(),
}).nullable();

/** يُعيد الحكمَ ويحفظه — بعد كلّ مزامنةٍ لفودكس. */
export async function refreshMonthWarning(): Promise<MonthWarning | null> {
  const course = await loadMonthCourse();
  const value = JSON.stringify(course ? monthWarning(course) : null);
  await db.insert(appSettings).values({ key: VERDICT_KEY, value })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
  return course ? monthWarning(course) : null;
}

/** ما حُفظ لهذا الشهر — وحكمُ شهرٍ مضى لا يُقال. */
export async function loadMonthWarning(): Promise<MonthWarning | null> {
  const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, VERDICT_KEY)).limit(1);
  if (!row) return null;
  const read = Stored.safeParse(JSON.parse(row.value));
  return read.success && read.data?.month === currentMonthRiyadh() ? read.data : null;
}
