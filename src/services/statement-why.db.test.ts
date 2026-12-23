import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { caught, day, makeDocument, makeInvoice, makeSupplier, withRollback } from "@/test/db";
import { auditLogs, bankImports, bankTransactions, documents, invoices, issues, paymentAllocations, payments, statements, users } from "@/db/schema";
import { ISSUE } from "@/lib/issue-codes";
import { recordAudit } from "@/lib/audit";
import { createStatement } from "./invoice.service";
import { allocate, createPayment } from "./payment.service";
import { voidPaymentByHand } from "./hand-payment-void.service";
import { recordStatementOnlyInvoices } from "./statement-invoices.service";
import { latestStatementDiscrepancies, latestStatementGaps, refreshLedgerGaps } from "./statement-reconcile.service";
import { markPaidByOwner } from "./supplier-credit.service";
import type { Tx } from "./types";

process.env.COMPANY_VAT_NUMBER ??= "310007971600003";

const someone = async (tx: Tx) => (await tx.insert(users).values({ email: `why-${Math.random()}@test.local` }).returning({ id: users.id }))[0].id;
const numbered = async (tx: Tx, s: string, number: string, d: string, total: number) => {
  const id = await makeInvoice(tx, s, total, d);
  await tx.update(invoices).set({ invoiceNumber: number }).where(eq(invoices.id, id));
  /* الكشفُ لا يقابل إلّا فاتورةً لها مستندٌ قائم */
  const [i] = await tx.select({ doc: invoices.documentId }).from(invoices).where(eq(invoices.id, id));
  await tx.update(documents).set({ status: "ARCHIVED" }).where(eq(documents.id, i.doc));
  return id;
};
const statement = async (tx: Tx, s: string, end: string, closing: number, lines: [string, string, number][]) => {
  await createStatement(tx, {
    documentId: await makeDocument(tx, s, end), supplierId: s, periodEnd: day(end), openingBalanceMinor: null, closingBalanceMinor: closing,
    lines: lines.map(([d, ref, debit]) => ({ date: day(d), ref, description: null, debitMinor: debit, creditMinor: 0 })),
  });
  return (await tx.select({ id: statements.id }).from(statements).where(eq(statements.supplierId, s)))[0].id;
};
const paidOn = async (tx: Tx, invoiceId: string) =>
  (await tx.select({ a: paymentAllocations.amountMinor }).from(paymentAllocations).where(eq(paymentAllocations.invoiceId, invoiceId))).reduce((x, r) => x + r.a, 0);

describe("لوريفا: دفعةٌ من حساب المالك لا يعرفها البنك ولا المورّد", () => {
  it("الكشفُ مطابَقٌ كلُّه ويُسمّى سببُ الفرق، وإلغاؤها يعيد الحوالةَ إلى فاتورتها ويُسقط التنبيهَ المحفوظ", () =>
    withRollback(async (tx) => {
      const u = await someone(tx);
      const s = await makeSupplier(tx);
      const first = await numbered(tx, s, "SI-9204", "2099-07-01", 253_00);
      const next = await numbered(tx, s, "SI-9214", "2099-07-04", 379_50);
      await numbered(tx, s, "SI-9266", "2099-07-18", 360_01);
      const transfer = await createPayment(tx, { supplierId: s, paidAt: day("2099-07-05"), amountMinor: 252_50, method: "BANK_TRANSFER" });
      await allocate(tx, transfer, [{ invoiceId: first, amountMinor: 252_50 }]);
      const [imp] = await tx.insert(bankImports).values({ fileName: `why-${Math.random()}.xlsx` }).returning({ id: bankImports.id });
      await tx.insert(bankTransactions).values({
        bankImportId: imp.id, valueDate: day("2099-07-05"), amountMinor: 252_50, direction: "DEBIT", category: "SUPPLIER",
        supplierId: s, description: "تحويل اختبار", matchedPaymentId: transfer,
      });
      /* ما خرج من البنك لا يُلغى بيد */
      expect(String(await caught(tx.transaction((t) => voidPaymentByHand(t, { paymentId: transfer, userId: u }))))).toContain("حركة في كشف البنك");

      const own = await markPaidByOwner(tx, first, { fromTransfers: true, scope: "WHOLE" });
      await recordAudit({ actorId: u, action: "INVOICE_PAID_BY_OWNER", entityType: "invoice", entityId: first, after: { فُكّ_عنها: own.freed, خُصم_من: own.reapplied } }, tx);
      expect(await paidOn(tx, next)).toBe(252_50);

      const st = await statement(tx, s, "2099-07-20", 740_05, [["2099-07-01", "SI-9204", 253_00], ["2099-07-04", "SI-9214", 379_50], ["2099-07-18", "SI-9266", 360_01]]);
      await refreshLedgerGaps(tx, s);
      const openGap = async () => (await tx.select({ id: issues.id }).from(issues)
        .where(and(eq(issues.entityId, st), eq(issues.code, ISSUE.STATEMENT_LEDGER_GAP), eq(issues.status, "OPEN")))).length;
      expect(await openGap()).toBe(1);

      const why = await latestStatementDiscrepancies(s, tx);
      expect(why?.missing).toEqual([]);
      expect(why?.cause).toMatchObject({ kind: "PAYMENT", payment: { paymentId: own.ownerPaymentId, inBank: false, invoices: [{ invoiceNumber: "SI-9204" }] } });

      const out = await voidPaymentByHand(tx, { paymentId: own.ownerPaymentId, userId: u });
      expect(out).toEqual({ amountMinor: 253_00, freedMinor: 253_00, returnedMinor: 252_50 });
      expect(await paidOn(tx, first)).toBe(252_50);
      expect(await paidOn(tx, next)).toBe(0);
      const [p] = await tx.select({ s: payments.status, r: payments.reversalReason }).from(payments).where(eq(payments.id, own.ownerPaymentId));
      expect(p).toMatchObject({ s: "VOID", r: "سُجّلت باليد ولم تُدفع" });
      expect((await tx.select({ id: auditLogs.id }).from(auditLogs).where(and(eq(auditLogs.entityId, own.ownerPaymentId), eq(auditLogs.action, "PAYMENT_VOIDED")))).length).toBe(1);
      expect(await openGap()).toBe(0);
      expect(String(await caught(voidPaymentByHand(tx, { paymentId: own.ownerPaymentId, userId: u })))).toContain("أُلغيت هذه الدفعة من قبل");
    }));
});

describe("أفال: فاتورةٌ أُعيد إصدارُها برقمٍ آخر بلا رسم التوصيل", () => {
  it("لا تُقيَّد البديلةُ من الكشف حتى يُقال «شراءٌ آخر»، ثمّ يُسمّى الفرقُ باسم القديمة وبديلتِها", () =>
    withRollback(async (tx) => {
      const u = await someone(tx);
      const s = await makeSupplier(tx);
      await numbered(tx, s, "INV/2099/00276", "2099-07-06", 708_40);
      const old = await numbered(tx, s, "INV/2099/00294", "2099-07-15", 880_04);
      const note = await createPayment(tx, { supplierId: s, paidAt: day("2099-07-23"), amountMinor: 23_00, method: "CREDIT_NOTE" });
      await allocate(tx, note, [{ invoiceId: old, amountMinor: 23_00 }]);
      const st = await statement(tx, s, "2099-07-23", 1565_44, [["2099-07-06", "INV/2099/00276", 708_40], ["2099-07-17", "INV/2099/00295", 857_04]]);

      const held = await recordStatementOnlyInvoices(tx, st, u);
      expect(held.created).toEqual([]);
      expect(held.reissued).toMatchObject([{ ref: "INV/2099/00295", oldInvoiceId: old, oldNumber: "INV/2099/00294" }]);

      const forced = await recordStatementOnlyInvoices(tx, st, u, { acceptReissued: true });
      expect(forced.created.map((c) => c.number)).toEqual(["INV/2099/00295"]);
      const gap = (await latestStatementGaps(tx)).find((g) => g.theirsMinor === 1565_44);
      expect(gap?.cause).toMatchObject({ kind: "INVOICE", invoice: { invoiceNumber: "INV/2099/00294" }, reissuedAs: { invoiceNumber: "INV/2099/00295" } });
    }));
});
