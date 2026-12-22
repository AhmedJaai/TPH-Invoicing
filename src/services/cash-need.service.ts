/**
 * النقدُ المطلوب للأشهر الثلاثة القادمة — الوقائعُ من «النقد القادم» نفسه (`loadCashOutlook`) ومن المسيّر والتوزيع، والمتوسطاتُ
 * من كشف البنك. والبناءُ في `lib/finance/cash-need.ts` الخالصة (`docs/decisions/finance.md`).
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { addMonths } from "@/lib/filing";
import { todayInRiyadh } from "@/lib/riyadh-time";
import { isZatcaPayment } from "@/lib/bank/rules";
import { bankAverages, buildCashNeed, CASH_NEED_MONTHS, coverageOf, withoutOneOffs, type BankAverages, type BankMonthRow, type CashNeedPlan } from "@/lib/finance/cash-need";
import { loadUpcomingDues, type loadCashOutlook } from "./cash-outlook.service";
import { loadPayrollDues } from "./payroll-dues.service";

export interface CashNeed {
  plan: CashNeedPlan;
  averages: BankAverages;
  balanceMinor: number | null;
  balanceAsOf: string | null;
  coverage: ReturnType<typeof coverageOf>;
}

async function loadBankMonths(months: readonly string[]): Promise<{ rows: BankMonthRow[]; lastBankDay: string | null; payrollViaOwner: { month: string; minor: number }[] }> {
  const list = sql.join(months.map((m) => sql`${m}`), sql`, `);
  const [rows, last, viaOwner, oneOffs] = await Promise.all([
    db.execute<{ month: string; category: string; direction: string; minor: string }>(sql`
      select to_char(value_date at time zone 'Asia/Riyadh', 'YYYY-MM') as month, category::text as category,
             direction::text as direction, sum(amount_minor)::bigint as minor
        from bank_transactions
       where to_char(value_date at time zone 'Asia/Riyadh', 'YYYY-MM') in (${list})
       group by 1, 2, 3`),
    db.execute<{ day: string | null }>(sql`select to_char(max(value_date at time zone 'Asia/Riyadh'), 'YYYY-MM-DD') as day from bank_transactions`),
    /* حوالةٌ «شخصي» وزّعها المالكُ على موظّفيه رواتبَ أو سلفاً: خرجت من البنك وهي راتب (`payroll.md`) */
    db.execute<{ month: string; minor: string }>(sql`
      select to_char(bank_transactions.value_date at time zone 'Asia/Riyadh', 'YYYY-MM') as month, sum(payroll_links.amount_minor)::bigint as minor
        from payroll_links
        join bank_transactions on bank_transactions.id = payroll_links.bank_transaction_id
       where payroll_links.voided_at is null
         and payroll_links.purpose in ('SALARY', 'ADVANCE', 'LOAN')
         and bank_transactions.direction = 'DEBIT' and bank_transactions.category::text = 'PERSONAL'
         and to_char(bank_transactions.value_date at time zone 'Asia/Riyadh', 'YYYY-MM') in (${list})
       group by 1`),
    /*
      المرشّحون للطرح من المتوسّط (F6): صادرٌ حكوميّ قد يكون لهيئة الزكاة والضريبة (يُفحص
      نصُّه بكلمات التصنيف نفسها)، وكلُّ صادرٍ رُبط بتوزيعٍ قائم على أشهر.
    */
    db.execute<{ month: string; category: string; minor: string; description: string | null; beneficiary: string | null; spread: boolean }>(sql`
      select to_char(bt.value_date at time zone 'Asia/Riyadh', 'YYYY-MM') as month, bt.category::text as category,
             bt.amount_minor as minor, bt.description, bt.beneficiary_raw as beneficiary,
             exists (select 1 from finance_declarations fd
                      where fd.bank_transaction_id = bt.id and fd.kind = 'SPREAD' and fd.voided_at is null) as spread
        from bank_transactions bt
       where bt.direction = 'DEBIT'
         and to_char(bt.value_date at time zone 'Asia/Riyadh', 'YYYY-MM') in (${list})
         and (bt.category::text = 'GOVERNMENT'
              or exists (select 1 from finance_declarations fd
                          where fd.bank_transaction_id = bt.id and fd.kind = 'SPREAD' and fd.voided_at is null))`),
  ]);
  const toRow = (r: { month: string; category: string; direction: string; minor: string }): BankMonthRow[] =>
    r.direction === "DEBIT" || r.direction === "CREDIT" ? [{ month: r.month, category: r.category, direction: r.direction, minor: Number(r.minor) }] : [];
  const skip = oneOffs.rows
    .filter((r) => r.spread || isZatcaPayment(r.description, r.beneficiary))
    .flatMap((r) => toRow({ ...r, direction: "DEBIT" }));
  return {
    rows: withoutOneOffs(rows.rows.flatMap(toRow), skip),
    lastBankDay: last.rows[0]?.day ?? null,
    payrollViaOwner: viaOwner.rows.map((r) => ({ month: r.month, minor: Number(r.minor) })),
  };
}

/** `outlook` يُمرَّر محمَّلاً — الأداءُ يحمله سلفاً فلا يُقرأ مرّتين. */
export async function loadCashNeed(outlook: Awaited<ReturnType<typeof loadCashOutlook>>): Promise<CashNeed> {
  const today = todayInRiyadh();
  const first = today.slice(0, 7);
  const window = Array.from({ length: CASH_NEED_MONTHS }, (_, i) => addMonths(first, i));
  const past = Array.from({ length: CASH_NEED_MONTHS }, (_, i) => addMonths(first, i - CASH_NEED_MONTHS));
  const [payroll, upcoming, bank] = await Promise.all([loadPayrollDues(window), loadUpcomingDues(), loadBankMonths(past)]);
  const { recurring, overdueRun, nextRun, paidThisMonth, vat, dividends } = outlook.inputs;
  const registered = new Set(recurring.flatMap((r) => (r.category ? [r.category] : [])));
  const averages = bankAverages(bank.rows, first, bank.lastBankDay, registered, bank.payrollViaOwner);
  const sum = (xs: readonly { amountMinor: number }[]) => xs.reduce((s, x) => s + Math.max(0, x.amountMinor), 0);
  const plan = buildCashNeed({
    today,
    overdueRunMinor: sum(overdueRun),
    nextRunKnownMinor: sum(nextRun),
    supplierPerMonthMinor: averages.supplierPerMonthMinor,
    recurring, paidThisMonth, payroll, vat, upcoming,
    usualPerMonthMinor: averages.usualPerMonthMinor,
    dividends,
  });
  return { plan, averages, balanceMinor: outlook.balanceMinor, balanceAsOf: outlook.balanceAsOf, coverage: coverageOf(plan.totalMinor, outlook.balanceMinor) };
}
