import { describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { day, makeInvoice, makeSupplier, withRollback } from "@/test/db";
import { bankImports, bankTransactions, paymentAllocations } from "@/db/schema";
import { createPayment } from "./payment.service";
import { applySupplierCredit, drawBankCredit } from "./supplier-credit.service";
import { SETTLEMENT_FORWARD_DAYS } from "@/lib/allocation";
import type { Tx } from "./types";

process.env.COMPANY_VAT_NUMBER ??= "310007971600003";

const paidOn = async (tx: Tx, invoiceId: string) =>
  Number((await tx.select({ s: sql<number>`coalesce(sum(${paymentAllocations.amountMinor}),0)::int` })
    .from(paymentAllocations).where(eq(paymentAllocations.invoiceId, invoiceId)))[0].s);

describe("الفاتورة الأقدم المتأخّرة تستردّ حوالتها (لوريفا)", () => {
  it("حوالة ٢ سبتمبر لفواتير أغسطس — لا لفاتورة ٤ سبتمبر وصلت قبلها", () =>
    withRollback(async (tx) => {
      const s = await makeSupplier(tx);
      const aug20 = await makeInvoice(tx, s, 600_00, "2026-08-20");
      const pay = await createPayment(tx, { supplierId: s, paidAt: day("2026-09-02"), amountMinor: 1000_00, method: "BANK_TRANSFER", acknowledgeTwin: true });
      const auto = { forwardDays: SETTLEMENT_FORWARD_DAYS };
      await applySupplierCredit(tx, s, auto);
      expect(await paidOn(tx, aug20)).toBe(600_00);

      /* فاتورةُ ٤ سبتمبر تأخذ الباقي آلياً */
      const sep04 = await makeInvoice(tx, s, 400_00, "2026-09-04");
      await applySupplierCredit(tx, s, auto);
      expect(await paidOn(tx, sep04)).toBe(400_00);

      /* ثمّ تُقرأ فاتورةُ ٢٧ أغسطس متأخّرة: الحوالةُ لها، وفاتورةُ سبتمبر مفتوحة */
      const aug27 = await makeInvoice(tx, s, 400_00, "2026-08-27");
      await applySupplierCredit(tx, s, auto);
      expect(await paidOn(tx, aug27)).toBe(400_00);
      expect(await paidOn(tx, sep04)).toBe(0);

      /* ومرّةً ثانية لا تغيّر شيئاً */
      await applySupplierCredit(tx, s, auto);
      expect([await paidOn(tx, aug20), await paidOn(tx, aug27), await paidOn(tx, sep04)]).toEqual([600_00, 400_00, 0]);
      void pay;
    }));
});

/*
  اليومُ يومُ الرياض لا يومُ UTC: حوالةٌ في ٢٢:٠٠Z هي فجرُ اليوم التالي في الرياض.
  وجلسةُ القاعدة GMT، فـ`paid_at::date` كان يعدّها يوماً قبل يومها.
*/
describe("أيّامُ الاسترداد والنسبة بتوقيت الرياض", () => {
  it("فاتورةُ يوم الحوالة نفسِه (بالرياض) ليست «بعد تاريخها» فلا يُستردّ منها", () =>
    withRollback(async (tx) => {
      const s = await makeSupplier(tx);
      /* ١٠ يوليو ٠١:٠٠ بالرياض */
      await createPayment(tx, { supplierId: s, paidAt: new Date("2099-07-09T22:00:00Z"), amountMinor: 400_00, method: "BANK_TRANSFER", acknowledgeTwin: true });
      const jul10 = await makeInvoice(tx, s, 400_00, "2099-07-10");
      const auto = { forwardDays: SETTLEMENT_FORWARD_DAYS };
      await applySupplierCredit(tx, s, auto);
      expect(await paidOn(tx, jul10)).toBe(400_00);

      const jul05 = await makeInvoice(tx, s, 600_00, "2099-07-05");
      await applySupplierCredit(tx, s, auto);
      expect(await paidOn(tx, jul10)).toBe(400_00);
      expect(await paidOn(tx, jul05)).toBe(0);
    }));

  it("نافذةُ «سُدّدت» على حوالات الكشف تُعدّ بأيّام الرياض، ويومُ الحوالة يومُها بالرياض", () =>
    withRollback(async (tx) => {
      const s = await makeSupplier(tx);
      const inv = await makeInvoice(tx, s, 900_00, "2099-09-01");
      const [imp] = await tx.insert(bankImports).values({ fileName: `draw-${Math.random()}.xlsx` }).returning({ id: bankImports.id });
      const banked = async (paidAt: string) => {
        const id = await createPayment(tx, { supplierId: s, paidAt: new Date(paidAt), amountMinor: 300_00, method: "BANK_TRANSFER", acknowledgeTwin: true });
        await tx.insert(bankTransactions).values({
          bankImportId: imp.id, valueDate: new Date(paidAt), amountMinor: 300_00, direction: "DEBIT",
          category: "SUPPLIER", supplierId: s, description: "تحويل اختبار", matchedPaymentId: id, matchStatus: "MATCHED",
        });
        return id;
      };
      /* ١٢ يوليو بالرياض = يومُ السداد − ٦٠: داخل النافذة (وUTC يراه ١١ يوليو فيُخرجه) */
      const edge = await banked("2099-07-11T21:30:00Z");
      /* ١٤ سبتمبر بالرياض = يومُ السداد + ٤: خارجها (وUTC يراه ١٣ سبتمبر فيُدخله) */
      await banked("2099-09-13T21:30:00Z");

      const d = await drawBankCredit(tx, { supplierId: s, invoiceId: inv, remainingMinor: 900_00, paidOn: "2099-09-10" });
      expect(d.drawn).toEqual([{ paymentId: edge, invoiceId: inv, amountMinor: 300_00, paidOn: "2099-07-12" }]);
      expect(d.restMinor).toBe(600_00);
    }));
});
