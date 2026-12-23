/**
 * أفال INV/2026/00294 (٨٨٠٫٠٤) أُعيد إصدارُها INV/2026/00295 (٨٥٧٫٠٤) بلا رسم التوصيل — فحُسب الشراءُ مرّتين.
 *
 * الفرقُ ٢٣ ريالاً هو رسمُ التوصيل بضريبته، وكان مقيَّداً إشعاراً دائناً على القديمة. وكشفُ المورّد (٢٣ ديسمبر ٢٠٢٦)
 * يذكر الجديدةَ وحدها. وقال أحمد (٢٣ ديسمبر ٢٠٢٦): «ألغِ 00294» — وإشعارَها، وتُنقل بنودُها إلى الجديدة.
 *
 * الجديدةُ قُيّدت من سطر الكشف بلا ملفٍّ ولا بنود، فتأخذ بندَي البنّ (٧٤٥٫٢٥ × ١٫١٥ = ٨٥٧٫٠٤)؛ وبندُ التوصيل يسقط مع
 * القديمة. وصافيها وضريبتُها يبقيان فارغين: لا تُخصم ضريبةٌ بلا ورقة، ويملؤهما ملفُّها حين يُرفع (057). الإشعارُ يبقى
 * ملغىً بسببه، وملفُّ القديمة يُرفض عندنا ولا يُمسّ في الدرايف.
 *
 *   npx tsx --conditions=react-server --env-file=.env scripts/repair-2026-12-23-aval-reissued.ts [--i-know-this-is-production]
 */
import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { documents, invoiceLines, invoices, paymentAllocations, payments, statementLines } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { formatRiyals } from "@/lib/money";
import { STATEMENT_LINE_ORIGIN } from "@/services/invoice.service";
import { removeInvoiceEntry } from "@/services/invoice-removal.service";
import { assertMonthsOpen } from "@/services/month-guard";
import { reversePayment } from "@/services/payment.service";
import { loadBalanceTotals } from "@/services/supplier-balance.service";
import { writeAllowed } from "./lib/guard-write";

const OWNER = "04c5e101-08a2-434e-8817-b6c3f518ad2c";
const SUPPLIER = "ebb5403b-2ca8-495a-900a-d823e992f2df";
const OLD = "de855635-447a-4465-818c-6e7960e740bb";
const NEW = "6cf10b84-5d22-4ac2-b00a-f0ebaf23ee6d";
const CREDIT = "fec64f56-186a-4841-b6e6-3ea25223efdf";
const DELIVERY = "5272794c-b577-49bf-9148-50ff02016764";
const [OLD_MINOR, NEW_MINOR, CREDIT_MINOR, GOODS_MINOR] = [880_04, 857_04, 23_00, 745_25];
const WHY = "أعاد المورّد إصدار الفاتورة 00294 برقم 00295 بلا رسم التوصيل، وكشفه يذكر الجديدة وحدها — قاله أحمد، ٢٣ ديسمبر ٢٠٢٦ (نفّذه Claude)";

const owed = async () => (await loadBalanceTotals()).rows.find((r) => r.supplierId === SUPPLIER)?.owedMinor ?? 0;
const changed = (what: string): never => { throw new Error(`تغيّر القيدُ منذ فُحص (${what}) — توقّف النصّ ولم يُكتب شيء`); };
class DryRun extends Error {}

async function main(): Promise<void> {
  const write = writeAllowed();
  console.log(`المضيف: ${new URL(process.env.DATABASE_URL ?? "postgres://?").host} · ${write ? "كتابة" : "قراءة وحدها"}`);
  console.log(`المستحقّ للمورّد قبل: ${formatRiyals(await owed())}`);
  try {
    await db.transaction(async (t) => {
      const rows = await t.select().from(invoices).where(inArray(invoices.id, [OLD, NEW])).for("update");
      const [old, fresh] = [rows.find((r) => r.id === OLD), rows.find((r) => r.id === NEW)];
      const linesOf = (id: string) => t.select().from(invoiceLines).where(eq(invoiceLines.invoiceId, id));
      if (!fresh || fresh.supplierId !== SUPPLIER || fresh.totalMinor !== NEW_MINOR) return changed("00295");
      const [credit] = await t.select().from(payments).where(eq(payments.id, CREDIT)).for("update");
      if (!old) {
        if (credit?.status !== "VOID" || (await linesOf(NEW)).length !== 2) return changed("بعد التصحيح");
        console.log("صُحّح من قبل — لا شيء يُكتب");
        return;
      }
      const [paper] = await t.select({ origin: documents.origin }).from(documents).where(eq(documents.id, fresh.documentId));
      const lines = await linesOf(OLD);
      const goods = lines.filter((l) => l.id !== DELIVERY);
      const credited = await t.select().from(paymentAllocations).where(eq(paymentAllocations.paymentId, CREDIT));
      const onOld = await t.select().from(paymentAllocations).where(eq(paymentAllocations.invoiceId, OLD));
      const stated = await t.select({ on: statementLines.matchedInvoiceId }).from(statementLines).where(inArray(statementLines.matchedInvoiceId, [OLD, NEW]));
      if (old.supplierId !== SUPPLIER || old.totalMinor !== OLD_MINOR) return changed("00294");
      if (paper?.origin !== STATEMENT_LINE_ORIGIN || (await linesOf(NEW)).length !== 0) return changed("وصل ملفُّ 00295 أو بنودُها");
      if (lines.length !== 3 || goods.length !== 2 || goods.reduce((s, l) => s + (l.lineTotalMinor ?? 0), 0) !== GOODS_MINOR) return changed("البنود");
      if (credit?.status !== "APPLIED" || credit.method !== "CREDIT_NOTE" || credit.amountMinor !== CREDIT_MINOR
        || credited.length !== 1 || onOld.length !== 1 || credited[0].invoiceId !== OLD) return changed("الإشعار أو السداد");
      if (stated.length !== 1 || stated[0].on !== NEW) return changed("سطر الكشف");
      await assertMonthsOpen(t, [old.periodMonth, fresh.periodMonth]);

      await reversePayment(t, { paymentId: CREDIT, kind: "VOID", reason: WHY, userId: OWNER });
      await recordAudit({
        actorId: OWNER, action: "PAYMENT_VOIDED", entityType: "payment", entityId: CREDIT,
        before: { الفاتورة: old.invoiceNumber, المبلغ_بالهللات: CREDIT_MINOR }, after: { السبب: WHY },
      }, t);

      await t.update(invoiceLines).set({ invoiceId: NEW, invoiceDate: fresh.invoiceDate }).where(inArray(invoiceLines.id, goods.map((l) => l.id)));
      await recordAudit({
        actorId: OWNER, action: "INVOICE_LINE_CORRECTED", entityType: "invoice", entityId: NEW,
        before: { البنود: [] },
        after: { البنود: goods.map((l) => ({ المعرّف: l.id, الوصف: l.description, الكمية: l.qty, المجموع: l.lineTotalMinor })), نُقلت_من: old.invoiceNumber, السبب: WHY },
      }, t);

      const out = await removeInvoiceEntry(t, { invoiceId: OLD, choice: { mode: "release", reallocate: false }, actorId: OWNER });
      if (out.releasedMinor !== 0 || out.voidedMinor !== 0) return changed("سدادٌ على 00294");
      if ((await linesOf(NEW)).length !== 2) return changed("البنود لم تنتقل");
      console.log(`أُلغيت ${out.number} وإشعارُها، وانتقل بندان إلى ${fresh.invoiceNumber} · المستحقّ ${formatRiyals(out.balance.before.owedMinor)} ← ${formatRiyals(out.balance.after.owedMinor)} · لك عنده ${formatRiyals(out.balance.after.creditLeftMinor)}`);
      if (!write) throw new DryRun();
    });
  } catch (e) {
    if (!(e instanceof DryRun)) throw e;
    console.log("قراءةٌ وحدها: لم يُكتب شيء");
  }
  console.log(`المستحقّ للمورّد بعد: ${formatRiyals(await owed())}`);
}

main().then(() => process.exit(0), (e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
