import { eq, sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { invoiceLines, supplierPackHistory, supplierProducts } from "@/db/schema";
import { withRollback } from "@/test/db";
import { makeActor, makeInvoicePurchase, makeStockProduct } from "@/test/inventory";
import type { Tx } from "@/services/types";
import { loadPurchaseLines } from "./inventory.service";
import { loadPackChanges, loadPackSpecs, loadRepackedLines, packKey, savePackChange, undoPackChange } from "./pack-history.service";
import { loadPriceLines } from "./price-watch.service";

const CARTON = { packSize: "1", contentUnit: "PIECE", contentQuantity: "500", qty: "2" };

/** كرتونُ علبٍ اشتُري في مايو ثمّ في نوفمبر من مورّدٍ واحد. */
async function cartons(tx: Tx) {
  const productId = await makeStockProduct(tx, "علب", "PIECE");
  const [may, nov] = [await makeInvoicePurchase(tx, productId, "2024-05-10", 30_000, CARTON), await makeInvoicePurchase(tx, productId, "2024-11-16", 43_000, CARTON)];
  const [first] = await tx.select().from(invoiceLines).where(eq(invoiceLines.id, may));
  await tx.update(invoiceLines).set({ supplierId: first.supplierId, supplierProductId: first.supplierProductId, normalizedDescription: first.normalizedDescription, unitPriceMinor: 21_500 }).where(eq(invoiceLines.id, nov));
  await tx.update(invoiceLines).set({ unitPriceMinor: 15_000 }).where(eq(invoiceLines.id, may));
  return { productId, supplierId: first.supplierId!, normalized: first.normalizedDescription, spId: first.supplierProductId!, may, nov };
}
const change = (spId: string, over: object = {}) => ({
  supplierProductId: spId, untilDay: "2024-11-01", before: { packSize: "1", contentQuantity: "300" }, now: { packSize: "1", contentQuantity: "500" }, ...over,
});
const bought = async (tx: Tx, productId: string) => (await loadPurchaseLines("2024-05-01", "2024-12-01", tx)).inPeriod
  .filter((l) => l.productId === productId).map((l) => [l.invoiceDate, l.contentQuantity === null ? null : Number(l.contentQuantity)]);

describe("تغيّر حجمُ عبوة المورّد", () => {
  it("ما قبل يومها يُقرأ بالعبوة القديمة كمّيّةً وسعراً، وما بعده كما هو — والتراجعُ يعيده", () => withRollback(async (tx) => {
    const c = await cartons(tx);
    const actor = await makeActor(tx);
    expect(await bought(tx, c.productId)).toEqual([["2024-05-10", 500], ["2024-11-16", 500]]);

    expect(await savePackChange(change(c.spId), actor, tx)).toMatchObject({ lines: 1 });

    expect(await bought(tx, c.productId)).toEqual([["2024-05-10", 300], ["2024-11-16", 500]]);
    const prices = (await loadPriceLines({ supplierId: c.supplierId }, tx)).sort((a, b) => a.day.localeCompare(b.day));
    /* كرتونا ٣٠٠ بمئةٍ وخمسين = ١٫٢ كرتونٍ من ٥٠٠ بمئتين وخمسين */
    expect(prices.map((l) => [l.unitMinor, l.qtyMilli])).toEqual([[25_000, 1_200], [21_500, 2_000]]);
    expect((await loadRepackedLines(tx)).get(c.may)).toEqual({ unitMinor: 25_000, quantity: 1.2 });
    expect((await loadRepackedLines(tx)).has(c.nov)).toBe(false);
    expect(await loadPackChanges(tx)).toContainEqual(expect.objectContaining({ supplierProductId: c.spId, untilDay: "2024-11-01", before: "300", now: "500" }));

    /* مرّةً ثانية بالعدد الصحيح وبأرقام لوحة المفاتيح العربيّة: تصحيحٌ لا سطران */
    await savePackChange(change(c.spId, { before: { packSize: "١", contentQuantity: "٢٥٠" } }), actor, tx);
    expect(await tx.select({ q: supplierPackHistory.contentQuantity }).from(supplierPackHistory).where(eq(supplierPackHistory.supplierProductId, c.spId))).toEqual([{ q: "250.000" }]);

    await undoPackChange({ supplierProductId: c.spId, untilDay: "2024-11-01" }, actor, tx);
    expect(await bought(tx, c.productId)).toEqual([["2024-05-10", 500], ["2024-11-16", 500]]);
    await expect(undoPackChange({ supplierProductId: c.spId, untilDay: "2024-11-01" }, actor, tx)).rejects.toThrow("تُراجع عنه من قبل");
    const audit = await tx.execute<{ n: number }>(sql`select count(*)::int as n from audit_logs where action = 'PACK_CHANGED' and entity_id = ${c.spId}`);
    expect(audit.rows[0].n).toBe(3);
  }));

  it("يرفض ما لا معنى له: العددُ نفسه، ويومٌ لم يأت، ولا فاتورةَ قبله، وصفرٌ، وصنفٌ بلا عبوة", () => withRollback(async (tx) => {
    const c = await cartons(tx);
    const actor = await makeActor(tx);
    const refuse = (over: object, why: string) => expect(savePackChange(change(c.spId, over), actor, tx)).rejects.toThrow(why);
    await refuse({ before: { packSize: "5", contentQuantity: "100" } }, "لم تتغيّر العبوة");
    await refuse({ untilDay: "2999-01-01" }, "لم يأت بعد");
    await refuse({ untilDay: "2024-05-10" }, "لا فاتورة لهذا الصنف قبل هذا اليوم");
    await refuse({ before: { packSize: "1", contentQuantity: "0" } }, "أكبر من صفر");
    await refuse({ before: { packSize: "1", contentQuantity: "5,200" } }, "أكبر من صفر");
    await tx.update(supplierProducts).set({ packSize: null, contentUnit: null, contentQuantity: null }).where(eq(supplierProducts.id, c.spId));
    await refuse({}, "اربط الصنف بالمخزون أولاً");
  }));

  it("والجردُ يقدّر القديمة ما دام المورّدُ واحداً ولم يُجَب بعد", () => withRollback(async (tx) => {
    const c = await cartons(tx);
    const asked = [{ supplierId: c.supplierId, normalized: c.normalized, sinceDay: "2024-11-16" }];
    const lost = new Map([[c.productId, 400_000]]);
    expect((await loadPackSpecs(asked, lost, tx)).get(packKey(c.supplierId, c.normalized))).toMatchObject({ packSize: "1", contentQuantity: "500", countsSay: "300", changes: [] });
    await savePackChange(change(c.spId), await makeActor(tx), tx);
    expect((await loadPackSpecs(asked, lost, tx)).get(packKey(c.supplierId, c.normalized))).toMatchObject({ countsSay: null, changes: [{ untilDay: "2024-11-01", contentQuantity: "300" }] });
    expect(await loadPackSpecs([], lost, tx)).toEqual(new Map());
  }));
});
