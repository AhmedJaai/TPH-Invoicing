import { describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { day, makeInvoice, makeSupplier, withRollback } from "@/test/db";
import { paymentAllocations, payments, users } from "@/db/schema";
import { allocate, createPayment } from "./payment.service";
import { markPaidByOwner } from "./supplier-credit.service";
import { correctInvoice, correctInvoiceLine, correctInvoiceLines, InvoiceCorrectionRefused } from "./invoice-correction.service";
import { replaceLines } from "./invoice.service";
import type { Tx } from "./types";

/* الحكمُ على الضريبة يقارن رقمَ المشتري برقمنا — كما في document-record */
process.env.COMPANY_VAT_NUMBER ??= "310007971600003";

async function someone(tx: Tx): Promise<string> {
  const [u] = await tx.insert(users).values({ email: `fix-${Date.now()}-${Math.random()}@test.local` }).returning({ id: users.id });
  return u.id;
}

describe("تصحيح مورّد الفاتورة وتاريخها", () => {
  it("قرئ المورّد خطأً: يفكّ سداد السابق ويعود إلى فاتورته، وتتبعها بنودها", () =>
    withRollback(async (tx) => {
      const wrong = await makeSupplier(tx);
      const right = await makeSupplier(tx);
      const inv = await makeInvoice(tx, wrong, 400_00, "2026-09-10");
      await replaceLines(tx, { invoiceId: inv, supplierId: wrong, invoiceDate: day("2026-09-10"), subtotalMinor: null, lines: [
        { description: "حليب 1 لتر", quantity: "10", unitPrice: "40", lineTotal: "400" },
      ] });
      const other = await makeInvoice(tx, wrong, 400_00, "2026-09-12");
      const pay = await createPayment(tx, { supplierId: wrong, paidAt: day("2026-09-11"), amountMinor: 400_00, method: "BANK_TRANSFER", acknowledgeTwin: true });
      await allocate(tx, pay, 400_00, [{ invoiceId: inv, amountMinor: 400_00 }]);

      const out = await correctInvoice(tx, { invoiceId: inv, supplierId: right }, await someone(tx));
      expect(out.releasedMinor).toBe(400_00);

      /* مالُ المورّد السابق عاد إلى فاتورته الأخرى — لا يبقى على فاتورةِ غيره */
      const allocs = await tx.select({ invoiceId: paymentAllocations.invoiceId }).from(paymentAllocations).where(eq(paymentAllocations.paymentId, pay));
      expect(allocs).toEqual([{ invoiceId: other }]);
      const [line] = (await tx.execute<{ s: string; sp_supplier: string }>(sql`
        select il.supplier_id as s, sp.supplier_id as sp_supplier
          from invoice_lines il join supplier_products sp on sp.id = il.supplier_product_id where il.invoice_id = ${inv}
      `)).rows;
      expect(line).toEqual({ s: right, sp_supplier: right });
    }));

  it("التاريخ يصحّح فينتقل الشهر", () =>
    withRollback(async (tx) => {
      const s = await makeSupplier(tx);
      const inv = await makeInvoice(tx, s, 100_00, "2026-09-02");
      await correctInvoice(tx, { invoiceId: inv, invoiceDate: "2026-08-28" }, await someone(tx));
      const [r] = (await tx.execute<{ m: string; d: string }>(sql`
        select i.period_month as m, d.period_month as d from invoices i join documents d on d.id = i.document_id where i.id = ${inv}
      `)).rows;
      expect(r).toEqual({ m: "2026-08", d: "2026-08" });
    }));

  const paidOn = async (tx: Tx, id: string) => {
    const [p] = await tx.select({ at: payments.paidAt, m: payments.appliesToMonth, s: payments.supplierId }).from(payments).where(eq(payments.id, id));
    return { day: p.at.toISOString().slice(0, 10), month: p.m, supplier: p.s };
  };

  it("نادك «٠٣-١٢» قُرئت ١٢ مارس: ما دفعه المالك بنفسه يتبع تاريخ الفاتورة المصحَّح ومورّدها", () =>
    withRollback(async (tx) => {
      const s = await makeSupplier(tx);
      const right = await makeSupplier(tx);
      const inv = await makeInvoice(tx, s, 156_98, "2026-03-12");
      const own = await markPaidByOwner(tx, inv, { fromTransfers: true });
      const actor = await someone(tx);
      await correctInvoice(tx, { invoiceId: inv, invoiceDate: "2026-12-03" }, actor);
      expect(await paidOn(tx, own.ownerPaymentId)).toEqual({ day: "2026-12-03", month: "2026-12", supplier: s });

      const out = await correctInvoice(tx, { invoiceId: inv, supplierId: right }, actor);
      expect(out.releasedMinor).toBe(0);
      expect((await paidOn(tx, own.ownerPaymentId)).supplier).toBe(right);
    }));

  it("سدادٌ له يومُه — حوالةٌ، أو نقدٌ في يومٍ آخر — لا يتحرّك مع الفاتورة", () =>
    withRollback(async (tx) => {
      const s = await makeSupplier(tx);
      const inv = await makeInvoice(tx, s, 200_00, "2026-09-02");
      const bank = await createPayment(tx, { supplierId: s, paidAt: day("2026-09-02"), amountMinor: 100_00, method: "BANK_TRANSFER", acknowledgeTwin: true });
      await allocate(tx, bank, 100_00, [{ invoiceId: inv, amountMinor: 100_00 }]);
      const cash = await createPayment(tx, { supplierId: s, paidAt: day("2026-09-05"), amountMinor: 100_00, method: "CASH", acknowledgeTwin: true });
      await allocate(tx, cash, 100_00, [{ invoiceId: inv, amountMinor: 100_00 }]);
      await correctInvoice(tx, { invoiceId: inv, invoiceDate: "2026-08-28" }, await someone(tx));
      expect((await paidOn(tx, bank)).day).toBe("2026-09-02");
      expect((await paidOn(tx, cash)).day).toBe("2026-09-05");
    }));
});

describe("تصحيح كمية البند", () => {
  const lineOf = async (tx: Tx, inv: string) => (await tx.execute<{ id: string; qty: string | null; unit: number; total: number; basis: string }>(sql`
    select id, qty::text as qty, unit_price_minor as unit, line_total_minor as total, pricing_basis as basis from invoice_lines where invoice_id = ${inv}
  `)).rows[0];

  it("خمسة كيلو قُرئت واحداً: الكمية تُصحَّح وسعر الوحدة يُشتقّ والمجموع لا يتغيّر", () =>
    withRollback(async (tx) => {
      const s = await makeSupplier(tx);
      const inv = await makeInvoice(tx, s, 833_75, "2026-10-19");
      await replaceLines(tx, { invoiceId: inv, supplierId: s, invoiceDate: day("2026-10-19"), subtotalMinor: 725_00, lines: [
        { description: "بن برازيلي تشوكليت", quantity: "1", unitPrice: "725", lineTotal: "725" },
      ] });
      const l = await lineOf(tx, inv);
      const actor = await someone(tx);

      const out = await correctInvoiceLine(tx, { lineId: l.id, quantity: "٥" }, actor);
      expect(out.changed).toBe(true);
      expect(await lineOf(tx, inv)).toMatchObject({ qty: "5.000", unit: 145_00, total: 725_00, basis: "CONSISTENT" });

      /* مرّةً ثانية لا تغيّر شيئاً ولا تكتب قيداً ثانياً */
      expect((await correctInvoiceLine(tx, { lineId: l.id, quantity: "5" }, actor)).changed).toBe(false);
      const [{ n }] = (await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from audit_logs where action = 'INVOICE_LINE_CORRECTED' and entity_id = ${inv}
      `)).rows;
      expect(n).toBe(1);

      /* الفراغُ «غير معروفة» لا واحد */
      await correctInvoiceLine(tx, { lineId: l.id, quantity: "" }, actor);
      expect(await lineOf(tx, inv)).toMatchObject({ qty: null, total: 725_00, basis: "QTY_UNREAD" });
    }));

  it("نادك: ١٤ و١ قُرئا ٦ و٦ — يُصحَّح البندان معاً كمّيّةً ومجموعاً، ومرّةً ثانية لا تكتب", () =>
    withRollback(async (tx) => {
      const s = await makeSupplier(tx);
      const inv = await makeInvoice(tx, s, 156_98, "2026-12-03");
      await tx.execute(sql`update invoices set subtotal_minor = 13650, vat_minor = 2048 where id = ${inv}`);
      await replaceLines(tx, { invoiceId: inv, supplierId: s, invoiceDate: day("2026-12-03"), subtotalMinor: 136_50, lines: [
        { description: "حليب كامل الدسم", quantity: "6", unitPrice: "9.10", lineTotal: "54.60" },
        { description: "حليب قليل الدسم", quantity: "6", unitPrice: "9.10", lineTotal: "54.60" },
      ] });
      const lines = (await tx.execute<{ id: string; d: string }>(sql`select id, description d from invoice_lines where invoice_id = ${inv} order by description`)).rows;
      const full = lines.find((l) => l.d.includes("كامل"))!.id;
      const low = lines.find((l) => l.d.includes("قليل"))!.id;
      const actor = await someone(tx);
      const edits = [
        { lineId: full, quantity: "14", total: "127.40" },
        { lineId: low, quantity: "1", total: "9.10" },
      ];

      /* بنداً بنداً يبتعد المجموعُ أوّلاً (١٨٢ عن ١٣٦٫٥٠) — فيُرفض */
      await expect(correctInvoiceLines(tx, { invoiceId: inv, lines: [edits[0]] }, actor)).rejects.toThrow(InvoiceCorrectionRefused);

      const out = await correctInvoiceLines(tx, { invoiceId: inv, lines: edits }, actor);
      expect(out).toMatchObject({ changed: 2, sumBeforeMinor: 109_20, sumAfterMinor: 136_50 });
      const after = (await tx.execute<{ id: string; qty: string; unit: number; total: number; basis: string }>(sql`
        select id, qty::text qty, unit_price_minor unit, line_total_minor total, pricing_basis basis from invoice_lines where invoice_id = ${inv}
      `)).rows;
      expect(after.find((l) => l.id === full)).toMatchObject({ qty: "14.000", unit: 9_10, total: 127_40, basis: "CONSISTENT" });
      expect(after.find((l) => l.id === low)).toMatchObject({ qty: "1.000", unit: 9_10, total: 9_10, basis: "CONSISTENT" });

      /* رأسُ الفاتورة لا يُمسّ */
      const [head] = (await tx.execute<{ sub: number; total: number }>(sql`select subtotal_minor sub, total_minor total from invoices where id = ${inv}`)).rows;
      expect(head).toEqual({ sub: 136_50, total: 156_98 });

      expect((await correctInvoiceLines(tx, { invoiceId: inv, lines: edits }, actor)).changed).toBe(0);
      const [{ n }] = (await tx.execute<{ n: number }>(sql`
        select count(*)::int n from audit_logs where action = 'INVOICE_LINE_CORRECTED' and entity_id = ${inv}
      `)).rows;
      expect(n).toBe(2);
    }));

  it("مجموعٌ لا يُفهم أو صفرٌ أو بندٌ من فاتورةٍ أخرى يُرفض ولا يكتب", () =>
    withRollback(async (tx) => {
      const s = await makeSupplier(tx);
      const inv = await makeInvoice(tx, s, 115_00, "2026-12-03");
      const other = await makeInvoice(tx, s, 115_00, "2026-12-03");
      await replaceLines(tx, { invoiceId: inv, supplierId: s, invoiceDate: day("2026-12-03"), subtotalMinor: 100_00, lines: [
        { description: "حليب", quantity: "10", unitPrice: "10", lineTotal: "100" },
      ] });
      await replaceLines(tx, { invoiceId: other, supplierId: s, invoiceDate: day("2026-12-03"), subtotalMinor: 100_00, lines: [
        { description: "ماء", quantity: "10", unitPrice: "10", lineTotal: "100" },
      ] });
      const [l] = (await tx.execute<{ id: string }>(sql`select id from invoice_lines where invoice_id = ${inv}`)).rows;
      const [o] = (await tx.execute<{ id: string }>(sql`select id from invoice_lines where invoice_id = ${other}`)).rows;
      const actor = await someone(tx);
      await expect(correctInvoiceLines(tx, { invoiceId: inv, lines: [{ lineId: l.id, quantity: "10", total: "مئة" }] }, actor)).rejects.toThrow(InvoiceCorrectionRefused);
      await expect(correctInvoiceLines(tx, { invoiceId: inv, lines: [{ lineId: l.id, quantity: "10", total: "0" }] }, actor)).rejects.toThrow(InvoiceCorrectionRefused);
      await expect(correctInvoiceLines(tx, { invoiceId: inv, lines: [{ lineId: o.id, quantity: "10", total: "100" }] }, actor)).rejects.toThrow(InvoiceCorrectionRefused);
      /* يبتعد عن الصافي ١٠٠ */
      await expect(correctInvoiceLines(tx, { invoiceId: inv, lines: [{ lineId: l.id, quantity: "10", total: "150" }] }, actor)).rejects.toThrow(InvoiceCorrectionRefused);
      /* ريالٌ تسامحٌ مقبول */
      expect((await correctInvoiceLines(tx, { invoiceId: inv, lines: [{ lineId: l.id, quantity: "10", total: "100.50" }] }, actor)).changed).toBe(1);
    }));

  it("كمية لا تُفهم أو صفر تُرفض", () =>
    withRollback(async (tx) => {
      const s = await makeSupplier(tx);
      const inv = await makeInvoice(tx, s, 115_00, "2026-10-19");
      await replaceLines(tx, { invoiceId: inv, supplierId: s, invoiceDate: day("2026-10-19"), subtotalMinor: 100_00, lines: [
        { description: "حليب", quantity: "10", unitPrice: "10", lineTotal: "100" },
      ] });
      const l = await lineOf(tx, inv);
      const actor = await someone(tx);
      await expect(correctInvoiceLine(tx, { lineId: l.id, quantity: "0" }, actor)).rejects.toThrow(InvoiceCorrectionRefused);
      await expect(correctInvoiceLine(tx, { lineId: l.id, quantity: "خمسة" }, actor)).rejects.toThrow(InvoiceCorrectionRefused);
      expect(await lineOf(tx, inv)).toMatchObject({ qty: "10.000", unit: 10_00 });
    }));
});
