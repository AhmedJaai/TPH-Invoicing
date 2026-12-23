/**
 * دفترُ الربح — **الموضعُ الواحد** الذي يُحسَب فيه كلُّ رقمٍ في المساحة الماليّة.
 *
 * الشاشاتُ تستدعيه ولا تحسب: قائمةُ الدخل، ومقارنةُ الأشهر، والقراءةُ الذكيّة، وتقريرُ
 * المحاسب تقرأ `loadPnl` نفسَها، فلا شاشتان تجيبان «كم ربحتُ؟» برقمين.
 *
 * من أين كلُّ عنصر:
 *   - **الإيراد**: ما دفعه الزبائن — دفعاتُ طلبات فودكس غيرُ «House Account» بعد المرتجَع
 *     (الرقمُ الذي يُقابَل بتسويات البنك في `/money/foodics`) — ناقصاً ضريبةَ المبيعات كما
 *     قيّدها مجالُ المبيعات. مشروباتُ الموظّفين لا إيرادَ لها.
 *   - **المشتريات**: صافي فواتيرنا بتاريخ دخول بضاعتها، بلا الأصول الثابتة ولا فواتير مصروف التشغيل
 *     (تسويقٌ وديكورٌ وخدمة — تدخل المصروفاتِ بأبوابها، `lib/finance/invoice-kind.ts`).
 *   - **المخزون**: ما عُدّ على الرفّ في طرفَي الشهر (`stock-flow.service.ts`)، كلُّ طرفٍ بآخر كلفةٍ
 *     معروفة عنده (`closingRates`) — فمخزونُ أوّل الشهر هو مخزونُ آخر السابق بالهللة، وفرقُ السعر
 *     بينهما سطرٌ باسمه (`repricedMinor`) لا فاقد.
 *   - **المصروفات**: جدولُ `expenses` بشهره، ناقصاً ما ليس مصروفاً (ضريبةُ الرسوم، سدادُ
 *     الهيئة)، ومعه تحويلاتُ حساب المالك من الكشف (مصروفٌ بقرار أحمد) وما أقرّه
 *     (`finance_declarations`).
 *
 * قراءةٌ وحدها: لا يُنشئ قيداً ولا يمسّ مالاً مقيَّداً. والتجميدُ (`freezePnl`) يحفظ
 * التقريرَ نفسَه لا رقماً في دفتر.
 */
import { and, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { vatInsideGross } from "@/lib/vat";
import { financeDeclarations, financeSnapshots, monthCloses, products } from "@/db/schema";
import { isTxCategory, type TxCategory } from "@/lib/bank/rules";
import { computeConsumption, type SoldLineInput } from "@/lib/inventory/consumption";
import { summarisePurchases, varianceCostMinor } from "@/lib/inventory/purchases";
import { indexRecipeVersions, type RecipeVersionInput } from "@/lib/inventory/recipe";
import { toCanonical } from "@/lib/inventory/units";
import { CUSTOMER_ORDERS } from "./customer-order";
import { assertMonthsOpen, closedMonthsAmong } from "./month-guard";
import {
  buildPnl, isRecoverableVat, isTaxSettlement, monthsBetween, ownerPaidDeduction, spreadShare,
  type ExcludedRow, type OpexRow, type Pnl, type PnlInput, type StockCogs, type PnlMemo,
} from "@/lib/finance/pnl";
import { isOperatingKind } from "@/lib/finance/invoice-kind";
import { accrueFixed } from "@/lib/finance/fixed-accrual";
import { accrueSalaries, accruesSalaries, type SalaryAccrual } from "@/lib/finance/salary-accrual";
import { DayMoves, SHELF_REACH_DAYS, shelfPair, type ShelfBasis, type ShelfHistory } from "@/lib/finance/shelf";
import { billAccount, pendingUtilityAccounts, suggestServiceMonths, type CoveredBill } from "@/lib/finance/service-month";
import { previousMonth, runningWindow, stockWindow, type StockWindow } from "@/lib/finance/stock-window";
import { addDays, currentMonthRiyadh, daysBetween, daysInMonth, monthEndDay, todayInRiyadh } from "@/lib/riyadh-time";
import type { StoredUnit } from "@/lib/unit-conversion";
import { recordAudit } from "@/lib/audit";
import { untilCommit } from "@/lib/until-commit";
import { DAY, INVOICE, ITEM, PRODUCT, TRANSACTION, countNoun } from "@/lib/arabic";
import { collapseSalaryRows, HIDDEN_SALARY_LABEL } from "@/lib/payroll/visibility";
import type { Role } from "@/lib/permissions";
import { formatRiyalsDisplay } from "@/lib/money";
import { microToMinor } from "@/lib/sales/values";
import { catalogCosts, latestInvoiceUnitCosts, loadPurchaseLines, loadSoldForReport, loadWaste } from "./inventory.service";
import { loadRecipeVersions } from "./recipe.service";
import { payrollReclass } from "./payroll.service";
import { loadPayrollDues } from "./payroll-dues.service";
import { goodsOf, INVOICE_DAY, INVOICE_NET, IS_GOODS, kindShareOf, loadNonStockMinor, OTHER_KINDS } from "./non-stock.service";
import { loadCountDays, loadCountHistory } from "./stock-flow.service";
import { coverageOf } from "./vat-return.service";
import type { Conn, Tx } from "./types";

/* ─────────────────────────── الإيراد ─────────────────────────── */

export interface MonthRevenue {
  month: string;
  /** ما دفعه الزبائن بعد المرتجَع، شاملاً الضريبة. */
  paidMinor: number;
  cashMinor: number;
  cardMinor: number;
  vatMinor: number;
  /** ما رُدّ للزبائن (موجباً) وخصمُ الطلبات — للعرض. */
  refundsMinor: number;
  discountMinor: number;
  /** مشروباتُ الموظّفين بسعر القائمة — ليست إيراداً. */
  staffListMinor: number;
  /** طلباتُ الزبائن (`customer-order.ts`) — ومشروباتُ الموظّفين ليست منها. */
  orders: number;
  coveredDays: number;
  expectedDays: number;
}

/** أيّامُ الشهر المنتظَرة: من أوّل يومِ بيعٍ عرفناه (شهرُ الافتتاح) وحتى أمس للشهر الجاري. */
function expectedDays(month: string, firstDay: string, today: string): number {
  const start = firstDay > `${month}-01` ? firstDay : `${month}-01`;
  const monthEnd = monthEndDay(month);
  const end = today <= monthEnd ? addDays(today, -1) : monthEnd;
  return end < start ? 0 : daysBetween(start, end) + 1;
}

export async function loadRevenue(conn: Conn = db): Promise<Map<string, MonthRevenue>> {
  const [pay, heads] = await Promise.all([
    conn.execute<{ month: string; paid: string; cash: string; card: string; refunds: string; staff: string; orders: number }>(sql`
      select substr(o.business_date, 1, 7) as month,
             coalesce(sum(p.amount_minor) filter (where p.method_type <> 5), 0)::bigint as paid,
             coalesce(sum(p.amount_minor) filter (where p.method_type = 1), 0)::bigint as cash,
             coalesce(sum(p.amount_minor) filter (where p.method_type not in (1, 5)), 0)::bigint as card,
             coalesce(-sum(p.amount_minor) filter (where p.method_type <> 5 and p.amount_minor < 0), 0)::bigint as refunds,
             coalesce(sum(p.amount_minor) filter (where p.method_type = 5), 0)::bigint as staff,
             ${CUSTOMER_ORDERS} as orders
        from foodics_orders o join foodics_order_payments p on p.order_id = o.id
       where o.status in (4, 5)
       group by 1
    `),
    conn.execute<{ month: string; discount: string; days: number; first_day: string }>(sql`
      select substr(business_date, 1, 7) as month,
             coalesce(sum(discount_minor) filter (where status = 4), 0)::bigint as discount,
             count(distinct business_date) filter (where status in (4, 5))::int as days,
             (select min(business_date) from foodics_orders) as first_day
        from foodics_orders group by 1
    `),
  ]);
  const headOf = new Map(heads.rows.map((r) => [r.month, r]));
  const today = todayInRiyadh();
  return new Map(pay.rows.flatMap((r) => {
    const head = headOf.get(r.month);
    if (!head) return [];
    return [[r.month, {
      month: r.month,
      paidMinor: Number(r.paid), cashMinor: Number(r.cash), cardMinor: Number(r.card),
      /*
        ضريبةُ المخرجات ١٥/١١٥ ممّا دُفع — القاعدةُ التي يحسب بها الإقرار (`vat-return`)، لا رقمُ فودكس:
        فودكس باع الإضافاتِ المدفوعة وأيّامَ الافتتاح بلا ضريبة، وحسب خصمَ العائلة على السعر قبله، فكان
        رقمُه يخالف ما يُقرّ به ٣٨٨ ريالاً في سبعة أشهر (٢٣ نوفمبر ٢٠٢٦). والضريبةُ مستحقّةٌ على الشامل كلِّه.
      */
      vatMinor: vatInsideGross(Number(r.paid)),
      refundsMinor: Number(r.refunds), discountMinor: Number(head.discount), staffListMinor: Number(r.staff),
      orders: r.orders, coveredDays: head.days, expectedDays: expectedDays(r.month, head.first_day, today),
    }] as const];
  }));
}

/**
 * أيّامٌ قرأتها المزامنة: مدى كلّ تعبئةٍ ناجحة، وكلُّ يومٍ منذ أوّل مزامنةٍ جارية ناجحة.
 * يُرجع عدّاداً للأيّام المقروءة في مدى — بها يُفرَّق «مغلق» عن «لم يُقرأ».
 */
async function loadReadDays(conn: Conn): Promise<(from: string, to: string) => number> {
  const runs = await conn.execute<{ scope: string; day: string }>(sql`
    select scope, to_char(started_at at time zone 'Asia/Riyadh', 'YYYY-MM-DD') as day
      from foodics_sync_runs where status = 'OK'
  `);
  const ranges: [string, string][] = [];
  let incrementalFrom: string | null = null;
  let incrementalTo: string | null = null;
  for (const r of runs.rows) {
    const m = /^WINDOW (\d{4}-\d{2}-\d{2})→(\d{4}-\d{2}-\d{2})$/.exec(r.scope);
    if (m) ranges.push([m[1], m[2]]);
    else if (r.scope === "INCREMENTAL") {
      if (incrementalFrom === null || r.day < incrementalFrom) incrementalFrom = r.day;
      if (incrementalTo === null || r.day > incrementalTo) incrementalTo = r.day;
    }
  }
  if (incrementalFrom !== null && incrementalTo !== null) ranges.push([incrementalFrom, incrementalTo]);
  return (from, to) => {
    let n = 0;
    for (let d = from; d <= to; d = addDays(d, 1)) if (ranges.some(([a, b]) => d >= a && d <= b)) n++;
    return n;
  };
}

/* ─────────────────────────── المشتريات ─────────────────────────── */

/** نصيبُ البضاعة من صافي الفاتورة — وما فيها من منظّفاتٍ وأدواتٍ وتجهيز في بابه (`non-stock.service.ts`). */
const GOODS_NET = goodsOf(INVOICE_NET);

interface PurchaseDay { day: string; netMinor: number; invoices: number; grossOnly: number }

/*
  الإشعارُ الدائن (مرتجعٌ أو خصمٌ من المورّد) ينقص المشتريات بصافيه — بيوم الإشعار لا بيوم فاتورته،
  كما يحسبه إقرارُ الضريبة (`vat-return.service.ts`)، فلا يتغيّر شهرٌ مقفل بإشعارٍ وصل بعده.
  وكان الربحُ يجمع الفواتير ولا يطرحه: إشعارُ مختبرات القهوة (١٣٨) زاد مشتريات نوفمبر ١٢٠ صافياً.
  وحصّةُ الضريبة بنسبة ضريبة الفاتورة إلى إجماليّها، والمجهولُ ضريبتُه يُطرح كاملاً كما تُجمع فاتورتُه.
*/
const CREDIT_NOTE_NET = sql`(pa.amount_minor - case when i.vat_minor is not null and i.total_minor > 0
  then round(pa.amount_minor::numeric * i.vat_minor / i.total_minor) else 0 end)`;
const CREDIT_NOTE_DAY = sql`to_char(p.paid_at at time zone 'Asia/Riyadh', 'YYYY-MM-DD')`;
/*
  وما لم يُخصَّص من الإشعار بعدُ لفاتورة ينقص المشتريات أيضاً — بإجماليّه (لا ضريبةَ معروفة له) ويومَ
  الإشعار. كان الإشعارُ على حساب المورّد ينقص بقدر ما خُصّص منه وحده: إشعارٌ بألفٍ خُصّص منه ثلاثمئة
  ينقص ثلاثمئة، والباقي لا ينقص شيئاً حتى يُخصَّص — ثمّ يقع في شهر الإشعار وقد أُقفل.
*/
const CREDIT_NOTE_OPEN = sql`(p.amount_minor - coalesce((select sum(pa.amount_minor) from payment_allocations pa where pa.payment_id = p.id), 0))`;
const CREDIT_NOTE_OPEN_FROM = sql`payments p join suppliers su on su.id = p.supplier_id
  where p.method = 'CREDIT_NOTE' and p.status not in ('REVERSED', 'VOID') and ${CREDIT_NOTE_OPEN} > 0`;
const CREDIT_NOTE_FROM = sql`payment_allocations pa
  join payments p on p.id = pa.payment_id and p.method = 'CREDIT_NOTE' and p.status not in ('REVERSED', 'VOID')
  join invoices i on i.id = pa.invoice_id`;

/*
  سدادُ مورّدٍ لا تقابله فاتورةٌ مشترياتٌ يومَ دفعه — بإجماليّه (لا ضريبةَ مقروءة). كانت حوالاتُ «مريم —
  براونيز» (٣٬١٢٠، يوليو–سبتمبر) في الكشف ولا في أيّ بابٍ من الربح: الشراءُ من الفواتير وحدها، ولا فاتورة.

  والمعدودُ **ما لم يُخصَّص من الدفعة لفاتورة** — لمورّدٍ لا فواتيرَ له، أو قيل عنه «لا يصدر فواتير».
  كان الشرطُ «لا فاتورةَ للمورّد أصلاً»: فأوّلُ فاتورةٍ تُقيَّد له تُسقط كلَّ ما دُفع له قبلها من المشتريات
  (٣٬١٢٠ من أشهرٍ مقفلة) وتُبقي فاتورتَها وحدها. وبالباقي غيرِ المخصَّص يُحفَظ المجموع: ما خُصّص لفاتورةٍ
  تحسبه فاتورتُه، وما لم يُخصَّص تحسبه الدفعة — لا يسقط ريالٌ ولا يُعدّ مرّتين (أوسكا ولافا وأوراق الزيتون
  «لا تصدر فواتير» ولها فواتير: سدادُ لافا ٢٧ في يونيو لم تقابله فاتورة ولم يكن في الربح).
*/
const NO_INVOICE_PAY_DAY = sql`to_char(p.paid_at at time zone 'Asia/Riyadh', 'YYYY-MM-DD')`;
const NO_INVOICE_PAY_NET = sql`(p.amount_minor - p.fee_minor
  - coalesce((select sum(pa.amount_minor) from payment_allocations pa where pa.payment_id = p.id), 0))`;
const NO_INVOICE_PAY_FROM = sql`payments p join suppliers su on su.id = p.supplier_id
  where p.status not in ('REVERSED', 'VOID') and p.method <> 'CREDIT_NOTE'
    and (su.issues_invoices = false or not exists (select 1 from invoices i where i.supplier_id = p.supplier_id))
    and ${NO_INVOICE_PAY_NET} > 0`;

async function loadPurchaseDays(from: string, to: string, conn: Conn): Promise<PurchaseDay[]> {
  const [rows, notes, noInvoice, openNotes] = await Promise.all([
    conn.execute<{ day: string; net: string; n: number; gross_only: number }>(sql`
      select day, sum(net)::bigint as net, count(*)::int as n, count(*) filter (where gross_only)::int as gross_only
        from (select ${INVOICE_DAY} as day, ${GOODS_NET} as net, (i.subtotal_minor is null and i.vat_minor is null) as gross_only
                from invoices i
               where ${IS_GOODS} and ${INVOICE_DAY} >= ${from} and ${INVOICE_DAY} <= ${to}) g
       where net <> 0
       group by 1
    `),
    conn.execute<{ day: string; net: string }>(sql`
      select ${CREDIT_NOTE_DAY} as day, sum(${goodsOf(CREDIT_NOTE_NET)})::bigint as net
        from ${CREDIT_NOTE_FROM}
       where ${IS_GOODS} and ${CREDIT_NOTE_DAY} >= ${from} and ${CREDIT_NOTE_DAY} <= ${to}
       group by 1
    `),
    conn.execute<{ day: string; net: string; n: number }>(sql`
      select ${NO_INVOICE_PAY_DAY} as day, sum(${NO_INVOICE_PAY_NET})::bigint as net, count(*)::int as n
        from ${NO_INVOICE_PAY_FROM}
         and ${NO_INVOICE_PAY_DAY} >= ${from} and ${NO_INVOICE_PAY_DAY} <= ${to}
       group by 1
    `),
    conn.execute<{ day: string; net: string }>(sql`
      select ${CREDIT_NOTE_DAY} as day, sum(${CREDIT_NOTE_OPEN})::bigint as net
        from ${CREDIT_NOTE_OPEN_FROM}
         and ${CREDIT_NOTE_DAY} >= ${from} and ${CREDIT_NOTE_DAY} <= ${to}
       group by 1
    `),
  ]);
  const byDay = new Map<string, PurchaseDay>(rows.rows.map((r) => [r.day, { day: r.day, netMinor: Number(r.net), invoices: r.n, grossOnly: r.gross_only }]));
  for (const n of notes.rows) {
    const d = byDay.get(n.day) ?? { day: n.day, netMinor: 0, invoices: 0, grossOnly: 0 };
    byDay.set(n.day, { ...d, netMinor: d.netMinor - Number(n.net) });
  }
  for (const n of openNotes.rows) {
    const d = byDay.get(n.day) ?? { day: n.day, netMinor: 0, invoices: 0, grossOnly: 0 };
    byDay.set(n.day, { ...d, netMinor: d.netMinor - Number(n.net) });
  }
  for (const n of noInvoice.rows) {
    const d = byDay.get(n.day) ?? { day: n.day, netMinor: 0, invoices: 0, grossOnly: 0 };
    byDay.set(n.day, { ...d, netMinor: d.netMinor + Number(n.net), invoices: d.invoices + n.n, grossOnly: d.grossOnly + n.n });
  }
  return [...byDay.values()];
}

export interface PurchaseInvoiceRow {
  id: string;
  invoiceNumber: string;
  supplierName: string;
  day: string;
  netMinor: number;
  /** لم يُقرأ صافيها ولا ضريبتُها — دخلت بإجماليّها. */
  grossOnly: boolean;
}

/** فواتيرُ المدى التي كوّنت رقمَ المشتريات — بتاريخ دخول بضاعتها. */
export async function loadPurchaseInvoices(from: string, to: string, conn: Conn = db): Promise<PurchaseInvoiceRow[]> {
  const rows = await conn.execute<{ id: string; invoice_number: string; supplier_name: string; day: string; net: string; gross_only: boolean }>(sql`
    select * from (
      select i.id, i.invoice_number, su.name_ar as supplier_name, ${INVOICE_DAY} as day, ${GOODS_NET} as net,
             (i.subtotal_minor is null and i.vat_minor is null) as gross_only
        from invoices i join suppliers su on su.id = i.supplier_id
       where ${IS_GOODS} and ${INVOICE_DAY} >= ${from} and ${INVOICE_DAY} <= ${to}) g
     where net <> 0
     order by net desc
  `);
  /* والإشعاراتُ الدائنة بسالبها — فيساوي مجموعُ القائمة رقمَ المشتريات في القائمة */
  const notes = await conn.execute<{ id: string; invoice_number: string; supplier_name: string; day: string; net: string }>(sql`
    select p.id || ':' || i.id as id, i.invoice_number, su.name_ar as supplier_name, ${CREDIT_NOTE_DAY} as day, ${goodsOf(CREDIT_NOTE_NET)} as net
      from ${CREDIT_NOTE_FROM} join suppliers su on su.id = i.supplier_id
     where ${IS_GOODS} and ${CREDIT_NOTE_DAY} >= ${from} and ${CREDIT_NOTE_DAY} <= ${to}
  `);
  const noInvoice = await conn.execute<{ id: string; supplier_name: string; day: string; net: string }>(sql`
    select p.id, su.name_ar as supplier_name, ${NO_INVOICE_PAY_DAY} as day, ${NO_INVOICE_PAY_NET}::bigint as net
      from ${NO_INVOICE_PAY_FROM}
       and ${NO_INVOICE_PAY_DAY} >= ${from} and ${NO_INVOICE_PAY_DAY} <= ${to}
  `);
  const openNotes = await conn.execute<{ id: string; supplier_name: string; day: string; net: string }>(sql`
    select p.id || ':open' as id, su.name_ar as supplier_name, ${CREDIT_NOTE_DAY} as day, ${CREDIT_NOTE_OPEN}::bigint as net
      from ${CREDIT_NOTE_OPEN_FROM}
       and ${CREDIT_NOTE_DAY} >= ${from} and ${CREDIT_NOTE_DAY} <= ${to}
  `);
  return [
    ...openNotes.rows.map((r) => ({ id: r.id, invoiceNumber: "إشعار دائن لم يُخصَّص بعد لفاتورة", supplierName: r.supplier_name, day: r.day, netMinor: -Number(r.net), grossOnly: true })),
    ...rows.rows.map((r) => ({ id: r.id, invoiceNumber: r.invoice_number, supplierName: r.supplier_name, day: r.day, netMinor: Number(r.net), grossOnly: Boolean(r.gross_only) })),
    ...noInvoice.rows.map((r) => ({ id: r.id, invoiceNumber: "سداد لم تقابله فاتورة (المورّد لا يصدر فواتير)", supplierName: r.supplier_name, day: r.day, netMinor: Number(r.net), grossOnly: true })),
    ...notes.rows.map((r) => ({ id: r.id, invoiceNumber: `إشعار دائن على ${r.invoice_number}`, supplierName: r.supplier_name, day: r.day, netMinor: -Number(r.net), grossOnly: false })),
  ];
}

/** حركاتُ البنك الصادرة من فئة — مرشّحاتُ «وزِّعها على أشهر». */
export async function loadSpreadCandidates(category: TxCategory, conn: Conn = db): Promise<{ id: string; day: string; amountMinor: number; label: string; spread: boolean }[]> {
  const rows = await conn.execute<{ id: string; day: string; amount_minor: number; label: string | null; spread: boolean }>(sql`
    select bt.id, to_char(bt.value_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD') as day, bt.amount_minor,
           coalesce(nullif(bt.beneficiary_raw, ''), left(bt.description, 60)) as label,
           exists (select 1 from finance_declarations d where d.bank_transaction_id = bt.id and d.voided_at is null and d.kind = 'SPREAD') as spread
      from bank_transactions bt
     where bt.direction = 'DEBIT' and bt.category::text = ${category}
     order by bt.value_date desc limit 60
  `);
  return rows.rows.map((r) => ({ id: r.id, day: r.day, amountMinor: r.amount_minor, label: r.label ?? "حركة بنك", spread: Boolean(r.spread) }));
}

/* ─────────────────────────── فواتيرُ المرافق: لأيّ شهرٍ دُفعت؟ ─────────────────────────── */

interface UtilityPaymentRow { id: string; day: string; amountMinor: number; account: string; fromMonth: string | null; toMonth: string | null }

/** دفعاتُ المرافق من الكشف، بحسابها ونسبتِها إلى شهرها إن نُسبت. */
async function utilityPayments(conn: Conn): Promise<UtilityPaymentRow[]> {
  const rows = await conn.execute<{ id: string; day: string; amount_minor: number; description: string | null; beneficiary: string; from_month: string | null; to_month: string | null }>(sql`
    select bt.id, to_char(bt.value_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD') as day, bt.amount_minor, bt.description,
           coalesce(nullif(bt.beneficiary_raw, ''), left(bt.description, 40), 'مرفق') as beneficiary, d.from_month, d.to_month
      from bank_transactions bt
      left join finance_declarations d on d.bank_transaction_id = bt.id and d.voided_at is null and d.kind = 'SPREAD'
     where bt.direction = 'DEBIT' and bt.category = 'UTILITY'
     order by bt.value_date desc
  `);
  return rows.rows.map((r) => ({ id: r.id, day: r.day, amountMinor: r.amount_minor, account: billAccount(r.description, r.beneficiary), fromMonth: r.from_month, toMonth: r.to_month }));
}

/** ما نُسب من فواتير المرافق إلى أشهرها — منه يُعرف أيُّ حسابٍ بلا فاتورةٍ في شهرٍ ما. */
export async function loadCoveredUtilityBills(conn: Conn = db): Promise<CoveredBill[]> {
  return (await utilityPayments(conn)).flatMap((p) => (p.fromMonth && p.toMonth ? [{ account: p.account, fromMonth: p.fromMonth, toMonth: p.toMonth }] : []));
}

export interface UtilityBill {
  id: string;
  day: string;
  amountMinor: number;
  account: string;
  /** الشهرُ المقترَح من تواريخ الدفع — اقتراحٌ يُقرّه صاحبُه. */
  suggested: string;
  /** المكرَّرةُ: المبلغُ واليومُ نفساهما لأختها، فالأرجح أنّها رصيدٌ للشهر التالي. */
  twin: boolean;
  /** شهرٌ مقفلٌ يمنع نسبتَها الآن — شهرُ دفعها أو المقترَح. */
  closedMonths: string[];
}

/** دفعاتُ المرافق التي لم تُنسب إلى شهرٍ بعد، مقترحةً أشهرُها. */
export async function loadUnassignedUtilityBills(conn: Conn = db): Promise<UtilityBill[]> {
  const all = await utilityPayments(conn);
  const taken = new Map<string, Set<string>>();
  for (const p of all) {
    if (p.fromMonth && p.toMonth) taken.set(p.account, new Set([...(taken.get(p.account) ?? []), ...monthsBetween(p.fromMonth, p.toMonth)]));
  }
  const open = all.filter((p) => !p.fromMonth);
  const suggested = suggestServiceMonths(open, taken);
  const closed = await closedMonthsAmong(conn, open.flatMap((p) => [p.day.slice(0, 7), suggested.get(p.id)?.month]));
  return open.map((p) => {
    const s = suggested.get(p.id)!;
    return {
      id: p.id, day: p.day, amountMinor: p.amountMinor, account: p.account, suggested: s.month, twin: s.twin,
      closedMonths: [...new Set([p.day.slice(0, 7), s.month])].filter((m) => closed.has(m)).sort(),
    };
  });
}

/* ─────────────────────────── الاستهلاكُ النظريّ يوماً بيوم ─────────────────────────── */

interface StockBasics {
  baseUnitOf: Map<string, StoredUnit>;
  bySku: Map<string, { id: string; name: string; baseUnit: StoredUnit }>;
  nameOf: Map<string, string>;
}

async function loadStockBasics(conn: Conn): Promise<StockBasics> {
  const rows = await conn
    .select({ id: products.id, name: products.nameAr, baseUnit: products.baseUnit, sku: products.foodicsItemSku })
    .from(products).where(eq(products.isStockItem, true));
  return {
    baseUnitOf: new Map(rows.map((p) => [p.id, p.baseUnit])),
    bySku: new Map(rows.flatMap((p) => (p.sku ? [[p.sku, { id: p.id, name: p.name, baseUnit: p.baseUnit }] as const] : []))),
    nameOf: new Map(rows.map((p) => [p.id, p.name])),
  };
}

/** معدَّلُ كلفة كلّ صنف حتى يوم: آخرُ فاتورةٍ معروفة، وإلّا كلفةُ الكتالوج. */
export async function loadRates(asOf: string, baseUnitOf: ReadonlyMap<string, StoredUnit>, conn: Conn = db): Promise<Map<string, number>> {
  const [invoice, catalog] = await Promise.all([latestInvoiceUnitCosts(asOf, conn), catalogCosts(baseUnitOf, conn)]);
  const out = new Map<string, number>();
  for (const [id, rate] of catalog) if (rate !== null && rate > 0) out.set(id, rate);
  for (const [id, rate] of invoice) out.set(id, rate);
  return out;
}

/**
 * سعرُ كلّ صنفٍ عند آخر الشهر (واليومَ للجاري) — به يُقوَّم مخزونُ آخره **ومخزونُ أوّل الذي يليه**.
 *
 * كان الطرفان بسعر الشهر نفسِه، فالجردُ الواحد يُقوَّم بسعرين في شهرين: ديكافُ جرد ٣ أكتوبر ٣٨٥ في آخر
 * سبتمبر و٧١٢ في أوّل أكتوبر — تكلفةٌ لم يدفعها أحد (٢٢ ديسمبر ٢٠٢٦).
 */
function closingRates(month: string, today: string, baseUnitOf: ReadonlyMap<string, StoredUnit>, conn: Conn): Promise<Map<string, number>> {
  const end = monthEndDay(month);
  return loadRates(end < today ? end : today, baseUnitOf, conn);
}

interface DayCost {
  minor: number; staffMinor: number; returnedMinor: number; unpricedMilli: number;
  /** ما صُرف من كلّ صنفٍ يومَها — `null` وصفتان بوحدتين لا تتحوّلان. لدفتر الصنف (`shelf.ts`). */
  used: Map<string, number | null>;
}

function dailyTheoretical(
  lines: readonly SoldLineInput[],
  versions: Map<string, RecipeVersionInput[]>,
  rates: ReadonlyMap<string, number>,
  baseUnitOf: ReadonlyMap<string, StoredUnit>,
): Map<string, DayCost> {
  const byDay = new Map<string, SoldLineInput[]>();
  for (const line of lines) {
    const list = byDay.get(line.businessDate);
    if (list) list.push(line); else byDay.set(line.businessDate, [line]);
  }
  const out = new Map<string, DayCost>();
  for (const [day, dayLines] of byDay) {
    const used = computeConsumption(dayLines, versions);
    const acc: DayCost = { minor: 0, staffMinor: 0, returnedMinor: 0, unpricedMilli: 0, used: new Map() };
    for (const ing of used.byIngredient.values()) {
      acc.used.set(ing.productId, ing.unitConflict !== null ? null : ing.canonicalMilli);
      const base = baseUnitOf.get(ing.productId);
      const rate = rates.get(ing.productId) ?? null;
      if (!base || ing.unitConflict !== null) continue;
      const cost = varianceCostMinor(ing.canonicalMilli, rate, base);
      if (cost === null) { acc.unpricedMilli += ing.canonicalMilli; continue; }
      acc.minor += cost;
      acc.staffMinor += varianceCostMinor(ing.fromComplimentaryMilli, rate, base) ?? 0;
      acc.returnedMinor += varianceCostMinor(ing.fromReturnedWasteMilli, rate, base) ?? 0;
    }
    out.set(day, acc);
  }
  return out;
}

function sumDays<T>(map: ReadonlyMap<string, T>, from: string, to: string, pick: (v: T) => number): number {
  let total = 0;
  for (const [day, v] of map) if (day >= from && day <= to) total += pick(v);
  return total;
}

/* ─────────────────────────── تكلفةُ المبيعات بالجرد ─────────────────────────── */

export interface StockCogsDetail extends StockCogs {
  /** الأصنافُ التي كوّنت فرقَ المخزون — للنقر. وأساسُ كلّ طرفٍ غائبٌ في لقطةٍ أقدم (كانا عدّاً). */
  items: {
    productId: string; name: string; openingMinor: number; closingMinor: number;
    openingBasis?: ShelfBasis; closingBasis?: ShelfBasis; openingCountDay?: string | null; closingCountDay?: string | null;
  }[];
  purchasesMonthMinor: number;
}

/** ما يحتاجه دفترُ كلّ صنف في النافذة: عدّاتُه ومشترياتُه وصرفُه وهدرُه يوماً بيوم. */
async function loadShelves(
  window: StockWindow, basics: StockBasics, theoretical: ReadonlyMap<string, DayCost>, conn: Conn,
): Promise<Map<string, ShelfHistory>> {
  const from = addDays(window.openingCountDay!, -SHELF_REACH_DAYS);
  const to = window.closingCountDay!;
  const [counts, bought, waste, earlier] = await Promise.all([
    loadCountHistory(from, to, basics.bySku, conn),
    loadPurchaseLines(from, to, conn),
    conn.execute<{ product_id: string; day: string; milli: string; unit: StoredUnit }>(sql`
      select product_id, occurred_on::text as day, quantity_milli::text as milli, unit::text as unit
        from waste_records where voided_at is null and occurred_on >= ${from} and occurred_on <= ${to}
    `),
    /* عُرف الصنفُ قبل المدّة؟ شراءً أو عدّاً — وبلا أثرٍ قبلها فبدايتُه صفرٌ بدليل */
    conn.execute<{ id: string }>(sql`
      select p.id from products p where p.is_stock_item and (
        exists (select 1 from inventory_count_lines l join inventory_counts c on c.id = l.count_id
                 where l.product_id = p.id and c.status = 'FINALISED' and l.actual_milli is not null and c.period_end < ${from})
        or exists (select 1 from foodics_stock_count_items i join foodics_stock_counts c on c.id = i.count_id
                    where i.sku = p.foodics_item_sku and c.stock_day < ${from})
        or exists (select 1 from supplier_products s join invoice_lines l on l.supplier_product_id = s.id join invoices i on i.id = l.invoice_id
                    where s.product_id = p.id and coalesce(i.received_on, to_char(i.invoice_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD')) < ${from})
      )
    `),
  ]);
  const seen = new Set(earlier.rows.map((r) => r.id));
  /* الحركةُ بيومها لكلّ صنف: شراءٌ داخل، وصرفٌ وهدرٌ خارجان */
  const moves = new DayMoves();
  const purchaseDays = new Map<string, Set<string>>();
  const byDay = new Map<string, typeof bought.inPeriod>();
  for (const line of bought.inPeriod) {
    const list = byDay.get(line.invoiceDate);
    if (list) list.push(line); else byDay.set(line.invoiceDate, [line]);
    if (line.productId) purchaseDays.set(line.productId, (purchaseDays.get(line.productId) ?? new Set()).add(line.invoiceDate));
  }
  for (const [day, lines] of byDay) {
    const sum = summarisePurchases(lines, (id) => basics.baseUnitOf.get(id) ?? null);
    for (const [id, p] of sum.byProduct) moves.add(id, day, p.canonicalMilli);
    for (const g of sum.gaps) if (g.productId) moves.add(g.productId, day, null);
  }
  for (const [day, cost] of theoretical) for (const [id, milli] of cost.used) moves.add(id, day, milli === null ? null : -milli);
  for (const w of waste.rows) moves.add(w.product_id, w.day, -toCanonical(Number(w.milli), w.unit));

  return new Map([...basics.baseUnitOf.keys()].map((id): [string, ShelfHistory] => [id, {
    counts: counts.byProduct.get(id) ?? [],
    seenBefore: seen.has(id),
    firstPurchase: [...(purchaseDays.get(id) ?? [])].sort()[0] ?? null,
    purchaseDays: [...(purchaseDays.get(id) ?? [])],
    netMove: (a, b) => moves.net(id, a, b),
  }]));
}

/** بمَ يُقوَّم طرفٌ من طرفَي الشهر: المعدودُ بسعره، وما صُرف بين يوم العدّ وحدّ الشهر بالسعر نفسِه. */
interface Pricing { rates: ReadonlyMap<string, number>; theoretical: ReadonlyMap<string, DayCost> }

/** طرفٌ لم يُعدّ في يومه: من عدٍّ قبله، أو ممّا وصل ولم يُعدّ بعد. */
const isEstimate = (x: StockCogsDetail["items"][number]) => [x.openingBasis, x.closingBasis].some((b) => b === "ROLLED" || b === "ARRIVED" || b === "UNCOUNTED");

async function stockCogs(
  month: string, asOf: string, window: StockWindow, basics: StockBasics, opened: Pricing, closed: Pricing,
  purchases: readonly PurchaseDay[], conn: Conn,
): Promise<{ cogs: StockCogsDetail | null; missing: string | null }> {
  if (!window.openingCountDay) return { cogs: null, missing: "لا جرد قريب من أول الشهر" };
  /* `asOf` آخرُ الشهر لما انتهى، واليومُ للجاري — وآخرُ عدٍّ فيه يُمدّ إليه بما اشتُري وما صُرف */
  const running = asOf < monthEndDay(month);
  if (!window.closingCountDay) return { cogs: null, missing: running ? "لا جرد حديث في هذا الشهر" : "لا جرد قريب من آخر الشهر" };
  const { openingCountDay, closingCountDay } = window;
  const shelves = await loadShelves(window, basics, closed.theoretical, conn);
  const items: StockCogsDetail["items"] = [];
  /* مخزونُ أوّل الشهر لو قُوّم بسعر آخره — به يُعرف كم من التكلفة تغيّرُ سعرٍ لا صرف */
  let openingAtCloseMinor = 0;
  const suspectItems: string[] = [];
  for (const [productId, base] of basics.baseUnitOf) {
    const history = shelves.get(productId);
    if (!history) continue;
    const valueAt = (p: Pricing) => (milli: number) => varianceCostMinor(milli, p.rates.get(productId) ?? null, base);
    const [openedValue, closedValue] = [valueAt(opened), valueAt(closed)];
    const name = basics.nameOf.get(productId) ?? productId;
    const [opening, closing] = shelfPair(openingCountDay, closingCountDay, history, openedValue, closedValue);
    /* عدٌّ لا يُصدَّق وقع في هذه النافذة: يُستعاض عنه بدفتر الصنف ويُسمّى ليُصحَّح */
    if ([opening, closing].some((s) => s?.distrusted && s.distrusted.day >= openingCountDay)) suspectItems.push(name);
    if (!opening || !closing) continue;
    const openingMinor = openedValue(opening.milli);
    const closingMinor = closedValue(closing.milli);
    const atClose = closedValue(opening.milli);
    if (openingMinor === null || closingMinor === null || atClose === null) continue;
    /* لم يكن هنا في الطرفين — لا فرقَ له ولا سطر */
    if (opening.basis === "NOT_YET" && closing.basis === "NOT_YET") continue;
    openingAtCloseMinor += atClose;
    items.push({
      productId, name, openingMinor, closingMinor,
      openingBasis: opening.basis, closingBasis: closing.basis, openingCountDay: opening.countDay, closingCountDay: closing.countDay,
    });
  }
  if (items.length === 0) return { cogs: null, missing: "لا صنف مجرود في أول الشهر وآخره وله تكلفة معروفة" };

  const openingValueMinor = items.reduce((s, x) => s + x.openingMinor, 0);
  const closingValueMinor = items.reduce((s, x) => s + x.closingMinor, 0);
  const P = (from: string, to: string) => (from > to ? 0 : purchases.filter((p) => p.day >= from && p.day <= to).reduce((s, p) => s + p.netMinor, 0));
  const B = (p: Pricing, from: string, to: string) => (from > to ? 0 : sumDays(p.theoretical, from, to, (v) => v.minor));
  /* مخزونُ طرف التقويم = المعدود ± ما اشتُري وما صُرف نظريّاً في الأيّام بينهما */
  const rollTo = (boundary: string, countDay: string, value: number, p: Pricing) =>
    countDay <= boundary
      ? value + P(addDays(countDay, 1), boundary) - B(p, addDays(countDay, 1), boundary)
      : value - P(addDays(boundary, 1), countDay) + B(p, addDays(boundary, 1), countDay);

  const monthStart = `${month}-01`;
  const monthEnd = asOf;
  const eve = addDays(monthStart, -1);
  const purchasesMonthMinor = P(monthStart, monthEnd);
  const openedMinor = rollTo(eve, openingCountDay, openingValueMinor, opened);
  const minor = purchasesMonthMinor + openedMinor - rollTo(monthEnd, closingCountDay, closingValueMinor, closed);
  return {
    cogs: {
      minor,
      openingDay: window.openingCountDay, closingDay: window.closingCountDay,
      adjustedDays: Math.abs(daysBetween(eve, window.openingCountDay)) + Math.abs(daysBetween(monthEnd, window.closingCountDay)),
      countedItems: items.filter((x) => !isEstimate(x)).length,
      estimatedItems: items.filter(isEstimate).length,
      arrivedMinor: items.reduce((s, x) => s + (x.closingBasis === "ARRIVED" ? x.closingMinor : 0) - (x.openingBasis === "ARRIVED" ? x.openingMinor : 0), 0),
      openingValueMinor, closingValueMinor, suspectItems,
      repricedMinor: openedMinor - rollTo(eve, openingCountDay, openingAtCloseMinor, closed),
      items: items.sort((a, b) => Math.abs(b.openingMinor - b.closingMinor) - Math.abs(a.openingMinor - a.closingMinor)),
      purchasesMonthMinor,
    },
    missing: null,
  };
}

/* ─────────────────────────── المصروفات وإقراراتُ المالك ─────────────────────────── */

export interface Declaration {
  id: string;
  kind: "SPREAD" | "OFF_BOOK" | "NONE" | "MEMO";
  category: TxCategory;
  label: string;
  amountMinor: number;
  fromMonth: string;
  toMonth: string;
  /** توزيعٌ بالأيّام (116) — `null` بالأشهر. */
  fromDay: string | null;
  toDay: string | null;
  bankTransactionId: string | null;
  note: string | null;
  createdAt: Date;
}

export async function loadDeclarations(conn: Conn = db): Promise<Declaration[]> {
  const rows = await conn.select().from(financeDeclarations).where(isNull(financeDeclarations.voidedAt));
  return rows.flatMap((r) => (isTxCategory(r.category) ? [{
    id: r.id, kind: r.kind, category: r.category, label: r.label, amountMinor: r.amountMinor,
    fromMonth: r.fromMonth, toMonth: r.toMonth, fromDay: r.fromDay, toDay: r.toDay, bankTransactionId: r.bankTransactionId, note: r.note, createdAt: r.createdAt,
  }] : []));
}

export interface ExpenseRowView extends OpexRow {
  id: string;
  occurredOn: string | null;
  bankTransactionId: string | null;
  declarationId: string | null;
  /** الفاتورةُ التي جاء بها (مصروفُ تشغيلٍ بفاتورة) — غائبٌ في لقطةٍ أقدم. */
  invoiceId?: string;
}

/** «منظف زجاج، موب شعر، نابكن و٥ أصناف أخرى» — لا قائمةٌ من عشرين اسماً في سطر. */
function shortNames(what: string): string {
  const names = what.split("، ");
  return names.length <= 3 ? names.join("، ") : `${names.slice(0, 3).join("، ")} و${countNoun(names.length - 3, PRODUCT)} غيرها`;
}

interface KindShareRow { id: string; invoiceId: string; number: string; supplier: string; kind: string; what: string | null; day: string; netMinor: number; note: boolean }

/**
 * ما ليس بضاعةً من فواتير شهر وإشعاراتِها الدائنة: فاتورةٌ حُكم عليها كاملةً، أو أصنافٌ منها حُكم عليها
 * (`supplier_products.purchase_kind`) بنصيبها. وما نقص من المشتريات هنا هو ما زاد فيه، هللةً بهللة.
 */
async function loadKindShares(month: string, conn: Conn): Promise<KindShareRow[]> {
  const wholeKind = sql`(case when i.is_fixed_asset then 'ASSET' else i.operating_kind end)`;
  const bills = sql`invoices i join suppliers su on su.id = i.supplier_id`;
  const notes = sql`${CREDIT_NOTE_FROM} join suppliers su on su.id = i.supplier_id`;
  const billRow = (kind: SQL, what: SQL, net: SQL) => sql`i.id, i.id as invoice_id, i.invoice_number as number, su.name_ar as supplier, ${kind} as kind, ${what} as what, ${INVOICE_DAY} as day, ${net}::bigint::text as net, false as note`;
  const noteRow = (kind: SQL, what: SQL, net: SQL) => sql`p.id || ':' || i.id as id, i.id as invoice_id, i.invoice_number as number, su.name_ar as supplier, ${kind} as kind, ${what} as what, ${CREDIT_NOTE_DAY} as day, ${net}::bigint::text as net, true as note`;
  const rows = await conn.execute<{ id: string; invoice_id: string; number: string; supplier: string; kind: string; what: string | null; day: string; net: string; note: boolean }>(sql`
    select ${billRow(wholeKind, sql`null::text`, INVOICE_NET)} from ${bills}
     where not ${IS_GOODS} and left(${INVOICE_DAY}, 7) = ${month}
    union all
    select ${billRow(sql`k.kind`, sql`k.what`, kindShareOf(INVOICE_NET))} from ${bills} cross join ${OTHER_KINDS}
     where ${IS_GOODS} and left(${INVOICE_DAY}, 7) = ${month}
    union all
    select ${noteRow(wholeKind, sql`null::text`, CREDIT_NOTE_NET)} from ${notes}
     where not ${IS_GOODS} and left(${CREDIT_NOTE_DAY}, 7) = ${month}
    union all
    select ${noteRow(sql`k.kind`, sql`k.what`, kindShareOf(CREDIT_NOTE_NET))} from ${notes} cross join ${OTHER_KINDS}
     where ${IS_GOODS} and left(${CREDIT_NOTE_DAY}, 7) = ${month}
  `);
  return rows.rows
    .map((r) => ({ id: r.what === null ? r.id : `${r.id}-${r.kind}`, invoiceId: r.invoice_id, number: r.number, supplier: r.supplier, kind: r.kind, what: r.what, day: r.day, netMinor: r.note ? -Number(r.net) : Number(r.net), note: r.note }))
    .filter((r) => r.netMinor !== 0)
    .sort((a, b) => b.netMinor - a.netMinor);
}

const kindShareLabel = (r: KindShareRow) => (r.note ? `${r.supplier} — إشعار دائن على فاتورة ${r.number}`
  : r.what === null ? `${r.supplier} — فاتورة ${r.number}` : `${r.supplier} — ${shortNames(r.what)} (فاتورة ${r.number})`);

/**
 * فواتيرُ مصروف التشغيل في شهر — بصافيها ويوم وصولها، وإشعاراتُها الدائنة بسالبها.
 *
 * الشهرُ شهرُ الفاتورة لا شهرُ سدادها، كالمشتريات تماماً: ضريبتُها في الإقرار، وسدادُها حركةُ مورّدٍ
 * لا تُعدّ مصروفاً ثانية.
 */
export async function loadOperatingInvoices(month: string, conn: Conn = db): Promise<ExpenseRowView[]> {
  return operatingRows(await loadKindShares(month, conn));
}

function operatingRows(shares: readonly KindShareRow[]): ExpenseRowView[] {
  return shares.flatMap((r): ExpenseRowView[] => (isOperatingKind(r.kind)
    ? [{ id: `invoice-${r.id}`, category: r.kind, label: kindShareLabel(r), amountMinor: r.netMinor, source: "INVOICE", occurredOn: r.day, bankTransactionId: null, declarationId: null, invoiceId: r.invoiceId }]
    : []));
}

/** التجهيزاتُ خارج الربح — تُقال بمبلغها وسببها، فلا يُسأل أين ذهب ثمنُ الثلاجة. */
function assetRows(shares: readonly KindShareRow[]): (ExcludedRow & { id: string })[] {
  return shares.filter((r) => r.kind === "ASSET").map((r) => ({
    id: `asset-${r.id}`, label: kindShareLabel(r), amountMinor: r.netMinor, reason: "تجهيز يبقى سنوات أو من رأس مال الافتتاح، فلا يُطرح من ربح شهره", kind: "ASSETS",
  }));
}

/**
 * تفصيلُ المصروفات كما يراه هذا الدور: الرواتبُ سطراً واحداً بمجموعها لمن لا يملك
 * `payroll:view` (`lib/payroll/visibility.ts`) — ولا يتغيّر المجموع.
 */
export function visibleOpexRows(rows: readonly ExpenseRowView[], role: Role | null | undefined): ExpenseRowView[] {
  return collapseSalaryRows(rows, role, (totalMinor, count) => ({
    id: "salary-hidden", category: "SALARY", label: `${HIDDEN_SALARY_LABEL} — ${countNoun(count, ITEM)}`,
    amountMinor: totalMinor, source: "BANK", occurredOn: null, bankTransactionId: null, declarationId: null,
  }));
}

async function loadOpex(month: string, declarations: readonly Declaration[], conn: Conn): Promise<{ opex: ExpenseRowView[]; excluded: (ExcludedRow & { id: string })[]; declaredNone: TxCategory[]; memos: PnlMemo[] }> {
  const [rows, draws, ownerPaid, toPayroll, shares, dividends] = await Promise.all([
    conn.execute<{ id: string; category: string; label: string; amount_minor: number; source: string; occurred_on: string; bank_transaction_id: string | null; description: string | null; beneficiary: string | null; transaction_type: string | null }>(sql`
      select e.id, e.category::text as category, e.label, e.amount_minor, e.source::text as source, e.occurred_on,
             e.bank_transaction_id, bt.description, bt.beneficiary_raw as beneficiary, bt.transaction_type
        from expenses e left join bank_transactions bt on bt.id = e.bank_transaction_id
       where e.period_month = ${month}
       order by e.amount_minor desc
    `),
    /*
      تحويلاتُ حساب المالك **مصروف** (أحمد، ١٢ أكتوبر ٢٠٢٦: «التحويلات لحساب المالك مصروف»).
      ليست في جدول `expenses` — تصنيفُها هناك «ليس مصروفاً» — فتُقرأ من الكشف صفّاً صفّاً
      وتدخل قائمةَ الدخل باسمها. اختيارُ صاحب المقهى يغلب التصنيف.
    */
    conn.execute<{ id: string; day: string; amount_minor: number; label: string | null }>(sql`
      select id, to_char(value_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD') as day, amount_minor,
             coalesce(nullif(beneficiary_raw, ''), left(description, 60)) as label
        from bank_transactions
       where direction = 'DEBIT' and category = 'PERSONAL'
         and to_char(value_date at time zone 'Asia/Riyadh', 'YYYY-MM') = ${month}
       order by amount_minor desc
    `),
    /*
      فواتيرُ مورّدين سدّدها المالكُ نقداً **من تحويلات المقهى إليه** — يعلّمها بعينها (083).
      وما سدّده من ماله الخاصّ لا يُعلَّم ولا يُخصم: لم يُحسب مصروفاً أصلاً.
    */
    conn.execute<{ n: number; total: string | null }>(sql`
      select count(*)::int as n, sum(amount_minor)::bigint as total
        from payments
       where method = 'OWNER_ACCOUNT' and from_owner_transfers
         and status not in ('REVERSED', 'VOID')
         and to_char(paid_at at time zone 'Asia/Riyadh', 'YYYY-MM') = ${month}
    `),
    /* ما وُزّع من حوالات الرواتب وتحويلات المالك على موظّفين بغرضه — «الموظفون» (084) */
    payrollReclass(month, conn),
    loadKindShares(month, conn),
    /* توزيعُ الأرباح يخرج من البنك بعد الربح لا قبله (132) — يُسمّى ولا يُطرح */
    conn.execute<{ id: string; amount_minor: number }>(sql`
      select id, amount_minor from bank_transactions
       where direction = 'DEBIT' and category::text = 'DIVIDEND'
         and to_char(value_date at time zone 'Asia/Riyadh', 'YYYY-MM') = ${month}
    `),
  ]);
  const spreadTx = new Map(declarations.filter((d) => d.kind === "SPREAD" && d.bankTransactionId).map((d) => [d.bankTransactionId, d]));
  const opex: ExpenseRowView[] = operatingRows(shares);
  const excluded: (ExcludedRow & { id: string })[] = assetRows(shares);
  for (const d of dividends.rows) {
    excluded.push({ id: `dividend-${d.id}`, label: "توزيع أرباح لحسابك", amountMinor: Number(d.amount_minor), reason: "أرباح وُزّعت عليك: تخرج من البنك بعد الربح، فلا تُطرح منه", kind: "DIVIDEND" });
  }
  for (const r of rows.rows) {
    if (!isTxCategory(r.category)) continue;
    const source = r.source === "INVOICE" ? "INVOICE" as const : r.source === "MANUAL" ? "MANUAL" as const : "BANK" as const;
    if (isRecoverableVat(r.category, r.description, r.transaction_type)) {
      excluded.push({ id: r.id, label: r.label, amountMinor: r.amount_minor, reason: "ضريبة رسوم تُخصم في الإقرار الضريبي" });
    } else if (r.category === "GOVERNMENT" && isTaxSettlement(r.description, r.beneficiary, r.label)) {
      excluded.push({ id: r.id, label: r.label, amountMinor: r.amount_minor, reason: "سداد لهيئة الزكاة والضريبة والجمارك (تسوية ضريبية، لا مصروف)" });
    } else if (r.bank_transaction_id && spreadTx.has(r.bank_transaction_id)) {
      /* دفعةٌ وُزّعت على أشهر: تخرج من شهر دفعها وتدخل حصصاً أدناه */
    } else {
      opex.push({ id: r.id, category: r.category, label: r.label, amountMinor: r.amount_minor, source, occurredOn: r.occurred_on, bankTransactionId: r.bank_transaction_id, declarationId: null });
    }
  }
  const declaredNone: TxCategory[] = [];
  const memos: PnlMemo[] = [];
  for (const d of declarations) {
    if (month < d.fromMonth || month > d.toMonth) continue;
    if (d.kind === "NONE") declaredNone.push(d.category);
    /* «للعلم»: رقمٌ محاسبيّ يُعرض تحت الربح ولا يُطرح منه (الإهلاك — أحمد، ٢٤ نوفمبر ٢٠٢٦) */
    else if (d.kind === "MEMO") { if (d.amountMinor > 0) memos.push({ id: `decl-${d.id}`, label: d.label, amountMinor: d.amountMinor }); }
    else {
      const amountMinor = d.kind === "SPREAD"
        ? spreadShare(d.amountMinor, d.fromMonth, d.toMonth, month, d.fromDay && d.toDay ? { fromDay: d.fromDay, toDay: d.toDay } : null)
        : d.amountMinor;
      if (amountMinor > 0) opex.push({ id: `decl-${d.id}`, category: d.category, label: d.label, amountMinor, source: d.kind, occurredOn: null, bankTransactionId: d.bankTransactionId, declarationId: d.id });
    }
  }
  for (const d of draws.rows) {
    /* تحويلٌ للمالك وُزّع على أشهر تدخله حصصُه أعلاه — لا يُعدّ كاملاً أيضاً */
    if (spreadTx.has(d.id)) continue;
    opex.push({ id: `owner-${d.id}`, category: "PERSONAL", label: d.label ?? "تحويل لحساب المالك", amountMinor: d.amount_minor, source: "BANK", occurredOn: d.day, bankTransactionId: d.id, declarationId: null });
  }
  /*
    الحوالةُ لموظّفٍ بغرضها (084): ليس كلُّ ما حوّله المالكُ لنفسه شخصيّاً (منه رواتبُ دفعها)،
    وليس كلُّ ما حُوِّل للوليد راتباً (منه ما سدّد به فاتورة). فيُنقل الجزءُ من فئة الحوالة إلى فئة
    غرضه — المجموعُ لا يتغيّر — وسدادُ الفاتورة يخرج: محسوبٌ في المشتريات.
  */
  const RECLASS_LABEL: Record<string, string> = {
    SALARY: "رواتب ودفعات للموظفين من هذه الحوالات",
    OTHER: "مصروفات دفعها موظفون من حوالاتهم",
    PERSONAL: "مال شخصي حوّلته لموظفين",
  };
  let movedFromPersonal = 0;
  for (const r of toPayroll) {
    const from = r.from === "PERSONAL" ? "تحويلاتك لحسابك" : "حوالات الرواتب";
    opex.push({ id: `payroll-out-${r.from}-${r.purpose}-${month}`, category: r.from, label: `منها ${countNoun(r.transfers, TRANSACTION)} وُزّعت على موظفين بغرض آخر، فنُقلت إلى بابها`, amountMinor: -r.amountMinor, source: "BANK", occurredOn: null, bankTransactionId: null, declarationId: null });
    if (r.from === "PERSONAL") movedFromPersonal += r.amountMinor;
    if (r.to === "EXCLUDED") {
      excluded.push({ id: `payroll-invoice-${r.from}-${month}`, label: `من ${from}: مبالغ أعطيتها موظفين ليسددوا فواتير مورّدين`, amountMinor: r.amountMinor, reason: "محسوبة في المشتريات حين قُيّدت الفاتورة، فلا تُحسب مصروفاً مرة ثانية", kind: "PURCHASES" });
    } else {
      opex.push({ id: `payroll-in-${r.from}-${r.purpose}-${month}`, category: r.to, label: `${RECLASS_LABEL[r.to]} (من ${from})`, amountMinor: r.amountMinor, source: "BANK", occurredOn: null, bankTransactionId: null, declarationId: null });
    }
  }
  const paid = ownerPaid.rows[0];
  const { deductMinor, beyondMinor } = ownerPaidDeduction(
    draws.rows.reduce((sum, d) => sum + d.amount_minor, 0) - movedFromPersonal,
    Number(paid?.total ?? 0),
  );
  if (deductMinor > 0) {
    opex.push({
      id: `owner-paid-${month}`, category: "PERSONAL",
      label: `سدّدتَ منها نقداً لمورّدين (${countNoun(paid.n, INVOICE)})، محسوبة بفواتيرها`
        + (beyondMinor > 0 ? ` (وزاد ${formatRiyalsDisplay(beyondMinor)} على تحويلات الشهر فلم يُخصم)` : ""),
      amountMinor: -deductMinor, source: "OWNER_PAID", occurredOn: null, bankTransactionId: null, declarationId: null,
    });
  }
  return { opex, excluded, declaredNone, memos };
}

/* ─────────────────────────── قائمةُ الشهر ─────────────────────────── */

export interface PnlView {
  month: string;
  pnl: Pnl;
  input: PnlInput;
  revenue: MonthRevenue | null;
  window: StockWindow;
  stock: StockCogsDetail | null;
  opexRows: ExpenseRowView[];
  excludedRows: (ExcludedRow & { id: string })[];
  closed: boolean;
  /** مجمَّدٌ؟ ومتى — و`stale` إن خالف الحيُّ المجمَّدَ في الربح أو الإيراد. */
  frozenAt: Date | null;
  stale: boolean;
  /** حسابُ اليوم حين يخالف المجمَّد — يُقال الفرقُ قبل أن يُعاد التجميد. `null` لم يختلف أو لم يُقارَن. */
  live?: { profitMinor: number | null; revenueMinor: number | null; /** جُمّد قبل أن يُقوَّم أوّلُ الشهر بآخر السابق (وقبله دفترُ الصنف، `shelf.ts`) */ olderMethod: boolean } | null;
}

interface Shared {
  revenue: Map<string, MonthRevenue>;
  basics: StockBasics;
  versions: Map<string, RecipeVersionInput[]>;
  rawVersions: RecipeVersionInput[];
  /** أيّامٌ قُرئت من فودكس ولو بلا طلب — يومٌ مغلقٌ ليس يوماً غائباً. */
  readDays: (from: string, to: string) => number;
  countDays: string[];
  lastSaleDay: string | null;
  declarations: Declaration[];
  closed: Set<string>;
  /** فواتيرُ المرافق المنسوبةُ إلى أشهرها — لما ينقص شهراً منها. */
  utilityCovered: CoveredBill[];
}

async function loadShared(conn: Conn): Promise<Shared> {
  const [revenue, basics, versions, days, last, declarations, closes, utilityCovered] = await Promise.all([
    loadRevenue(conn), loadStockBasics(conn), loadRecipeVersions(conn), loadCountDays(conn),
    conn.execute<{ day: string | null }>(sql`select max(business_date)::text as day from sales`),
    loadDeclarations(conn),
    conn.select({ month: monthCloses.month }).from(monthCloses).where(eq(monthCloses.status, "CLOSED")),
    loadCoveredUtilityBills(conn),
  ]);
  return {
    revenue, basics, versions: indexRecipeVersions(versions), rawVersions: versions,
    readDays: await loadReadDays(conn),
    countDays: [...new Set([...days.ours, ...days.foodics])],
    lastSaleDay: last.rows[0]?.day ?? null, declarations,
    closed: new Set(closes.map((c) => c.month)),
    utilityCovered,
  };
}

async function computePnl(month: string, shared: Shared, conn: Conn): Promise<Frozen> {
  const today = todayInRiyadh();
  const monthStart = `${month}-01`;
  const monthEnd = monthEndDay(month);
  const open = today <= monthEnd;
  const window = open ? runningWindow(month, shared.countDays, today) : stockWindow(month, shared.countDays, shared.lastSaleDay);
  /* المدى الأوسع بين التقويم ونافذة العدّ — منه تُسدّ أيّامُ الفرق */
  const from = window.from < monthStart ? window.from : monthStart;
  const to = window.to > monthEnd ? window.to : monthEnd;
  /* دفترُ الصنف الذي فاته عدُّ أوّل الشهر يُبنى على عدٍّ أسبقَ منه — فتُقرأ مبيعاتُ ما بينهما */
  const soldFrom = window.openingCountDay && window.closingCountDay ? addDays(window.openingCountDay, -SHELF_REACH_DAYS) : from;

  const [rates, previousRates] = await Promise.all([month, previousMonth(month)].map((m) => closingRates(m, today, shared.basics.baseUnitOf, conn)));
  /* صنفٌ لا سعرَ له قبل هذا الشهر: لم يُقوَّم في آخر السابق أصلاً، فأوّلُ سعرٍ عُرف له للطرفين — لا سعرَ يُخترَع */
  const openingRates = new Map([...rates, ...previousRates]);
  const [soldLines, purchases, waste, coverage, opexData, foodics, otherSales, nonStockMinor, salaryAccrual] = await Promise.all([
    loadSoldForReport(soldFrom < from ? soldFrom : from, to, shared.rawVersions, conn),
    loadPurchaseDays(from, to, conn),
    loadWaste(monthStart, monthEnd, null, conn),
    coverageOf([month], conn),
    loadOpex(month, shared.declarations, conn),
    conn.execute<{ cost: string | null; days: number }>(sql`
      select (select sum(case when kind = 9 then -cost_micro when kind = 8 then cost_micro else 0 end)
                from foodics_item_moves where business_date >= ${monthStart} and business_date <= ${monthEnd})::text as cost,
             (select count(*) from foodics_move_days where business_date >= ${monthStart} and business_date <= ${monthEnd})::int as days
    `),
    /* مبيعاتٌ خارج فودكس: حوالاتٌ واردة صُنّفت بيعاً، بشهرها بتوقيت الرياض */
    conn.execute<{ gross: string | null; n: number }>(sql`
      select coalesce(sum(amount_minor), 0)::bigint::text as gross, count(*)::int as n
        from bank_transactions
       where category = 'OTHER_SALES' and direction = 'CREDIT'
         and to_char(value_date at time zone 'Asia/Riyadh', 'YYYY-MM') = ${month}
    `),
    loadNonStockMinor(monthStart, open ? today : monthEnd, conn),
    salariesSoFar(month, today, shared.closed.has(month), conn),
  ]);
  /* إيجارُ الشهر الجاري واشتراكاتُه بأيّامه كرواتبه — وباقيها يُقال في «بعد كل ما عليك» */
  const spans = new Map(shared.declarations.flatMap((d) => (d.fromDay && d.toDay ? [[d.id, { fromDay: d.fromDay, toDay: d.toDay }] as const] : [])));
  const fixed = shared.closed.has(month) ? null : accrueFixed(opexData.opex, month, today,
    (r) => (r.declarationId ? spans.get(r.declarationId) ?? null : null),
    (r, days, monthDays) => ({ ...r, label: `${r.label} — نصيب ${countNoun(days, DAY)} من ${monthDays}` }));
  const recorded = fixed ? fixed.rows.filter((r) => r.amountMinor !== 0) : opexData.opex;
  const opex: ExpenseRowView[] = salaryAccrual && salaryAccrual.accruedMinor > 0
    ? [...recorded, {
      id: `payroll-accrued-${month}`, category: "SALARY", source: "PAYROLL", amountMinor: salaryAccrual.accruedMinor,
      label: salaryAccrual.days < salaryAccrual.monthDays ? `رواتب ما مضى من الشهر (${countNoun(salaryAccrual.days, DAY)} من ${salaryAccrual.monthDays})` : "رواتب الشهر التي لم تُدفع بعد",
      occurredOn: null, bankTransactionId: null, declarationId: null,
    }]
    : recorded;
  const pricedAt = (r: ReadonlyMap<string, number>): Pricing => ({ rates: r, theoretical: dailyTheoretical(soldLines, shared.versions, r, shared.basics.baseUnitOf) });
  const closed = pricedAt(rates);
  const { theoretical } = closed;
  const inMonth = purchases.filter((p) => p.day >= monthStart && p.day <= monthEnd);
  const stock = await stockCogs(month, open ? today : monthEnd, window, shared.basics, pricedAt(openingRates), closed, purchases, conn);

  const revenue = shared.revenue.get(month) ?? null;
  const hasSales = soldLines.some((l) => l.businessDate >= monthStart && l.businessDate <= monthEnd);
  let wasteMinor = 0;
  for (const [productId, milli] of waste) {
    const base = shared.basics.baseUnitOf.get(productId);
    if (base) wasteMinor += varianceCostMinor(milli, rates.get(productId) ?? null, base) ?? 0;
  }
  const expected = revenue?.expectedDays ?? daysInMonth(month);
  /* يومٌ قرأته المزامنةُ ولم تجد فيه طلباً يومٌ مغلق — لا يُعدّ ناقصاً */
  const covered = revenue ? Math.min(expected, Math.max(revenue.coveredDays, shared.readDays(monthStart, monthEnd))) : 0;
  const input: PnlInput = {
    month, open,
    revenue: revenue ? { paidMinor: revenue.paidMinor, vatMinor: revenue.vatMinor, coveredDays: covered, expectedDays: expected } : null,
    otherSales: { grossMinor: Number(otherSales.rows[0]?.gross ?? 0), count: Number(otherSales.rows[0]?.n ?? 0) },
    cogs: {
      purchasesMinor: inMonth.reduce((s, p) => s + p.netMinor, 0),
      purchasesInvoices: inMonth.reduce((s, p) => s + p.invoices, 0),
      purchasesGrossOnly: inMonth.reduce((s, p) => s + p.grossOnly, 0),
      theoreticalMinor: hasSales ? sumDays(theoretical, monthStart, monthEnd, (v) => v.minor) : null,
      /* ما وصل ولم يُعدّ صار على الرفّ أعلاه، فليس من «ما لا يقيسه الجرد» */
      nonStockMinor: Math.max(0, nonStockMinor - (stock.cogs?.arrivedMinor ?? 0)), stock: stock.cogs, stockMissing: stock.missing,
      /* شاهدُ فودكس يُقال للشهر الذي قُرئ صرفُه كلُّه وحده — `cost_micro` جزءٌ من مئة ألف من الريال */
      foodicsMinor: foodics.rows[0]?.cost != null && Number(foodics.rows[0].days) >= expected && expected > 0
        ? microToMinor(Number(foodics.rows[0].cost)) : null,
      wasteMinor,
      staffMinor: hasSales ? sumDays(theoretical, monthStart, monthEnd, (v) => v.staffMinor) : null,
      returnedMinor: hasSales ? sumDays(theoretical, monthStart, monthEnd, (v) => v.returnedMinor) : null,
    },
    opex, excluded: opexData.excluded, declaredNone: opexData.declaredNone, memos: opexData.memos,
    pendingUtilities: pendingUtilityAccounts(month, shared.utilityCovered),
    salaryAccrual, fixedAccrual: fixed?.accrual ?? null,
    bankGapDays: coverage[0]?.gapDays ?? null,
  };
  return {
    month, pnl: buildPnl(input), input, revenue, window, stock: stock.cogs,
    opexRows: opex, excludedRows: opexData.excluded, closed: shared.closed.has(month),
  };
}

/**
 * رواتبُ ما مضى من شهرٍ لم تُدفع رواتبُه بعد. والمقفلُ لا يُضاف إليه شيء: ثبت بما خرج من بنكه، وراتبٌ
 * يخرج بعد إقفاله يدخل شهرَ خروجه — فلا يُحسب في الشهرين.
 */
async function salariesSoFar(month: string, today: string, closed: boolean, conn: Conn): Promise<SalaryAccrual | null> {
  if (closed || !accruesSalaries(month, today)) return null;
  const due = (await loadPayrollDues([month], conn)).find((d) => d.month === month);
  return due ? accrueSalaries({ month, today, remainingMinor: due.amountMinor, settledMinor: due.settledMinor ?? 0, unknownPeople: due.unknownPeople }) : null;
}

type Frozen = Omit<PnlView, "frozenAt" | "stale" | "live">;

/** لقطةُ الشهر المقفل إن جُمِّدت — وتواريخُها نصوصٌ في JSON فتُردّ كما هي. */
async function readSnapshot(month: string, conn: Conn): Promise<{ view: Frozen; frozenAt: Date } | null> {
  const [row] = await conn.select().from(financeSnapshots).where(eq(financeSnapshots.month, month)).limit(1);
  if (!row) return null;
  /* اللقطةُ كتبها `freezePnl` من `computePnl` نفسِها — شكلُها شكلُه */
  return { view: row.payload as Frozen, frozenAt: row.frozenAt };
}

type Snapshot = { view: Frozen; frozenAt: Date };

/** لقطاتُ أشهرٍ عدّة برحلةٍ واحدة — كانت رحلةً لكلّ شهرٍ مقفل، واحدةً بعد أخرى. */
async function readSnapshots(months: readonly string[], conn: Conn): Promise<Map<string, Snapshot>> {
  if (months.length === 0) return new Map();
  const rows = await conn.select().from(financeSnapshots).where(inArray(financeSnapshots.month, [...months]));
  return new Map(rows.map((row) => [row.month, { view: row.payload as Frozen, frozenAt: row.frozenAt }]));
}

/**
 * قائمةُ دخل الشهر. الشهرُ المقفل المجمَّد يُقرأ من لقطته — **ثابتٌ لا يُعاد حسابُه** —
 * ويُقال إن خالفه الحسابُ الحيّ (فاتورةٌ متأخّرة، إقرارٌ جديد) ليُعاد تجميدُه بقرار.
 */
export async function loadPnl(month: string, conn: Conn = db): Promise<PnlView> {
  return conn === db ? pnlUntilCommit(month) : readPnl(month, conn);
}

/** بين الصفحات: الجوابُ نفسُه ما لم يُكتب في القاعدة شيء (`until-commit.ts`). */
const pnlUntilCommit = untilCommit((month) => readPnl(month, db));

async function readPnl(month: string, conn: Conn, shared?: Shared, checkStale = true, snapshots?: Map<string, Snapshot>): Promise<PnlView> {
  const s = shared ?? await loadShared(conn);
  const snap = !s.closed.has(month) ? null : snapshots ? snapshots.get(month) ?? null : await readSnapshot(month, conn);
  /* في سلسلة الأشهر يكفي المجمَّد: لا يُعاد حسابُ ما ثبت ليُعرَض رقمُه */
  if (snap && !checkStale) return { ...snap.view, closed: true, frozenAt: snap.frozenAt, stale: false };
  const live = await computePnl(month, s, conn);
  if (!snap) return { ...live, frozenAt: null, stale: false };
  const stale = snap.view.pnl.profitMinor !== live.pnl.profitMinor || snap.view.pnl.revenueMinor !== live.pnl.revenueMinor
    || snap.view.pnl.profitLabel !== live.pnl.profitLabel;
  return {
    ...snap.view, closed: true, frozenAt: snap.frozenAt, stale,
    live: stale ? {
      profitMinor: live.pnl.profitMinor, revenueMinor: live.pnl.revenueMinor,
      olderMethod: snap.view.stock !== null && snap.view.stock.repricedMinor === undefined,
    } : null,
  };
}

/** الحسابُ الحيّ للشهر مهما كان مجمَّداً — ليُعرَض بجانب المجمَّد قبل إعادة التجميد. */
export async function loadLivePnl(month: string, conn: Conn = db): Promise<Frozen> {
  return computePnl(month, await loadShared(conn), conn);
}

/** أشهرُ المقهى من أوّل شهرِ بيعٍ إلى الجاري، الأحدثُ أوّلاً. */
export async function loadPnlSeries(conn: Conn = db): Promise<PnlView[]> {
  return conn === db ? seriesUntilCommit() : readPnlSeries(conn);
}

const seriesUntilCommit = untilCommit(() => readPnlSeries(db), { maxKeys: 1 });

async function readPnlSeries(conn: Conn): Promise<PnlView[]> {
  const shared = await loadShared(conn);
  const months = [...shared.revenue.keys()].sort();
  const current = currentMonthRiyadh();
  const first = months[0] ?? current;
  const all: string[] = [];
  for (let m = current; m >= first; m = previousMonth(m)) all.push(m);
  const out: PnlView[] = [];
  const snapshots = await readSnapshots(all.filter((m) => shared.closed.has(m)), conn);
  /* متتابعةٌ: كلُّ شهرٍ يحمّل أسطرَ مبيعاته، وستّةٌ معاً تزحم التجمّع */
  for (const m of all) out.push(await readPnl(m, conn, shared, false, snapshots));
  return out;
}

export class FreezeRefused extends Error {}

/** يجمّد قائمةَ دخل شهرٍ مقفل كما تُحسَب الآن. يُكتب في سجلّ التدقيق بطرفيه. */
export async function freezePnl(month: string, actorId: string | null): Promise<void> {
  const live = await loadLivePnl(month);
  if (!live.closed) throw new FreezeRefused("لا يمكن تجميد تقرير شهر لم يُقفل. أقفل الشهر أولاً.");
  await db.transaction(async (t) => {
    const [before] = await t.select().from(financeSnapshots).where(eq(financeSnapshots.month, month)).limit(1);
    await t.insert(financeSnapshots).values({ month, payload: live, frozenById: actorId })
      .onConflictDoUpdate({ target: financeSnapshots.month, set: { payload: live, frozenAt: new Date(), frozenById: actorId } });
    await recordAudit({
      actorId, action: "FINANCE_PNL_FROZEN", entityType: "finance_snapshot", entityId: month,
      before: before ? { profitMinor: (before.payload as Frozen).pnl.profitMinor, label: (before.payload as Frozen).pnl.profitLabel } : null,
      after: { profitMinor: live.pnl.profitMinor, label: live.pnl.profitLabel },
    }, t);
  });
}

/* ─────────────────────────── إقراراتُ المالك: الكتابة ─────────────────────────── */

export class DeclarationRefused extends Error {}

export interface NewDeclaration {
  kind: "SPREAD" | "OFF_BOOK" | "NONE" | "MEMO";
  category: TxCategory;
  label: string;
  amountMinor: number;
  fromMonth: string;
  toMonth: string;
  /** للتوزيع وحده: من يومٍ إلى يوم — والشهران يُشتقّان منهما. */
  fromDay?: string | null;
  toDay?: string | null;
  bankTransactionId: string | null;
  note: string | null;
}

/** أشهرُ توزيعٍ فوق هذا خطأُ إدخالٍ على الأرجح. والإهلاكُ «للعلم» يمتدّ أطول — أصلٌ على أربع سنين أو خمس. */
export const MAX_DECLARATION_MONTHS = 36;
export const MAX_MEMO_MONTHS = 60;

/**
 * ما يُقرّ به من الأبواب — مصروفاتُ تشغيل. والخادمُ يفرضه لا الصفحةُ وحدها: «تحويلٌ شخصيّ» يُوزَّع
 * كان يُعدّ مرّتين (تحويلاتُ المالك تُجمع كاملةً ولا تُسأل عن التوزيع)، و«سدادُ مورّد» تحسبه فاتورته.
 */
export const DECLARABLE_CATEGORIES: readonly TxCategory[] = ["RENT", "SALARY", "UTILITY", "GOVERNMENT", "OTHER"];

/** أبوابٌ تُدفع فواتيرُها بعد شهرها — فتُنسب دفعتُها إلى ما قبله (`lib/finance/service-month.ts`). */
export const ARREARS_CATEGORIES: readonly TxCategory[] = ["UTILITY"];

export async function createDeclaration(raw: NewDeclaration, actorId: string, conn?: Tx): Promise<string> {
  const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
  const days = raw.fromDay || raw.toDay ? { fromDay: raw.fromDay ?? "", toDay: raw.toDay ?? "" } : null;
  if (days) {
    if (raw.kind !== "SPREAD") throw new DeclarationRefused("التوزيع بالأيام للدفعة الموزّعة وحدها.");
    if (!DAY.test(days.fromDay) || !DAY.test(days.toDay)) throw new DeclarationRefused("اكتب يوم البداية ويوم النهاية كاملين.");
    if (days.fromDay > days.toDay) throw new DeclarationRefused("يوم النهاية قبل يوم البداية.");
  }
  /* الشهران من اليومين حين يُوزَّع بالأيّام — لا يُصدَّق المتصفّح في شهرٍ يخالف يومه */
  const input: NewDeclaration = days ? { ...raw, fromMonth: days.fromDay.slice(0, 7), toMonth: days.toDay.slice(0, 7) } : raw;
  if (!DECLARABLE_CATEGORIES.includes(input.category)) throw new DeclarationRefused("هذا الباب لا يُضاف من هنا: الإيجار والرواتب والكهرباء والحكومي وأخرى وحدها.");
  if (input.fromMonth > input.toMonth) throw new DeclarationRefused("الشهر الأخير قبل الشهر الأول.");
  const [fy, fm] = input.fromMonth.split("-").map(Number);
  const [ty, tm] = input.toMonth.split("-").map(Number);
  const cap = input.kind === "MEMO" ? MAX_MEMO_MONTHS : MAX_DECLARATION_MONTHS;
  if ((ty - fy) * 12 + (tm - fm) + 1 > cap) throw new DeclarationRefused(`المدة أطول من ${cap} شهراً. راجع الشهرين.`);
  const run = async (t: Tx): Promise<string> => {
    /*
      ما يُضاف يغيّر قائمةَ دخل كلّ شهرٍ يغطّيه — فالشهرُ المقفل لا يُكتب فيه من هذا الباب أيضاً.
      كان يُضاف نقدٌ أو توزيعٌ على سبتمبر المقفل فيتغيّر ربحُه بعد ختمه، ويقول فحصُ الصباح «خالف المختوم».
    */
    await assertMonthsOpen(t, monthsBetween(input.fromMonth, input.toMonth));
    let amountMinor = input.amountMinor;
    const label = input.label.trim();
    if (input.kind === "SPREAD") {
      if (!input.bankTransactionId) throw new DeclarationRefused("اختر الحركة البنكية التي تريد توزيعها.");
      /* المبلغُ من القاعدة لا من المتصفّح */
      const tx = (await t.execute<{ amount_minor: number; direction: string; category: string; month: string }>(sql`
        select amount_minor, direction::text as direction, category::text as category,
               to_char(value_date at time zone 'Asia/Riyadh', 'YYYY-MM') as month
          from bank_transactions where id = ${input.bankTransactionId}
      `)).rows[0];
      if (!tx || tx.direction !== "DEBIT") throw new DeclarationRefused("الحركة غير موجودة، أو ليست خارجة.");
      if (tx.category !== input.category) throw new DeclarationRefused("فئة الحركة في كشف الحساب غير الفئة المختارة. صنّف الحركة أولاً.");
      /*
        المرافقُ تُدفع بعد شهرها: فاتورةُ أكتوبر تخرج من الحساب في نوفمبر (أحمد، ٦ ديسمبر ٢٠٢٦).
        فتُنسب إلى ما قبل دفعها، ويخرج مبلغُها من شهر الدفع — فيلزم أن يكون ذلك الشهرُ مفتوحاً أيضاً.
      */
      const inArrears = ARREARS_CATEGORIES.includes(input.category) && tx.month > input.toMonth;
      if (!inArrears && (tx.month < input.fromMonth || tx.month > input.toMonth)) throw new DeclarationRefused("شهر الدفع خارج المدة التي تغطيها. راجع الشهرين.");
      if (inArrears) await assertMonthsOpen(t, [tx.month]);
      amountMinor = tx.amount_minor;
      const [taken] = await t.select({ id: financeDeclarations.id }).from(financeDeclarations)
        .where(and(eq(financeDeclarations.bankTransactionId, input.bankTransactionId), eq(financeDeclarations.kind, "SPREAD"), isNull(financeDeclarations.voidedAt))).limit(1);
      if (taken) throw new DeclarationRefused("هذه الحركة موزّعة من قبل. ألغِ توزيعها أولاً إن أردت تغييره.");
    } else if (input.kind === "NONE") {
      amountMinor = 0;
    } else if (!(amountMinor > 0)) {
      throw new DeclarationRefused("اكتب مبلغ الشهر.");
    }
    if (label === "") throw new DeclarationRefused("اكتب وصفاً قصيراً.");
    const [row] = await t.insert(financeDeclarations).values({
      kind: input.kind, category: input.category, label, amountMinor,
      fromMonth: input.fromMonth, toMonth: input.toMonth,
      fromDay: days?.fromDay ?? null, toDay: days?.toDay ?? null,
      bankTransactionId: input.kind === "SPREAD" ? input.bankTransactionId : null,
      note: input.note?.trim() || null, createdById: actorId,
    }).returning({ id: financeDeclarations.id });
    await recordAudit({
      actorId, action: "FINANCE_DECLARATION_CREATED", entityType: "finance_declaration", entityId: row.id,
      before: null, after: { kind: input.kind, category: input.category, label, amountMinor, fromMonth: input.fromMonth, toMonth: input.toMonth, ...(days ?? {}) },
    }, t);
    return row.id;
  };
  return conn ? run(conn) : db.transaction(run);
}

/** يُسحَب ولا يُحذَف — وسحبُه مرّتين لا يكتب. */
export async function voidDeclaration(id: string, actorId: string, conn?: Tx): Promise<boolean> {
  const run = async (t: Tx): Promise<boolean> => {
    /* والسحبُ كذلك: يعيد أشهرَه إلى ما في الكشف — فلا يقع على شهرٍ مقفل */
    const [d] = await t.select({ fromMonth: financeDeclarations.fromMonth, toMonth: financeDeclarations.toMonth, bankTransactionId: financeDeclarations.bankTransactionId })
      .from(financeDeclarations).where(and(eq(financeDeclarations.id, id), isNull(financeDeclarations.voidedAt))).for("update");
    if (!d) return false;
    /* وشهرُ الدفع يعود إليه مبلغُه — قد يكون خارج المدّة (مرفقٌ دُفع بعد شهره) */
    const paid = d.bankTransactionId
      ? (await t.execute<{ month: string }>(sql`select to_char(value_date at time zone 'Asia/Riyadh', 'YYYY-MM') as month from bank_transactions where id = ${d.bankTransactionId}`)).rows[0]?.month
      : undefined;
    await assertMonthsOpen(t, [...monthsBetween(d.fromMonth, d.toMonth), ...(paid ? [paid] : [])]);
    const done = await t.update(financeDeclarations).set({ voidedAt: new Date(), voidedById: actorId })
      .where(and(eq(financeDeclarations.id, id), isNull(financeDeclarations.voidedAt)))
      .returning({ label: financeDeclarations.label, amountMinor: financeDeclarations.amountMinor });
    if (done.length === 0) return false;
    await recordAudit({ actorId, action: "FINANCE_DECLARATION_VOIDED", entityType: "finance_declaration", entityId: id, before: done[0], after: null }, t);
    return true;
  };
  return conn ? run(conn) : db.transaction(run);
}
