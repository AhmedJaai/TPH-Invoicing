import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { day, makeInvoice, makeSupplier, withRollback } from "@/test/db";
import { payments } from "@/db/schema";
import { loadOwnerPaidHabit } from "./owner-paid-habit.service";
import { allocate, createPayment } from "./payment.service";
import { markPaidByOwner } from "./supplier-credit.service";
import type { Tx } from "./types";

/** فواتيرُ مورّدٍ واحد يوماً بعد يوم، دُفعت كلُّها عند الباب من تحويلات المقهى لصاحبه. */
async function paidAtDoor(tx: Tx, count: number) {
  const supplierId = await makeSupplier(tx);
  for (let i = 1; i <= count; i++) {
    const id = await makeInvoice(tx, supplierId, 125_00, `2099-03-${String(i).padStart(2, "0")}`);
    await markPaidByOwner(tx, id, { fromTransfers: true });
  }
  return supplierId;
}

describe("عادةُ السداد من فواتير المورّد نفسِه", () => {
  it("خمسٌ متتاليةٌ دفعها بنفسه من التحويلات: تُختار له؛ وفاتورةٌ كبيرة لا", () =>
    withRollback(async (tx) => {
      const s = await paidAtDoor(tx, 5);
      expect(await loadOwnerPaidHabit(s, 130_00, tx)).toEqual({ choice: "TRANSFERS", run: 5 });
      expect(await loadOwnerPaidHabit(s, 900_00, tx)).toBeNull();
      expect(await loadOwnerPaidHabit(await paidAtDoor(tx, 4), 130_00, tx)).toBeNull();
    }));

  it("آخرُها لم تُسدَّد، أو رُدّ سدادُها، أو سُدّدت بحوالة المقهى: لا عادة", () =>
    withRollback(async (tx) => {
      const s = await paidAtDoor(tx, 6);
      const last = await makeInvoice(tx, s, 125_00, "2099-03-20");
      expect(await loadOwnerPaidHabit(s, 130_00, tx)).toBeNull();
      const paid = await createPayment(tx, { supplierId: s, paidAt: day("2099-03-21"), amountMinor: 125_00, method: "BANK_TRANSFER" });
      await allocate(tx, paid, [{ invoiceId: last, amountMinor: 125_00 }]);
      expect(await loadOwnerPaidHabit(s, 130_00, tx)).toBeNull();
      /* والمردودةُ لا تُحسب سداداً */
      await tx.update(payments).set({ status: "REVERSED", reversedAt: new Date(), reversalReason: "اختبار" }).where(eq(payments.id, paid));
      expect(await loadOwnerPaidHabit(s, 130_00, tx)).toBeNull();
    }));
});
