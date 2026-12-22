import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { foodicsStockCountItems, foodicsStockCounts, products } from "@/db/schema";
import { importLatteSales, isolateProducts, latteSalesFile, makeActor, makeBranch, makeInvoicePurchase, makeMenuProduct, makeStockProduct } from "@/test/inventory";
import { withRollback } from "@/test/db";
import { loadLivePnl, type StockCogsDetail } from "./profit.service";
import { saveRecipeVersion } from "./recipe.service";
import type { Tx } from "./types";

interface Item { id: string; sku: string }

/** صنفٌ بكيلو بلا كلفةٍ في الكتالوج — فلا سعرَ له إلّا من فاتورة. */
async function item(tx: Tx, name: string): Promise<Item> {
  const id = await makeStockProduct(tx, name, "KG");
  await tx.update(products).set({ foodicsItemSku: `t-${id}` }).where(eq(products.id, id));
  return { id, sku: `t-${id}` };
}

async function count(tx: Tx, day: string, rows: [Item, number][]): Promise<void> {
  const id = `count-${day}-${rows[0][0].id}`;
  await tx.insert(foodicsStockCounts).values({ id, reference: `T-${day}`, businessDate: day, stockDay: day, status: 2, sourceUpdatedAt: new Date() });
  /* الجردُ عشرةُ أصنافٍ فأكثر (`loadCountDays`) — والباقي لا يعرفه المقهى */
  const others: typeof rows = Array.from({ length: 9 }, (_, i) => [{ id: `other-${i}`, sku: `other-${i}` }, 1]);
  await tx.insert(foodicsStockCountItems).values([...rows, ...others].map(([p, kilos]) => ({
    countId: id, itemId: p.id, sku: p.sku, name: "صنف", storageUnit: "كيلو", ingredientUnit: "جرام", factorMilli: 1_000_000, quantityMilli: kilos * 1000,
  })));
}

/** شراءٌ بلا ضريبة — فصافي الفاتورة ثمنُ بندها. */
async function buy(tx: Tx, p: Item, day: string, kilos: number, totalMinor: number): Promise<void> {
  const lineId = await makeInvoicePurchase(tx, p.id, day, totalMinor, { packSize: "1", contentUnit: "KG", contentQuantity: "1", qty: String(kilos) });
  await tx.execute(sql`update invoices set subtotal_minor = total_minor, vat_minor = 0 where id = (select invoice_id from invoice_lines where id = ${lineId})`);
}

const of = (stock: StockCogsDetail | null, p: Item) => stock?.items.find((x) => x.productId === p.id);

/** كلُّ صنفٍ عُدّ في اليوم نفسه للشهرين: كم اختلفت قيمتُه بينهما. */
function breaks(previous: StockCogsDetail | null, current: StockCogsDetail | null): number[] {
  expect(current!.openingDay).toBe(previous!.closingDay);
  const closing = new Map(previous!.items.map((x) => [x.productId, x]));
  const both = current!.items.filter((x) => x.openingBasis === "COUNTED" && closing.get(x.productId)?.closingBasis === "COUNTED");
  expect(both.length).toBeGreaterThan(0);
  return both.map((x) => x.openingMinor - closing.get(x.productId)!.closingMinor);
}

describe("مخزونُ أوّل الشهر هو مخزونُ آخر السابق", () => {
  it("سعرٌ تغيّر في الشهر لا يعيد تقويمَ ما كان على الرفّ قبله، والتكلفةُ عبر الأشهر هي ما دُفع", () =>
    withRollback(async (tx) => {
      const [beans, cups] = [await item(tx, "بن"), await item(tx, "كاسات")];
      await isolateProducts(tx, [beans.id, cups.id]);
      await buy(tx, beans, "2024-04-20", 10, 200_00);
      await buy(tx, cups, "2024-04-20", 10, 100_00);
      await count(tx, "2024-04-30", [[beans, 10], [cups, 10]]);
      await count(tx, "2024-05-31", [[beans, 8], [cups, 8]]);
      /* ارتفع البنُّ من ٢٠ إلى ٣٠، ونزلت الكاساتُ من ١٠ إلى ٩ */
      await buy(tx, beans, "2024-06-10", 10, 300_00);
      await buy(tx, cups, "2024-06-10", 10, 90_00);
      await count(tx, "2024-06-30", [[beans, 12], [cups, 11]]);
      await count(tx, "2024-07-31", [[beans, 5], [cups, 4]]);

      const [may, june, july] = [await loadLivePnl("2024-05", tx), await loadLivePnl("2024-06", tx), await loadLivePnl("2024-07", tx)];

      expect(breaks(may.stock, june.stock)).toEqual([0, 0]);
      expect(breaks(june.stock, july.stock)).toEqual([0, 0]);
      expect(of(june.stock, beans)).toMatchObject({ openingMinor: 160_00, closingMinor: 360_00 });
      expect(of(june.stock, cups)).toMatchObject({ openingMinor: 80_00, closingMinor: 99_00 });
      /* يونيو: مشترى ٣٩٠ + أوّلُه ٢٤٠ − آخرُه ٤٥٩ = ١٧١ — ولو قُوّم أوّلُه بسعره هو لصار ٢٤٣ */
      expect(june.stock).toMatchObject({ minor: 171_00, repricedMinor: -72_00 });
      /* ما خرج من المال هو أوّلُ المدّة + ما اشتُري − ما بقي — لا هللةَ من تغيّر سعر */
      expect(may.stock!.minor + june.stock!.minor + july.stock!.minor).toBe(300_00 + 390_00 - (5 * 30_00 + 4 * 9_00));
    }));

  it("وجردٌ بعد نهاية الشهر تُسدّ أيّامُه بالسعر نفسِه في الشهرين", () =>
    withRollback(async (tx) => {
      const actorId = await makeActor(tx);
      const branch = await makeBranch(tx);
      const beans = await item(tx, "بن");
      const latte = await makeMenuProduct(tx, "لاتيه");
      await isolateProducts(tx, [beans.id, latte]);
      await saveRecipeVersion({
        menuProductId: latte, effectiveFrom: "2024-04-01", activate: true, actorId,
        ingredients: [{ productId: beans.id, quantityMilli: 100_000, unit: "G" }],
      }, tx);
      await buy(tx, beans, "2024-04-20", 20, 400_00);
      await count(tx, "2024-04-30", [[beans, 20]]);
      /* عُدّ يومَ ٢ يونيو، وبِيع في الأوّل منه عشرةُ أكوابٍ بكيلو */
      await importLatteSales(tx, latteSalesFile(10, "2024-06-01"), actorId, latte, branch.nameAr);
      await count(tx, "2024-06-02", [[beans, 9]]);
      await buy(tx, beans, "2024-06-10", 10, 300_00);
      await count(tx, "2024-06-30", [[beans, 15]]);

      const [may, june] = [await loadLivePnl("2024-05", tx), await loadLivePnl("2024-06", tx)];

      expect(breaks(may.stock, june.stock)).toEqual([0]);
      /* آخرُ مايو عشرةُ كيلو (٩ معدودةٌ + ١ بِيع بعده) بعشرين: ٢٠٠ — فمايو ٢٠٠ ويونيو ٣٠٠ + ٢٠٠ − ٤٥٠ */
      expect(may.stock!.minor).toBe(200_00);
      expect(june.stock).toMatchObject({ minor: 50_00, repricedMinor: -100_00 });
      expect(may.stock!.minor + june.stock!.minor).toBe(400_00 + 300_00 - 15 * 30_00);
      /* وصُرف ٥ كيلو تفسّر الوصفاتُ واحداً منها: الباقي أربعةٌ بسعر يونيو، لا يُنقصه تغيّرُ السعر */
      expect(june.pnl.unexplainedMinor).toBe(120_00);
    }));

  it("وصنفٌ عُدّ قبل أن تصل أوّلُ فاتورةٍ له: لا سعرَ سابقاً يُخترَع، فأوّلُ سعرٍ عُرف له للطرفين", () =>
    withRollback(async (tx) => {
      const [beans, syrup] = [await item(tx, "بن"), await item(tx, "شراب")];
      await isolateProducts(tx, [beans.id, syrup.id]);
      await buy(tx, beans, "2024-04-20", 10, 200_00);
      await count(tx, "2024-04-30", [[beans, 10], [syrup, 5]]);
      await count(tx, "2024-05-31", [[beans, 8], [syrup, 3]]);
      await buy(tx, syrup, "2024-06-12", 4, 60_00);
      await count(tx, "2024-06-30", [[beans, 6], [syrup, 2]]);

      const [may, june] = [await loadLivePnl("2024-05", tx), await loadLivePnl("2024-06", tx)];

      /* مجهولُ السعر في مايو خارجٌ منه لا صفرٌ فيه */
      expect(of(may.stock, syrup)).toBeUndefined();
      expect(of(june.stock, syrup)).toMatchObject({ openingMinor: 45_00, closingMinor: 30_00 });
      expect(june.stock!.repricedMinor).toBe(0);
      expect(breaks(may.stock, june.stock)).toEqual([0]);
    }));

  it("وعدٌّ مشكوكٌ فيه يومَ الحدّ يُقرأ بكمّيّةٍ واحدة في الشهرين، ولو أكّده عدٌّ بعده", () =>
    withRollback(async (tx) => {
      const [beans, cups] = [await item(tx, "بن"), await item(tx, "كاسات")];
      await isolateProducts(tx, [beans.id, cups.id]);
      await buy(tx, beans, "2024-04-20", 1, 150_00);
      await buy(tx, cups, "2024-04-20", 10, 100_00);
      await count(tx, "2024-04-30", [[beans, 1], [cups, 10]]);
      /* كيلو صار ثمانين بلا فاتورة، ثمّ عُدّ ٧٨ */
      await count(tx, "2024-05-31", [[beans, 80], [cups, 8]]);
      await count(tx, "2024-06-30", [[beans, 78], [cups, 6]]);

      const [may, june] = [await loadLivePnl("2024-05", tx), await loadLivePnl("2024-06", tx)];

      expect(of(june.stock, beans)!.openingMinor).toBe(of(may.stock, beans)!.closingMinor);
      expect(june.stock!.openingValueMinor).toBe(may.stock!.closingValueMinor);
      /* والصنفُ يُسمّى ليُصحَّح */
      expect(june.stock!.suspectItems).toHaveLength(1);
    }));
});
