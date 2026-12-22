/**
 * توزيعُ الأرباح من القاعدة (هجرة 132) — ما أعلنه المالك، وحوالاتُ `DIVIDEND` في الكشف، والحسابُ في
 * `lib/dividends.ts`. لا قيدَ مالٍ يُنشأ: يتغيّر بابُ الحركة وحده، ويُردّ بضغطة.
 */
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { bankTransactions, decisionHistory, profitDistributions } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { Conflict, NotFound, Refused } from "@/lib/domain-error";
import { dividendSummary, looksLikeDividend, type DividendSummary, type DividendTransfer } from "@/lib/dividends";
import { pgErrorCode } from "@/lib/pg-error";
import { resyncBankExpenses } from "./expense.service";
import { assertMonthsOpen } from "./month-guard";
import type { Conn } from "./types";

export interface DividendView extends DividendSummary {
  /** الأحدثُ أوّلاً. */
  transfers: DividendTransfer[];
  /** حوالاتٌ «شخصي» تشبه ما بقي من التوزيع — يُسأل عنها. */
  suspects: DividendTransfer[];
}

const EMPTY: DividendView = { distributions: [], paidMinor: 0, beyondMinor: 0, leftMinor: 0, transfers: [], suspects: [] };

/** جدولٌ أو قيمةٌ لم تُطبَّق هجرتُها بعد: لا توزيعَ مسجَّلاً — والنقدُ القادم والرئيسيّةُ يمرّان ولا يسقطان. */
export async function loadDividends(conn: Conn = db): Promise<DividendView> {
  try {
    const [declared, moved] = await Promise.all([
      conn.select().from(profitDistributions).where(isNull(profitDistributions.voidedAt)).orderBy(asc(profitDistributions.declaredOn)),
      conn.execute<{ id: string; day: string; amount_minor: number; category: string }>(sql`
        select id, to_char(value_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD') as day, amount_minor, category::text as category
          from bank_transactions
         where direction = 'DEBIT' and category::text in ('DIVIDEND', 'PERSONAL')
         order by value_date desc
      `),
    ]);
    const pick = (category: string): DividendTransfer[] =>
      moved.rows.filter((r) => r.category === category).map((r) => ({ id: r.id, day: r.day, amountMinor: Number(r.amount_minor) }));
    const transfers = pick("DIVIDEND");
    const summary = dividendSummary(declared.map((d) => ({ id: d.id, amountMinor: d.amountMinor, declaredOn: d.declaredOn, dueOn: d.dueOn, note: d.note })), transfers);
    return { ...summary, transfers, suspects: pick("PERSONAL").filter((t) => looksLikeDividend(t, summary)) };
  } catch (e) {
    if (pgErrorCode(e) === "42P01") return EMPTY;
    throw e;
  }
}

export interface DistributionInput { amountMinor: number; declaredOn: string; dueOn: string | null; note: string | null }
const shape = (d: DistributionInput) => ({ المبلغ_بالهللات: d.amountMinor, من: d.declaredOn, الموعد: d.dueOn ?? "لم يُحدَّد", ملاحظة: d.note });

/** يُعلن توزيعاً أو يعدّله. وضغطتان متتاليتان إعلانٌ واحد: المبلغُ واليومُ نفسُهما يُعاد أوّلُهما. */
export async function saveDistribution(id: string | null, input: DistributionInput, actorId: string, conn: Conn = db): Promise<string> {
  return conn.transaction(async (t) => {
    if (id === null) {
      await t.execute(sql`select pg_advisory_xact_lock(hashtext('profit-distribution'))`);
      const [twin] = await t.select({ id: profitDistributions.id }).from(profitDistributions).where(and(
        eq(profitDistributions.amountMinor, input.amountMinor), eq(profitDistributions.declaredOn, input.declaredOn), isNull(profitDistributions.voidedAt),
      )).limit(1);
      if (twin) return twin.id;
      const [row] = await t.insert(profitDistributions).values({ ...input, createdById: actorId }).returning({ id: profitDistributions.id });
      await recordAudit({ actorId, action: "PROFIT_DISTRIBUTION_SAVED", entityType: "profit_distribution", entityId: row.id, after: shape(input) }, t);
      return row.id;
    }
    const [before] = await t.select().from(profitDistributions).where(eq(profitDistributions.id, id)).for("update");
    if (!before || before.voidedAt) throw new NotFound("لم يعد هذا التوزيع قائماً. حدّث الصفحة.");
    await t.update(profitDistributions).set(input).where(eq(profitDistributions.id, id));
    await recordAudit({ actorId, action: "PROFIT_DISTRIBUTION_SAVED", entityType: "profit_distribution", entityId: id, before: shape(before), after: shape(input) }, t);
    return id;
  });
}

/** يُلغى الإعلانُ ولا يُحذف، والحوالاتُ التي خرجت تبقى «توزيع أرباح». */
export async function voidDistribution(id: string, actorId: string, conn: Conn = db): Promise<void> {
  await conn.transaction(async (t) => {
    const [row] = await t.select().from(profitDistributions).where(eq(profitDistributions.id, id)).for("update");
    if (!row || row.voidedAt) return;
    await t.update(profitDistributions).set({ voidedAt: new Date() }).where(eq(profitDistributions.id, id));
    await recordAudit({ actorId, action: "PROFIT_DISTRIBUTION_VOIDED", entityType: "profit_distribution", entityId: id, before: shape(row) }, t);
  });
}

/**
 * حوالةٌ بعينها إلى المالك: توزيعُ أرباحٍ أم تحويلٌ شخصيّ؟ يغيّر ربحَ شهرها، فلا يقع في شهرٍ مقفل. وما
 * وُزّع منها على موظّفين أو على أشهرٍ له غرضٌ مسجَّل، فيُرفع أوّلاً.
 */
export async function setTransferDividend(transactionId: string, dividend: boolean, actorId: string, conn: Conn = db): Promise<void> {
  const to = dividend ? "DIVIDEND" as const : "PERSONAL" as const;
  await conn.transaction(async (t) => {
    const [tx] = await t.select({
      id: bankTransactions.id, direction: bankTransactions.direction, category: bankTransactions.category, amountMinor: bankTransactions.amountMinor,
      month: sql<string>`to_char(${bankTransactions.valueDate} at time zone 'Asia/Riyadh', 'YYYY-MM')`,
      source: bankTransactions.classificationSource, paid: bankTransactions.matchedPaymentId,
    }).from(bankTransactions).where(eq(bankTransactions.id, transactionId)).for("update");
    if (!tx) throw new NotFound("الحركة غير موجودة. حدّث الصفحة.");
    if (tx.category === to) return;
    if (tx.direction !== "DEBIT" || tx.paid || (tx.category !== "PERSONAL" && tx.category !== "DIVIDEND")) {
      throw new Refused("توزيع الأرباح للحوالات الصادرة إليك وحدها.");
    }
    await assertMonthsOpen(t, [tx.month]);
    const { rows } = await t.execute<{ used: boolean }>(sql`
      select exists (select 1 from payroll_links pl where pl.bank_transaction_id = ${tx.id} and pl.voided_at is null)
          or exists (select 1 from finance_declarations d where d.bank_transaction_id = ${tx.id} and d.voided_at is null) as used`);
    if (rows[0]?.used) throw new Conflict("هذه الحوالة وُزّعت على موظفين أو على أشهر، فأزل ذلك أولاً ثم غيّر نوعها.");
    await t.update(bankTransactions)
      .set({ category: to, classificationSource: "HUMAN", matchStatus: "IGNORED", matchDisposition: null, matchOutcome: "NOT_A_PAYMENT", lifecycle: "CONFIRMED" })
      .where(eq(bankTransactions.id, tx.id));
    await t.insert(decisionHistory).values({
      bankTransactionId: tx.id, event: "CLASSIFIED", actor: "HUMAN", actorId,
      detail: dividend ? "توزيع أرباح: لا تُطرح من الربح" : "تحويل شخصي: تُطرح من الربح كغيرها",
      payload: { الباب: to, "الباب السابق": tx.category, "المصدر السابق": tx.source },
    });
    await resyncBankExpenses(t, actorId, { transactionIds: [tx.id], insertMissing: true });
    await recordAudit({
      actorId, action: "PROFIT_DISTRIBUTION_TRANSFER_SET", entityType: "bank_transaction", entityId: tx.id,
      before: { الباب: tx.category }, after: { الباب: to, المبلغ_بالهللات: tx.amountMinor },
    }, t);
  });
}
