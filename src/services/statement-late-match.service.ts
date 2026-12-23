/**
 * فاتورةٌ تصل بعد كشف مورّدها — تُطابَق بسطرها فيه وحدها.
 *
 * الكشفُ يُطابَق حين يُقرأ، وما لم يجد فاتورتَه يُقال «في كشف المورّد ولا ملفَّ
 * لها عندنا — اطلبها منه». فإذا وصلت بعده بقي السطرُ «غير مطابَق» والتنبيهُ
 * مفتوحاً يطلب ما وصل، إلى أن يضغط أحدٌ «أعِد المطابقة» (وهي تقرأ الملفَّ ثانيةً).
 *
 * فيُسأل عند إنشاء كلّ فاتورة: أفي كشوف مورّدها سطرٌ ينتظرها؟ بالنواة نفسها
 * (`reconcileStatement`) — الرقمُ أو المبلغُ والتاريخ — ثمّ يُعاد عدُّ ما بقي
 * في الكشف: يُحدَّث التنبيهُ بعدده، أو يُحسَم إن لم يبق شيء.
 */
import { and, eq, gt, inArray, isNull } from "drizzle-orm";
import { invoices, statementLines, statements } from "@/db/schema";
import { reconcileStatement, refsNameInvoices, type StatementLineInput } from "@/lib/statement-match";
import { refreshStatementFindings, releaseMisnumberedLines } from "./statement-reconcile.service";
import type { Tx } from "./types";

export async function matchLateInvoice(
  tx: Tx,
  invoice: { id: string; supplierId: string; invoiceNumber: string; invoiceDate: Date; totalMinor: number; subtotalMinor?: number | null },
): Promise<number> {
  /* سطرُها قد يكون محجوزاً لغيرها من مطابقةٍ قبل القاعدة (غاناش) — فيُفكّ أوّلاً */
  await releaseMisnumberedLines(tx, invoice.supplierId);

  /* الفاتورةُ سطرٌ واحد في كشوف مورّدها — فإن طوبقت بسطرٍ فلا تُطابَق بثانٍ (غاناش) */
  const [already] = await tx.select({ id: statementLines.id }).from(statementLines)
    .where(eq(statementLines.matchedInvoiceId, invoice.id)).limit(1);
  if (already) return 0;

  const waiting = await tx
    .select({
      id: statementLines.id, statementId: statementLines.statementId, date: statementLines.date,
      ref: statementLines.ref, description: statementLines.description, debitMinor: statementLines.debitMinor,
    })
    .from(statementLines)
    .innerJoin(statements, eq(statements.id, statementLines.statementId))
    .where(and(
      eq(statements.supplierId, invoice.supplierId),
      eq(statementLines.matchStatus, "UNMATCHED"),
      isNull(statementLines.matchedInvoiceId),
      gt(statementLines.debitMinor, 0),
    ));
  if (waiting.length === 0) return 0;

  /*
    الفاتورةُ الواصلةُ تُسأل وحدها، فلا يرى المطابِقُ دليلَ الكشف أنّ مراجعَه أرقامُ فواتيرنا.
    كشفُ غاناش ٢٨ نوفمبر طابق تسعةً من عشرة بأرقامها، ثمّ وصلت CIV-009014859 فأخذت بالمبلغ
    سطرَ CIV-009001195 — وحُسم «اطلبها منه» عن فاتورةٍ لم تصل. فيُقرأ الدليلُ من سطور كلّ كشف.
  */
  const waitingOn = [...new Set(waiting.map((w) => w.statementId))];
  const matched = await tx
    .select({ statementId: statementLines.statementId, ref: statementLines.ref, description: statementLines.description, invoiceNumber: invoices.invoiceNumber })
    .from(statementLines)
    .innerJoin(invoices, eq(invoices.id, statementLines.matchedInvoiceId))
    .where(inArray(statementLines.statementId, waitingOn));

  let best: { line: (typeof waiting)[number]; score: number } | null = null;
  for (const statementId of waitingOn) {
    const lines = waiting.filter((w) => w.statementId === statementId);
    const inputs: StatementLineInput[] = lines.map((w) => ({ date: w.date, ref: w.ref, description: w.description, debitMinor: w.debitMinor, creditMinor: 0 }));
    const result = reconcileStatement(inputs, [{
      invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber, invoiceDate: invoice.invoiceDate, totalMinor: invoice.totalMinor, subtotalMinor: invoice.subtotalMinor,
    }], { refsAreOurNumbers: refsNameInvoices(matched.filter((m) => m.statementId === statementId)) });
    const hit = result.lines.find((l) => l.status === "MATCHED" && l.invoice?.invoiceId === invoice.id);
    if (hit && (hit.score ?? 0) > (best?.score ?? -1)) best = { line: lines[inputs.indexOf(hit.line)], score: hit.score ?? 0 };
  }
  if (!best) return 0;
  const line = best.line;

  await tx.update(statementLines)
    .set({ matchedInvoiceId: invoice.id, matchStatus: "MATCHED" })
    .where(and(eq(statementLines.id, line.id), isNull(statementLines.matchedInvoiceId)));

  /* التنبيهُ يقول ما بقي — أو يُحسَم؛ وما بين ختاميّه ودفترنا يُعاد حسابُه */
  await refreshStatementFindings(tx, line.statementId);
  return 1;
}

