/**
 * «ألغِ هذه الدفعة» — من صفحة الفاتورة، لدفعةٍ سُجّلت بيدٍ ولم تقع.
 *
 * كانت رسائلُ التطبيق تقول «ألغِ الدفعة من صفحة الفاتورة» ولا زرَّ فيها: إشعارُ التراجع نصفُ ساعة، وسدادُ المالك
 * لا يُعرض له تراجعٌ أصلاً. فبقيت ٢٥٣ ريالاً على لوريفا لم تُدفع (٢٣ ديسمبر ٢٠٢٦).
 *
 * لا يُلغى هنا إلّا ما كتبته يد: بلا حركة بنكٍ ولا إيصال، في شهرٍ مفتوح. والإلغاءُ لا يحذف (`VOID` بسببه). وإن كان
 * تسجيلُه نقل حوالةً عن الفاتورة إلى غيرها عادت إليها — ما دامت حيث وضعها، وإلّا بقيت مكانها.
 */
import { and, eq, sql } from "drizzle-orm";
import { paymentAllocations, payments } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { Conflict, NotFound } from "@/lib/domain-error";
import { currentMonthRiyadh } from "@/lib/riyadh-time";
import { assertMonthsOpen } from "./month-guard";
import { allocate, refreshPaymentStatus, reversePayment } from "./payment.service";
import { refreshLedgerGaps } from "./statement-reconcile.service";
import type { Tx } from "./types";

export const DEFAULT_VOID_REASON = "سُجّلت باليد ولم تُدفع";

export interface HandVoidOutcome {
  amountMinor: number;
  freedMinor: number;
  /** ما عاد إلى الفاتورة من حوالةٍ كان تسجيلُ هذه الدفعة قد نقلها عنها */
  returnedMinor: number;
}

interface Moved { paymentId: string; toInvoiceId: string; amountMinor: number }

/** ما نقله تسجيلُ «دفعتها من حسابي» عن هذه الفاتورة، كما كتبه السجلّ — حوالةٌ واحدة لا يلتبس مصدرُها. */
async function movedBy(t: Tx, invoiceId: string, paymentCreatedAt: string): Promise<Moved[]> {
  const [log] = (await t.execute<{ freed: { paymentId?: string }[] | null; moved: { invoiceId?: string; amountMinor?: number }[] | null }>(sql`
    select a.after->'فُكّ_عنها' as freed, a.after->'خُصم_من' as moved from audit_logs a
     where a.action = 'INVOICE_PAID_BY_OWNER' and a.entity_id = ${invoiceId}
       and abs(extract(epoch from a.at - ${paymentCreatedAt}::timestamptz)) < 60
     order by a.at desc limit 1`)).rows;
  if (log?.freed?.length !== 1 || !log.freed[0].paymentId) return [];
  const from = log.freed[0].paymentId;
  return (log.moved ?? []).flatMap((m) => (m.invoiceId && Number.isSafeInteger(m.amountMinor) && m.amountMinor! > 0
    ? [{ paymentId: from, toInvoiceId: m.invoiceId, amountMinor: m.amountMinor! }] : []));
}

export async function voidPaymentByHand(t: Tx, input: { paymentId: string; userId: string; reason?: string }): Promise<HandVoidOutcome> {
  const [p] = (await t.execute<{ id: string; supplier_id: string | null; amount: number; status: string; paid_at: string; month: string | null; doc: string | null; bank: boolean; created: string }>(sql`
    select p.id, p.supplier_id, p.amount_minor as amount, p.status::text as status, p.paid_at::text as paid_at, p.applies_to_month as month,
           p.document_id as doc, p.created_at::text as created,
           exists (select 1 from bank_transactions b where b.matched_payment_id = p.id) as bank
      from payments p where p.id = ${input.paymentId} for update of p`)).rows;
  if (!p) throw new NotFound("الدفعة لم تعد في النظام. حدّث الصفحة");
  if (p.status === "VOID" || p.status === "REVERSED") throw new Conflict("أُلغيت هذه الدفعة من قبل. حدّث الصفحة");
  if (p.bank) throw new Conflict("لهذه الدفعة حركة في كشف البنك، فقد خرج مالها. افصلها من صفحة الحركة إن كانت لغير هذه الفاتورة");
  if (p.doc) throw new Conflict("لهذه الدفعة إيصال محفوظ. راجع الإيصال أولاً");
  await assertMonthsOpen(t, [p.month, currentMonthRiyadh(new Date(p.paid_at))]);

  const on = await t.select({ invoiceId: paymentAllocations.invoiceId }).from(paymentAllocations).where(eq(paymentAllocations.paymentId, p.id));
  const moved = on.length === 1 ? await movedBy(t, on[0].invoiceId, p.created) : [];
  const reason = input.reason?.trim() || DEFAULT_VOID_REASON;
  const reversal = await reversePayment(t, { paymentId: p.id, kind: "VOID", reason, userId: input.userId });

  let returnedMinor = 0;
  for (const m of moved) {
    const gone = await t.delete(paymentAllocations).where(and(
      eq(paymentAllocations.paymentId, m.paymentId), eq(paymentAllocations.invoiceId, m.toInvoiceId), eq(paymentAllocations.amountMinor, m.amountMinor),
      sql`exists (select 1 from ${payments} x where x.id = ${m.paymentId} and x.status not in ('VOID', 'REVERSED'))`,
    )).returning({ id: paymentAllocations.id });
    if (gone.length === 1) returnedMinor += (await allocate(t, m.paymentId, [{ invoiceId: on[0].invoiceId, amountMinor: m.amountMinor }])).allocatedMinor;
    await refreshPaymentStatus(t, m.paymentId);
  }
  await recordAudit({
    actorId: input.userId, action: "PAYMENT_VOIDED", entityType: "payment", entityId: p.id,
    before: { الحال: p.status, المبلغ_بالهللات: Number(p.amount), تخصيصاتها: reversal.previousAllocations },
    after: { السبب: reason, عاد_إلى_الفاتورة_بالهللات: returnedMinor },
  }, t);
  if (p.supplier_id) await refreshLedgerGaps(t, p.supplier_id);
  return { amountMinor: Number(p.amount), freedMinor: reversal.freedMinor, returnedMinor };
}
