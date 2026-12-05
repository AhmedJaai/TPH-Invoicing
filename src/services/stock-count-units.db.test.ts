import { describe, expect, it } from "vitest";
import { foodicsStockCountItems, foodicsStockCounts } from "@/db/schema";
import { toCanonical } from "@/lib/inventory/units";
import { withRollback } from "@/test/db";
import { makeStockProduct } from "@/test/inventory";
import { loadCountAt } from "./stock-flow.service";

describe("جردُ فودكس القديم بعد تغيير وحدة الصنف", () => {
  it("ما كُتب بالجرام يُقرأ جراماً والصنفُ اليوم بالكيلو", () =>
    withRollback(async (tx) => {
      const honey = await makeStockProduct(tx, "عسل", "KG");
      const sku = `t-${honey}`;
      const countId = `count-${honey}`;
      await tx.insert(foodicsStockCounts).values({
        id: countId, reference: "IC-TEST", businessDate: "2099-05-02", stockDay: "2099-05-02", status: 2, sourceUpdatedAt: new Date(),
      });
      /* ٠٫٣٣٣ كيلو × ١٠٠٠ جرام — كما حُفظ سطرُ العسل في جرد ٣١ أكتوبر */
      await tx.insert(foodicsStockCountItems).values({
        countId, itemId: honey, sku, name: "عسل", storageUnit: "كيلو", ingredientUnit: "جرام", factorMilli: 1_000_000, quantityMilli: 333,
      });

      const { values } = await loadCountAt("2099-05-02", new Map([[sku, { id: honey, baseUnit: "KG" as const }]]), tx);

      expect(values.get(honey)).toBe(toCanonical(333, "KG"));
    }));
});
