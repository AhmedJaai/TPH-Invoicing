import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { invoices, suppliers } from "@/db/schema";
import { makeInvoice, makeSupplier, withRollback } from "@/test/db";
import { learnSupplierVat } from "./supplier-vat.service";
import type { Tx } from "./types";

/*
  رقمُنا الضريبيّ يُقرأ أحياناً في خانة البائع — الإقرارُ يعدّه «لم يُقرأ» (`missingPillars`).
  فلا يُتعلَّم رقماً لمورّد: لو كُتب في سجلّه لعُرفت به كلُّ فاتورةٍ قُرئ فيها رقمُنا خطأً.
*/
const OURS = "300000000000003";
const THEIRS = "311111111111113";
let saved: string | undefined;
beforeEach(() => { saved = process.env.COMPANY_VAT_NUMBER; process.env.COMPANY_VAT_NUMBER = OURS; });
afterEach(() => { if (saved === undefined) delete process.env.COMPANY_VAT_NUMBER; else process.env.COMPANY_VAT_NUMBER = saved; });

async function twoInvoicesWithSeller(tx: Tx, sellerVat: string): Promise<string> {
  const s = await makeSupplier(tx);
  for (const d of ["2098-05-01", "2098-05-02"]) {
    const inv = await makeInvoice(tx, s, 115_00, d);
    await tx.update(invoices).set({ sellerVat }).where(eq(invoices.id, inv));
  }
  return s;
}

describe("تعلّمُ رقم المورّد الضريبيّ", () => {
  it("فاتورتان برقمٍ واحدٍ سليم: يُكتب في سجلّه", () =>
    withRollback(async (tx) => {
      const s = await twoInvoicesWithSeller(tx, THEIRS);
      expect(await learnSupplierVat(tx, s)).toBe(THEIRS);
    }));

  it("فاتورتان قُرئ فيهما رقمُنا في خانة البائع: لا يُكتب رقمُنا للمورّد", () =>
    withRollback(async (tx) => {
      const s = await twoInvoicesWithSeller(tx, OURS);
      expect(await learnSupplierVat(tx, s)).toBeNull();
      const [row] = await tx.select({ vat: suppliers.vatNumber }).from(suppliers).where(eq(suppliers.id, s));
      expect(row.vat).toBeNull();
    }));
});
