import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { makeInvoice, withRollback } from "@/test/db";
import { makeActor, makeInvoicePurchase, makeStockProduct } from "@/test/inventory";
import { addDays, todayInRiyadh } from "@/lib/riyadh-time";
import { savePurchaseLink } from "./inventory-purchase-link.service";
import { loadNewUnlinked, NEW_UNLINKED_DAYS, notStockKey } from "./stock-link.service";
import type { Tx } from "./types";

/**
 * صنفٌ معروف قُرئ بصيغةٍ جديدة فصار صنفَ مورّدٍ بلا ربط — كاساتُ الكوب الذهبي (ديسمبر ٢٠٢٦):
 * الفاتورةُ في الدفتر ولم تدخل الجرد. يُسأل عنه ما دام المورّدُ يبيعنا أصنافَ جرد.
 */

/** بندٌ جديد غير مربوط عند مورّد البند `lineId` نفسه، في فاتورةٍ يومُها `day`. */
async function newVariant(tx: Tx, lineId: string, day: string, totalMinor: number): Promise<string> {
  const [{ supplier_id: supplierId }] = (await tx.execute<{ supplier_id: string }>(sql`select supplier_id from invoice_lines where id = ${lineId}`)).rows;
  const invoiceId = await makeInvoice(tx, supplierId, totalMinor, day);
  const sp = `sp-new-${Math.random().toString(36).slice(2, 10)}`;
  await tx.execute(sql`
    insert into supplier_products (id, supplier_id, normalized_description, display_name)
    values (${sp}, ${supplierId}, ${`variant-${sp}`}, 'كاسات بصيغة جديدة')
  `);
  await tx.execute(sql`
    insert into invoice_lines (id, invoice_id, description, normalized_description, qty, unit_price_minor, line_total_minor,
                               invoice_date, supplier_id, supplier_product_id)
    values (${`il-${sp}`}, ${invoiceId}, 'كاسات بصيغة جديدة', ${`variant-${sp}`}, 1, ${totalMinor}, ${totalMinor},
            ${new Date(`${day}T09:00:00+03:00`)}, ${supplierId}, ${sp})
  `);
  return sp;
}

describe("صنفٌ جديد من مورّد المخزون لم يدخل الجرد", () => {
  it("يُسأل عنه، ويسكت حين يُربط أو يُقال «ليس مخزوناً»", () =>
    withRollback(async (tx) => {
      const actorId = await makeActor(tx);
      const cups = await makeStockProduct(tx, "كاسات", "PIECE", "OTHER");
      const today = todayInRiyadh();
      /* مورّدٌ نشتري منه الكاسات مربوطةً منذ زمن */
      const old = await makeInvoicePurchase(tx, cups, addDays(today, -200), 100_00, { packSize: "1", contentUnit: "PIECE", contentQuantity: "500", qty: "1" });
      const fresh = await newVariant(tx, old, addDays(today, -3), 8_606_25);
      const stale = await newVariant(tx, old, addDays(today, -(NEW_UNLINKED_DAYS + 5)), 50_00);

      const found = (await loadNewUnlinked(tx)).map((n) => n.supplierProductId);
      expect(found).toContain(fresh);
      /* القديمُ خارج النافذة: صار في «بلا ربط» لا في «جديد» */
      expect(found).not.toContain(stale);
      const row = (await loadNewUnlinked(tx)).find((n) => n.supplierProductId === fresh)!;
      expect(row.valueMinor).toBe(8_606_25);
      expect(row.firstDay).toBe(addDays(today, -3));

      await savePurchaseLink({ supplierProductId: fresh, productId: cups, packSize: "1", contentQuantity: "500", contentUnit: "PIECE" }, actorId, tx);
      expect((await loadNewUnlinked(tx)).map((n) => n.supplierProductId)).not.toContain(fresh);

      const broom = await newVariant(tx, old, addDays(today, -2), 40_00);
      expect((await loadNewUnlinked(tx)).map((n) => n.supplierProductId)).toContain(broom);
      await tx.execute(sql`insert into alert_resolutions (key, decision) values (${notStockKey(broom)}, 'DISMISSED')`);
      expect((await loadNewUnlinked(tx)).map((n) => n.supplierProductId)).not.toContain(broom);
    }));

  it("ومورّدٌ لا يبيعنا أصنافَ جرد (خدمات) لا يُسأل عن بنوده", () =>
    withRollback(async (tx) => {
      const today = todayInRiyadh();
      const cups = await makeStockProduct(tx, "كاسات", "PIECE", "OTHER");
      const line = await makeInvoicePurchase(tx, cups, addDays(today, -200), 100_00, null);
      /* أُلغي ربطُ صنفه الوحيد: المورّدُ لم يعد مورّدَ مخزون */
      await tx.execute(sql`update supplier_products set product_id = null where id = (select supplier_product_id from invoice_lines where id = ${line})`);
      const fresh = await newVariant(tx, line, addDays(today, -1), 30_00);
      expect((await loadNewUnlinked(tx)).map((n) => n.supplierProductId)).not.toContain(fresh);
    }));
});
