/**
 * «النموّ» — هل أبيع أكثر أم أقلّ؟ أين ذهب الفرق؟ وهل نفع ما جرّبتُه؟
 *
 * المصدرُ طلباتُ فودكس كما تقرؤها «المبيعات» والنبض: ما دفعه الزبائن بعد المرتجع وبلا مشروبات
 * الموظّفين. والحكمُ على المبيعات أسبوعيّ (آخرُ سبتٍ اكتمل) فلا يتبدّل كلَّ صباح ولا يختلف بين
 * الرئيسيّة والطابور والصفحة؛ والتجاربُ تُقاس حتى آخر يومٍ اكتمل. ويومٌ لم تُختم مزامنتُه بعده لا
 * يُعدّ مكتملاً — وإلّا قيل «نزلت المبيعات» لأنّ فودكس توقّف.
 */
import { cache } from "react";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { decimalToMilli } from "@/lib/inventory/units";
import { WINDOW_DAYS, type Cell } from "@/lib/growth/cube";
import {
  MAX_AFTER_DAYS, inScope, measure, newHours, scopeWeeks, staying, type HourShift, type Measured, type Scope,
} from "@/lib/growth/experiment";
import { OPENING_DAYS, buildTrend, lastCompleteWeekEnd, type Trend } from "@/lib/growth/trend";
import { businessDayOf } from "@/lib/pulse";
import { addDays, daysBetween, hourInRiyadh, todayInRiyadh } from "@/lib/riyadh-time";
import { serviceSpeed } from "@/lib/finance/performance";
import { MIN_TIMED, waitView, type DatedSample, type WaitView } from "@/lib/growth/wait";
import { CUSTOMER_ORDERS } from "./customer-order";
import { listExperiments, type Experiment } from "./experiment.service";
import { loadPrepSamples } from "./performance.service";
import type { Conn } from "./types";

export interface SalesCube {
  cells: Cell[];
  /** آخرُ يوم عملٍ اكتمل **وقُرئ كلُّه**. */
  lastDay: string;
  /** آخرُ سبتٍ اكتمل — عنده يُحكم على المبيعات. */
  weekEnd: string;
}

/** `null` لا طلباتَ مقروءة أو لم تُختم مزامنةٌ قطّ — «غير معروف» لا «صفر». */
async function readCube(now: Date, conn: Conn): Promise<SalesCube | null> {
  const [rows, sync] = await Promise.all([
    conn.execute<{ day: string; hour: number; paid: string; orders: number }>(sql`
      select o.business_date as day, extract(hour from o.opened_at at time zone 'Asia/Riyadh')::int as hour,
             coalesce(sum(p.amount_minor) filter (where p.method_type <> 5), 0)::bigint as paid,
             ${CUSTOMER_ORDERS} as orders
        from foodics_orders o join foodics_order_payments p on p.order_id = o.id
       where o.status in (4, 5) and o.opened_at is not null
       group by 1, 2 order by 1, 2
    `),
    conn.execute<{ at: string | null }>(sql`
      select max(finished_at)::text as at from foodics_sync_runs where status = 'OK'
    `),
  ]);
  const at = sync.rows[0]?.at ? new Date(sync.rows[0].at) : null;
  if (rows.rows.length === 0 || !at) return null;
  const read = at < now ? at : now;
  const businessDay = businessDayOf(todayInRiyadh(read), hourInRiyadh(read), addDays);
  return {
    cells: rows.rows.map((r) => ({ day: r.day, hour: Number(r.hour), orders: Number(r.orders), paidMinor: Number(r.paid) })),
    lastDay: addDays(businessDay, -1),
    weekEnd: lastCompleteWeekEnd(businessDay),
  };
}

/*
  الشبكةُ نحو أربعة آلاف صفّ، وما مضى منها لا يتغيّر إلّا بمرتجعٍ نادر. فتُحفظ ربعَ ساعةٍ في ذاكرة
  الخادم: الرئيسيّةُ والعدّادُ وكلُّ تنقّلٍ يقرؤها، ولا يُنقل كلَّ مرّةٍ من القاعدة ما لم يتبدّل.
*/
const CUBE_TTL_MS = 15 * 60_000;
let memo: { at: number; value: Promise<SalesCube | null> } | null = null;

export async function loadCube(now = new Date(), conn: Conn = db): Promise<SalesCube | null> {
  if (conn !== db) return readCube(now, conn);
  const t = now.getTime();
  if (memo && t - memo.at < CUBE_TTL_MS && t >= memo.at) return memo.value;
  const mine = { at: t, value: readCube(now, conn) };
  memo = mine;
  mine.value.catch(() => { if (memo === mine) memo = null; });
  return mine.value;
}

export const loadTrendOnce = cache(async (): Promise<Trend | null> => {
  const cube = await loadCube();
  return cube ? buildTrend(cube.cells, cube.weekEnd) : null;
});

/* ─────────────────────────── التجارب ─────────────────────────── */

export interface ExperimentView extends Experiment {
  measured: Measured;
  /** أسابيعُ وقتها: أربعةٌ قبلها ثمّ ما بعدها. */
  weeks: ReturnType<typeof scopeWeeks>;
  staying: ReturnType<typeof staying>;
}

/** ساعاتٌ لاحظها النظام ولم يسجّلها أحد. */
export interface NoticedView extends HourShift {
  measured: Measured;
  weeks: ReturnType<typeof scopeWeeks>;
  staying: ReturnType<typeof staying>;
}

function judged(cube: SalesCube, scope: Scope, startedOn: string, endedOn: string | null) {
  const weeks = scopeWeeks(cube.cells, scope, startedOn, endedOn && endedOn < cube.lastDay ? endedOn : cube.lastDay);
  return { measured: measure(cube.cells, scope, startedOn, endedOn, cube.lastDay), weeks, staying: staying(weeks) };
}

const viewOf = (cube: SalesCube, e: Experiment): ExperimentView => ({ ...e, ...judged(cube, e, e.startedOn, e.endedOn) });

/** التجاربُ المسجّلة بأثرها — للطابور والمستشار، بلا بقيّة الصفحة. */
export async function loadExperimentViews(): Promise<ExperimentView[]> {
  const [cube, list] = await Promise.all([loadCube(), listExperiments()]);
  return cube ? list.map((e) => viewOf(cube, e)) : [];
}

/** ساعةٌ ملحوظة يغطّيها ما سُجّل: يومُ بدءٍ قريبٌ وساعاتٌ تتقاطع — لا تُعرض مرّتين. */
function isRecorded(shift: HourShift, list: readonly Experiment[]): boolean {
  return list.some((e) => Math.abs(daysBetween(e.startedOn, shift.startedOn)) <= 14
    && shift.scope.weekdays.some((w) => shift.scope.hourFrom !== null
      && inScope({ day: weekdaySample(w), hour: shift.scope.hourFrom }, e)));
}

/** يومٌ ما من هذا اليوم من الأسبوع — ٤ يناير ٢٠٢٦ أحد. */
const weekdaySample = (weekday: number) => addDays("2026-01-04", weekday);

/* ─────────────────────────── العلاماتُ الحيويّة ─────────────────────────── */

export interface Vitals {
  /** أصنافٌ في الطلب بالمِلّي (٢٫٠٨ ← 2080) — `null` لا أسطرَ مقروءة. */
  itemsPerOrderMilli: number | null;
  /** تسعةُ أعشار الطلبات تجهز قبله، بالثواني — `null` لا أوقاتَ مقروءة. وتعريفُه تعريفُ «الأداء» (`serviceSpeed`). */
  slowTenthSec: number | null;
}

async function loadVitals(windows: readonly { from: string; to: string }[], conn: Conn): Promise<(Vitals & { samples: DatedSample[] })[]> {
  return Promise.all(windows.map(async ({ from, to }) => {
    const [lines, samples] = await Promise.all([
      conn.execute<{ qty: string | null; orders: number }>(sql`
        select sum(l.quantity)::text as qty, count(distinct s.id)::int as orders
          from sale_lines l join sales s on s.id = l.sale_id
         where s.business_date >= ${from} and s.business_date <= ${to} and not s.is_void
           and not l.is_modifier and not l.is_refund and not l.is_void and not l.is_complimentary
      `),
      loadPrepSamples(from, to, conn),
    ]);
    const qty = decimalToMilli(lines.rows[0]?.qty ?? "");
    const orders = Number(lines.rows[0]?.orders ?? 0);
    const speed = serviceSpeed(samples);
    return {
      itemsPerOrderMilli: qty === null || orders === 0 ? null : Math.round(qty / orders),
      slowTenthSec: speed.measured >= MIN_TIMED ? speed.p90Sec : null,
      samples,
    };
  }));
}

/* ─────────────────────────── الأصناف ─────────────────────────── */

export interface ItemMove { key: string; name: string; nowMilli: number; beforeMilli: number; deltaMinor: number }

export interface NewItem {
  key: string;
  name: string;
  firstDay: string;
  totalMilli: number;
  totalMinor: number;
  /** المباعُ في الأسبوع: أوّلُ أسبوعين، وآخرُ أسبوعين — `null` دون أربعة أسابيع. */
  firstWeeklyMilli: number;
  lastWeeklyMilli: number | null;
  /** ما بيع بعد آخر أسبوعٍ تامّ — صنفٌ غاب ثمّ عاد هذا الأسبوع لم «يتوقّف». */
  sinceMilli: number;
}

/** صنفٌ أوّلُ بيعه في عشرة أسابيع — بعدها ليس جديداً. */
const NEW_ITEM_DAYS = 70;
/** دونه تجربةُ كاشيرٍ لا صنف. */
const NEW_ITEM_MIN_MILLI = 10_000;

async function loadItems(now: { from: string; to: string }, before: { from: string; to: string }, opened: string, conn: Conn) {
  const rows = (await conn.execute<{
    key: string; name: string; first_day: string; now_qty: string; before_qty: string; now_minor: string; before_minor: string; qty: string; minor: string;
  }>(sql`
    select coalesce(l.pos_product_id, 'desc:' || l.description) as key,
           coalesce(max(pp.name), max(l.description)) as name,
           min(s.business_date)::text as first_day,
           coalesce(sum(l.quantity) filter (where s.business_date >= ${now.from}), 0)::text as now_qty,
           coalesce(sum(l.quantity) filter (where s.business_date >= ${before.from} and s.business_date <= ${before.to}), 0)::text as before_qty,
           coalesce(sum(l.line_total_minor) filter (where s.business_date >= ${now.from}), 0)::bigint as now_minor,
           coalesce(sum(l.line_total_minor) filter (where s.business_date >= ${before.from} and s.business_date <= ${before.to}), 0)::bigint as before_minor,
           sum(l.quantity)::text as qty, sum(l.line_total_minor)::bigint as minor
      from sale_lines l join sales s on s.id = l.sale_id
      left join pos_products pp on pp.id = l.pos_product_id
     where s.business_date <= ${now.to} and not s.is_void
       and not l.is_modifier and not l.is_refund and not l.is_void and not l.is_complimentary
     group by 1
  `)).rows.map((r) => ({
    key: r.key, name: r.name, firstDay: r.first_day,
    nowMilli: decimalToMilli(r.now_qty) ?? 0, beforeMilli: decimalToMilli(r.before_qty) ?? 0,
    deltaMinor: Number(r.now_minor) - Number(r.before_minor),
    totalMilli: decimalToMilli(r.qty) ?? 0, totalMinor: Number(r.minor),
  }));

  const newFrom = [addDays(now.to, -(NEW_ITEM_DAYS - 1)), addDays(opened, OPENING_DAYS)].sort()[1];
  const fresh = rows.filter((r) => r.firstDay >= newFrom && r.totalMilli >= NEW_ITEM_MIN_MILLI);
  const newKeys = new Set(fresh.map((r) => r.key));
  const daily = fresh.length === 0 ? [] : (await conn.execute<{ key: string; day: string; qty: string }>(sql`
    select coalesce(l.pos_product_id, 'desc:' || l.description) as key, s.business_date::text as day, sum(l.quantity)::text as qty
      from sale_lines l join sales s on s.id = l.sale_id
     where s.business_date >= ${newFrom} and not s.is_void
       and not l.is_modifier and not l.is_refund and not l.is_void and not l.is_complimentary
       and coalesce(l.pos_product_id, 'desc:' || l.description) in (${sql.join(fresh.map((f) => sql`${f.key}`), sql`, `)})
     group by 1, 2
  `)).rows;
  const newItems: NewItem[] = fresh.map((f) => {
    const mine = daily.filter((d) => d.key === f.key);
    const weekly = (from: string, to: string) => Math.round(mine.filter((d) => d.day >= from && d.day <= to).reduce((s, d) => s + (decimalToMilli(d.qty) ?? 0), 0) / 2);
    return {
      key: f.key, name: f.name, firstDay: f.firstDay, totalMilli: f.totalMilli, totalMinor: f.totalMinor,
      firstWeeklyMilli: weekly(f.firstDay, addDays(f.firstDay, 13)),
      lastWeeklyMilli: daysBetween(f.firstDay, now.to) + 1 >= 28 ? weekly(addDays(now.to, -13), now.to) : null,
      sinceMilli: mine.filter((d) => d.day > now.to).reduce((s, d) => s + (decimalToMilli(d.qty) ?? 0), 0),
    };
  }).sort((a, b) => b.totalMinor - a.totalMinor);

  /* الجديدُ «زاد» بحكم أنّه لم يكن — له قسمُه، فلا يزاحم ما تحرّك فعلاً */
  const moved = rows.filter((r) => !newKeys.has(r.key) && (r.nowMilli > 0 || r.beforeMilli > 0)).map(({ key, name, nowMilli, beforeMilli, deltaMinor }): ItemMove => ({ key, name, nowMilli, beforeMilli, deltaMinor }));
  return {
    newItems,
    fell: moved.filter((m) => m.deltaMinor < 0).sort((a, b) => a.deltaMinor - b.deltaMinor).slice(0, 5),
    rose: moved.filter((m) => m.deltaMinor > 0).sort((a, b) => b.deltaMinor - a.deltaMinor).slice(0, 5),
  };
}

/* ─────────────────────────── الصفحة ─────────────────────────── */

export interface GrowthView {
  trend: Trend;
  lastDay: string;
  vitals: { now: Vitals; before: Vitals; best: Vitals };
  /** الانتظارُ في الأوقات التي تفسّر الفرق، وأين زاد من اليوم. */
  wait: WaitView;
  experiments: ExperimentView[];
  noticed: NoticedView[];
  newItems: NewItem[];
  fell: ItemMove[];
  rose: ItemMove[];
}

/** `null` لا يكفي ما قُرئ لمقارنة أربعة أسابيع بأربعة. */
export async function loadGrowth(now = new Date(), conn: Conn = db): Promise<GrowthView | null> {
  const [cube, list] = await Promise.all([loadCube(now, conn), listExperiments(conn)]);
  const trend = cube ? buildTrend(cube.cells, cube.weekEnd) : null;
  if (!cube || !trend) return null;
  const [vitals, items] = await Promise.all([
    loadVitals([trend.now, trend.before, trend.best], conn),
    loadItems(trend.now, trend.before, cube.cells[0].day, conn),
  ]);
  return {
    trend, lastDay: cube.lastDay,
    vitals: { now: vitals[0], before: vitals[1], best: vitals[2] },
    wait: waitView(trend, vitals[0].samples, vitals[1].samples),
    experiments: list.map((e) => viewOf(cube, e)),
    noticed: newHours(cube.cells, trend.peakWeekdays, cube.lastDay)
      .filter((h) => !isRecorded(h, list))
      .map((h) => ({ ...h, ...judged(cube, h.scope, h.startedOn, null) })),
    ...items,
  };
}

/* ─────────────────────────── الطابور ─────────────────────────── */

export interface GrowthAttention {
  slide: Trend | null;
  /** تجاربُ اكتمل قياسُها ولم تُحسم. */
  ready: { id: string; title: string; measured: Measured }[];
}

/**
 * ما يستحقّ قراراً: مبيعاتٌ تنزل **ولا شيءَ يُجرَّب** — فمن بدأ تجربةً فعل ما عليه وينتظر حكمَها؛
 * وتجربةٌ اكتمل قياسُها (ثمانيةُ أسابيع، أو أثرٌ واضح بعد أربعة) ولم يُقل أتُبقى أم تُوقَف.
 */
export async function loadGrowthAttention(): Promise<GrowthAttention> {
  const [trend, views] = await Promise.all([loadTrendOnce(), loadExperimentViews()]);
  const cube = await loadCube();
  const running = cube !== null && views.some((e) => e.decision === null && e.endedOn === null && daysBetween(e.startedOn, cube.lastDay) < MAX_AFTER_DAYS);
  const slides = trend !== null && (trend.direction === "FALLING" || (trend.slide && trend.direction !== "RISING"));
  return {
    slide: slides && !running ? trend : null,
    ready: views.filter((e) => {
      if (e.decision !== null || e.measured.verdict === "RUNNING" || e.measured.verdict === "UNKNOWN") return false;
      const days = e.measured.effect?.days ?? 0;
      return days >= MAX_AFTER_DAYS || e.endedOn !== null || (days >= WINDOW_DAYS && e.measured.verdict !== "NONE");
    }).map((e) => ({ id: e.id, title: e.title, measured: e.measured })),
  };
}
