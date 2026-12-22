import { describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { products } from "@/db/schema";
import { caught, makeInvoice, makeSupplier, withRollback } from "@/test/db";
import { InvoiceLinesRefused, replaceLines } from "./invoice.service";
import { isolateProducts, makeActor, makeBranch, makeInvoicePurchase, makeStockProduct } from "@/test/inventory";
import { recomputeCount, startCount } from "./inventory.service";
import { createReceipt } from "./inventory-receipt.service";
import {
  PurchaseLinkRefused, loadPurchaseLinks, loadStockItemOptions, savePurchaseLink,
} from "./inventory-purchase-link.service";
import { loadStockLinks } from "./stock-link.service";
import { toCanonical } from "@/lib/inventory/units";
import type { Tx } from "./types";

/**
 * بندُ الفاتورة ← صنفُ الجرد، من داخل الجرد — على المخطّط الحقيقيّ.
 *
 * «1 كيلو اوغندا» في الفاتورة و«بنّ» في الوصفة: بلا ربطٍ لا يدخل البندُ
 * الجرد، وبربطٍ بلا عبوةٍ يبقى «غير معروف». والربطُ مع العبوة يُدخله،
 * ويبقى لصنف المورّد فلا يُسأل عنه في الأسبوع التالي.
 */

const WEEK = { start: "2026-09-13", end: "2026-09-19" };
const NEXT = { start: "2026-09-20", end: "2026-09-26" };

async function setup(tx: Tx) {
  const actorId = await makeActor(tx);
  const branch = await makeBranch(tx);
  const coffee = await makeStockProduct(tx, "بنّ", "G", "COFFEE");
  const milk = await makeStockProduct(tx, "حليب", "L", "DAIRY");
  await isolateProducts(tx, [coffee, milk]);
  /* خمسةُ أكياس، والصنفُ بلا ربطٍ ولا عبوة — كما يصل من الاستخراج */
  const lineId = await makeInvoicePurchase(tx, coffee, "2026-09-14", 440_00, null);
  const [{ sp }] = (await tx.execute<{ sp: string }>(sql`
    update invoice_lines set qty = 5 where id = ${lineId} returning supplier_product_id as sp
  `)).rows;
  await tx.execute(sql`update supplier_products set product_id = null where id = ${sp}`);
  return { actorId, branch, coffee, milk, sp };
}

describe("ربط بنود الفواتير من الجرد", () => {
  it("غير المربوط يظهر بحاله، والربط مع العبوة يدخل ٥ × ١ كجم = ٥٠٠٠ جرام", () =>
    withRollback(async (tx) => {
      const { actorId, branch, coffee, sp } = await setup(tx);
      const { countId } = await startCount({ periodStart: WEEK.start, periodEnd: WEEK.end, branchId: branch.id, actorId }, tx);
      const options = await loadStockItemOptions(tx);

      const before = await loadPurchaseLinks(WEEK.start, WEEK.end, options, tx);
      const row = before.find((r) => r.supplierProductId === sp)!;
      expect(row.status).toBe("UNLINKED_PRODUCT");
      expect(row.qtyText).toBe("5");

      await savePurchaseLink({ supplierProductId: sp, productId: coffee, packSize: "1", contentQuantity: "1", contentUnit: "KG" }, actorId, tx);

      const after = (await loadPurchaseLinks(WEEK.start, WEEK.end, options, tx)).find((r) => r.supplierProductId === sp)!;
      expect(after.status).toBe("LINKED");
      expect(after.pack).toEqual({ packSize: "1", contentQuantity: "1", contentUnit: "KG" });

      const report = await recomputeCount(countId, tx);
      const line = report.lines.find((l) => l.productId === coffee)!;
      expect(line.purchasesMilli).toBe(toCanonical(5_000_000, "G"));

      const [audit] = (await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from audit_logs where action = 'PRODUCT_LINKED' and entity_id = ${sp}
      `)).rows;
      expect(audit.n).toBe(1);
    }));

  it("والربط يبقى: فاتورة الأسبوع التالي من الصنف نفسه تدخل بلا سؤال", () =>
    withRollback(async (tx) => {
      const { actorId, coffee, sp } = await setup(tx);
      await savePurchaseLink({ supplierProductId: sp, productId: coffee, packSize: "1", contentQuantity: "1", contentUnit: "KG" }, actorId, tx);
      await tx.execute(sql`
        insert into invoice_lines (id, invoice_id, description, normalized_description, qty, unit_price_minor, line_total_minor,
                                   invoice_date, supplier_id, supplier_product_id)
        select 'il-next-' || ${sp}, invoice_id, description, normalized_description, 2, unit_price_minor, line_total_minor,
               ${new Date("2026-09-22T09:00:00+03:00")}, supplier_id, supplier_product_id
          from invoice_lines where supplier_product_id = ${sp} limit 1
      `);
      await tx.execute(sql`
        update invoices set invoice_date = ${new Date("2026-09-22T09:00:00+03:00")}, received_on = null
         where id = (select invoice_id from invoice_lines where id = ${`il-next-${sp}`})
      `);
      const next = await loadPurchaseLinks(NEXT.start, NEXT.end, await loadStockItemOptions(tx), tx);
      expect(next.find((r) => r.supplierProductId === sp)?.status).toBe("LINKED");
    }));

  it("اللتر لا يحوّل إلى جرام — يرفض ولا يكتب شيء", () =>
    withRollback(async (tx) => {
      const { actorId, coffee, sp } = await setup(tx);
      const e = await caught(savePurchaseLink(
        { supplierProductId: sp, productId: coffee, packSize: "12", contentQuantity: "1", contentUnit: "L" }, actorId, tx,
      ));
      expect(e).toBeInstanceOf(PurchaseLinkRefused);
      const [row] = (await tx.execute<{ product_id: string | null; content_unit: string | null }>(sql`
        select product_id, content_unit::text from supplier_products where id = ${sp}
      `)).rows;
      expect(row).toEqual({ product_id: null, content_unit: null });
    }));

  it("والصفر ليس عبوة", () =>
    withRollback(async (tx) => {
      const { actorId, coffee, sp } = await setup(tx);
      const e = await caught(savePurchaseLink(
        { supplierProductId: sp, productId: coffee, packSize: "0", contentQuantity: "1", contentUnit: "KG" }, actorId, tx,
      ));
      expect(e).toBeInstanceOf(PurchaseLinkRefused);
    }));

  it("المربوطُ بصنفٍ أُوقف في فودكس مربوطٌ — لا يُسأل عنه ولا يُقترَح له غيرُه", () =>
    withRollback(async (tx) => {
      const { actorId, coffee, sp } = await setup(tx);
      await savePurchaseLink({ supplierProductId: sp, productId: coffee, packSize: "1", contentQuantity: "1", contentUnit: "KG" }, actorId, tx);
      await tx.update(products).set({ isActive: false }).where(eq(products.id, coffee));
      const options = await loadStockItemOptions(tx);
      const row = (await loadPurchaseLinks(WEEK.start, WEEK.end, options, tx)).find((r) => r.supplierProductId === sp)!;
      expect(row).toMatchObject({ status: "LINKED", stopped: true, suggestedProductId: null });
      const all = (await loadStockLinks(tx)).rows.find((r) => r.supplierProductId === sp)!;
      expect(all).toMatchObject({ status: "LINKED", stopped: true, suggestedProductId: null, suggestedKind: null });
    }));

  it("كما في الإنتاج: فاتورة تحفظ فيبنى صنف مورّدها، ويربط مرّةً فتدخل التالية مربوطةً وحدها", () =>
    withRollback(async (tx) => {
      const actorId = await makeActor(tx);
      const coffee = await makeStockProduct(tx, "بنّ أوغندا أميولو", "G", "COFFEE");
      await isolateProducts(tx, [coffee]);
      const supplierId = await makeSupplier(tx);
      const item = { description: "1 كيلو اوغندا اميولو مقطرة اكياس بيضاء", quantity: "5", unitPrice: "88", lineTotal: "440" };

      /* بنودٌ كانت تُكتَب بلا صنف مورّد — فلا يراها لوحُ الربط أصلاً */
      const first = await makeInvoice(tx, supplierId, 506_00, "2026-09-14");
      await replaceLines(tx, { invoiceId: first, supplierId, invoiceDate: new Date("2026-09-14T09:00:00+03:00"), subtotalMinor: 440_00, lines: [item] });
      const options = await loadStockItemOptions(tx);
      const row = (await loadPurchaseLinks(WEEK.start, WEEK.end, options, tx)).find((r) => r.displayName.includes("اوغندا"))!;
      expect(row.status).toBe("UNLINKED_PRODUCT");
      expect(row.suggestedProductId).toBe(coffee);
      expect(row.guessedPack).toEqual({ packSize: "1", contentQuantity: "1", contentUnit: "KG" });

      await savePurchaseLink({ supplierProductId: row.supplierProductId, productId: coffee, packSize: "1", contentQuantity: "1", contentUnit: "KG" }, actorId, tx);

      const second = await makeInvoice(tx, supplierId, 506_00, "2026-09-21");
      await replaceLines(tx, { invoiceId: second, supplierId, invoiceDate: new Date("2026-09-21T09:00:00+03:00"), subtotalMinor: 440_00, lines: [item] });
      const next = (await loadPurchaseLinks(NEXT.start, NEXT.end, options, tx)).find((r) => r.supplierProductId === row.supplierProductId)!;
      expect(next.status).toBe("LINKED");
      expect(next.countedText).not.toBeNull();
    }));

  it("إعادة قراءة الفاتورة لا تفكّ الاستلام المربوط ببندها — فلا تحسب البضاعة مرّتين", () =>
    withRollback(async (tx) => {
      const actorId = await makeActor(tx);
      const branch = await makeBranch(tx);
      const coffee = await makeStockProduct(tx, "بنّ", "G", "COFFEE");
      await isolateProducts(tx, [coffee]);
      const supplierId = await makeSupplier(tx);
      const invoiceId = await makeInvoice(tx, supplierId, 506_00, "2026-09-14");
      const lines = [
        { description: "بن اوغندا 1 كيلو", quantity: "5", unitPrice: "80", lineTotal: "400" },
        { description: "توصيل", quantity: "1", unitPrice: "40", lineTotal: "40" },
      ];
      const at = new Date("2026-09-14T09:00:00+03:00");
      await replaceLines(tx, { invoiceId, supplierId, invoiceDate: at, subtotalMinor: 440_00, lines });
      const [coffeeLine] = (await tx.execute<{ id: string }>(sql`
        select id from invoice_lines where invoice_id = ${invoiceId} and description like 'بن%'
      `)).rows;
      const receiptId = await createReceipt({
        productId: coffee, branchId: branch.id, receivedOn: "2026-09-14", enteredMilli: 5_000, unit: "KG",
        resolution: { kind: "LINK", invoiceLineId: coffeeLine.id },
      }, actorId, tx);

      /* إعادةُ القراءة: السعرُ صُحّح، والبندُ نفسُه */
      await replaceLines(tx, { invoiceId, supplierId, invoiceDate: at, subtotalMinor: 440_00, lines: [
        { ...lines[0], unitPrice: "80.00" }, lines[1],
      ] });

      const [after] = (await tx.execute<{ line: string | null; n: number }>(sql`
        select r.invoice_line_id as line, (select count(*)::int from invoice_lines where invoice_id = ${invoiceId}) as n
          from inventory_receipts r where r.id = ${receiptId}
      `)).rows;
      expect(after).toEqual({ line: coffeeLine.id, n: 2 });

      /* وما اختفى من القراءة الجديدة يُحذَف، وما جدّ يُضاف */
      await replaceLines(tx, { invoiceId, supplierId, invoiceDate: at, subtotalMinor: 400_00, lines: [lines[0]] });
      const [only] = (await tx.execute<{ n: number }>(sql`select count(*)::int as n from invoice_lines where invoice_id = ${invoiceId}`)).rows;
      expect(only.n).toBe(1);
    }));

  it("بندان بالوصف نفسه يقرنان بالكمّيّة لا بالترتيب — والمربوط الغائب يردّ لا يحذف", () =>
    withRollback(async (tx) => {
      const actorId = await makeActor(tx);
      const branch = await makeBranch(tx);
      const milk = await makeStockProduct(tx, "حليب", "L", "DAIRY");
      await isolateProducts(tx, [milk]);
      const supplierId = await makeSupplier(tx);
      const invoiceId = await makeInvoice(tx, supplierId, 138_00, "2026-09-14");
      const at = new Date("2026-09-14T09:00:00+03:00");
      const ten = { description: "حليب", quantity: "10", unitPrice: "10", lineTotal: "100" };
      const two = { description: "حليب", quantity: "2", unitPrice: "10", lineTotal: "20" };
      await replaceLines(tx, { invoiceId, supplierId, invoiceDate: at, subtotalMinor: 120_00, lines: [ten, two] });
      const [tenLine] = (await tx.execute<{ id: string }>(sql`
        select id from invoice_lines where invoice_id = ${invoiceId} and qty = 10
      `)).rows;
      await createReceipt({
        productId: milk, branchId: branch.id, receivedOn: "2026-09-14", enteredMilli: 10_000, unit: "L",
        resolution: { kind: "LINK", invoiceLineId: tenLine.id },
      }, actorId, tx);

      /* القراءةُ الجديدة بالترتيب المعكوس */
      await replaceLines(tx, { invoiceId, supplierId, invoiceDate: at, subtotalMinor: 120_00, lines: [two, ten] });
      const [still] = (await tx.execute<{ qty: string }>(sql`select qty::text from invoice_lines where id = ${tenLine.id}`)).rows;
      expect(Number(still.qty)).toBe(10);

      /* وقراءةٌ لا يرد فيها البندُ المربوط تُردّ ولا تمسّ شيئاً */
      const e = await caught(replaceLines(tx, { invoiceId, supplierId, invoiceDate: at, subtotalMinor: 20_00, lines: [two] }));
      expect(e).toBeInstanceOf(InvoiceLinesRefused);
      const [n] = (await tx.execute<{ n: number }>(sql`select count(*)::int as n from invoice_lines where invoice_id = ${invoiceId}`)).rows;
      expect(n.n).toBe(2);
    }));
});

