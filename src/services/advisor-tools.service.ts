/**
 * أدواتُ المستشار — ما يفتحه من الدفاتر قبل أن يجيب، كما يفتح موظّفٌ الملفّ.
 *
 * كلُّ أداةٍ قراءةٌ من الخدمات نفسِها التي تعرضها الشاشات (رقمٌ واحد بجوابٍ واحد)،
 * وتُرجع **حقائق** (`Fact`) لا نصّاً حرّاً: النموذجُ يرى أسماءها وقيمها، ثمّ تُطابَق
 * أرقامُ جوابه عليها. ولا أسعارَ مورّدين ولا أسعارَ بنود (أحمد، ٣١ أكتوبر ٢٠٢٦: «لا تُدخل
 * ارتفاع الأسعار — أرقامه مضلّلة») ولا هوامشَ أصنافٍ تقوم عليها. والكتابةُ الوحيدة بندٌ في
 * خطّته — نصٌّ لا مال.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { advisorPlanItems, suppliers } from "@/db/schema";
import { FactList, type Fact } from "@/lib/finance/reading";
import { BENCHMARKS, verdictOf, type BenchmarkKey } from "@/lib/finance/performance";
import { opexLabel } from "@/lib/finance/pnl";
import { countNoun, countNounGen, DAY, OPEN_INVOICE, ORDER, PAYMENT, SUPPLIER } from "@/lib/arabic";
import { addDays, currentMonthRiyadh, formatDay, formatMonth, formatRange, isoDay, todayInRiyadh } from "@/lib/riyadh-time";
import { VERDICT_LABEL, causeOf, headline, latestLine, scopeLabel } from "@/lib/growth/words";
import { marketVerdict, sinceBestLine } from "@/lib/market/words";
import { hourLabel } from "@/lib/finance/sales-heatmap";
import { GROUPS, groupSales, matchSoldItems } from "@/lib/sales/item-question";
import { isRealDay } from "@/lib/tasks";
import { loadGrowth } from "./growth.service";
import { loadMarketOnce } from "./market.service";
import { listSoldItems, loadCafeCells, loadItemCells } from "./sales-question.service";
import type { DeepseekTool } from "@/lib/ai/deepseek";
import { loadPnl, visibleOpexRows } from "./profit.service";
import { loadKpis, loadServiceSpeed, loadReturnsWitness } from "./performance.service";
import { loadSalesAnalysis } from "./sales-analysis.service";
import { loadCashOutlook } from "./cash-outlook.service";
import { loadBalanceTotals, loadOverdueBalances } from "./supplier-balance.service";
import { loadCashNeed } from "./cash-need.service";
import { safeDrawFrom } from "./safe-draw.service";
import { loadPayrollMonth } from "./payroll.service";
import { loadFinancePosition } from "./finance-position.service";
import { loadCashCustody } from "./app-settings.service";
import { listCounts } from "./inventory.service";
import { loadWasteBoard } from "./waste-board.service";
import type { Role } from "@/lib/permissions";

export interface ToolContext {
  userId: string;
  role: Role;
  canSeePayroll: boolean;
  threadId: string;
}

export interface ToolResult {
  facts: Fact[];
  /** ما يُقال لصاحب المقهى وهو ينتظر: «يراجع ربح سبتمبر». */
  label: string;
  /** لم تُقرأ: أداةٌ غير متاحة، أو معاملاتٌ لا تُفهم، أو مصدرٌ تعذّر. */
  failed?: true;
}

const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const WEEKDAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

/** نصُّ الحقائق كما يقرؤها النموذج — السطرُ «الاسم: القيمة». */
export function renderFacts(facts: readonly Fact[]): string {
  return facts.map((f) => {
    const v = f.kind === "NOTE" ? f.note ?? "" : f.value === null ? "غير معروف" : f.kind === "SAR" ? `${f.value} ريال` : f.kind === "PCT" ? `${f.value}٪` : String(f.value);
    return `- ${f.label}: ${v}`;
  }).join("\n");
}

/** مؤشّراتُ كلّ شهر — تُعطى في الإحاطة وتُطلب أداةً كذلك. */
export async function monthsOverviewFacts(): Promise<Fact[]> {
  const series = await loadKpis();
  const f = new FactList();
  for (const k of series) {
    const m = `${formatMonth(k.month)}${k.open ? " (حتى اليوم)" : ""}`;
    f.sar(`${m} — الإيراد بلا ضريبة`, k.revenueMinor);
    f.count(`${m} — عدد الطلبات`, k.orders);
    f.sar(`${m} — متوسّط الطلب شاملاً الضريبة`, k.ticketMinor);
    f.pct(`${m} — تكلفة المبيعات من الإيراد`, k.cogsBp);
    f.pct(`${m} — الرواتب من الإيراد`, k.labourBp);
    f.pct(`${m} — الإيجار من الإيراد`, k.rentBp);
    f.pct(`${m} — التكلفة الأساسيّة (المبيعات + الرواتب) من الإيراد`, k.primeBp);
    f.pct(`${m} — رسوم الشبكة من مقبوض البطاقة`, k.cardFeeBp);
    f.sar(`${m} — ${k.profitLabel}`, k.profitMinor);
    f.pct(`${m} — هامش الربح`, k.netMarginBp);
    f.note(`${m} — اكتمال الأرقام`, k.complete ? "مكتمل" : `غير مكتمل: ${k.profitLabel}`);
  }
  /* ما بعُد عن المعتاد بكثير في الجهة الحسنة سؤالٌ عن اكتمال الدفاتر — يُقال له صراحةً */
  for (const k of series.filter((x) => !x.open)) {
    const checks: [BenchmarkKey, number | null][] = [["netMargin", k.netMarginBp], ["labour", k.labourBp], ["cogs", k.cogsBp], ["prime", k.primeBp], ["rent", k.rentBp]];
    for (const [key, value] of checks) {
      if (verdictOf(value, BENCHMARKS[key]) === "SUSPECT") {
        f.note(`تنبيه — ${formatMonth(k.month)}: ${BENCHMARKS[key].label}`, "أبعد من المعتاد بكثير في الجهة الحسنة؛ الأرجح أنّ تكاليف غائبة عن الدفاتر لا أداءٌ استثنائيّ — تحقّق قبل أن تبني عليه");
      }
    }
  }
  for (const b of Object.values(BENCHMARKS)) {
    if (b.key === "prepMedian") continue;
    f.pct(`مرجع عامّ لا من الدفاتر — ${b.label}: أدنى المعتاد`, b.low);
    f.pct(`مرجع عامّ لا من الدفاتر — ${b.label}: أعلى المعتاد`, b.high);
  }
  return f.facts;
}

/** أكثرُ أسطرٍ تُعطى لسؤالٍ واحد — أحدثُها. */
const MAX_ROWS = 40;

/** السوقُ كلُّه من تقرير البنك المركزيّ — ليُعرف أنزل المقهى معه أم وحده، وماذا ينتظره. */
async function marketFacts(f: FactList): Promise<void> {
  const m = await loadMarketOnce();
  if (!m?.compare) { f.note("إنفاق السوق (المطاعم والمقاهي في المملكة)", "غير معروف: لم يُقرأ تقرير البنك المركزي بعد"); return; }
  const c = m.compare;
  f.note("المقهى والسوق", [marketVerdict(c), sinceBestLine(c)].filter(Boolean).join(" "));
  f.pct(`إنفاق المطاعم والمقاهي في المملكة، آخر أربعة أسابيع (${formatRange(c.from, c.to)}) عن الأربعة قبلها`, c.marketBp);
  f.sar("من فرق المبيعات: ما سببه السوق", c.marketEffectMinor);
  f.sar("من فرق المبيعات: ما هو من عند المقهى", c.ownEffectMinor);
  for (const r of c.rows.slice(-8)) f.sar(`نصيب المقهى من كل مليون ريال صُرفت في مطاعم المملكة ومقاهيها، ${formatRange(r.weekStart, r.weekEnd)}`, r.perMillionMinor);
  for (const w of m.ahead) f.pct(`السوق في الأسبوع المقابل من العام الماضي لأسبوع ${formatRange(w.weekStart, w.weekEnd)}، عن معتاده وقتها`, w.bp);
  if (m.ramadan) f.pct(`السوق في أول أسبوعين كاملين من رمضان الماضي عن الأسابيع الأربعة قبله (رمضان القادم نحو ${formatDay(m.ramadan.startsOn)})`, m.ramadan.bp);
}

/** حالُ المبيعات وأوقاتُها وتجاربُها — من `loadGrowth` كما تعرضها صفحةُ «النموّ». */
export async function growthFacts(): Promise<Fact[]> {
  const f = new FactList();
  const g = await loadGrowth();
  if (!g) {
    f.note("اتجاه المبيعات", "غير معروف: لا تكفي الأسابيع المقروءة");
    return f.facts;
  }
  const { trend: t } = g;
  f.note("الحكم", [headline(t), causeOf(t)].filter(Boolean).join(". "));
  for (const [name, w] of [["آخر أربعة أسابيع", t.now], ["الأربعة قبلها", t.before], ["أفضل أربعة أسابيع بعد شهري الافتتاح", t.best]] as const) {
    f.sar(`${name} (${formatRange(w.from, w.to)}) — ما دفعه الزبائن`, w.paidMinor);
    f.count(`${name} — الطلبات`, w.orders);
  }
  f.sar("الفرق عن الأربعة قبلها", t.deltaMinor);
  f.pct("نسبة الفرق عن الأربعة قبلها", t.deltaBp);
  f.pct("نسبة الفرق عن أفضل أربعة أسابيع", t.vsBestBp);
  for (const s of t.segments) f.sar(`الفرق في ${s.label} (${countNoun(s.now.orders, ORDER)} بدل ${s.before.orders})`, s.deltaMinor);
  for (const i of [...g.fell, ...g.rose]) f.sar(`تغيّر مبيعات «${i.name}» (بِيع ${Math.round(i.nowMilli / 1000)} بدل ${Math.round(i.beforeMilli / 1000)})`, i.deltaMinor);
  for (const i of g.newItems) f.sar(`صنف جديد «${i.name}» منذ ${i.firstDay} (بِيع ${Math.round(i.totalMilli / 1000)}، وآخر أسبوعين ${i.lastWeeklyMilli === null ? "لم يكتمل شهره" : `${Math.round(i.lastWeeklyMilli / 1000)} في الأسبوع${i.lastWeeklyMilli === 0 && i.sinceMilli > 0 ? "، ثم عاد بيعه هذا الأسبوع" : ""}`})`, i.totalMinor);
  for (const e of [...g.experiments, ...g.noticed.map((n) => ({ ...n, ...n.scope, title: "بيع في ساعات جديدة لاحظه النظام" }))]) {
    const name = `تجربة «${e.title}» (${scopeLabel(e)}، منذ ${e.startedOn}): ${VERDICT_LABEL[e.measured.verdict]}`;
    if (e.measured.effect) f.sar(`${name} — الزيادة أو النقص في المبيعات كل أسبوع (مبيعات لا ربح)`, e.measured.effect.weeklyMinor);
    else f.note(name, "لم يُقس أثرها بعد");
    if (e.staying) f.sar(`${name} — الزيادة في آخر أسبوعين كل أسبوع`, e.staying.lastMinor);
  }
  const latest = latestLine(t);
  if (latest) f.note("آخر أسبوعين", latest);
  await marketFacts(f);
  f.note("ما لا تقوله الأرقام", "لا تعرف سبب النقص داخل المقهى (منافس قريب، طقس، خدمة، صنف توقّف): قل ذلك ولا تجزم بسبب. أمّا السوق فأعلاه إن كان معروفاً.");
  return f.facts;
}

interface ToolSpec<A extends z.ZodType> {
  name: string;
  /** اسمُها كما يقرؤه إنسان — يظهر في Claude عند ربطه (`connector.service.ts`). */
  title: string;
  description: string;
  parameters: Record<string, unknown>;
  args: A;
  /** تكتب بنداً في الخطّة — فلا تُعطى إلّا للمستشار داخل البرنامج. */
  writes?: true;
  /** لا تُعطى أداةُ الرواتب لمن لا يراها. */
  allowed?: (ctx: ToolContext) => boolean;
  run: (args: z.infer<A>, ctx: ToolContext) => Promise<ToolResult>;
}

const noArgs = z.object({}).passthrough();
const monthArg = z.object({ month: Month });
const monthParam = { type: "object", properties: { month: { type: "string", description: "الشهر بصيغة YYYY-MM" } }, required: ["month"] };

function tool<A extends z.ZodType>(spec: ToolSpec<A>): ToolSpec<A> {
  return spec;
}

const TOOLS = [
  tool({
    name: "months_overview",
    title: "مؤشرات كل الأشهر",
    description: "مؤشّرات كلّ شهر منذ الافتتاح: الإيراد والطلبات ومتوسّط الطلب ونسب التكلفة والرواتب والإيجار ورسوم الشبكة والربح والهامش، ومرجع الصناعة العامّ.",
    parameters: { type: "object", properties: {} },
    args: noArgs,
    run: async () => ({ facts: await monthsOverviewFacts(), label: "يراجع مؤشّرات الأشهر" }),
  }),
  tool({
    name: "month_pnl",
    title: "ربح شهر بأسطره",
    description: "قائمة دخل شهر بأسطرها: الإيراد، تكلفة المبيعات وطريقتها، المصروفات بأبوابها، الربح واسمه، وما ينقص الشهر.",
    parameters: monthParam,
    args: monthArg,
    run: async ({ month }) => {
      const v = await loadPnl(month);
      const f = new FactList();
      const m = formatMonth(month);
      for (const l of v.pnl.lines) {
        if (l.amountMinor === null) f.note(`${m} — ${l.label}`, l.note ?? "غير معروف");
        else f.sar(`${m} — ${l.label}`, l.amountMinor);
      }
      for (const g of v.pnl.gaps) f.note(`${m} — ينقص الشهر`, `${g.label} (الإجراء في التطبيق: ${g.action})`);
      if (v.pnl.unexplainedMinor !== null) f.sar(`${m} — فرق جرد غير مفسّر (خرج من الرفّ ولا يفسّره بيع ولا هدر مسجّل)`, v.pnl.unexplainedMinor);
      return { facts: f.facts, label: `يراجع ربح ${m}` };
    },
  }),
  tool({
    name: "month_expenses",
    title: "مصروفات شهر",
    description: "أكبر مصروفات شهر سطراً سطراً (من كشف البنك وما أضافه المالك): الباب والجهة والمبلغ واليوم.",
    parameters: monthParam,
    args: monthArg,
    run: async ({ month }, ctx) => {
      const v = await loadPnl(month);
      const rows = visibleOpexRows(v.opexRows, ctx.role).sort((a, b) => b.amountMinor - a.amountMinor).slice(0, 25);
      const f = new FactList();
      for (const x of v.pnl.opexByCategory) f.sar(`${formatMonth(month)} — مجموع باب «${x.label}»`, x.amountMinor);
      for (const r of rows) {
        const cat = opexLabel(r.category);
        f.sar(`${r.occurredOn ?? formatMonth(month)} — ${cat}: ${r.label}`, r.amountMinor);
      }
      return { facts: f.facts, label: `يراجع مصروفات ${formatMonth(month)}` };
    },
  }),
  tool({
    name: "month_sales",
    title: "مبيعات شهر",
    description: "مبيعات شهر بتفصيلها: الأيّام الأعلى والأدنى، المبيعات بالساعة، متوسّط كلّ يوم من أيّام الأسبوع، طرق الدفع، نوع الطلب، الأصناف الأكثر بيعاً بالمبلغ والكمّيّة، والخصومات والمرتجع ومشروبات الموظّفين.",
    parameters: monthParam,
    args: monthArg,
    run: async ({ month }) => {
      const a = await loadSalesAnalysis(month);
      const f = new FactList();
      const m = formatMonth(month);
      const days = [...a.days].sort((x, y) => y.paidMinor - x.paidMinor);
      for (const d of days.slice(0, 3)) f.sar(`${m} — من أعلى الأيّام: ${d.day} (${countNoun(d.orders, ORDER)})`, d.paidMinor);
      for (const d of days.slice(-3)) f.sar(`${m} — من أدنى الأيّام: ${d.day} (${countNoun(d.orders, ORDER)})`, d.paidMinor);
      for (const h of a.hours) if (h.orders > 0) f.sar(`${m} — مبيعات الساعة من ${hourLabel(h.hour)} إلى ${hourLabel((h.hour + 1) % 24)} (${countNoun(h.orders, ORDER)})`, h.paidMinor);
      for (const w of a.weekdays) if (w.days > 0) f.sar(`${m} — متوسّط يوم ${WEEKDAYS[w.weekday] ?? w.weekday}`, Math.round(w.paidMinor / w.days));
      for (const p of a.methods) f.sar(`${m} — الدفع بـ${p.name} (${countNoun(p.payments, PAYMENT)})`, p.amountMinor);
      for (const t of a.types) f.sar(`${m} — طلبات «${t.label}» (${countNoun(t.orders, ORDER)})`, t.paidMinor);
      const items = [...a.items].sort((x, y) => y.salesMinor - x.salesMinor);
      for (const i of items.slice(0, 15)) f.sar(`${m} — مبيعات صنف «${i.name}» (الكمّيّة ${Math.round(i.quantityMilli / 1000)})`, i.salesMinor);
      for (const i of [...a.items].filter((x) => x.salesMinor > 0).sort((x, y) => x.salesMinor - y.salesMinor).slice(0, 5)) f.sar(`${m} — من أقلّ الأصناف مبيعاً «${i.name}»`, i.salesMinor);
      f.sar(`${m} — الخصومات (${countNoun(a.leaks.discountedOrders, ORDER)})`, a.leaks.discountMinor);
      f.sar(`${m} — المرتجع للزبائن (${countNoun(a.leaks.refundOrders, ORDER)})`, a.leaks.refundsMinor);
      f.count(`${m} — طلبات ملغاة`, a.leaks.voidOrders);
      f.sar(`${m} — مشروبات الموظّفين بسعر القائمة (${countNoun(a.leaks.staffOrders, ORDER)}، ليست إيراداً)`, a.leaks.staffListMinor);
      f.sar(`${m} — مشروبات الموظّفين بتكلفتها`, a.leaks.staffCostMinor);
      return { facts: f.facts, label: `يراجع مبيعات ${m}` };
    },
  }),
  tool({
    name: "sales_query",
    title: "سؤال عن المبيعات",
    description: "مبيعات أيّ صنف بيع قطّ (باسمه أو جزء منه، ولو بخطأ حرف) أو المقهى كلّه، في أيّ مدّة، ولساعات وأيّام أسبوع بعينها، مجموعةً أو بحسب اليوم أو الأسبوع أو الشهر أو يوم الأسبوع أو الساعة. استعملها قبل أن تقول عن صنف إنّه غير موجود أو لم يُبع.",
    parameters: {
      type: "object",
      properties: {
        item: { type: "string", description: "اسم الصنف كما كتبه صاحب المقهى. اتركه للمقهى كلّه" },
        from: { type: "string", description: "أوّل يوم YYYY-MM-DD" },
        to: { type: "string", description: "آخر يوم YYYY-MM-DD" },
        hour_from: { type: "integer", description: "من الساعة 0–23 (اختياريّ)" },
        hour_to: { type: "integer", description: "إلى الساعة 0–23 ولا تدخل (اختياريّ)" },
        weekdays: { type: "array", items: { type: "integer" }, description: "0 الأحد … 6 السبت (اختياريّ)" },
        group: { type: "string", enum: [...GROUPS] },
      },
      required: ["from", "to", "group"],
    },
    args: z.object({
      item: z.string().trim().max(80).optional(),
      from: z.string().refine(isRealDay, "من: YYYY-MM-DD"), to: z.string().refine(isRealDay, "إلى: YYYY-MM-DD"),
      hour_from: z.coerce.number().int().min(0).max(23).optional(), hour_to: z.coerce.number().int().min(0).max(23).optional(),
      weekdays: z.array(z.coerce.number().int().min(0).max(6)).max(7).optional(), group: z.enum(GROUPS),
    }).refine((a) => (a.hour_from === undefined) === (a.hour_to === undefined), "الساعتان معاً أو لا شيء"),
    run: async (a) => {
      const f = new FactList();
      const scope = { weekdays: a.weekdays ?? [], hourFrom: a.hour_from ?? null, hourTo: a.hour_to ?? null };
      const span = `${formatRange(a.from, a.to)}${scope.hourFrom === null && scope.weekdays.length === 0 ? "" : `، ${scopeLabel(scope)}`}`;
      if (!a.item) {
        const cells = await loadCafeCells({ from: a.from, to: a.to }, scope);
        if (cells === null) f.note(`مبيعات المقهى، ${span}`, "غير معروف: لم تُقرأ طلبات فودكس");
        for (const r of groupSales(cells ?? [], a.group).slice(-MAX_ROWS)) f.sar(`المقهى، ${span} — ${r.label}: ما دفعه الزبائن (${countNoun(r.count, ORDER)})`, r.minor);
        return { facts: f.facts, label: "يحسب المبيعات" };
      }
      const found = matchSoldItems(await listSoldItems(), a.item);
      if (found.length === 0) {
        f.note(`صنف «${a.item}»`, "لا صنف بيع بهذا الاسم أو قريب منه منذ الافتتاح — اسأل عن اسمه في فودكس");
        return { facts: f.facts, label: `يبحث عن «${a.item}»` };
      }
      if (found.length > 1) f.note(`«${a.item}» يحتمل أكثر من صنف`, found.slice(0, 8).map((i) => i.name).join("، "));
      for (const i of found.slice(0, 4)) {
        f.note(`${i.name} — أوّل بيع وآخره`, `${i.firstDay} و${i.lastDay}`);
        const rows = groupSales(await loadItemCells([i.key], { from: a.from, to: a.to }, scope), found.length > 1 ? "total" : a.group);
        if (rows.length === 0) f.count(`${i.name}، ${span} — الكمّيّة المباعة`, 0);
        for (const r of rows.slice(-MAX_ROWS)) {
          f.count(`${i.name}، ${span} — ${r.label}: الكمّيّة المباعة`, Math.round(r.count / 1000));
          f.sar(`${i.name}، ${span} — ${r.label}: قيمتها بسعر القائمة قبل الخصم`, r.minor);
        }
      }
      return { facts: f.facts, label: `يحسب مبيعات «${found[0].name}»` };
    },
  }),
  tool({
    name: "growth_overview",
    title: "النمو وأسبابه",
    description: "هل المبيعات تنزل أو ترتفع: آخر أربعة أسابيع مقابل ما قبلها ومقابل أفضل أربعة أسابيع، وأين الفرق (وقت اليوم وأيّام الأسبوع)، وهل هو في عدد الطلبات أم حجمها، والأصناف التي تحرّكت، والأصناف الجديدة، والتجارب المسجّلة وأثر كلّ منها. ابدأ بها في كلّ سؤال عن النموّ أو نقص الزبائن.",
    parameters: { type: "object", properties: {} },
    args: noArgs,
    run: async () => ({ facts: await growthFacts(), label: "يراجع اتجاه المبيعات" }),
  }),
  tool({
    name: "service_speed",
    title: "سرعة التحضير",
    description: "سرعة التحضير من شاشة المطبخ في فودكس: الوسيط والعُشر الأبطأ ونسبة ما تجاوز عشر دقائق، وبحسب ساعة اليوم، لعدد أيّام تختاره.",
    parameters: { type: "object", properties: { days: { type: "integer", description: "عدد الأيّام الأخيرة، من 7 إلى 120" } }, required: ["days"] },
    args: z.object({ days: z.coerce.number().int().min(7).max(120) }),
    run: async ({ days }) => {
      const today = todayInRiyadh();
      const w = await loadServiceSpeed(addDays(today, -days), addDays(today, -1));
      const s = w.speed;
      const f = new FactList();
      f.count(`طلبات قيس زمن تحضيرها في آخر ${countNounGen(days, DAY)}`, s.measured);
      f.count(`طلبات مقفلة في الفترة نفسها`, w.closedOrders);
      /*
        طلبٌ لم يُقرأ وقتُه بعد (`wasted_lines` فارغٌ معه — قُرئ قبل ٠٩٣) نقصٌ في القراءة لا في المقهى.
        حكم المستشارُ مرّةً على «طلبين» أنّ الشاشة «غير مفعّلة» والشاشةُ على ٩٤٪ من الطلبات.
      */
      if (w.unread > 0) f.note("أوقات لم تُقرأ بعد", `${countNoun(w.unread, ORDER)} من ${w.closedOrders} لم يُقرأ وقت شاشته من فودكس بعد (تعبئةٌ لم تُشغَّل). هذا نقصٌ في قراءة النظام لا في المقهى: لا تقل إنّ الشاشة غير مستعملة ولا تحكم على السرعة من الباقي`);
      else if (s.measured < 100) f.note("حجم العيّنة", "صغيرة: لا يُحكم منها على سرعة الخدمة");
      f.count(`زمن التحضير بالثواني — الوسيط`, s.medianSec);
      f.count(`زمن التحضير بالثواني — العُشر الأبطأ يتجاوز`, s.p90Sec);
      f.pct(`نسبة الطلبات التي تجاوزت عشر دقائق`, s.slowBp);
      f.count(`طلبات بقيت على الشاشة أكثر من ساعة (منسيّة، خارج الحساب)`, s.forgotten);
      f.count(`طلبات أُغلقت على الشاشة دفعةً واحدة أو مع طلبٍ وصل بعدها، فلا يُعرف متى جهز كلٌّ منها (خارج الحساب)`, s.together);
      for (const h of s.byHour) f.count(`الساعة ${String(h.hour).padStart(2, "0")}:00 — الوسيط بالثواني (${countNoun(h.orders, ORDER)})`, h.medianSec);
      f.count(`مرجع عامّ لا من الدفاتر — الوسيط المستهدف في القهوة المختصّة بالثواني، أدناه`, BENCHMARKS.prepMedian.low);
      f.count(`مرجع عامّ لا من الدفاتر — الوسيط المستهدف في القهوة المختصّة بالثواني، أعلاه`, BENCHMARKS.prepMedian.high);
      return { facts: f.facts, label: "يراجع سرعة التحضير" };
    },
  }),
  tool({
    name: "cash_and_obligations",
    title: "النقد والالتزامات",
    description: "النقد الآن وما عليه: رصيد البنك وتاريخه، ما يُدفع حتى آخر الشهر القادم بأقسامه، الضريبة المستحقّة، المستحقّ للمورّدين والمتأخّر منه.",
    parameters: { type: "object", properties: {} },
    args: noArgs,
    run: async (_a, ctx) => {
      const [o, b, overdue] = await Promise.all([loadCashOutlook({ withVat: true, canSeePayroll: ctx.canSeePayroll }), loadBalanceTotals(), loadOverdueBalances()]);
      const f = new FactList();
      f.sar(`رصيد البنك${o.balanceAsOf ? ` حسب كشف ${o.balanceAsOf}` : ""}`, o.balanceMinor);
      for (const k of o.buckets) f.sar(`يُدفع — ${k.title} (${k.when})`, k.totalMinor);
      f.sar("مجموع ما يُدفع حتى آخر الشهر القادم", o.totalMinor);
      if (o.shortfallAt) f.note("يقصر الرصيد عن الجدول", `في ${o.shortfallAt}`);
      for (const v of [...o.vatIncluded, ...o.vatAhead]) f.sar(`ضريبة القيمة المضافة — ${v.label}`, v.amountMinor);
      for (const p of o.prepaid) f.sar(p.scheduled
        ? `دفعة قادمة مسجّلة في المصروفات المتكررة (لا تقدير) — ${p.label}: تستحق ${p.dueDay ? formatDay(p.dueDay) : formatMonth(p.dueMonth)}`
        : `دفعة مقدّمة قادمة (تقدير بمبلغ السابقة) — ${p.label}: تغطي حتى ${formatMonth(p.coveredThrough)} والتالية في ${formatMonth(p.dueMonth)}`, p.estimateMinor);
      /* الأشهر الثلاثة القادمة كلُّها — ما عُرف وما قُدِّر بمتوسط البنك، مسمّى كلٌّ بما هو */
      const need = await loadCashNeed(o);
      need.plan.months.forEach((m, i) => f.sar(`النقد المطلوب — ${formatMonth(m)} (مورّدون ورواتب وإيجار ومصروفات وضريبة)`, need.plan.monthTotals[i]));
      f.sar("النقد المطلوب للأشهر الثلاثة القادمة (لا يشمل ما سيدخل من المبيعات)", need.plan.totalMinor);
      f.sar("منه تقدير بمتوسط آخر ثلاثة أشهر أو بمبلغ دفعة سابقة، لا معروفٌ بذاته", need.plan.estimateMinor);
      if (need.averages.payrollViaOwnerPerMonthMinor) f.sar("من الرواتب ما وزّعه المالك على موظفيه من حوالاته الشخصية، شهرياً في آخر ثلاثة أشهر (داخلٌ في الرواتب المحسوبة كاملة، وليس سحباً شخصياً)", need.averages.payrollViaOwnerPerMonthMinor);
      if (need.averages.ownerDrawsPerMonthMinor !== null) f.sar("سحوبات المالك لنفسه شهرياً بعد ما وزّعه على الرواتب (غير داخلة في المطلوب)", need.averages.ownerDrawsPerMonthMinor);
      if (need.averages.depositsPerMonthMinor !== null) f.sar("متوسط ما أُودع شهرياً من مبيعات الشبكة في آخر ثلاثة أشهر (للمقارنة، لا تنبّؤ)", need.averages.depositsPerMonthMinor);
      for (const u of need.plan.unknown) f.note("مبلغ غير معروف في خطة الأشهر الثلاثة", u);
      /* رواتبُ الخطّة كاملةٌ لمن يراها وحده — فالجوابُ له وحده */
      if (ctx.canSeePayroll) {
        const draw = safeDrawFrom(o, need);
        if (draw.safeMinor !== null) f.sar(`ما يستطيع المالك أن يسحبه لنفسه اليوم وتبقى التزامات المقهى مغطاة حتى آخر ${formatMonth(draw.throughMonth)} (بلا حساب أي مبيعات قادمة)`, draw.safeMinor);
        else f.note("ما يستطيع المالك أن يسحبه بأمان", draw.blocked === "UNKNOWN_NEED" ? `غير معروف، لأن مبالغ في الخطة لم تُعرف: ${draw.unknown.join("، ")}` : "غير معروف حتى يُستورد كشف حديث للبنك");
      }
      for (const p of need.plan.beyond) f.sar(`بعد الأشهر الثلاثة مباشرة${p.scheduled ? "" : " (تقدير)"} — ${p.label}: ${p.dueDay ? formatDay(p.dueDay) : formatMonth(p.dueMonth)}`, p.estimateMinor);
      f.sar(`المستحقّ للمورّدين (${countNoun(b.totals.owedSuppliers, SUPPLIER)})`, b.totals.owedMinor);
      /* نقدُ الصندوق لا يدخل البنك — وما دُفع منه لا يظهر تكلفة: أرجحُ ما يغيب عن الدفاتر */
      const [position, custody] = await Promise.all([loadFinancePosition(), loadCashCustody()]);
      f.sar(custody.value === "OWNER_HOLDS"
        ? "نقد قبضه فودكس منذ البداية ولم يدخل البنك — عند المالك نقداً ولم يُصرف (قاله المالك): ليس تكلفة غائبة، وضريبته مستحقّة"
        : custody.value === "SPENT"
          ? "نقد قبضه فودكس منذ البداية ولم يدخل البنك — يُصرف منه على المقهى (قاله المالك): ما صُرف ولم يُدخَل في «ما لا يظهر في الكشف» تكلفةٌ غائبة"
          : "نقد قبضه فودكس منذ البداية ولم يدخل البنك (لم يقل المالك أين هو: محفوظٌ أم يُصرف منه)", position.cash.totalMinor);
      for (const x of overdue.slice(0, 8)) f.sar(`متأخّر أكثر من ستين يوماً — ${x.nameAr} (أقدم فاتورة عمرها ${countNoun(x.oldestDays, DAY)})`, x.owedMinor);
      return { facts: f.facts, label: "يراجع النقد والالتزامات" };
    },
  }),
  tool({
    name: "suppliers_owed",
    title: "المستحق للموردين",
    description: "المورّدون الذين عليك لهم أكبر مبالغ، بعدد فواتيرهم المفتوحة وما سدّدته لهم.",
    parameters: { type: "object", properties: {} },
    args: noArgs,
    run: async () => {
      const { rows } = await loadBalanceTotals();
      const top = [...rows].filter((r) => r.owedMinor > 0).sort((a, b) => b.owedMinor - a.owedMinor).slice(0, 15);
      const names = top.length ? await db.select({ id: suppliers.id, name: suppliers.nameAr }).from(suppliers).where(inArray(suppliers.id, top.map((t) => t.supplierId))) : [];
      const nameOf = new Map(names.map((n) => [n.id, n.name]));
      const f = new FactList();
      for (const r of top) {
        f.sar(`عليك لـ${nameOf.get(r.supplierId) ?? "مورّد"} (${countNoun(r.openCount, OPEN_INVOICE)})`, r.owedMinor);
        f.sar(`ما سدّدته لـ${nameOf.get(r.supplierId) ?? "مورّد"} منذ البداية`, r.paidNetMinor);
      }
      return { facts: f.facts, label: "يراجع حسابات المورّدين" };
    },
  }),
  tool({
    name: "payroll_month",
    title: "رواتب شهر",
    description: "مسيّر رواتب شهر: كلّ موظّف براتبه المستحقّ وما حُوّل له والباقي، والمجموع.",
    parameters: monthParam,
    args: monthArg,
    allowed: (ctx) => ctx.canSeePayroll,
    run: async ({ month }) => {
      const p = await loadPayrollMonth(month);
      const f = new FactList();
      const m = formatMonth(month);
      f.count(`${m} — عدد الموظّفين في المسيّر`, p.rows.length);
      /* مسيّرٌ فارغ لا يقول «مجموعه صفر» — لم يُدخَل فيه أحدٌ بعد */
      f.sar(`${m} — مجموع المستحقّ للموظّفين`, p.rows.length > 0 && p.rows.every((r) => r.slip.dueMinor !== null) ? p.rows.reduce((s, r) => s + (r.slip.dueMinor ?? 0), 0) : null);
      for (const r of p.rows) {
        f.sar(`${m} — مستحقّ ${r.employee.name} (${r.employee.kind === "PART_TIME" ? "جزئيّ" : "شهريّ"})`, r.slip.dueMinor);
        f.sar(`${m} — حُوّل لـ${r.employee.name}`, r.slip.paidMinor);
      }
      return { facts: f.facts, label: `يراجع رواتب ${m}` };
    },
  }),
  tool({
    name: "inventory_status",
    title: "الجرد والهدر",
    description: "الجرد: آخر الجرود المعتمدة بنقصها وزيادتها، والهدر المسجّل والمرتجع، وجواب الكاشير في فودكس عن هدر مكوّنات المرتجع.",
    parameters: { type: "object", properties: {} },
    args: noArgs,
    run: async () => {
      const today = todayInRiyadh();
      const [counts, waste, returns] = await Promise.all([listCounts(6), loadWasteBoard(), loadReturnsWitness(addDays(today, -90), addDays(today, -1))]);
      const f = new FactList();
      for (const c of counts.filter((x) => x.status === "FINALISED").slice(0, 4)) {
        f.sar(`جرد ${c.periodStart}–${c.periodEnd} — النقص بالتكلفة`, c.summary.shortageCostMinor);
        f.sar(`جرد ${c.periodStart}–${c.periodEnd} — الزيادة بالتكلفة`, c.summary.overageCostMinor);
        f.sar(`جرد ${c.periodStart}–${c.periodEnd} — مبيعات الفترة`, c.salesMinor);
      }
      f.sar(`الهدر المسجّل بتكلفته منذ ${waste.since}`, waste.knownCostMinor);
      f.count("سجلّات هدر يدويّة في الجرد", waste.recordCount);
      f.count("مشروبات مرتجعة قال الكاشير إنّ مكوّناتها هُدرت (آخر ثمانية أسابيع)", Math.round(waste.returnedAfterPrep.unitsMilli / 1000));
      f.count("طلبات مرتجع في آخر تسعين يوماً (فودكس)", returns.returnOrders);
      f.count("منها ما قال الكاشير إنّ مكوّناتها هُدرت", returns.answered > 0 ? returns.wastedOrders : null);
      return { facts: f.facts, label: "يراجع الجرد والهدر" };
    },
  }),
  tool({
    name: "plan_items",
    title: "بنود الخطة",
    description: "بنود خطّتك مع صاحب المقهى: المفتوحة والمنجزة والمتروكة، بأفقها ومؤشّرها — لتتابعها.",
    parameters: { type: "object", properties: {} },
    args: noArgs,
    run: async () => {
      const items = await db.select().from(advisorPlanItems).orderBy(desc(advisorPlanItems.createdAt)).limit(40);
      const f = new FactList();
      if (items.length === 0) f.note("الخطّة", "لا بنود بعد");
      for (const i of items) f.note(`بند ${i.id} (${i.horizonDays} يوماً، ${i.status === "OPEN" ? "مفتوح" : i.status === "DONE" ? "أُنجز" : "تُرك"}، كُتب ${isoDay(i.createdAt)})`, `${i.title}${i.metric ? ` — يُقاس بـ: ${i.metric}` : ""}`);
      return { facts: f.facts, label: "يراجع الخطّة" };
    },
  }),
  tool({
    name: "save_plan_item",
    title: "كتابة بند في الخطة",
    writes: true,
    description: "اكتب بنداً في خطّة صاحب المقهى بعد أن يتّفق معك عليه أو يطلب خطّة: عنوانٌ فعليّ قصير، وتفصيل، وأفق 30 أو 60 أو 90 يوماً، والمؤشّر الذي يُقاس به.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "فعل محدّد قصير" },
        detail: { type: "string", description: "كيف يُنفَّذ، في سطرين أو ثلاثة" },
        horizon_days: { type: "integer", enum: [30, 60, 90] },
        metric: { type: "string", description: "ما يُقاس به التقدّم، مثل «متوسّط الطلب»" },
      },
      required: ["title", "horizon_days"],
    },
    args: z.object({
      title: z.string().trim().min(3).max(300),
      detail: z.string().trim().max(2000).optional(),
      horizon_days: z.coerce.number().refine((n) => n === 30 || n === 60 || n === 90),
      metric: z.string().trim().max(200).optional(),
    }),
    run: async (a, ctx) => {
      /* إعادةُ المحاولة تعيد الجولات من أوّلها — فالبندُ المفتوح بالعنوان نفسه لا يُكتب مرّتين */
      const [same] = await db.select({ id: advisorPlanItems.id }).from(advisorPlanItems)
        .where(and(eq(advisorPlanItems.status, "OPEN"), eq(advisorPlanItems.title, a.title))).limit(1);
      if (same) {
        const f = new FactList();
        f.note("في الخطّة من قبل", `${a.title} — ${same.id}`);
        return { facts: f.facts, label: "يراجع الخطّة" };
      }
      const [row] = await db.insert(advisorPlanItems).values({
        title: a.title, detail: a.detail ?? null, horizonDays: a.horizon_days, metric: a.metric ?? null,
        threadId: ctx.threadId, createdById: ctx.userId,
      }).returning({ id: advisorPlanItems.id });
      const f = new FactList();
      f.note("كُتب في الخطّة", `${a.title} (${a.horizon_days} يوماً) — ${row.id}`);
      return { facts: f.facts, label: "يكتب بنداً في الخطّة" };
    },
  }),
  tool({
    name: "update_plan_item",
    title: "تحديث بند في الخطة",
    writes: true,
    description: "غيّر حال بند في الخطّة حين يقول صاحب المقهى إنّه أنجزه أو تركه.",
    parameters: { type: "object", properties: { id: { type: "string" }, status: { type: "string", enum: ["OPEN", "DONE", "DROPPED"] } }, required: ["id", "status"] },
    args: z.object({ id: z.string().min(1).max(64), status: z.enum(["OPEN", "DONE", "DROPPED"]) }),
    run: async ({ id, status }) => {
      const rows = await db.update(advisorPlanItems).set({ status, updatedAt: new Date() }).where(eq(advisorPlanItems.id, id)).returning({ title: advisorPlanItems.title });
      const f = new FactList();
      f.note("حال البند", rows[0] ? `${rows[0].title}: ${status}` : "لا بند بهذا المعرّف");
      return { facts: f.facts, label: "يحدّث الخطّة" };
    },
  }),
];

/** الأدواتُ كما يراها النموذج لهذا الدور. */
export function advisorToolsFor(ctx: ToolContext): DeepseekTool[] {
  return TOOLS.filter((t) => !t.allowed || t.allowed(ctx)).map((t) => ({ name: t.name, description: t.description, parameters: t.parameters }));
}

/** أدواتُ القراءة وحدها — ما يُعطى لمن يربط Claude بالدفاتر. */
export function readingToolsFor(ctx: ToolContext): { name: string; title: string; description: string; parameters: Record<string, unknown> }[] {
  return TOOLS.filter((t) => !t.writes && (!t.allowed || t.allowed(ctx)))
    .map((t) => ({ name: t.name, title: t.title, description: t.description, parameters: t.parameters }));
}

/** ينفّذ أداةً طلبها النموذج — والمعاملاتُ تُفحَص هنا؛ ما لا يُفهم يُقال له لا يُرمى. */
export async function runAdvisorTool(name: string, rawArgs: string, ctx: ToolContext): Promise<ToolResult> {
  const spec = TOOLS.find((t) => t.name === name);
  const f = new FactList();
  if (!spec || (spec.allowed && !spec.allowed(ctx))) {
    f.note("خطأ", `لا أداة باسم ${name} متاحة`);
    return { facts: f.facts, label: "يبحث", failed: true };
  }
  let parsed: unknown;
  try { parsed = JSON.parse(rawArgs || "{}"); } catch { parsed = null; }
  const args = spec.args.safeParse(parsed);
  if (!args.success) {
    f.note("خطأ في المعاملات", args.error.issues.map((i) => i.message).join("، "));
    return { facts: f.facts, label: "يعيد السؤال", failed: true };
  }
  try {
    return await (spec.run as (a: unknown, c: ToolContext) => Promise<ToolResult>)(args.data, ctx);
  } catch (e) {
    console.error(`[advisor] ${name}:`, (e as Error).message);
    f.note("تعذّرت القراءة", "لم تُقرأ هذه البيانات الآن — قل ذلك ولا تخمّن رقمها");
    return { facts: f.facts, label: "تعذّرت قراءة مصدر", failed: true };
  }
}

/** شهرٌ افتراضيّ تُطلب أدواتُه حين لا يسمّي صاحبُ المقهى شهراً: آخرُ شهرٍ انتهى. */
export function lastFinishedMonth(): string {
  const now = currentMonthRiyadh();
  const [y, m] = now.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}
