/**
 * مدخلاتُ «القائمة»: ما بيع من كلّ صنفٍ في أربعة أسابيع وكلفةُ وصفته، وسعرُه في كلّ يومٍ منذ أوّل بيع.
 * والحكمُ في `lib/finance/menu.ts` و`lib/finance/price-change.ts`.
 */
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { products } from "@/db/schema";
import { WINDOW_DAYS } from "@/lib/growth/cube";
import { computeConsumption, type SoldLineInput } from "@/lib/inventory/consumption";
import { varianceCostMinor } from "@/lib/inventory/purchases";
import { indexRecipeVersions } from "@/lib/inventory/recipe";
import type { AbsenceView } from "@/lib/growth/absence";
import { NEW_ITEM_DAYS, buildMenu, type MenuItemInput, type MenuView } from "@/lib/finance/menu";
import { findPriceEvents, type DaySale, type PriceEvent, type PromoEvent } from "@/lib/finance/price-change";
import { decimalToMilli } from "@/lib/inventory/units";
import { addDays } from "@/lib/riyadh-time";
import { untilCommit } from "@/lib/until-commit";
import { loadAbsences } from "./absence.service";
import { loadCube } from "./growth.service";
import { loadSoldForReport } from "./inventory.service";
import { loadRates } from "./profit.service";
import { loadRecipeVersions } from "./recipe.service";

export interface MenuPageView {
  menu: MenuView;
  from: string;
  to: string;
  weeks: number;
  changes: PriceEvent[];
  promos: PromoEvent[];
  /** ما غاب عن البيع — `null` لا يُعرف: لم تُقرأ المبيعاتُ من فودكس حديثاً. */
  absences: AbsenceView | null;
}

const keyOf = (l: { posProductExternalId: string | null; posProductName: string }) => l.posProductExternalId ?? `NAME:${l.posProductName}`;

/** كلُّ صنفٍ في كلّ يوم: كم بيع وبكم، وسعرُه ما بيع به أكثرُه. بلا إضافةٍ ولا مرتجعٍ ولا مشروب موظّف. */
async function loadDaySales(): Promise<DaySale[]> {
  const rows = await db.execute<{ key: string; name: string; day: string; quantity: string; sales: string; unit: number }>(sql`
    select coalesce(pp.external_id, 'NAME:' || sl.description) as key, min(sl.description) as name, s.business_date::text as day,
           sum(sl.quantity)::text as quantity, sum(sl.line_total_minor)::bigint as sales,
           mode() within group (order by sl.unit_price_minor) as unit
      from sale_lines sl join sales s on s.id = sl.sale_id
      left join pos_products pp on pp.id = sl.pos_product_id
     where not sl.is_void and not s.is_void and not sl.is_refund and not sl.is_complimentary and not sl.is_modifier and sl.unit_price_minor > 0
     group by 1, 3
  `);
  return rows.rows.flatMap((r) => {
    const quantityMilli = decimalToMilli(r.quantity);
    return quantityMilli === null ? [] : [{ key: r.key, name: r.name, day: r.day, quantityMilli, salesMinor: Number(r.sales), unitMinor: Number(r.unit) }];
  });
}

/** `null` لا مبيعاتَ مقروءة أو لا صنفَ تُعرف كلفتُه. */
export const loadMenuPage = untilCommit(async (): Promise<MenuPageView | null> => {
  const cube = await loadCube();
  if (!cube) return null;
  const to = cube.lastDay;
  const from = addDays(to, -(WINDOW_DAYS - 1));
  const [versions, stock, days, absences] = await Promise.all([
    loadRecipeVersions(db),
    db.select({ id: products.id, baseUnit: products.baseUnit, name: products.nameAr }).from(products).where(eq(products.isStockItem, true)),
    loadDaySales(),
    loadAbsences(),
  ]);
  const baseUnitOf = new Map(stock.map((p) => [p.id, p.baseUnit]));
  const [rates, lines] = await Promise.all([loadRates(to, baseUnitOf, db), loadSoldForReport(from, to, versions, db)]);
  const index = indexRecipeVersions(versions);

  const nameOf = new Map(stock.map((p) => [p.id, p.name]));
  const ingredientsOf = (subset: SoldLineInput[]) => [...computeConsumption(subset, index).byIngredient.keys()].map((id) => nameOf.get(id) ?? id);
  const costOf = (subset: SoldLineInput[]): number | null => {
    const used = computeConsumption(subset, index);
    if (used.included.lines < subset.length) return null;
    let total = 0;
    for (const ing of used.byIngredient.values()) {
      const base = baseUnitOf.get(ing.productId);
      const cost = base && ing.unitConflict === null ? varianceCostMinor(ing.canonicalMilli, rates.get(ing.productId) ?? null, base) : null;
      if (cost === null) return null;
      total += cost;
    }
    return total;
  };

  const groups = new Map<string, SoldLineInput[]>();
  for (const l of lines) {
    if (l.isVoid || l.isModifier || l.isRefund || l.isComplimentary) continue;
    const list = groups.get(keyOf(l));
    if (list) list.push(l); else groups.set(keyOf(l), [l]);
  }
  const seen = new Map<string, { first: string; last: string; before: number }>();
  const beforeFrom = addDays(from, -WINDOW_DAYS);
  for (const d of days) {
    if (d.day > to) continue;
    const s = seen.get(d.key) ?? { first: d.day, last: d.day, before: 0 };
    seen.set(d.key, {
      first: d.day < s.first ? d.day : s.first, last: d.day > s.last ? d.day : s.last,
      before: s.before + (d.day >= beforeFrom && d.day < from ? d.quantityMilli : 0),
    });
  }
  const items: MenuItemInput[] = [...groups].map(([key, group]) => ({
    key, name: group[0].posProductName,
    quantityMilli: group.reduce((s, l) => s + l.quantityMilli, 0),
    salesMinor: group.reduce((s, l) => s + l.lineTotalMinor, 0),
    costMinor: costOf(group),
    firstDay: seen.get(key)?.first ?? from, lastDay: seen.get(key)?.last ?? to,
    previousQuantityMilli: seen.get(key)?.before ?? 0,
    ingredients: ingredientsOf(group),
  }));
  const menu = buildMenu(items, addDays(to, -(NEW_ITEM_DAYS - 1)), absences?.missedMilli);
  if (!menu) return null;

  /* كلفةُ الواحد اليوم لكلّ ما بيع يوماً — وما لا تُعرف كلفتُه لا يُقاس تغيُّر سعره */
  const lastLine = new Map(days.map((d) => [d.key, d]));
  const menuProductOf = await loadMenuProducts();
  const unitCost = new Map<string, number>();
  for (const [key, d] of lastLine) {
    const mine = groups.get(key);
    const milli = mine?.reduce((s, l) => s + l.quantityMilli, 0) ?? 0;
    const cost = mine && milli > 0 ? costOf(mine) : costOf([{
      saleId: key, lineId: key, businessDate: d.day, posProductName: d.name, posProductExternalId: key.startsWith("NAME:") ? null : key,
      menuProductId: menuProductOf.get(key) ?? null, quantityMilli: 1000, lineTotalMinor: 0, isRefund: false, isVoid: false, isComplimentary: false, isModifier: false,
    }]);
    if (cost !== null) unitCost.set(key, mine && milli > 0 ? Math.round((cost * 1000) / milli) : cost);
  }
  return { menu, from, to, weeks: WINDOW_DAYS / 7, absences, ...findPriceEvents(days, unitCost, to) };
}, { maxAgeMs: 15 * 60_000 });

async function loadMenuProducts(): Promise<Map<string, string>> {
  const rows = await db.execute<{ key: string; product: string }>(sql`select external_id as key, product_id as product from pos_products where product_id is not null and external_id is not null`);
  return new Map(rows.rows.map((r) => [r.key, r.product]));
}
