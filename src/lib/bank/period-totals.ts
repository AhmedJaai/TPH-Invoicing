import { sql } from "drizzle-orm";

/**
 * واردُ فترة التسوية وصادرُها من حركاتنا — لتُفحَص معادلتُها قبل أن يُؤخذ رصيدُها
 * (`pickLatestBalance` · `balancesByAccount` في `month-close.ts`).
 *
 * يُلحَق بعد `from reconciliation_periods rp` ويُضيف `pt.credits` و`pt.debits`.
 * والحركةُ بلا حسابٍ تُحسب للفترة كما يحسبها «آخر يوم» في `loadCashPosition`.
 */
export const periodTotalsJoin = sql.raw(`
  left join lateral (
    select coalesce(sum(bt.amount_minor) filter (where bt.direction = 'CREDIT'), 0)::bigint as credits,
           coalesce(sum(bt.amount_minor) filter (where bt.direction = 'DEBIT'), 0)::bigint as debits
      from bank_transactions bt
     where (bt.bank_account_id = rp.bank_account_id or bt.bank_account_id is null)
       and to_char(bt.value_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD') between rp.period_start and rp.period_end
  ) pt on true`);
