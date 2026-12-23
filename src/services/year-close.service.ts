/**
 * مدخلاتُ «إقفال السنة» (`lib/finance/year-close.ts`) من أبوابها القائمة: الربحُ من `loadPnlSeries`،
 * والتزاماتُ آخر السنة من `loadSupplierBalancesAsOf`، والضريبةُ من إقراراتها — ولا رقمَ يُحسب هنا ثانية.
 */
import { cache } from "react";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { yearEndNow, yearInClosing, yearSteps, yearTotals, type YearFacts, type YearMonth, type YearStep, type YearTotals } from "@/lib/finance/year-close";
import { todayInRiyadh } from "@/lib/riyadh-time";
import { quarterLabel, type VatQuarter } from "@/lib/vat-return";
import { loadCashPosition } from "./briefing.service";
import { loadDividends } from "./dividend.service";
import { loadPnlSeries, type PnlView } from "./profit.service";
import { loadSupplierBalances, loadSupplierBalancesAsOf } from "./supplier-balance.service";
import { loadVatFiling, type VatFilingView } from "./vat-return.service";

/** من لم يُصدر فاتورةً في آخر السنة لا يُطلب منه كشفُها. */
const STATEMENT_ACTIVE_FROM = "-10-01";

async function loadYearFacts(year: number): Promise<YearFacts> {
  const last = `${year}-12-31`;
  const [counts, statements, months, bank, filed] = await Promise.all([
    db.execute<{ kind: string; day: string }>(sql`
      select 'own' as kind, period_end as day from inventory_counts where status = 'FINALISED' and period_end between ${`${year}-12-24`} and ${`${year + 1}-01-07`}
      union all
      select 'foodics', stock_day from foodics_stock_counts where status = 2 and stock_day between ${`${year}-12-24`} and ${`${year + 1}-01-07`}
      union all
      select 'till', business_date from foodics_tills where closing_minor is not null and business_date = ${last}
    `),
    db.execute<{ name: string; last_day: string }>(sql`
      select s.name_ar as name, max(to_char(st.period_end at time zone 'UTC', 'YYYY-MM-DD')) as last_day
        from statements st join suppliers s on s.id = st.supplier_id
       where st.period_end >= ${`${year}-01-01`}::date
         and exists (select 1 from invoices i where i.supplier_id = s.id and i.invoice_date >= ${`${year}${STATEMENT_ACTIVE_FROM}`}::date and i.invoice_date < ${`${year + 1}-01-01`}::date)
       group by s.id, s.name_ar order by s.name_ar
    `),
    db.execute<{ month: string }>(sql`
      select m.month from (select distinct period_month as month from invoices where period_month like ${`${year}-%`}) m
       where not month_is_closed(m.month) order by 1
    `),
    db.execute<{ day: string | null }>(sql`select to_char(max(value_date at time zone 'Asia/Riyadh'), 'YYYY-MM-DD') as day from bank_transactions`),
    loadVatFiling({ kind: "quarter", year, quarter: 4 }),
  ]);
  const daysOf = (kind: string) => counts.rows.filter((r) => r.kind === kind).map((r) => r.day);
  return {
    year, ownCountDays: daysOf("own"), foodicsCountDays: daysOf("foodics"), tillCountedDays: daysOf("till"),
    bankLastDay: bank.rows[0]?.day ?? null,
    statements: statements.rows.map((r) => ({ name: r.name, lastDay: r.last_day })),
    openMonths: months.rows.map((r) => r.month), vatFiled: filed !== null,
  };
}

const rowOf = (v: PnlView): YearMonth => {
  const ownerMinor = v.pnl.opexByCategory.find((c) => c.category === "PERSONAL")?.amountMinor ?? 0;
  return {
    month: v.month, closed: v.closed, open: v.input.open,
    revenueMinor: v.pnl.revenueMinor, cogsMinor: v.pnl.cogsMinor, opexMinor: v.pnl.opexMinor - ownerMinor, ownerMinor,
    profitMinor: v.pnl.profitMinor === null ? null : v.pnl.profitMinor + ownerMinor,
    gap: v.input.open ? null : v.pnl.gaps[0]?.label ?? null,
  };
};

export interface YearCloseView {
  year: number;
  /** سنواتٌ فيها مبيعات، الأحدثُ أوّلاً. */
  years: number[];
  /** انتهت السنة — فأرصدتُها بآخر يومٍ فيها، وإلّا فبيوم القراءة. */
  over: boolean;
  steps: YearStep[];
  months: YearMonth[];
  totals: YearTotals;
  /** `null` لم يُعرف — لا صفراً. */
  balances: {
    owedMinor: number;
    owedSuppliers: number;
    creditMinor: number;
    stockMinor: number | null;
    stockDay: string | null;
    bankMinor: number | null;
    bankDay: string | null;
    dividendMinor: number;
    /** أعلنه المالكُ ولم يظهر في الكشف بعد. */
    dividendLeftMinor: number;
  };
  vat: { quarter: VatQuarter; label: string; filing: VatFilingView | null }[];
}

/** صافي حركة البنك بعد آخر السنة حتى يوم الرصيد — يُطرح منه فيعود رصيدَ آخر السنة. */
async function movedAfter(last: string, asOf: string): Promise<number> {
  const r = await db.execute<{ net: string }>(sql`
    select coalesce(sum(case when direction = 'CREDIT' then amount_minor else -amount_minor end), 0)::bigint as net
      from bank_transactions
     where to_char(value_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD') > ${last} and to_char(value_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD') <= ${asOf}
  `);
  return Number(r.rows[0]?.net ?? 0);
}

export const loadYearSteps = cache(async (year: number): Promise<YearStep[]> => yearSteps(await loadYearFacts(year), todayInRiyadh()));

/** ما حان من أعمال آخر السنة ولم يُعمل — للتنبيه. `null` ليس موسمَه. */
export async function loadYearEndNow(today: string = todayInRiyadh()): Promise<ReturnType<typeof yearEndNow>> {
  const year = yearInClosing(today);
  return year === null ? null : yearEndNow(year, await loadYearSteps(year), today);
}

export async function loadYearClose(asked?: number): Promise<YearCloseView | null> {
  const series = await loadPnlSeries();
  const years = [...new Set(series.filter((v) => v.pnl.revenueMinor !== null).map((v) => Number(v.month.slice(0, 4))))].sort((a, b) => b - a);
  if (years.length === 0) return null;
  const today = todayInRiyadh();
  const wanted = asked ?? yearInClosing(today) ?? years[0];
  const year = years.includes(wanted) ? wanted : years[0];
  const over = today > `${year}-12-31`;
  const quarters = ([1, 2, 3, 4] as const).map((quarter): VatQuarter => ({ kind: "quarter", year, quarter }));
  const [steps, balances, cash, dividends, filings] = await Promise.all([
    loadYearSteps(year),
    over ? loadSupplierBalancesAsOf(`${year}-12`) : loadSupplierBalances(),
    loadCashPosition(), loadDividends(), Promise.all(quarters.map((q) => loadVatFiling(q))),
  ]);
  const last = `${year}-12-31`;
  const past = cash.balanceMinor !== null && cash.asOf !== null && cash.asOf > last;
  const bankMinor = past ? (cash.balanceMinor ?? 0) - (await movedAfter(last, cash.asOf ?? last)) : cash.balanceMinor;
  const views = series.filter((v) => v.month.startsWith(`${year}-`));
  const months = views.map(rowOf);
  /* آخرُ شهرٍ حُسبت تكلفتُه بالجرد: مخزونُ آخره هو ما على الرفّ */
  const counted = views.find((v) => v.pnl.cogsMethod === "STOCK" && v.input.cogs.stock)?.input.cogs.stock ?? null;
  const withData = new Set(views.map((v) => Math.floor((Number(v.month.slice(5)) - 1) / 3) + 1));
  const owed = balances.filter((b) => b.owedMinor > 0);
  return {
    year, years, over, steps, months, totals: yearTotals(months),
    balances: {
      owedMinor: owed.reduce((s, b) => s + b.owedMinor, 0), owedSuppliers: owed.length,
      creditMinor: balances.reduce((s, b) => s + b.creditLeftMinor, 0),
      stockMinor: counted?.closingValueMinor ?? null, stockDay: counted?.closingDay ?? null,
      bankMinor, bankDay: past ? last : cash.asOf,
      dividendMinor: dividends.transfers.filter((t) => t.day.startsWith(`${year}-`)).reduce((s, t) => s + t.amountMinor, 0),
      dividendLeftMinor: dividends.distributions.some((d) => d.declaredOn.startsWith(`${year}-`)) ? dividends.leftMinor : 0,
    },
    vat: quarters.map((quarter, i) => ({ quarter, label: quarterLabel(quarter), filing: filings[i] })).filter((q) => withData.has(q.quarter.quarter)),
  };
}
