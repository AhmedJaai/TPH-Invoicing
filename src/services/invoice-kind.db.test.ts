import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { caught, day, makeInvoice, makeSupplier, withRollback } from "@/test/db";
import { auditLogs, invoices, monthCloses, paymentAllocations, payments, products, recipeIngredients, recipes, recipeVersions, supplierProducts, users } from "@/db/schema";
import { INVOICE_KINDS } from "@/lib/finance/invoice-kind";
import { setInvoiceKind } from "./invoice-correction.service";
import { replaceLines } from "./invoice.service";
import { MonthClosedError } from "./validation.service";
import { loadEquipmentQuestions, loadNonStockMinor } from "./non-stock.service";
import { loadLivePnl, loadOperatingInvoices, loadPurchaseInvoices } from "./profit.service";
import type { Tx } from "./types";

async function someone(tx: Tx): Promise<string> {
  const [u] = await tx.insert(users).values({ email: `kind-${Date.now()}-${Math.random()}@test.local` }).returning({ id: users.id });
  return u.id;
}

/** فاتورةٌ بصافٍ وضريبةٍ معلومين في شهرٍ لا بياناتَ فيه. */
async function bill(tx: Tx, netMinor: number, on = "2099-03-10") {
  const supplierId = await makeSupplier(tx);
  const vatMinor = Math.round((netMinor * 15) / 100);
  const id = await makeInvoice(tx, supplierId, netMinor + vatMinor, on);
  await tx.update(invoices).set({ subtotalMinor: netMinor, vatMinor }).where(eq(invoices.id, id));
  return { id, supplierId };
}
const set = (tx: Tx, invoiceId: string, kind: (typeof INVOICE_KINDS)[number], actorId: string) => setInvoiceKind(tx, { invoiceId, kind, reason: null }, actorId);
const purchases = async (tx: Tx) => (await loadPurchaseInvoices("2099-03-01", "2099-03-31", tx)).reduce((s, r) => s + r.netMinor, 0);

describe("نوعُ الفاتورة يصل إلى الربح", () => {
  it("تسويق: يخرج من المشتريات ويدخل المصروفات باسمه وبصافيه، والمجموعُ لا يتغيّر", () =>
    withRollback(async (tx) => {
      const actor = await someone(tx);
      const { id } = await bill(tx, 3_750_00);
      const goods = await loadLivePnl("2099-03", tx);
      expect(goods.input.cogs.purchasesMinor).toBe(3_750_00);
      expect(await loadNonStockMinor("2099-03-01", "2099-03-31", tx)).toBe(3_750_00);

      expect(await set(tx, id, "MARKETING", actor)).toEqual({ changed: true, previous: "GOODS" });
      const after = await loadLivePnl("2099-03", tx);
      expect(after.input.cogs.purchasesMinor).toBe(0);
      expect(await loadNonStockMinor("2099-03-01", "2099-03-31", tx)).toBe(0);
      expect(await purchases(tx)).toBe(0);
      expect(after.pnl.opexByCategory.find((o) => o.category === "MARKETING")).toMatchObject({ amountMinor: 3_750_00, label: "تسويق وإعلان" });
      expect(after.opexRows.find((r) => r.invoiceId === id)).toMatchObject({ source: "INVOICE", occurredOn: "2099-03-10" });
    }));

  it("تجهيز: يخرج من المشتريات ولا يصير مصروفاً", () =>
    withRollback(async (tx) => {
      const actor = await someone(tx);
      const { id } = await bill(tx, 2_608_70);
      await set(tx, id, "ASSET", actor);
      expect(await purchases(tx)).toBe(0);
      expect(await loadOperatingInvoices("2099-03", tx)).toEqual([]);
    }));

  it("إشعارٌ دائن على فاتورة مصروفٍ ينقص المصروفَ لا المشتريات — بصافيه", () =>
    withRollback(async (tx) => {
      const actor = await someone(tx);
      const { id, supplierId } = await bill(tx, 1_000_00);
      const [p] = await tx.insert(payments).values({ supplierId, paidAt: day("2099-03-20"), amountMinor: 115_00, status: "APPLIED", method: "CREDIT_NOTE" }).returning({ id: payments.id });
      await tx.insert(paymentAllocations).values({ paymentId: p.id, invoiceId: id, amountMinor: 115_00 });
      expect(await purchases(tx)).toBe(900_00);
      await set(tx, id, "SERVICE", actor);
      expect(await purchases(tx)).toBe(0);
      expect((await loadOperatingInvoices("2099-03", tx)).reduce((s, r) => s + r.amountMinor, 0)).toBe(900_00);
    }));
});

describe("صنفُ مخزونٍ لا شيء يقيسه", () => {
  it("نكهةٌ وصلت ولم تُجرد ولا وصفةَ لها: تُقال مع «ما لا يقيسه الجرد» — وتخرج منه حين تدخل وصفة", () =>
    withRollback(async (tx) => {
      const { id, supplierId } = await bill(tx, 297_00);
      const name = `شراب خوخ ${Math.random()}`;
      await replaceLines(tx, { invoiceId: id, supplierId, invoiceDate: day("2099-03-10"), subtotalMinor: 297_00, discountReadMinor: null,
        lines: [{ description: name, quantity: "12", unitPrice: "", lineTotal: "297.00", byHand: true }] });
      const [syrup] = await tx.insert(products).values({ nameAr: name, baseUnit: "ML", isStockItem: true }).returning({ id: products.id });
      await tx.update(supplierProducts).set({ productId: syrup.id }).where(eq(supplierProducts.supplierId, supplierId));
      const unmeasured = () => loadNonStockMinor("2099-03-01", "2099-03-31", tx);
      expect(await unmeasured()).toBe(297_00);
      /* وليست «ما نوعها؟»: صنفُها معروف */
      expect((await loadEquipmentQuestions(tx)).some((q) => q.invoiceId === id)).toBe(false);

      const [drink] = await tx.insert(products).values({ nameAr: `شاي ${Math.random()}`, baseUnit: "PIECE", isMenuItem: true }).returning({ id: products.id });
      const [recipe] = await tx.insert(recipes).values({ productId: drink.id }).returning({ id: recipes.id });
      const [version] = await tx.insert(recipeVersions).values({ recipeId: recipe.id, version: 1, effectiveFrom: "2099-03-01" }).returning({ id: recipeVersions.id });
      await tx.insert(recipeIngredients).values({ recipeVersionId: version.id, productId: syrup.id, quantityMilli: 20_000, unit: "ML" });
      expect(await unmeasured()).toBe(0);
    }));
});

describe("حكمُ الإنسان على نوع الفاتورة", () => {
  it("كلُّ جوابٍ يُسكت السؤال — حتى «بضاعة» التي لا تغيّر شيئاً — ويُكتب في السجلّ", () =>
    withRollback(async (tx) => {
      const actor = await someone(tx);
      const { id } = await bill(tx, 3_399_00);
      const asked = async () => (await loadEquipmentQuestions(tx)).some((q) => q.invoiceId === id);
      expect(await asked()).toBe(true);
      expect(await set(tx, id, "GOODS", actor)).toEqual({ changed: false, previous: "GOODS" });
      expect(await asked()).toBe(false);
      const logs = await tx.select().from(auditLogs).where(and(eq(auditLogs.entityId, id), eq(auditLogs.action, "INVOICE_KIND_SET")));
      expect(logs).toHaveLength(1);
    }));

  it("من نوعٍ إلى نوعٍ ذهاباً وإياباً — والقاعدةُ لا تقبل أصلاً ومصروفاً معاً ولا نوعاً مجهولاً", () =>
    withRollback(async (tx) => {
      const actor = await someone(tx);
      const { id } = await bill(tx, 500_00);
      for (const kind of [...INVOICE_KINDS, "GOODS"] as const) await set(tx, id, kind, actor);
      const [row] = await tx.select({ a: invoices.isFixedAsset, k: invoices.operatingKind }).from(invoices).where(eq(invoices.id, id));
      expect(row).toEqual({ a: false, k: null });
      for (const bad of [{ isFixedAsset: true, operatingKind: "UPKEEP" }, { operatingKind: "LUNCH" }]) {
        expect(await caught(tx.transaction((sp) => sp.update(invoices).set(bad).where(eq(invoices.id, id))))).toBeInstanceOf(Error);
      }
    }));

  it("الشهرُ المقفل يرفض — شهرُ الإقرار أو شهرُ الوصول", () =>
    withRollback(async (tx) => {
      const actor = await someone(tx);
      const { id } = await bill(tx, 500_00);
      await tx.update(invoices).set({ receivedOn: "2099-02-27" }).where(eq(invoices.id, id));
      await tx.insert(monthCloses).values({ month: "2099-02", status: "CLOSED" });
      expect(await caught(tx.transaction((sp) => set(sp as Tx, id, "MARKETING", actor)))).toBeInstanceOf(MonthClosedError);
    }));
});
