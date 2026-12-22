import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { foodicsItemMoves, products } from "@/db/schema";
import { addDays, todayInRiyadh } from "@/lib/riyadh-time";
import { withRollback } from "@/test/db";
import { isolateProducts, makeInvoicePurchase, makeStockProduct } from "@/test/inventory";
import { checkUnitCosts, loadStaleCostFindings } from "./daily-checks.service";

describe("تكلفةُ صنفٍ في فودكس لا يحدّثها الشراء", () => {
  it("يُقال بعد فاتورةٍ أرخص، ويزول حين تُصحَّح التكلفةُ في فودكس", () =>
    withRollback(async (tx) => {
      const id = await makeStockProduct(tx, "كاسات تجربة", "PIECE");
      await isolateProducts(tx, [id]);
      const sku = `t-${id}`;
      await tx.update(products).set({ foodicsItemSku: sku, catalogPackUnit: "كرتون", catalogPackMilli: 500_000, catalogPackCostMinor: 18_750 }).where(eq(products.id, id));
      const today = todayInRiyadh();
      /* كرتونٌ كلَّ أسبوع تقريباً: سبعةٌ في الشهر */
      await tx.insert(foodicsItemMoves).values(Array.from({ length: 7 }, (_, i) => ({
        businessDate: addDays(today, -i), kind: 8, itemId: id, sku, name: "كاسات تجربة", storageUnit: "كرتون", ingredientUnit: "حبة",
        storageMicro: 1_000_000, ingredientMilli: 500_000, costMicro: 187_500_000, txCount: 1,
      })));
      await makeInvoicePurchase(tx, id, addDays(today, -9), 16_875 * 51, { packSize: "1", contentUnit: "PIECE", contentQuantity: "500", qty: "51" });

      await checkUnitCosts(tx);
      expect(await loadStaleCostFindings(new Date(), tx)).toEqual([
        { productId: id, name: expect.stringContaining("كاسات تجربة"), packUnit: "كرتون", foodicsMinor: 18_750, invoiceMinor: 16_875, monthlyMinor: 13_125 },
      ]);

      await tx.update(products).set({ catalogPackCostMinor: 16_875 }).where(eq(products.id, id));
      await checkUnitCosts(tx);
      expect(await loadStaleCostFindings(new Date(), tx)).toEqual([]);
    }));
});
