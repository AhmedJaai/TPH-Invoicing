/**
 * ما قبضه فودكس أمام ما دخل البنك — يجلب الطرفين من القاعدة، والحكمُ في
 * `lib/foodics/takings.ts` الخالصة. قراءةٌ وحدها: لا يكتب في البنك ولا في الإقرار.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { ORDER_STATUS, PAYMENT_TYPE } from "@/lib/foodics/types";
import {
  compareCardTakings, possibleCashDeposit, summariseCash, REFUND_BATCH_AFTER_DAYS,
  type CardComparison, type CashMonth, type CashMonthInput,
} from "@/lib/foodics/takings";
import { silencedKeys } from "@/lib/signal-decisions";
import { addDays, todayInRiyadh } from "@/lib/riyadh-time";
import { loadSettlementDays } from "./pos-watch.service";

/** مفتاحُ قرار الإنسان في دفعةٍ فرقُها ظاهر — يُشتقّ من تاريخها ولا يُولَّد. */
export function cardGapKey(day: string): string {
  return `foodics-card:${day}`;
}

/** ما أسكته صاحبُه من ملاحظات فودكس ببادئتها. */
export async function loadFoodicsSilenced(prefix: "foodics-card" | "foodics-purchase"): Promise<Set<string>> {
  const rows = (await db.execute<{ key: string; decision: string }>(sql`
    select key, decision from alert_resolutions where key like ${`${prefix}:%`}
  `)).rows;
  return silencedKeys(rows, todayInRiyadh());
}

export interface FoodicsTakings {
  /** بطاقاتُ فودكس للشهر كاملاً بيوم البيع — الرقمُ نفسُه في «المبيعات»، لتُفهم مقارنةُ الدفعات بجانبه. */
  cardByBusinessMonth: Record<string, number>;
  /** أيعرف فودكس شيئاً؟ — قبل أن يُعرَض رقم. */
  hasOrders: boolean;
  firstDay: string | null;
  lastDay: string | null;
  lastBankDay: string | null;
  card: CardComparison;
  cash: CashMonth[];
  /** دفعاتُ بطاقةٍ بلا وقتٍ مسجَّل — لا موضعَ لها في ترتيب الزمن، فخرجت من المقارنة. */
  untimedCardPayments: number;
}

/** الطلبُ المغلق والمرتجَع وحدهما مالٌ وقع — الملغى لم يُقبَض عنه شيء. */
const SETTLED = sql`o.status in (${ORDER_STATUS.CLOSED}, ${ORDER_STATUS.RETURNED})`;

/**
 * بطاقاتُ فودكس أمام دفعات البنك. `sinceDay` يقصر القراءةَ على ما بعده — لعدّاد
 * القشرة الذي يُحسَب مع كلّ صفحة؛ وأوّلُ دفعةٍ بعده لا تُحمَّل ما سبقها.
 */
/*
  المقابلةُ متسلسلة: كلُّ دفعةٍ تبدأ من حيث انتهت التي قبلها، فمن بدأ من منتصف الخطّ
  ركّب أوّل دفعاته على حدودٍ خاطئة وحمل الخطأ أسابيع. نافذةُ ٤٥ يوماً رفعت «البنك أقلّ
  من فودكس» في ٨ و١١ نوفمبر و١٦ ديسمبر (١٬١٦٩٫٧٤ · ١٢٣ · ١٥٥٫٠٥) والخطُّ كاملاً يطابقها
  بالهللات. فتبدأ المقابلةُ قبل النافذة بشهر، ويُعرض ما في النافذة وحده.
*/
const CARD_WARMUP_DAYS = 30;

export async function loadCardComparison(shownSince: string | null = null): Promise<{ card: CardComparison; lastBankDay: string | null; untimed: number }> {
  const sinceDay = shownSince ? addDays(shownSince, -CARD_WARMUP_DAYS) : null;
  const since = sinceDay ? sql`and p.added_at >= ${sinceDay}::date - interval '2 days'` : sql.empty();
  const [pos, rows, cashRows, refundRows, until] = await Promise.all([
    loadSettlementDays(sinceDay),
    db.execute<{ at_ms: string | null; amount_minor: number }>(sql`
      select (extract(epoch from p.added_at) * 1000)::bigint as at_ms, p.amount_minor
        from foodics_order_payments p join foodics_orders o on o.id = p.order_id
       where ${SETTLED} and p.method_type = ${PAYMENT_TYPE.CARD} ${since}
    `),
    /* نقدُ المقطع نفسِه: أيكفي ليُقال «ربما سُجّل نقداً»؟ — قليلٌ (نحو ١٠ في اليوم) */
    db.execute<{ at_ms: string; amount_minor: number }>(sql`
      select (extract(epoch from p.added_at) * 1000)::bigint as at_ms, p.amount_minor
        from foodics_order_payments p join foodics_orders o on o.id = p.order_id
       where ${SETTLED} and p.method_type = ${PAYMENT_TYPE.CASH} and p.added_at is not null ${since}
    `),
    /* ردٌّ لعميلٍ بحوالة: مالٌ دخل بالشبكة بالخطأ ثمّ خرج — يُخصم من دفعته قبل المقابلة */
    db.execute<{ day: string; amount_minor: number }>(sql`
      select to_char(value_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD') as day, amount_minor
        from bank_transactions
       where category = 'CUSTOMER_REFUND' and direction = 'DEBIT'
         ${sinceDay ? sql`and (value_date at time zone 'Asia/Riyadh')::date >= ${sinceDay}::date - ${REFUND_BATCH_AFTER_DAYS}::int` : sql.empty()}
    `),
    db.execute<{ until_ms: string | null }>(sql`select (extract(epoch from max(source_updated_at)) * 1000)::bigint as until_ms from foodics_orders`),
  ]);
  const timed = rows.rows.flatMap((r) => (r.at_ms === null ? [] : [{ atMs: Number(r.at_ms), amountMinor: Number(r.amount_minor) }]));
  const card = compareCardTakings(
    timed,
    pos.days
      .filter((d) => d.batches > 0 && (sinceDay === null || d.day >= sinceDay))
      .map((d) => ({ day: d.day, settlementMinor: d.settlementMinor, byValueDate: d.byValueDate, schemes: d.schemes })),
    pos.lastBankDay,
    until.rows[0]?.until_ms ? Number(until.rows[0].until_ms) : null,
    {
      cash: cashRows.rows.map((r) => ({ atMs: Number(r.at_ms), amountMinor: Number(r.amount_minor) })),
      refunds: refundRows.rows.map((r) => ({ day: r.day, amountMinor: Number(r.amount_minor) })),
    },
  );
  const shown = shownSince ? { ...card, batches: card.batches.filter((b) => b.day >= shownSince) } : card;
  return { card: shown, lastBankDay: pos.lastBankDay, untimed: rows.rows.length - timed.length };
}

export async function loadFoodicsTakings(): Promise<FoodicsTakings> {
  const [compared, span, monthly, tills, bankOther, typed, tillSpent] = await Promise.all([
    loadCardComparison(),
    db.execute<{ first: string | null; last: string | null; n: number }>(sql`
      select min(coalesce(to_char(p.added_at at time zone 'Asia/Riyadh', 'YYYY-MM-DD'), p.business_date)) as first,
             max(coalesce(to_char(p.added_at at time zone 'Asia/Riyadh', 'YYYY-MM-DD'), p.business_date)) as last,
             count(*)::int as n
        from foodics_order_payments p join foodics_orders o on o.id = p.order_id
       where ${SETTLED}
    `),
    db.execute<{ month: string; cash: string; card: string; house: string; other: string }>(sql`
      select substr(p.business_date, 1, 7) as month,
             coalesce(sum(p.amount_minor) filter (where p.method_type = ${PAYMENT_TYPE.CASH}), 0)::bigint as cash,
             coalesce(sum(p.amount_minor) filter (where p.method_type = ${PAYMENT_TYPE.CARD}), 0)::bigint as card,
             coalesce(sum(p.amount_minor) filter (where p.method_type = ${PAYMENT_TYPE.HOUSE_ACCOUNT}), 0)::bigint as house,
             coalesce(sum(p.amount_minor) filter (where p.method_type not in (${PAYMENT_TYPE.CASH}, ${PAYMENT_TYPE.CARD}, ${PAYMENT_TYPE.HOUSE_ACCOUNT})), 0)::bigint as other
        from foodics_order_payments p join foodics_orders o on o.id = p.order_id
       where ${SETTLED}
       group by 1
    `),
    db.execute<{ month: string; variance: string | null }>(sql`
      select substr(business_date, 1, 7) as month, sum(variance_minor)::bigint as variance
        from foodics_tills where closed_at is not null and variance_minor is not null
       group by 1
    `),
    db.execute<{ month: string; amount: string; category: string; description: string | null; beneficiary: string | null }>(sql`
      select to_char(value_date at time zone 'Asia/Riyadh', 'YYYY-MM') as month, amount_minor as amount,
             category::text as category, description, beneficiary_raw as beneficiary
        from bank_transactions
       where direction = 'CREDIT' and category <> 'POS_SETTLEMENT'
    `),
    db.execute<{ month: string; cash_sales_gross_minor: number }>(sql`select month, cash_sales_gross_minor from vat_period_inputs`),
    /* ما قُيّد صرفُه من نقد الصندوق (110): مصروفاتٌ «من الصندوق» وسداداتٌ نقداً لم تُردّ ولم تُلغَ */
    db.execute<{ month: string; total: string }>(sql`
      select month, sum(total)::bigint as total from (
        select e.period_month as month, e.amount_minor as total from expenses e where e.paid_from = 'TILL'
        union all
        select to_char(p.paid_at at time zone 'Asia/Riyadh', 'YYYY-MM'), p.amount_minor
          from payments p where p.method = 'CASH' and p.status not in ('REVERSED', 'VOID')
      ) x group by month
    `),
  ]);

  const firstDay = span.rows[0]?.first ?? null;
  const lastDay = span.rows[0]?.last ?? null;
  const variance = new Map(tills.rows.map((r) => [r.month, r.variance === null ? null : Number(r.variance)]));
  const other = new Map<string, number>();
  for (const r of bankOther.rows) {
    if (possibleCashDeposit(r.category, r.description, r.beneficiary)) other.set(r.month, (other.get(r.month) ?? 0) + Number(r.amount));
  }
  const typedBy = new Map(typed.rows.map((r) => [r.month, Number(r.cash_sales_gross_minor)]));
  const spentBy = new Map(tillSpent.rows.map((r) => [r.month, Number(r.total)]));
  const inputs: CashMonthInput[] = monthly.rows.map((r) => ({
    month: r.month,
    cashMinor: Number(r.cash),
    staffDrinksMinor: Number(r.house),
    otherMinor: Number(r.other),
    tillVarianceMinor: variance.get(r.month) ?? null,
    bankOtherCreditsMinor: other.get(r.month) ?? 0,
    typedForVatMinor: typedBy.get(r.month) ?? null,
    tillSpentMinor: spentBy.get(r.month) ?? 0,
  }));

  return {
    cardByBusinessMonth: Object.fromEntries(monthly.rows.map((r) => [r.month, Number(r.card)])),
    hasOrders: Number(span.rows[0]?.n ?? 0) > 0,
    firstDay, lastDay,
    lastBankDay: compared.lastBankDay,
    card: compared.card,
    cash: summariseCash(inputs),
    untimedCardPayments: compared.untimed,
  };
}
