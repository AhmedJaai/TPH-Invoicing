import { describe, expect, it } from "vitest";
import { alertResolutions, documents, foodicsSuppliers, invoices, products, suppliers } from "@/db/schema";
import { bankPayeeKey } from "@/lib/signal-decisions";
import { day, withRollback } from "@/test/db";
import { loadSignalSubjects, loadSilenced } from "./signals.service";

/**
 * «ما قرّرته» يسمّي الملاحظةَ من معرّفها بـSQL خامّ على اثني عشر جدولاً: عمودٌ يتغيّر اسمُه
 * يُسقط الصفحةَ كلَّها ولا يراه فحصُ الأنواع.
 */
describe("أسماءُ ما أُسكت", () => {
  it("يسمّي الفاتورةَ والصنفَ والمورّدَ والملفَّ، والمورّدُ باسمه في الرابط كذلك، والمجهولُ يغيب", () =>
    withRollback(async (tx) => {
      const [s] = await tx.insert(suppliers).values({ slug: "dbtest-signal", driveFolderName: "dbtest-signal", nameAr: "مورّد تجربة" }).returning({ id: suppliers.id });
      const [d] = await tx.insert(documents).values({ driveFileId: "dbtest-drive-1", fileName: "ورقة.pdf", mimeType: "application/pdf", kind: "TAX_INVOICE", status: "ARCHIVED" }).returning({ id: documents.id });
      const [i] = await tx.insert(invoices).values({
        supplierId: s.id, documentId: d.id, invoiceNumber: "T-9", invoiceDate: day("2026-11-05"), periodMonth: "2026-11", subtotalMinor: 100_00, vatMinor: 15_00, totalMinor: 115_00,
      }).returning({ id: invoices.id });
      const [p] = await tx.insert(products).values({ nameAr: "صنف تجربة", baseUnit: "PIECE" }).returning({ id: products.id });
      await tx.insert(foodicsSuppliers).values({ id: "dbtest-fs", name: "اسم عام" });
      const names = await loadSignalSubjects([i.id, p.id, "dbtest-signal", "dbtest-drive-1", "dbtest-fs", "لا-أحد"], tx);
      expect(names.get(i.id)).toEqual({ name: "مورّد تجربة · T-9 — 5 نوفمبر 2026", amountMinor: 115_00, href: expect.stringContaining(i.id) });
      expect(names.get(p.id)?.name).toBe("صنف تجربة");
      expect(names.get("dbtest-signal")).toMatchObject({ name: "مورّد تجربة", href: "/suppliers/dbtest-signal" });
      expect(names.get("dbtest-drive-1")?.name).toBe("ورقة.pdf");
      expect(names.get("dbtest-fs")?.name).toBe("اسم عام");
      expect(names.has("لا-أحد")).toBe(false);
    }));

  it("الصامتُ من نوعه وحده، والمؤجَّلُ الذي مضى يومُه خرج", () =>
    withRollback(async (tx) => {
      const [a, b, c] = ["0001", "0002", "0003"].map((n) => bankPayeeKey(`dbtest-${n}`));
      await tx.insert(alertResolutions).values([
        { key: a, decision: "DISMISSED" }, { key: b, decision: "SNOOZED:2020-01-01" }, { key: c, decision: "SNOOZED:2999-01-01" }, { key: "foodics-supplier:dbtest", decision: "DISMISSED" },
      ]);
      const set = await loadSilenced("bank-payee", tx);
      expect([set.has(a), set.has(b), set.has(c), set.has("foodics-supplier:dbtest")]).toEqual([true, false, true, false]);
    }));
});
