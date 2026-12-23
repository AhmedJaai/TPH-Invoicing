import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { day, makeInvoice, makeSupplier, withRollback } from "@/test/db";
import { makeActor } from "@/test/inventory";
import { documents, invoices, supplierProducts } from "@/db/schema";
import { normalizeItem } from "@/lib/items";
import { nameLines } from "@/lib/extraction/item-identity";
import { replaceLines } from "./invoice.service";
import { isOurRegistration, loadSupplierMemory, sellerOf } from "./read-document.service";
import { mergeSupplierItems, renameSupplierItem } from "./supplier-item-merge.service";
import type { Tx } from "./types";

process.env.COMPANY_VAT_NUMBER ??= "310007971600003";

const bought = (description: string, lineTotal: string, quantity = "1") => ({ description, quantity, unitPrice: "", lineTotal });

async function bill(tx: Tx, supplierId: string, on: string, lines: ReturnType<typeof bought>[]) {
  const id = await makeInvoice(tx, supplierId, 115_00, on);
  await replaceLines(tx, { invoiceId: id, supplierId, invoiceDate: day(on), subtotalMinor: null, lines });
  const [row] = await tx.select({ documentId: invoices.documentId }).from(invoices).where(eq(invoices.id, id));
  return { id, documentId: row.documentId };
}

describe("رقمُ البائع", () => {
  it("سجلُّنا التجاريّ في خانته ليس رقمَه، ولو كُتب بأرقامٍ عربيّة", () => {
    expect(isOurRegistration("7000000001", "7000000001")).toBe(true);
    expect(isOurRegistration("٧٠٠٠٠٠٠٠٠١ ", "7000-000001")).toBe(true);
    expect(isOurRegistration("300000000000003", "7000000001")).toBe(false);
    expect(isOurRegistration("", "")).toBe(false);
  });
});

describe("ما يُستحضَر عن المورّد قبل قراءة فاتورته", () => {
  it("أصنافُه بأسمائها عندنا وما أُقرّ من صيغها — والاسمُ المقروء باهتاً يُكتب باسم صنفه فلا يُنشأ صنفٌ ثانٍ", () =>
    withRollback(async (tx) => {
      const s = await makeSupplier(tx);
      const actor = await makeActor(tx);
      await bill(tx, s, "2026-09-01", [bought("كولومبي عنب", "100.00"), bought("حليب كامل الدسم", "50.00", "10")]);
      await bill(tx, s, "2026-09-05", [bought("كولومي عنب", "100.00")]);
      await mergeSupplierItems(tx, { supplierId: s, from: normalizeItem("كولومي عنب"), into: normalizeItem("كولومبي عنب") }, actor);

      const { catalog } = await loadSupplierMemory(s, undefined, tx);
      expect(catalog.map((c) => [c.name, c.invoices])).toEqual([["كولومبي عنب", 2], ["حليب كامل الدسم", 1]]);
      expect(catalog[0].forms).toContain("كولومي عنب");
      expect(catalog[1].unitPricesMinor).toEqual([500]);

      const read = nameLines([bought("حلیب کامل الدسـم", "55.00", "10")], catalog);
      expect(read[0].description).toBe("حليب كامل الدسم");
      await bill(tx, s, "2026-09-09", read);
      expect(await tx.select({ id: supplierProducts.id }).from(supplierProducts).where(eq(supplierProducts.supplierId, s))).toHaveLength(2);
    }));

  it("من صُحّح اسمُه يُعرف باسمه الجديد، ولا يُستشهد للورقة بقراءتها السابقة", () =>
    withRollback(async (tx) => {
      const s = await makeSupplier(tx);
      const { documentId } = await bill(tx, s, "2026-09-01", [bought("لاتيه 02", "20.00")]);
      const [sp] = await tx.select({ id: supplierProducts.id }).from(supplierProducts).where(eq(supplierProducts.supplierId, s));
      await renameSupplierItem(tx, { supplierProductId: sp.id, name: "فلاتر 02 cafec", misread: true }, await makeActor(tx));
      expect((await loadSupplierMemory(s, undefined, tx)).catalog.map((c) => [c.name, c.forms])).toEqual([["فلاتر 02 cafec", []]]);
      expect((await loadSupplierMemory(s, documentId, tx)).catalog).toEqual([]);
    }));

  it("البائعُ يُعرف بالاسم القانونيّ الذي قُرئ على فواتيره من قبل — إن كان لمورّدٍ واحد", () =>
    withRollback(async (tx) => {
      const legal = `شركة الاختبار للصناعة ${Math.random()}`;
      const [a, b] = [await makeSupplier(tx), await makeSupplier(tx)];
      const hint = { sellerVatNumber: "31050", supplierNameAr: legal, supplierNameEn: "", printedVatNumbers: [] };
      const sign = async (supplierId: string) => {
        const { documentId } = await bill(tx, supplierId, "2026-09-01", [bought("ماء", "10.00")]);
        await tx.update(documents).set({ extractionJson: { supplierNameAr: ` ${legal} `, supplierNameEn: "" } }).where(eq(documents.id, documentId));
      };
      expect(await sellerOf([], hint, tx)).toBeNull();
      await sign(a);
      expect(await sellerOf([], hint, tx)).toBe(a);
      expect(await sellerOf([], { ...hint, supplierNameAr: "" }, tx)).toBeNull();
      await sign(b);
      expect(await sellerOf([], hint, tx)).toBeNull();
    }));
});
