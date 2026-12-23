/**
 * المشترى والمباع والمتوقَّع متبقّياً — يجمع لكلّ صنف مخزونٍ ما يحتاجه `stock-balance.ts`.
 *
 * يُحمَّل كلُّ شيءٍ **منذ البداية حتى آخر المدّة** مرّةً واحدة ويُكتب دفترُ أيّامٍ لكلّ صنف
 * (`dayBook`)، ثمّ يُجمَع منه أيُّ مدًى: المدّةُ المعروضة، ومنذ البداية حتى آخرها (للمتوقَّع)،
 * وحتى يوم عدّ الصنف (للضائع). الاستهلاكُ من `computeConsumption` والمشترياتُ من
 * `summarisePurchases` — لا معادلةَ ثانية. ووحدةُ كلّ صنفٍ وعبوتُه من كتالوج فودكس المستورَد.
 *
 * والمعدودُ **آخرُ عدٍّ يُصدَّق لكلّ صنف** (`shelf.ts`) لا عدُّ آخر ليلةٍ وحده: صنفٌ فاته الجردُ
 * الأخير كان «لم يُعدّ»، وكيسٌ كُتب «٩٬٠٠٠» وهو تسعون كان مخزوناً بأربعة آلاف ريال.
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { ingredientCanonical } from "@/lib/foodics/stock";
import { INVENTORY_TX_POSTED } from "@/lib/foodics/types";
import { products } from "@/db/schema";
import { computeConsumption, recipeFix, type SoldLineInput } from "@/lib/inventory/consumption";
import { summarisePurchases, varianceCostMinor, type PurchaseLineInput } from "@/lib/inventory/purchases";
import { indexRecipeVersions, withTodaysQuantities } from "@/lib/inventory/recipe";
import { USE_STEP_DAYS, lastCountAgainstUsual, learnUse, type UseStep } from "@/lib/inventory/real-use";
import { sameUnitFamily, toCanonical } from "@/lib/inventory/units";
import { DayMoves, SHELF_REACH_DAYS, shelfAt, type CountPoint, type Shelf } from "@/lib/finance/shelf";
import { buildBalanceItem, COVER_WINDOW_DAYS, DORMANT_DAYS, totalBalance, unitCostSuspect, coverWindowDays, type BalanceItem, type BalanceTotals, type RangeFigures } from "@/lib/finance/stock-balance";
import { addDays, daysBetween, monthEndDay, todayInRiyadh } from "@/lib/riyadh-time";
import { RECENT_USE_DAYS, staleFoodicsCosts, USE_WINDOW_DAYS, type StaleFoodicsCost } from "@/lib/inventory/foodics-cost";
import type { StoredUnit } from "@/lib/unit-conversion";
import { catalogCosts, latestInvoiceUnitCosts, loadPurchaseLines, loadSoldForReport } from "./inventory.service";
import { loadRates } from "./profit.service";
import { loadRecipeVersions } from "./recipe.service";
import { loadCountDays, loadCountHistory, type CountSource } from "./stock-flow.service";
import type { Conn } from "./types";
import { untilCommit } from "@/lib/until-commit";

/** قبل أوّل فاتورةٍ وأوّل بيع — «منذ البداية». */
const BEGINNING = "2020-01-01";
/** «مبيعات» في حركات مخزون فودكس. */
const SOLD_MOVE = 8;
/** ما يُقرأ من العدّ لتُعرف عادةُ الصرف: تسعةُ جرودٍ أسبوعيّة ومهلة. */
const USE_REACH_DAYS = 77;

export interface StockBalance {
  /** المدّةُ المعروضة — `from` فارغٌ لـ«كلّ الوقت». */
  from: string | null;
  to: string;
  firstDay: string | null;
  countDay: string | null;
  countSource: CountSource | null;
  items: BalanceItem[];
  totals: BalanceTotals;
  /** مبيعاتٌ لم تدخل الاستهلاك (بلا وصفة) في المدّة. */
  salesWithoutRecipeMinor: number;
  /** بنودُ فواتيرنا في المدّة التي لم تُربَط بصنف — قيمتُها. */
  unlinkedInvoiceMinor: number;
  /** لصنفٍ واحد إن طُلب: شهراً بشهر. */
  trend: { month: string; purchasedMilli: number | null; soldMilli: number | null; expectedMilli: number | null }[];
}

interface Loaded {
  stock: { id: string; name: string; baseUnit: StoredUnit; sku: string | null; packMilli: number | null }[];
  sold: SoldLineInput[];
  bought: PurchaseLineInput[];
  foodics: { sku: string; day: string; milli: number; minor: number }[];
  waste: { productId: string; day: string; canonical: number }[];
  versions: ReturnType<typeof indexRecipeVersions>;
  /** الوصفاتُ بكمّيّاتها اليوم — بها تُقاس عادةُ الصرف (`real-use.ts`). */
  versionsToday: ReturnType<typeof indexRecipeVersions>;
  /** ما سجّله فودكس في وقته مصروفاً من كلّ صنف، من أوّل يومٍ حتى آخر المدّة — بمِلّي الصنف. `null` وحدةٌ لا تُفهم. */
  recorded: ReadonlyMap<string, number | null>;
  /** ما زادته الوصفاتُ القديمة على كمّيّاتها اليوم. */
  recipeFix: ReadonlyMap<string, number>;
  reached: Set<string>;
  everLinked: Set<string>;
}

/** ما جرى لصنفٍ في يوم — وحداتُه مِلّي معياريّ، ومجموعُ أيّامه مجموعُ المدّة بالضبط. */
interface DayEntry {
  invoicesMilli: number; invoicesMinor: number; unmeasured: boolean;
  foodicsMilli: number; foodicsMinor: number;
  soldMilli: number; staffMilli: number; soldUnit: StoredUnit | null; conflict: boolean;
  /** ما بيع بكمّيّات الوصفة اليوم — في مدّة `USE_REACH_DAYS` وحدها. */
  todayMilli: number;
  wasteMilli: number;
}
type DayBook = Map<string, Map<string, DayEntry>>;

function dayBook(data: Loaded, to: string): DayBook {
  const book: DayBook = new Map(data.stock.map((p) => [p.id, new Map<string, DayEntry>()]));
  const at = (productId: string, day: string): DayEntry | null => {
    const mine = book.get(productId);
    if (!mine) return null;
    let entry = mine.get(day);
    if (!entry) {
      entry = { invoicesMilli: 0, invoicesMinor: 0, unmeasured: false, foodicsMilli: 0, foodicsMinor: 0, soldMilli: 0, staffMilli: 0, soldUnit: null, conflict: false, todayMilli: 0, wasteMilli: 0 };
      mine.set(day, entry);
    }
    return entry;
  };
  const groupByDay = <T>(rows: readonly T[], dayOf: (row: T) => string): Map<string, T[]> => {
    const out = new Map<string, T[]>();
    for (const row of rows) { const list = out.get(dayOf(row)); if (list) list.push(row); else out.set(dayOf(row), [row]); }
    return out;
  };
  const useFrom = addDays(to, -USE_REACH_DAYS);
  for (const [day, lines] of groupByDay(data.sold, (l) => l.businessDate)) {
    const then = computeConsumption(lines, data.versions).byIngredient;
    for (const used of then.values()) {
      const e = at(used.productId, day);
      if (!e) continue;
      e.soldMilli += used.canonicalMilli; e.staffMilli += used.fromComplimentaryMilli; e.soldUnit = used.unit; e.conflict = used.unitConflict !== null;
    }
    if (day < useFrom) continue;
    for (const used of (data.versionsToday === data.versions ? then : computeConsumption(lines, data.versionsToday).byIngredient).values()) {
      const e = at(used.productId, day);
      if (e) e.todayMilli += used.canonicalMilli;
    }
  }
  const baseUnitOf = new Map(data.stock.map((p) => [p.id, p.baseUnit] as const));
  for (const [day, lines] of groupByDay(data.bought, (l) => l.invoiceDate)) {
    const ours = summarisePurchases(lines, (id) => baseUnitOf.get(id) ?? null);
    for (const [id, p] of ours.byProduct) { const e = at(id, day); if (e) { e.invoicesMilli += p.canonicalMilli; e.invoicesMinor += p.knownCostMinor; } }
    for (const g of ours.gaps) if (g.productId && g.reason !== "UNLINKED_PRODUCT") { const e = at(g.productId, day); if (e) e.unmeasured = true; }
  }
  const idBySku = new Map(data.stock.flatMap((p) => (p.sku ? [[p.sku, p.id] as const] : [])));
  for (const f of data.foodics) { const id = idBySku.get(f.sku); const e = id ? at(id, f.day) : null; if (e) { e.foodicsMilli += f.milli; e.foodicsMinor += f.minor; } }
  for (const w of data.waste) { const e = at(w.productId, w.day); if (e) e.wasteMilli += w.canonical; }
  return book;
}

function figuresOf(data: Loaded, book: DayBook, p: Loaded["stock"][number], from: string, to: string): RangeFigures {
  let invoicesMilli = 0, invoicesMinor = 0, foodicsMilli = 0, foodicsMinor = 0, soldMilli = 0, staffMilli = 0, wasteMilli = 0;
  let unmeasured = false, conflict = false;
  let unit: StoredUnit | null = null;
  for (const [day, e] of book.get(p.id) ?? []) {
    if (day < from || day > to) continue;
    invoicesMilli += e.invoicesMilli; invoicesMinor += e.invoicesMinor; unmeasured ||= e.unmeasured;
    foodicsMilli += e.foodicsMilli; foodicsMinor += e.foodicsMinor;
    soldMilli += e.soldMilli; staffMilli += e.staffMilli; wasteMilli += e.wasteMilli;
    if (e.soldUnit !== null) { conflict ||= e.conflict || (unit !== null && !sameUnitFamily(unit, e.soldUnit)); unit = e.soldUnit; }
  }
  return {
    invoicesMilli: data.everLinked.has(p.id) && !unmeasured ? invoicesMilli : null,
    invoicesMinor,
    /* مِلّي‑وحدةِ‑تخزين × عبوةُ الكتالوج ÷ ألف = مِلّي وحدةِ الأساس */
    foodicsMilli: p.sku && p.packMilli !== null ? toCanonical(Math.round((foodicsMilli * p.packMilli) / 1000), p.baseUnit) : null,
    foodicsMinor,
    soldMilli: unit !== null ? (conflict ? null : soldMilli) : data.reached.has(p.id) ? 0 : null,
    staffMilli, wasteMilli,
  };
}

/**
 * آخرُ عدٍّ يُصدَّق لكلّ صنف. والشراءُ هنا **أكملُ المصدرين** (الفواتير أو فودكس) كسائر الصفحة: كرتونٌ
 * أُدخل في فودكس ولم تُربط فاتورتُه يفسّر قفزةَ العدّ، فلا يُتّهم عدٌّ صحيح.
 */
function lastShelves(data: Loaded, book: DayBook, counts: ReadonlyMap<string, CountPoint[]>, rates: ReadonlyMap<string, number>, to: string): Map<string, Shelf> {
  const out = new Map<string, Shelf>();
  for (const p of data.stock) {
    const mine = counts.get(p.id);
    if (!mine) continue;
    const [ours, theirs] = [new DayMoves(), new DayMoves()];
    for (const [day, e] of book.get(p.id) ?? []) {
      const out = e.conflict ? 0 : e.soldMilli + e.wasteMilli;
      ours.add(p.id, day, e.invoicesMilli - out);
      theirs.add(p.id, day, (p.packMilli === null ? 0 : toCanonical(Math.round((e.foodicsMilli * p.packMilli) / 1000), p.baseUnit)) - out);
    }
    const rate = rates.get(p.id) ?? null;
    const shelf = shelfAt(to, {
      counts: mine, seenBefore: true, firstPurchase: null,
      netMove: (a, b) => Math.max(ours.net(p.id, a, b) ?? 0, theirs.net(p.id, a, b) ?? 0),
    }, (milli) => varianceCostMinor(milli, rate, p.baseUnit));
    if (shelf) out.set(p.id, shelf);
  }
  return out;
}

/** المشترى حتى نهاية يومٍ من أكمل المصدرين، بمِلّي الصنف. تراكميٌّ: فاتورةٌ أُدخلت في فودكس بعد يومها لا تُعدّ مرّتين. */
function boughtThrough(p: Loaded["stock"][number], entries: ReadonlyMap<string, DayEntry>, to: string): number {
  let ours = 0, theirs = 0;
  for (const [day, e] of entries) if (day <= to) { ours += e.invoicesMilli; theirs += e.foodicsMilli; }
  return Math.max(ours, p.packMilli === null ? 0 : toCanonical(Math.round((theirs * p.packMilli) / 1000), p.baseUnit));
}

/** المددُ بين جرود الصنف في `USE_REACH_DAYS`، وما خرج في كلٍّ منها وما تقوله الوصفات — مادّةُ `learnUse`. */
function useSteps(p: Loaded["stock"][number], entries: ReadonlyMap<string, DayEntry>, counts: readonly CountPoint[], to: string): UseStep[] {
  const since = addDays(to, -USE_REACH_DAYS);
  /* عدٌّ جزئيّ بعد يومين من سابقه يُتجاوز إلى الذي يليه — فلا يضيع أسبوعُه كلُّه */
  const mine = counts.filter((c) => c.day >= since && c.day <= to)
    .reduce<CountPoint[]>((kept, c) => (kept.length > 0 && daysBetween(kept[kept.length - 1].day, c.day) < USE_STEP_DAYS.min ? kept : [...kept, c]), []);
  return mine.slice(1).flatMap((close, i) => {
    const open = mine[i];
    const from = addDays(open.day, 1);
    let recipeMilli = 0, wasteMilli = 0;
    for (const [day, e] of entries) {
      if (day < from || day > close.day) continue;
      /* شراءٌ لا تُعرف كمّيّتُه أو وحدتان لا تجتمعان: لا يُقاس بهذه المدّة */
      if (e.unmeasured || e.conflict) return [];
      recipeMilli += e.todayMilli; wasteMilli += e.wasteMilli;
    }
    const boughtMilli = boughtThrough(p, entries, close.day) - boughtThrough(p, entries, open.day);
    return [{ from, to: close.day, days: daysBetween(open.day, close.day), leftMilli: open.milli + boughtMilli - wasteMilli - close.milli, recipeMilli }];
  });
}

async function load(to: string, conn: Conn): Promise<Loaded> {
  const [stock, versions, purchases, foodics, waste, linked, recorded] = await Promise.all([
    conn.select({ id: products.id, name: products.nameAr, baseUnit: products.baseUnit, sku: products.foodicsItemSku, packMilli: products.catalogPackMilli })
      .from(products).where(and(eq(products.isStockItem, true), eq(products.isActive, true))),
    loadRecipeVersions(conn),
    loadPurchaseLines(BEGINNING, to, conn),
    conn.execute<{ sku: string; day: string; milli: string; minor: string }>(sql`
      select i.sku, p.business_date as day,
             sum(case when p.type = 4 then -i.quantity_milli else i.quantity_milli end)::text as milli,
             sum(case when p.type = 4 then -i.cost_minor else i.cost_minor end)::text as minor
        from foodics_purchase_items i join foodics_purchases p on p.id = i.purchase_id
       where i.sku is not null and p.business_date <= ${to}
         and p.status = ${INVENTORY_TX_POSTED}
       group by i.sku, p.business_date
    `),
    conn.execute<{ product_id: string; day: string; quantity_milli: string; unit: StoredUnit }>(sql`
      select product_id, occurred_on as day, quantity_milli::text, unit::text as unit
        from waste_records where voided_at is null and occurred_on <= ${to}
    `),
    conn.execute<{ product_id: string }>(sql`select distinct product_id from supplier_products where product_id is not null`),
    conn.execute<{ sku: string; unit: string | null; milli: string; unknown: number }>(sql`
      select sku, ingredient_unit as unit, sum(ingredient_milli)::text as milli, count(*) filter (where ingredient_milli is null)::int as unknown
        from foodics_item_moves where kind = ${SOLD_MOVE} and business_date <= ${to}
       group by sku, ingredient_unit
    `),
  ]);
  const sold = await loadSoldForReport(BEGINNING, to, versions, conn);
  const today = withTodaysQuantities(versions);
  const index = indexRecipeVersions(versions);
  const bySku = new Map(stock.flatMap((p) => (p.sku ? [[p.sku, p] as const] : [])));
  const seen = new Map<string, number | null>();
  for (const r of recorded.rows) {
    const p = bySku.get(r.sku);
    if (!p) continue;
    const milli = r.unknown > 0 ? null : ingredientCanonical(Number(r.milli), r.unit, p.baseUnit);
    const sum = seen.get(p.id);
    seen.set(p.id, sum === null || milli === null ? null : (sum ?? 0) + milli);
  }
  return {
    stock: stock.map((p) => ({ ...p, packMilli: p.packMilli === null ? null : Number(p.packMilli) })),
    sold, bought: purchases.inPeriod,
    foodics: foodics.rows.map((r) => ({ sku: r.sku, day: r.day, milli: Number(r.milli), minor: Number(r.minor) })),
    waste: waste.rows.map((w) => ({ productId: w.product_id, day: w.day, canonical: toCanonical(Number(w.quantity_milli), w.unit) })),
    versions: index,
    versionsToday: today === versions ? index : indexRecipeVersions(today),
    recipeFix: recipeFix(sold, versions),
    recorded: seen,
    reached: new Set(versions.flatMap((v) => v.ingredients.map((g) => g.productId))),
    everLinked: new Set(linked.rows.map((r) => r.product_id)),
  };
}

/**
 * ميزانُ الأصناف لشهرٍ (`YYYY-MM`) أو لكلّ الوقت (`null`). و`trendFor` يطلب لصنفٍ واحد
 * أشهرَه واحداً واحداً من البيانات نفسِها المحمَّلة.
 */
export async function loadStockBalance(month: string | null, opts: BalanceOptions = {}, conn: Conn = db): Promise<StockBalance> {
  return conn === db ? balanceUntilCommit(JSON.stringify([month, opts])) : readStockBalance(month, opts, conn);
}

interface BalanceOptions { trendFor?: string; months?: readonly string[] }

const balanceUntilCommit = untilCommit((key) => {
  const [month, opts] = JSON.parse(key) as [string | null, BalanceOptions];
  return readStockBalance(month, opts, db);
});

async function readStockBalance(month: string | null, opts: BalanceOptions, conn: Conn): Promise<StockBalance> {
  const today = todayInRiyadh();
  const monthEnd = month ? monthEndDay(month) : today;
  const to = monthEnd < today ? monthEnd : today;
  const from = month ? `${month}-01` : null;
  const data = await load(to, conn);

  const days = await loadCountDays(conn);
  const countDay = [...new Set([...days.ours, ...days.foodics])].filter((d) => d <= to).sort().pop() ?? null;
  const bySku = new Map(data.stock.flatMap((p) => (p.sku ? [[p.sku, { id: p.id, baseUnit: p.baseUnit }] as const] : [])));
  const reach = countDay ? addDays(countDay, -Math.max(SHELF_REACH_DAYS, USE_REACH_DAYS)) : null;
  const [counts, rates] = await Promise.all([
    /* حتى آخر المدّة: تصحيحُ صنفٍ أو اثنين بعد الجرد أحدثُ منه */
    reach ? loadCountHistory(reach, to, bySku, conn) : null,
    loadRates(to, new Map(data.stock.map((p) => [p.id, p.baseUnit] as const)), conn),
  ]);

  const book = dayBook(data, to);
  /* تصديقُ العدّ يُقاس بما في `SHELF_REACH_DAYS` وحده — والأقدمُ لعادة الصرف */
  const near = reach === null ? new Map<string, CountPoint[]>() : new Map([...counts!.byProduct].flatMap(([id, points]) => {
    const kept = points.filter((c) => c.day >= addDays(countDay!, -SHELF_REACH_DAYS));
    return kept.length > 0 ? [[id, kept] as const] : [];
  }));
  const shelves = lastShelves(data, book, near, rates, to);
  const items = data.stock.map((p) => {
    const f = (start: string, end: string) => figuresOf(data, book, p, start, end);
    const shelf = shelves.get(p.id) ?? null;
    const count = shelf?.countDay && shelf.countedMilli !== null
      ? { day: shelf.countDay, milli: shelf.countedMilli, source: counts!.oursOn(p.id, shelf.countDay) ? "OURS" as const : "FOODICS" as const } : null;
    const entries = book.get(p.id) ?? new Map<string, DayEntry>();
    const steps = useSteps(p, entries, counts?.byProduct.get(p.id) ?? [], to);
    const todayBetween = (start: string, end: string) => [...entries].reduce((sum, [day, e]) => (day >= start && day <= end ? sum + e.todayMilli : sum), 0);
    return buildBalanceItem({
      use: {
        steps: steps.length, learned: learnUse(steps), last: lastCountAgainstUsual(steps),
        recentMilli: todayBetween(addDays(to, -(COVER_WINDOW_DAYS - 1)), to),
        sinceCountMilli: count === null ? 0 : todayBetween(addDays(count.day, 1), to),
      },
      productId: p.id, name: p.name, baseUnit: p.baseUnit, rateMilliMinor: rates.get(p.id) ?? null,
      period: f(from ?? BEGINNING, to), before: from === null ? null : f(BEGINNING, addDays(from, -1)), toDate: f(BEGINNING, to),
      recipeFixMilli: data.recipeFix.get(p.id) ?? 0,
      recordedMilli: data.recorded.get(p.id) ?? null,
      toCount: count === null ? null : f(BEGINNING, count.day),
      count,
      distrusted: shelf?.distrusted ?? null,
      /* صرفُ آخر أربعة أسابيع حتى آخر المدّة — لـ«كم يكفي» */
      recentDays: coverWindowDays([...entries].reduce<string | null>((min, [day, e]) => (e.soldMilli > 0 && day <= to && (min === null || day < min) ? day : min), null), to),
      recent: f(addDays(to, -(COVER_WINDOW_DAYS - 1)), to),
      lately: f(addDays(to, -(DORMANT_DAYS - 1)), to),
    });
  });

  const inPeriod = (day: string) => day >= (from ?? BEGINNING) && day <= to;
  const soldPeriod = computeConsumption(data.sold.filter((l) => inPeriod(l.businessDate)), data.versions);
  const firstDay = data.sold.reduce<string | null>((min, l) => (min === null || l.businessDate < min ? l.businessDate : min), null);

  const trend: StockBalance["trend"] = [];
  const product = opts.trendFor ? data.stock.find((p) => p.id === opts.trendFor) : undefined;
  if (product) {
    /* الأكملُ من المصدرين حتى تاريخ — كما في `stock-balance.ts` */
    const bestOf = (r: RangeFigures) => (r.invoicesMilli === null ? r.foodicsMilli : r.foodicsMilli === null ? r.invoicesMilli : Math.max(r.invoicesMilli, r.foodicsMilli));
    for (const m of opts.months ?? []) {
      const end = monthEndDay(m) < to ? monthEndDay(m) : to;
      if (`${m}-01` > to) continue;
      const inMonth = figuresOf(data, book, product, `${m}-01`, end);
      const through = figuresOf(data, book, product, BEGINNING, end);
      const earlier = figuresOf(data, book, product, BEGINNING, addDays(`${m}-01`, -1));
      const b = bestOf(through);
      trend.push({
        month: m, purchasedMilli: b === null ? null : b - (bestOf(earlier) ?? 0), soldMilli: inMonth.soldMilli,
        expectedMilli: b === null || through.soldMilli === null ? null : b - through.soldMilli - through.wasteMilli,
      });
    }
  }

  return {
    from, to, firstDay, countDay, countSource: counts === null ? null : counts.ours > 0 ? "OURS" : counts.foodics > 0 ? "FOODICS" : null,
    items, totals: totalBalance(items),
    salesWithoutRecipeMinor: soldPeriod.excluded.filter((e) => e.reason !== "VOID").reduce((s, e) => s + e.lineTotalMinor, 0),
    unlinkedInvoiceMinor: data.bought.filter((l) => inPeriod(l.invoiceDate) && !l.productId && !l.notStock).reduce((s, l) => s + l.lineTotalMinor, 0),
    trend,
  };
}

export interface SuspectUnitCost {
  productId: string;
  name: string;
  baseUnit: StoredUnit;
  /** بمِلّي‑الهللة لوحدة الأساس. */
  invoiceRate: number;
  catalogRate: number;
}

/** أصنافٌ سعرُ وحدتها من الفواتير يخالف الكتالوج أضعافاً (`unitCostSuspect`) — الأكبرُ مخالفةً أوّلاً. */
export async function loadSuspectUnitCosts(conn: Conn = db): Promise<SuspectUnitCost[]> {
  const stock = await conn.select({ id: products.id, name: products.nameAr, baseUnit: products.baseUnit })
    .from(products).where(and(eq(products.isStockItem, true), eq(products.isActive, true)));
  const units = new Map(stock.map((p) => [p.id, p.baseUnit] as const));
  const [invoice, catalog] = await Promise.all([latestInvoiceUnitCosts(todayInRiyadh(), conn), catalogCosts(units, conn)]);
  return stock.flatMap((p) => {
    const i = invoice.get(p.id) ?? null;
    const c = catalog.get(p.id) ?? null;
    return unitCostSuspect(i, c) ? [{ productId: p.id, name: p.name, baseUnit: p.baseUnit, invoiceRate: i!, catalogRate: c! }] : [];
  }).sort((a, b) => Math.abs(Math.log(b.invoiceRate / b.catalogRate)) - Math.abs(Math.log(a.invoiceRate / a.catalogRate)));
}

/** أصنافٌ تكلفتُها في فودكس غيرُ آخر ثمنٍ دُفع فيها (`staleFoodicsCosts`) — من كتالوجه المقروء وما يصرفه. */
export async function loadStaleFoodicsCosts(today: string = todayInRiyadh(), conn: Conn = db): Promise<StaleFoodicsCost[]> {
  const [rows, invoice] = await Promise.all([
    conn.execute<{ id: string; name: string; unit: string | null; pack_milli: string; cost: string; used: string; recent: boolean }>(sql`
      select p.id, p.name_ar as name, p.catalog_pack_unit as unit, p.catalog_pack_milli::text as pack_milli, p.catalog_pack_cost_minor::text as cost,
             sum(m.storage_micro)::text as used, max(m.business_date) > ${addDays(today, -RECENT_USE_DAYS)} as recent
        from products p join foodics_item_moves m on m.sku = p.foodics_item_sku
       where p.is_stock_item and p.is_active and p.catalog_pack_milli > 0 and p.catalog_pack_cost_minor > 0
         and m.kind = 8 and m.business_date > ${addDays(today, -USE_WINDOW_DAYS)} and m.business_date <= ${today}
       group by p.id
    `),
    latestInvoiceUnitCosts(today, conn),
  ]);
  return staleFoodicsCosts(rows.rows.flatMap((r) => {
    const invoiceRate = invoice.get(r.id);
    /* بلا فاتورةٍ لا يُعرف ثمنُه — ولا يُقاس على مجهول */
    return invoiceRate === undefined ? [] : [{
      productId: r.id, name: r.name, packUnit: r.unit ?? "الوحدة", packMilli: Number(r.pack_milli), foodicsMinor: Number(r.cost),
      invoiceRate, usedPacksMicro: Number(r.used), usedRecently: r.recent,
    }];
  }));
}
