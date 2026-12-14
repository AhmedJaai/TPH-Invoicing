import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { withRollback } from "@/test/db";
import { isolateProducts, latteSalesFile, makeActor, makeBranch, makeInvoicePurchase, makeStockProduct } from "@/test/inventory";
import { finaliseCount, loadCountHeader, saveActualCounts, startCount } from "./inventory.service";
import { importSalesFile } from "./sales-import.service";
import { changesSinceFinalise } from "./inventory-staleness.service";
import { toCanonical } from "@/lib/inventory/units";

describe("الجرد المقفل يقول إن تغيّر ما تحته", () => {
  it("ملفّ مبيعات لأيّامه بعد الإقفال يقال — والتقرير يبقى كما أقفل", () =>
    withRollback(async (tx) => {
      const actorId = await makeActor(tx);
      const branch = await makeBranch(tx);
      const coffee = await makeStockProduct(tx, "بنّ", "G", "COFFEE");
      await isolateProducts(tx, [coffee]);
      const { countId } = await startCount({ periodStart: "2099-05-03", periodEnd: "2099-05-09", branchId: branch.id, actorId }, tx);
      await saveActualCounts(countId, [{ productId: coffee, actualMilli: toCanonical(5_000_000, "G") }], actorId, tx);
      await finaliseCount(countId, actorId, tx);

      expect(await changesSinceFinalise((await loadCountHeader(countId, tx))!, tx)).toEqual([]);

      await importSalesFile({ buffer: latteSalesFile(4, "2099-05-05", "LATE"), fileName: "late.xlsx", actorId }, tx);
      /* في معاملة الاختبار الواحدة يسبق وقتُ الإنشاء وقتَ الإقفال — فيُقدَّم كما يقع في الإنتاج */
      await tx.execute(sql`update sales_imports set created_at = now() + interval '1 hour' where file_name = 'late.xlsx'`);

      const stale = await changesSinceFinalise((await loadCountHeader(countId, tx))!, tx);
      expect(stale.map((r) => r.label)).toEqual(["استُورد بعد الإقفال ملف مبيعات لأيامه"]);
    }));

  it("فاتورةٌ من أسبوعه عُدّلت بعد الإقفال تقال — من سجلّ التدقيق (F10)", () =>
    withRollback(async (tx) => {
      const actorId = await makeActor(tx);
      const branch = await makeBranch(tx);
      const milk = await makeStockProduct(tx, "حليب", "ML", "DAIRY");
      await isolateProducts(tx, [milk]);
      const lineId = await makeInvoicePurchase(tx, milk, "2099-06-08", 50_00, null);
      const { countId } = await startCount({ periodStart: "2099-06-07", periodEnd: "2099-06-13", branchId: branch.id, actorId }, tx);
      await saveActualCounts(countId, [{ productId: milk, actualMilli: toCanonical(1_000, "ML") }], actorId, tx);
      await finaliseCount(countId, actorId, tx);
      expect(await changesSinceFinalise((await loadCountHeader(countId, tx))!, tx)).toEqual([]);

      /* تصحيحُ بندٍ بعد الإقفال — وقتُه بعد الإقفال كما يقع في الإنتاج */
      await tx.execute(sql`
        insert into audit_logs (id, actor_id, action, entity_type, entity_id, at)
        select 'al-' || md5(random()::text), ${actorId}, 'INVOICE_LINE_CORRECTED', 'invoice', il.invoice_id, now() + interval '1 hour'
          from invoice_lines il where il.id = ${lineId}`);
      const stale = await changesSinceFinalise((await loadCountHeader(countId, tx))!, tx);
      expect(stale.map((r) => r.label)).toEqual(["عُدّلت بعد الإقفال فاتورة شراء لأسبوعه"]);
    }));
});
