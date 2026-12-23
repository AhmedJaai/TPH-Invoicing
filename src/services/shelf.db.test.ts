import { and, desc, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { dailyChecks, foodicsStockCountItems, foodicsStockCounts, products } from "@/db/schema";
import { toCanonical } from "@/lib/inventory/units";
import { withRollback } from "@/test/db";
import { makeStockProduct, isolateProducts } from "@/test/inventory";
import { addDays, todayInRiyadh } from "@/lib/riyadh-time";
import type { Tx } from "@/services/types";
import { beyondUsual, checkCountJumps, loadBeyondUsual, loadCountJumps, loadPastEmpty, recordDailyCheck } from "./daily-checks.service";
import { loadLivePnl } from "./profit.service";

/** صنفٌ بكيلو تكلفتُه عشرون ريالاً في الكتالوج، ورمزُه في فودكس. */
async function item(tx: Tx, name: string): Promise<{ id: string; sku: string }> {
  const id = await makeStockProduct(tx, name, "KG");
  const sku = `t-${id}`;
  await tx.update(products).set({ foodicsItemSku: sku, catalogPackUnit: "كيلو", catalogPackMilli: 1_000, catalogPackCostMinor: 2_000 }).where(eq(products.id, id));
  return { id, sku };
}

async function count(tx: Tx, day: string, rows: [{ id: string; sku: string }, number][]): Promise<void> {
  const id = `count-${day}-${rows[0][0].id}`;
  await tx.insert(foodicsStockCounts).values({ id, reference: `T-${day}`, businessDate: day, stockDay: day, status: 2, sourceUpdatedAt: new Date() });
  /* الجردُ عشرةُ أصنافٍ فأكثر (`loadCountDays`) — والباقي لا يعرفه المقهى */
  const others: typeof rows = Array.from({ length: 9 }, (_, i) => [{ id: `other-${i}`, sku: `other-${i}` }, 1]);
  await tx.insert(foodicsStockCountItems).values([...rows, ...others].map(([p, kilos]) => ({
    countId: id, itemId: p.id, sku: p.sku, name: "صنف", storageUnit: "كيلو", ingredientUnit: "جرام", factorMilli: 1_000_000, quantityMilli: kilos * 1000,
  })));
}

describe("الصنفُ الذي فاته أحد الجردين", () => {
  it("يبقى في تكلفة الشهر من عدّه السابق — ولا يصير غيابُه فرقاً", () =>
    withRollback(async (tx) => {
      const [milk, beans] = [await item(tx, "حليب"), await item(tx, "بن")];
      await isolateProducts(tx, [milk.id, beans.id]);
      await count(tx, "2024-05-24", [[milk, 10], [beans, 8]]);
      await count(tx, "2024-05-31", [[milk, 10]]);
      await count(tx, "2024-06-30", [[milk, 4], [beans, 3]]);

      const { stock } = await loadLivePnl("2024-06", tx);

      /* الحليبُ ٦ كيلو والبنُّ ٥ — والبنُّ من عدّ ٢٤ مايو لأنّ جرد ٣١ نسيه */
      expect(stock).toMatchObject({ minor: 22_000, countedItems: 1, estimatedItems: 1, suspectItems: [] });
      expect(stock?.items.find((x) => x.productId === beans.id)).toMatchObject({
        openingMinor: 16_000, closingMinor: 6_000, openingBasis: "ROLLED", openingCountDay: "2024-05-24", closingBasis: "COUNTED",
      });
    }));

  it("وعدٌّ قفز بلا شراء لا يدخل الربح ويُسأل عنه، ويزول السؤالُ حين يُصحَّح", () =>
    withRollback(async (tx) => {
      const cocoa = await item(tx, "بودرة");
      await isolateProducts(tx, [cocoa.id]);
      const [before, jumped] = [addDays(todayInRiyadh(), -10), addDays(todayInRiyadh(), -3)];
      await count(tx, before, [[cocoa, 2]]);
      await count(tx, jumped, [[cocoa, 900]]);

      const found = await checkCountJumps(tx);

      expect(found).toMatchObject([{ productId: cocoa.id, day: jumped, countedMilli: toCanonical(900_000, "KG"), lastDay: before, lastMilli: toCanonical(2_000, "KG") }]);
      expect(await loadCountJumps(new Date(), tx)).toEqual(found);
      const [row] = await tx.select().from(dailyChecks).where(eq(dailyChecks.kind, "COUNT_JUMP")).orderBy(desc(dailyChecks.checkedAt)).limit(1);
      expect(row.payload).toEqual({ findings: found, beyond: [], pastEmpty: [] });

      await tx.update(foodicsStockCountItems).set({ quantityMilli: 1_900 }).where(and(eq(foodicsStockCountItems.itemId, cocoa.id), eq(foodicsStockCountItems.quantityMilli, 900_000)));
      expect(await checkCountJumps(tx)).toEqual([]);
    }));
});

describe("خرج منه أكثرُ من المعتاد", () => {
  const today = todayInRiyadh();
  const x = (over: Partial<{ beyondMinor: number | null; to: string; distrusted: string }> = {}) => {
    const to = over.to ?? addDays(today, -2);
    return {
      productId: "p", name: "بن", baseUnit: "G" as const, distrusted: over.distrusted ? { day: over.distrusted, milli: 1 } : null,
      lastCount: { from: addDays(to, -6), to, counts: 5, leftMilli: 4_444_000, usualMilli: 3_496_500, beyondMilli: 947_500, beyondMinor: over.beyondMinor === undefined ? 83_38 : over.beyondMinor },
    };
  };
  it("يُسأل عمّا له ثمنٌ في جردٍ قريبٍ مُصدَّق وحده", () => {
    expect(beyondUsual([x()], today)).toHaveLength(1);
    expect(beyondUsual([x({ beyondMinor: 74_99 }), x({ beyondMinor: null }), x({ to: addDays(today, -11) }), x({ distrusted: addDays(today, -2) })], today)).toEqual([]);
  });
  it("ويُقرأ كما حُفظ مع فحص العدّ، وما لا يُفهم منه يسقط", () => withRollback(async (tx) => {
    const found = beyondUsual([x()], today);
    await recordDailyCheck("COUNT_JUMP", { findings: [], beyond: [...found, { name: "ناقص" }] }, tx);
    expect(await loadBeyondUsual(new Date(), tx)).toEqual(found);
  }));

  it("وما يُباع ورفُّه فارغٌ يُحفظ معه بآخر شرائه، وفحصٌ قديم أو قبل هذه القاعدة لا يُسأل منه", () => withRollback(async (tx) => {
    const milk = { productId: "p", name: "حليب", baseUnit: "L", countDay: addDays(today, -9), countedMilli: 21_000, beyondMilli: 18_000, days: 4, last: { day: addDays(today, -9), supplierName: "الألبان", rhythmDays: 6 } };
    await recordDailyCheck("COUNT_JUMP", { findings: [], beyond: [] }, tx);
    expect(await loadPastEmpty(new Date(), tx)).toEqual([]);
    await recordDailyCheck("COUNT_JUMP", { findings: [], beyond: [], pastEmpty: [milk] }, tx);
    expect(await loadPastEmpty(new Date(), tx)).toEqual([milk]);
    expect(await loadPastEmpty(new Date(Date.now() + 49 * 60 * 60_000), tx)).toEqual([]);
  }));
});
