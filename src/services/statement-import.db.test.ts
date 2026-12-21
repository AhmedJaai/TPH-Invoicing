import { describe, expect, it } from "vitest";
import { monthCloses } from "@/db/schema";
import { HEAVY_TEST_TIMEOUT, makeInvoice, makeSupplier, withRollback } from "@/test/db";
import { loadMatchableInvoices } from "./statement-import.service";

/*
  حوالةٌ جديدة طابقت آلياً فاتورةً في شهرٍ مقفل: كان المؤثِّرُ يردّ تخصيصَها داخل
  معاملة الاستيراد الواحدة فيسقط الكشفُ كلُّه. فلا تُرشَّح تلك الفاتورةُ أصلاً.
*/
describe("مرشّحو مطابقة الكشف", () => {
  it("فاتورةُ الشهر المقفل لا تُرشَّح، وفاتورةُ المفتوح تُرشَّح", () =>
    withRollback(async (tx) => {
      const s = await makeSupplier(tx);
      const closedInv = await makeInvoice(tx, s, 500_00, "2099-03-10");
      const openInv = await makeInvoice(tx, s, 700_00, "2099-04-10");
      await tx.insert(monthCloses).values({ month: "2099-03", status: "CLOSED" });

      const ids = new Set((await loadMatchableInvoices(tx)).map((i) => i.invoiceId));
      expect(ids.has(closedInv)).toBe(false);
      expect(ids.has(openInv)).toBe(true);
    }), HEAVY_TEST_TIMEOUT);
});
