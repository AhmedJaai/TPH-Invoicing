import { describe, expect, it } from "vitest";
import { eq, inArray, sql } from "drizzle-orm";
import { day, makeInvoice, makeSupplier, withRollback } from "@/test/db";
import { auditLogs, documents, invoices, monthCloses, suppliers } from "@/db/schema";
import { PROMPT_VERSION } from "@/lib/extraction/versions";
import { rereadCandidates } from "./document-reread.service";
import { replaceLines } from "./invoice.service";
import type { Tx } from "./types";

const LINE = [{ description: "ورق عنب", quantity: "1", unitPrice: "100", lineTotal: "100.00" }];

/** فاتورةٌ بلا ضريبةٍ مقروءة، لها ملفُّها في الدرايف. */
async function noVat(tx: Tx, o: { vatNumber?: string; month?: string; lines?: boolean; status?: "INVALID" | "UNKNOWN" } = {}) {
  const supplierId = await makeSupplier(tx);
  if (o.vatNumber) await tx.update(suppliers).set({ vatNumber: o.vatNumber }).where(eq(suppliers.id, supplierId));
  const on = `${o.month ?? "2099-03"}-10`;
  const id = await makeInvoice(tx, supplierId, 115_00, on);
  if (o.lines ?? true) await replaceLines(tx, { invoiceId: id, supplierId, invoiceDate: day(on), subtotalMinor: null, lines: LINE });
  await tx.update(invoices).set({ vatMinor: null, subtotalMinor: null, taxStatus: o.status ?? "INVALID", inputVatStatus: "NOT_ELIGIBLE" }).where(eq(invoices.id, id));
  const [{ documentId }] = await tx.select({ documentId: invoices.documentId }).from(invoices).where(eq(invoices.id, id));
  await tx.update(documents).set({ driveFileId: `dbtest-${id}` }).where(eq(documents.id, documentId));
  return documentId;
}
/** ما يُستدرك من فواتير هذا الاختبار وحدها — في القاعدة غيرُها. */
const due = async (tx: Tx, ids: string[]) => (await rereadCandidates(10_000, tx)).map((c) => c.documentId).filter((d) => ids.includes(d));

describe("ما يُعاد قراءتُه من نفسه", () => {
  it("مورّدٌ بلا رقمٍ ضريبيّ وفاتورتُه ببنودها تامّة؛ والناقصُ ما بلا بنود، أو بلا حكم، أو ضريبةُ مسجَّلٍ لم تُقرأ", () =>
    withRollback(async (tx) => {
      const complete = await noVat(tx);
      const missing = [await noVat(tx, { lines: false }), await noVat(tx, { status: "UNKNOWN" }), await noVat(tx, { vatNumber: "300000000000003" })];
      expect((await due(tx, [complete, ...missing])).sort()).toEqual([...missing].sort());
    }));

  it("شهرٌ مقفل لا يُحفظ فيه شيء، فلا تُدفع قراءتُه", () =>
    withRollback(async (tx) => {
      const doc = await noVat(tx, { lines: false, month: "2099-04" });
      expect(await due(tx, [doc])).toEqual([doc]);
      await tx.insert(monthCloses).values({ month: "2099-04", status: "CLOSED" });
      expect(await due(tx, [doc])).toEqual([]);
    }));

  it("ما أتمّه القارئُ نفسُه لا يعيده ولو مضى شهر، وما فشل يُجرَّب بعد أسبوع، والقارئُ الجديد يفتح البابَ", () =>
    withRollback(async (tx) => {
      const [done, failed, older, today] = [await noVat(tx, { lines: false }), await noVat(tx, { lines: false }), await noVat(tx, { lines: false }), await noVat(tx, { lines: false })];
      const all = [done, failed, older, today];
      const log = (entityId: string, days: number, after: Record<string, unknown>) =>
        tx.insert(auditLogs).values({ action: "DOCUMENT_REREAD", entityType: "document", entityId, after, at: sql`now() - ${`${days} days`}::interval` });
      await log(done, 30, { reader: PROMPT_VERSION });
      await log(failed, 8, { فشل: "انقطع الدرايف", auto: true });
      await log(older, 30, { reader: "2026-01-01.1" });
      await log(today, 0, { فشل: "انقطع الدرايف", auto: true });
      expect((await due(tx, all)).sort()).toEqual([failed, older].sort());
      expect(await tx.select({ id: documents.id }).from(documents).where(inArray(documents.id, all))).toHaveLength(4);
    }));
});
