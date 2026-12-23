/**
 * «بينك وبين المقهى» من القاعدة — دفعاتُ `OWNER_ACCOUNT` القائمة (لا المردودة
 * ولا الملغاة) وحركاتُ البنك المصنَّفة «تحويل شخصيّ» بالاتّجاهين.
 * والحسابُ في `lib/owner-account.ts` الخالصة.
 */
import { and, eq, notInArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { payments } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { assertMonthsOpen } from "./month-guard";
import { txHref } from "@/lib/inspector";
import { ledgerNote } from "@/lib/bank/ledger-note";
import { beneficiaryNameOf, transferParts } from "@/lib/payroll/calc";
import { buildOwnerAccount, type OwnerAccount, type OwnerEntry } from "@/lib/owner-account";
import { loadTransferPurposes } from "./payroll.service";
import type { Conn } from "./types";

export interface OwnerAccountView extends OwnerAccount {
  /** أوّلُ يومٍ وآخرُه في كشف البنك — ما قبله وما بعده لا يُعرف. */
  bankFirstDay: string | null;
  bankLastDay: string | null;
}

export async function loadOwnerAccount(conn: Conn = db): Promise<OwnerAccountView> {
  const [paid, moved, span, purposes] = await Promise.all([
    conn.execute<{ id: string; day: string; amount_minor: number; name: string | null; slug: string | null; raw: string | null; from_transfers: boolean }>(sql`
      select p.id, to_char(p.paid_at at time zone 'Asia/Riyadh', 'YYYY-MM-DD') as day,
             p.amount_minor, s.name_ar as name, s.slug, p.beneficiary_name_raw as raw, p.from_owner_transfers as from_transfers
        from payments p left join suppliers s on s.id = p.supplier_id
       where p.method = 'OWNER_ACCOUNT' and p.status not in ('REVERSED', 'VOID')
    `),
    conn.execute<{ id: string; day: string; amount_minor: number; direction: string; beneficiary_raw: string | null; description: string | null }>(sql`
      select id, to_char(value_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD') as day,
             amount_minor, direction::text as direction, beneficiary_raw, description
        from bank_transactions
       where category = 'PERSONAL'
    `),
    conn.execute<{ first_day: string | null; last_day: string | null }>(sql`
      select to_char(min(value_date at time zone 'Asia/Riyadh'), 'YYYY-MM-DD') as first_day,
             to_char(max(value_date at time zone 'Asia/Riyadh'), 'YYYY-MM-DD') as last_day
        from bank_transactions
    `),
    loadTransferPurposes(conn),
  ]);

  const entries: OwnerEntry[] = [
    ...paid.rows.map((r) => ({
      id: `p:${r.id}`,
      day: r.day,
      kind: "PAID_FOR_CAFE" as const,
      amountMinor: Number(r.amount_minor),
      label: r.name ?? r.raw ?? "دفعة بلا مورّد",
      href: r.slug ? `/suppliers/${r.slug}` : "/suppliers",
      payment: { id: r.id, fromTransfers: Boolean(r.from_transfers) },
    })),
    ...moved.rows.flatMap((r): OwnerEntry[] => {
      const line = {
        day: r.day,
        /* الاسمُ والغرضُ كما في دفتر البنك — لا نصُّ الكشف مقصوصاً («… BEN ID:… تحويل الى الاهل وال») */
        label: beneficiaryNameOf(r.beneficiary_raw, r.description) ?? ((r.description ?? "").trim().slice(0, 60) || "تحويل شخصيّ"),
        note: ledgerNote(r.description),
        href: txHref(r.id),
        transactionId: r.id,
      };
      const amountMinor = Number(r.amount_minor);
      if (r.direction === "CREDIT") return [{ ...line, id: `t:${r.id}`, kind: "PUT_IN", amountMinor }];
      /* ما وُزّع منها على الموظّفين رواتبُ دفعها عن المقهى — لا مالٌ أخذه (القاعدةُ قاعدةُ قائمة الدخل) */
      const parts = transferParts("PERSONAL", amountMinor, purposes.get(r.id) ?? []);
      const kept = parts.filter((p) => p.to === "PERSONAL").reduce((sum, p) => sum + p.amountMinor, 0);
      return [
        ...(kept > 0 ? [{ ...line, id: `t:${r.id}`, kind: "TOOK_OUT" as const, amountMinor: kept }] : []),
        ...(kept < amountMinor ? [{ ...line, id: `s:${r.id}`, kind: "PASSED_ON" as const, amountMinor: amountMinor - kept }] : []),
      ];
    }),
  ];

  return {
    ...buildOwnerAccount(entries),
    bankFirstDay: span.rows[0]?.first_day ?? null,
    bankLastDay: span.rows[0]?.last_day ?? null,
  };
}

/**
 * سدادٌ من مال المالك: أمِن تحويلات المقهى إليه (يُخصم منها في قائمة الدخل) أم من ماله
 * الخاصّ (لا يُخصم)؟ يقرّره المالكُ لكلّ سدادٍ بعينه (083) — ولا يُفترض عنه شيء.
 * والشهرُ المقفل لا يُغيَّر فيه شيء من أيّ باب.
 *
 * `false`: لا سدادَ قائمٌ من مال المالك بهذا المعرّف.
 */
export async function setOwnerPaymentSource(paymentId: string, fromTransfers: boolean, actorId: string): Promise<boolean> {
  return db.transaction(async (t) => {
    const [row] = await t
      .select({ id: payments.id, month: sql<string>`to_char(${payments.paidAt} at time zone 'Asia/Riyadh', 'YYYY-MM')`, before: payments.fromOwnerTransfers, amountMinor: payments.amountMinor })
      .from(payments)
      .where(and(eq(payments.id, paymentId), eq(payments.method, "OWNER_ACCOUNT"), notInArray(payments.status, ["REVERSED", "VOID"])))
      .limit(1);
    if (!row) return false;
    if (row.before === fromTransfers) return true;
    await assertMonthsOpen(t, [row.month]);
    await t.update(payments).set({ fromOwnerTransfers: fromTransfers }).where(eq(payments.id, paymentId));
    await recordAudit({
      actorId,
      action: "OWNER_PAYMENT_SOURCE_SET",
      entityType: "payment",
      entityId: paymentId,
      before: { المصدر: row.before ? "من تحويلات المقهى" : "من مال المالك الخاص" },
      after: { المصدر: fromTransfers ? "من تحويلات المقهى" : "من مال المالك الخاص", المبلغ_بالهللات: row.amountMinor },
    }, t);
    return true;
  });
}

/**
 * سدادٌ قُيّد «تحويلاً بنكيّاً» ولا حركةَ في الكشف تشهد له → «من مال المالك».
 *
 * باقي فاتورة أكواب مايو (١٥٢٫٣٧ من ١٣٬٥٠٦٫٧٥) قُيّد تحويلاً بنكيّاً، ولا خصمَ بقدره في الكشف — دفعه
 * أحمد من ماله مع الباقي (٢٤ نوفمبر ٢٠٢٦). فلا يُحوَّل ما شهد له البنك، ولا في شهرٍ مقفل؛ والتخصيصُ كما هو.
 */
export async function convertToOwnerPayment(paymentId: string, actorId: string): Promise<boolean> {
  return db.transaction(async (t) => {
    const [row] = await t
      .select({ id: payments.id, month: sql<string>`to_char(${payments.paidAt} at time zone 'Asia/Riyadh', 'YYYY-MM')`, amountMinor: payments.amountMinor })
      .from(payments)
      .where(and(eq(payments.id, paymentId), eq(payments.method, "BANK_TRANSFER"), notInArray(payments.status, ["REVERSED", "VOID"]),
        sql`not exists (select 1 from bank_transactions b where b.matched_payment_id = ${payments}.id)`))
      .limit(1);
    if (!row) return false;
    await assertMonthsOpen(t, [row.month]);
    await t.update(payments).set({ method: "OWNER_ACCOUNT", fromOwnerTransfers: false }).where(eq(payments.id, paymentId));
    await recordAudit({
      actorId,
      action: "OWNER_PAYMENT_SOURCE_SET",
      entityType: "payment",
      entityId: paymentId,
      before: { الطريقة: "تحويل بنكي بلا حركة في الكشف" },
      after: { الطريقة: "من مال المالك الخاص", المبلغ_بالهللات: row.amountMinor },
    }, t);
    return true;
  });
}
