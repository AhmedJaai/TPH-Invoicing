import { describe, expect, it } from "vitest";
import { and, eq, inArray, sql } from "drizzle-orm";
import { caught, day, makeInvoice, makeSupplier, withRollback } from "@/test/db";
import { makeActor, makeStockProduct } from "@/test/inventory";
import { auditLogs, invoiceLines, invoices, paymentAllocations, payments, supplierItemAliases, supplierProducts } from "@/db/schema";
import type { ItemKind } from "@/lib/finance/item-kind";
import { normalizeItem } from "@/lib/items";
import { savePurchaseLink } from "./inventory-purchase-link.service";
import { replaceLines } from "./invoice.service";
import { setInvoiceKind } from "./invoice-correction.service";
import { setItemKind } from "./item-kind.service";
import { loadEquipmentQuestions, loadNonStockMinor } from "./non-stock.service";
import { loadLivePnl, loadOperatingInvoices, loadPurchaseInvoices } from "./profit.service";
import { mergeSupplierItems, moveInvoiceLineToItem, renameSupplierItem } from "./supplier-item-merge.service";
import type { Tx } from "./types";

const MONTH = "2099-04";
const FROM = `${MONTH}-01`;
const TO = `${MONTH}-30`;

/** فاتورةٌ ببنودها في شهرٍ لا بياناتَ فيه — والصافي قد يخالف مجموعَ البنود (خصمٌ على الفاتورة). */
async function bill(tx: Tx, lines: Record<string, number>, netMinor?: number) {
  const supplierId = await makeSupplier(tx);
  const sum = Object.values(lines).reduce((s, x) => s + x, 0);
  const net = netMinor ?? sum;
  const vatMinor = Math.round((net * 15) / 100);
  const id = await makeInvoice(tx, supplierId, net + vatMinor, `${MONTH}-10`);
  await tx.update(invoices).set({ subtotalMinor: net, vatMinor }).where(eq(invoices.id, id));
  await replaceLines(tx, { invoiceId: id, supplierId, invoiceDate: day(`${MONTH}-10`), subtotalMinor: sum, discountReadMinor: null,
    lines: Object.entries(lines).map(([description, total]) => ({ description, quantity: "1", unitPrice: "", lineTotal: (total / 100).toFixed(2), byHand: true })) });
  const item = async (name: string) => {
    const [sp] = await tx.select({ id: supplierProducts.id }).from(supplierProducts)
      .where(and(eq(supplierProducts.supplierId, supplierId), eq(supplierProducts.normalizedDescription, normalizeItem(name))));
    return sp.id;
  };
  return { id, supplierId, item };
}
const purchases = async (tx: Tx) => (await loadPurchaseInvoices(FROM, TO, tx)).reduce((s, r) => s + r.netMinor, 0);
const operating = async (tx: Tx) => Object.fromEntries((await loadOperatingInvoices(MONTH, tx)).map((r) => [r.category, r.amountMinor]));

describe("نوعُ الصنف يقسم فاتورتَه", () => {
  it("كاساتٌ وصابونٌ ومكينةٌ في ورقةٍ واحدة: كلٌّ في بابه، والمجموعُ لا ينقص هللة", () =>
    withRollback(async (tx) => {
      const actor = await makeActor(tx);
      const b = await bill(tx, { كاسات: 333_33, صابون: 111_11, مكينة: 555_57 });
      expect(await purchases(tx)).toBe(1_000_01);
      await setItemKind(tx, { supplierProductId: await b.item("صابون"), kind: "SUPPLIES" }, actor);
      await setItemKind(tx, { supplierProductId: await b.item("مكينة"), kind: "ASSET" }, actor);

      expect(await purchases(tx)).toBe(333_33);
      expect(await operating(tx)).toEqual({ SUPPLIES: 111_11 });
      const view = await loadLivePnl(MONTH, tx);
      expect(view.input.cogs.purchasesMinor).toBe(333_33);
      expect(view.pnl.opexByCategory.find((o) => o.category === "SUPPLIES")).toMatchObject({ amountMinor: 111_11 });
      expect(view.excludedRows.find((r) => r.kind === "ASSETS")).toMatchObject({ amountMinor: 555_57 });
      expect(view.opexRows.find((r) => r.invoiceId === b.id)!.label).toContain("صابون");
    }));

  it("خصمٌ على الفاتورة يتوزّع بنصيب البنود، والهللاتُ المكسورة تبقى في البضاعة", () =>
    withRollback(async (tx) => {
      const actor = await makeActor(tx);
      const b = await bill(tx, { كاسات: 100_00, صابون: 100_00, ممسحة: 100_00 }, 200_00);
      await setItemKind(tx, { supplierProductId: await b.item("صابون"), kind: "SUPPLIES" }, actor);
      await setItemKind(tx, { supplierProductId: await b.item("ممسحة"), kind: "TOOL" }, actor);
      expect(await operating(tx)).toEqual({ SUPPLIES: 66_67, TOOL: 66_67 });
      expect(await purchases(tx)).toBe(66_66);
    }));

  it("بنودٌ قُرئ بعضُها: ما لم يُقرأ بضاعةٌ كما كان — لا يُحمَّل على صابونٍ قُرئ وحده", () =>
    withRollback(async (tx) => {
      const actor = await makeActor(tx);
      const b = await bill(tx, { صابون: 50_00 }, 500_00);
      await setItemKind(tx, { supplierProductId: await b.item("صابون"), kind: "SUPPLIES" }, actor);
      expect(await operating(tx)).toEqual({ SUPPLIES: 50_00 });
      expect(await purchases(tx)).toBe(450_00);
    }));

  it("إشعارٌ دائن ينقص البابين بالنسبة نفسها، ونوعُ الفاتورة كاملةً يغلب أصنافَها", () =>
    withRollback(async (tx) => {
      const actor = await makeActor(tx);
      const b = await bill(tx, { كاسات: 600_00, صابون: 400_00 });
      await setItemKind(tx, { supplierProductId: await b.item("صابون"), kind: "SUPPLIES" }, actor);
      const [p] = await tx.insert(payments).values({ supplierId: b.supplierId, paidAt: day(`${MONTH}-20`), amountMinor: 115_00, status: "APPLIED", method: "CREDIT_NOTE" }).returning({ id: payments.id });
      await tx.insert(paymentAllocations).values({ paymentId: p.id, invoiceId: b.id, amountMinor: 115_00 });
      expect(await purchases(tx)).toBe(540_00);
      expect((await loadOperatingInvoices(MONTH, tx)).reduce((s, r) => s + r.amountMinor, 0)).toBe(360_00);

      await setInvoiceKind(tx, { invoiceId: b.id, kind: "MARKETING", reason: null }, actor);
      expect(await purchases(tx)).toBe(0);
      expect((await loadOperatingInvoices(MONTH, tx)).reduce((s, r) => s + r.amountMinor, 0)).toBe(900_00);
    }));

  it("«بضاعة لا تُجرد» تبقى في التكلفة ولا تُسأل، وما لم يُحكم عليه وهو كبيرٌ يُسأل", () =>
    withRollback(async (tx) => {
      const actor = await makeActor(tx);
      const b = await bill(tx, { جبن: 700_00, طاولة: 1_500_00 });
      const asked = async () => (await loadEquipmentQuestions(tx)).some((q) => q.invoiceId === b.id);
      expect(await asked()).toBe(true);
      await setItemKind(tx, { supplierProductId: await b.item("جبن"), kind: "GOODS" }, actor);
      expect(await asked()).toBe(true);
      await setItemKind(tx, { supplierProductId: await b.item("طاولة"), kind: "ASSET" }, actor);
      expect(await asked()).toBe(false);
      expect(await purchases(tx)).toBe(700_00);
      expect(await loadNonStockMinor(FROM, TO, tx)).toBe(700_00);
    }));
});

describe("مخزونٌ أو نوع — لا كلاهما", () => {
  it("الربطُ يرفع النوع، والنوعُ يفكّ الربط ويُكتب في السجلّ — والقاعدةُ ترفض اجتماعَهما ونوعاً مجهولاً", () =>
    withRollback(async (tx) => {
      const actor = await makeActor(tx);
      const cups = await makeStockProduct(tx, "كاسات", "PIECE", "OTHER");
      const b = await bill(tx, { كاسات: 100_00 });
      const id = await b.item("كاسات");
      const row = async () => (await tx.select({ kind: supplierProducts.purchaseKind, product: supplierProducts.productId }).from(supplierProducts).where(eq(supplierProducts.id, id)))[0];

      expect(await setItemKind(tx, { supplierProductId: id, kind: "SUPPLIES" }, actor)).toMatchObject({ changed: true, previous: null });
      await savePurchaseLink({ supplierProductId: id, productId: cups, packSize: "1", contentQuantity: "500", contentUnit: "PIECE" }, actor, tx);
      expect(await row()).toEqual({ kind: null, product: cups });

      await setItemKind(tx, { supplierProductId: id, kind: "TOOL" }, actor);
      expect(await row()).toEqual({ kind: "TOOL", product: null });
      const [log] = await tx.select({ before: auditLogs.before }).from(auditLogs)
        .where(and(eq(auditLogs.entityId, id), eq(auditLogs.action, "ITEM_KIND_SET"), sql`${auditLogs.before} ? 'productId'`));
      expect(log.before).toMatchObject({ productId: cups });

      for (const bad of [{ purchaseKind: "LUNCH" }, { purchaseKind: "SUPPLIES", productId: cups }]) {
        expect(await caught(tx.transaction((sp) => sp.update(supplierProducts).set(bad).where(eq(supplierProducts.id, id))))).toBeInstanceOf(Error);
      }
      await setItemKind(tx, { supplierProductId: id, kind: null }, actor);
      expect((await row()).kind).toBeNull();
      expect(await setItemKind(tx, { supplierProductId: id, kind: null }, actor)).toMatchObject({ changed: false });
    }));

  it("صيغةٌ أخرى للاسم دُمجت: الأصلُ يرث النوعَ إن لم يُحكم عليه", () =>
    withRollback(async (tx) => {
      const actor = await makeActor(tx);
      const b = await bill(tx, { "صابون يد": 40_00, "صابن يد": 40_00 });
      const kinds: Record<string, ItemKind> = { "صابن يد": "SUPPLIES" };
      for (const [name, kind] of Object.entries(kinds)) await setItemKind(tx, { supplierProductId: await b.item(name), kind }, actor);
      await mergeSupplierItems(tx, { supplierId: b.supplierId, from: normalizeItem("صابن يد"), into: normalizeItem("صابون يد") }, actor);
      const left = await tx.select({ kind: supplierProducts.purchaseKind }).from(supplierProducts).where(inArray(supplierProducts.supplierId, [b.supplierId]));
      expect(left).toEqual([{ kind: "SUPPLIES" }]);
    }));
});

describe("اسمُ الصنف كما على الورقة", () => {
  const linesOf = (tx: Tx, invoiceId: string) => tx.select({ id: invoiceLines.id, name: invoiceLines.description, key: invoiceLines.normalizedDescription, sp: invoiceLines.supplierProductId, total: invoiceLines.lineTotalMinor })
    .from(invoiceLines).where(eq(invoiceLines.invoiceId, invoiceId)).orderBy(invoiceLines.lineTotalMinor);
  const aliasesOf = async (tx: Tx, supplierId: string) => Object.fromEntries((await tx.select({ a: supplierItemAliases.aliasNormalized, c: supplierItemAliases.canonicalNormalized })
    .from(supplierItemAliases).where(eq(supplierItemAliases.supplierId, supplierId))).map((r) => [r.a, r.c]));

  it("اسمٌ آخرُ صحيح يُدمج في أصله ويُذكَر: القراءةُ القادمة به تقع على الصنف نفسه", () =>
    withRollback(async (tx) => {
      const actor = await makeActor(tx);
      const b = await bill(tx, { "فلاتر قهوة 02": 10_00, "ورق ترشيح 02": 20_00 });
      const keep = await b.item("فلاتر قهوة 02");
      const r = await renameSupplierItem(tx, { supplierProductId: await b.item("ورق ترشيح 02"), name: "فلاتر قهوة 02", misread: false }, actor);
      expect(r).toEqual({ changed: true, supplierProductId: keep, linesTouched: 1 });
      const lines = await linesOf(tx, b.id);
      expect(lines.map((l) => l.sp)).toEqual([keep, keep]);
      expect(lines.map((l) => l.name)).toEqual(["فلاتر قهوة 02", "ورق ترشيح 02"]);
      expect(lines.map((l) => l.total)).toEqual([10_00, 20_00]);
      expect(await aliasesOf(tx, b.supplierId)).toEqual({ [normalizeItem("ورق ترشيح 02")]: normalizeItem("فلاتر قهوة 02") });
    }));

  it("اسمٌ قُرئ خطأً: لا يُذكَر صيغةً، والبندُ يُكتب كما على الورقة", () =>
    withRollback(async (tx) => {
      const actor = await makeActor(tx);
      const b = await bill(tx, { "فلاتر قهوة 02": 10_00, "لاتيه 02": 20_00 });
      const wrong = await b.item("لاتيه 02");
      await renameSupplierItem(tx, { supplierProductId: wrong, name: "فلاتر قهوة 02", misread: true }, actor);
      expect((await linesOf(tx, b.id)).map((l) => l.name)).toEqual(["فلاتر قهوة 02", "فلاتر قهوة 02"]);
      expect(await aliasesOf(tx, b.supplierId)).toEqual({});
      expect(await tx.select().from(supplierProducts).where(eq(supplierProducts.id, wrong))).toEqual([]);
    }));

  it("وما استُبدل من وصفٍ آخر للصنف نفسه يبقى بنصّه في السجلّ", () =>
    withRollback(async (tx) => {
      const actor = await makeActor(tx);
      const b = await bill(tx, { "لاتيه 02": 20_00 });
      const id = await b.item("لاتيه 02");
      const [l] = await linesOf(tx, b.id);
      await tx.update(invoiceLines).set({ description: "لاتية ورقي 02" }).where(eq(invoiceLines.id, l.id));
      await renameSupplierItem(tx, { supplierProductId: id, name: "فلاتر قهوة 02", misread: true }, actor);
      const [log] = await tx.select({ before: auditLogs.before }).from(auditLogs).where(and(eq(auditLogs.action, "SUPPLIER_ITEM_RENAMED"), eq(auditLogs.entityId, id)));
      expect(JSON.stringify(log.before)).toContain("لاتية ورقي 02");
    }));

  it("بلا توأم: يُعاد اسمُه في مكانه بربطه ونوعه، والاسمُ القديم صيغةٌ له — ومرّةً ثانيةً لا شيء", () =>
    withRollback(async (tx) => {
      const actor = await makeActor(tx);
      const b = await bill(tx, { "صابون سايل": 10_00 });
      const id = await b.item("صابون سايل");
      await setItemKind(tx, { supplierProductId: id, kind: "SUPPLIES" }, actor);
      expect(await renameSupplierItem(tx, { supplierProductId: id, name: "صابون يدين 5 لتر", misread: false }, actor)).toEqual({ changed: true, supplierProductId: id, linesTouched: 1 });
      expect(await renameSupplierItem(tx, { supplierProductId: id, name: "صابون يدين 5 لتر", misread: false }, actor)).toEqual({ changed: false, supplierProductId: id, linesTouched: 0 });
      const [sp] = await tx.select().from(supplierProducts).where(eq(supplierProducts.id, id));
      expect(sp).toMatchObject({ displayName: "صابون يدين 5 لتر", normalizedDescription: normalizeItem("صابون يدين 5 لتر"), purchaseKind: "SUPPLIES" });
      expect((await linesOf(tx, b.id))[0].key).toBe(normalizeItem("صابون يدين 5 لتر"));
      expect(await aliasesOf(tx, b.supplierId)).toEqual({ [normalizeItem("صابون سايل")]: normalizeItem("صابون يدين 5 لتر") });
      expect(await tx.select().from(auditLogs).where(and(eq(auditLogs.action, "SUPPLIER_ITEM_RENAMED"), eq(auditLogs.entityId, id)))).toHaveLength(1);
    }));

  it("بندٌ واحد يُنقل إلى صنفه ومبلغُه كما هو، ولا يُنقل إلى مورّدٍ آخر", () =>
    withRollback(async (tx) => {
      const actor = await makeActor(tx);
      const b = await bill(tx, { "نكهة فانيلا": 48_00, "نكهة خوخ": 96_00 });
      const [vanilla] = await linesOf(tx, b.id);
      const peach = await b.item("نكهة خوخ");
      expect(await moveInvoiceLineToItem(tx, { lineId: vanilla.id, supplierProductId: peach }, actor)).toEqual({ changed: true });
      expect(await moveInvoiceLineToItem(tx, { lineId: vanilla.id, supplierProductId: peach }, actor)).toEqual({ changed: false });
      expect((await linesOf(tx, b.id)).map((l) => [l.name, l.sp, l.total])).toEqual([["نكهة خوخ", peach, 48_00], ["نكهة خوخ", peach, 96_00]]);
      const other = await bill(tx, { "نكهة خوخ": 1_00 });
      const e = await caught(moveInvoiceLineToItem(tx, { lineId: vanilla.id, supplierProductId: await other.item("نكهة خوخ") }, actor));
      expect((e as Error).message).toContain("غير موجود عند هذا المورّد");
    }));
});
