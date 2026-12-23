/**
 * جمع حقائق «ما يحتاج انتباهك» من القاعدة.
 * الحساب في attention.ts دالة خالصة؛ وهذه تجلب أرقامها.
 */
import { sql } from "drizzle-orm";
import { statementRequestMonth } from "@/lib/supplier-requests";
import { db } from "@/db";
import { bankTransactions, suppliers } from "@/db/schema";
import { formatRiyalsDisplay } from "./money";
import type { AttentionEvidence, AttentionFacts } from "./attention";
import { daysSinceRiyadh, formatDay, isoDay } from "./riyadh-time";
import { findReversals, reversalKey } from "./bank/reversal";
import { analyzeCoverage } from "./bank/coverage";
import { checkBalance } from "./bank/balance-equation";
import { monthBalances } from "./month-close";
import { findDuplicateExpenses, type Expense } from "./expenses";
import { findDoublePaid, partitionDoublePaid, recoverableMinor, type DoublePaidGroup, type DoublePaidTx } from "./bank/double-paid";
import { detectAnomalies } from "./bank/lifecycle";
import { pendingDecision } from "./bank/pending";
import { needsContractSql } from "./supplier-policy-rules";
import { loadOverdueBalances } from "@/services/supplier-balance.service";
import { loadTaxPaymentEvidence, loadUnfiledPastQuarters } from "@/services/vat-return.service";
import { loadYearEndNow } from "@/services/year-close.service";
import { loadFinishedUnenteredCash } from "@/services/vat-cash.service";
import { DAY, TIME, countNoun, countNounGen } from "./arabic";
import { invoiceHref } from "./invoice-profile";
import { loadMissingStatementSuppliers, loadUnbackedPayments } from "@/services/supplier-followups.service";
import { latestStatementGaps, latestStatementMissing } from "@/services/statement-reconcile.service";
import { loadSettlementComparisons } from "@/services/statement-payments.service";
import { txHref } from "@/lib/inspector";
import { documentHref } from "@/lib/document-labels";
import { parseRiyals } from "@/lib/money";
import { priceDecisionCovers, priceRiseKey, silencedKeys, statementGapKey, statementMissingKey, qtyOutlierKey, statementCreditKey, foodicsUnsoldKey, statementPaidKey, vatRiskKey } from "./signal-decisions";
import { annualImpactMinor, isRealMove, trackPrices } from "./price-watch";
import { addDays } from "./riyadh-time";

/** ارتفاعٌ دون ٥٪ لا يُسأل عنه في الطابور، وما مضى عليه أكثرُ من ١٢٠ يوماً خبرٌ قديم. */
const PRICE_RISE_FLOOR_BP = 500;
const PRICE_RISE_RECENT_DAYS = 120;
import { loadPriceLines } from "@/services/price-watch.service";
import { loadLineReview, type QtySuspectRow } from "@/services/line-review.service";
import { todayInRiyadh } from "./riyadh-time";
import { SETTLEMENT_TAIL_DAYS, filingDeadline, periodKey, quarterLabel, quarterOfMonth } from "./vat-return";

interface Row {
  [key: string]: unknown;
}

/**
 * فاتورةٌ أسكت صاحبُها «ضريبتها لا تُخصم» (`vatRiskKey`) — بالمفتاح نفسه مبنيّاً في SQL،
 * والمؤجَّلةُ حتى يومها. تخرج من العدد والمبلغ والدليل معاً، لا من الدليل وحده.
 */
type QtyMisread = NonNullable<AttentionFacts["qtyMisreads"]>[number];

/**
 * قراءةُ الكمّيّة الخاطئة من بابين: سعرُ وحدةٍ ضعفا معتادِ صنف المورّد (الاستعلامُ أعلاه)، وسعرُ
 * وحدة الأساس ضعفا معتادِ صنف الجرد عند المورّدين كلّهم (`line-review`) — يرى الصيغةَ الجديدة
 * ببندٍ واحد وعبوةَ الربط الخاطئة. في الأشهر المفتوحة وحدها: المقفلُ يُراجَع في «ربط البنود».
 */
function mergeQtyMisreads(sameItem: QtyMisread[], review: readonly QtySuspectRow[]): QtyMisread[] {
  const seen = new Set(sameItem.map((m) => m.lineId));
  const more = review.filter((r) => !r.closed && !seen.has(r.lineId)).map((r): QtyMisread => ({
    lineId: r.lineId, invoiceId: r.invoiceId, invoiceNumber: r.invoiceNumber, supplierName: r.supplierName, description: r.description,
    unitMinor: r.unitMinor, usualMinor: r.usualUnitMinor ?? Math.round(r.unitMinor / r.ratio), key: r.key,
    hint: r.proposal?.text,
    href: r.proposal?.kind === "PACK" ? "/finance/stock/links?view=review" : undefined,
  }));
  return [...more, ...sameItem];
}

function vatRiskSilencedSql(today: string) {
  return sql`exists (select 1 from alert_resolutions ar
    where ar.key = 'vat-risk:' || invoices.id || ':' || invoices.vat_minor
      and (ar.decision = 'DISMISSED' or (ar.decision like 'SNOOZED:%' and substr(ar.decision, 9) >= ${today})))`;
}

const text = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

export async function gatherAttentionFacts(): Promise<AttentionFacts> {
  const today = todayInRiyadh();
  /*
    الوقائعُ مستقلّةٌ بعضُها عن بعض — تُطلَب معاً لا واحدةً بعد أخرى.
    كانت ستَّ عشرةَ رحلةً متتابعة إلى القاعدة في كلّ صفحة (عدّادُ القشرة
    يقرؤها)؛ ومعاً تنتهي بزمن أبطئها. وعلى الخادم باتّصالٍ واحد يصطفّ
    الطلبُ في المجمَّع بلا انتظارٍ بين طلبٍ وآخر.
  */
  /*
    وما يُقرأ بعد الدفعة الأولى مستقلٌّ عنها كذلك — يُطلَب معها لا بعدها.
    كان أربعَ عشرةَ رحلةً متتابعة بعد أن تنتهي الأولى؛ والنتيجةُ هي هي.
  */
  const late = Promise.all([
    db.execute<{ key: string; decision: string }>(sql`
    select key, decision from alert_resolutions`),
    db.select({ id: suppliers.id, name: suppliers.nameAr }).from(suppliers),
    db.execute<{
    id: string; file_name: string; supplier: string | null; twin: string | null; twin_total: number | null; total_text: string | null;
  }>(sql`
    select d.id, d.file_name, s.name_ar as supplier, d.extraction_json->>'totalAmount' as total_text,
           (select i2.invoice_number from invoices i2
             where i2.supplier_id = d.supplier_id
               and i2.invoice_number = nullif(trim(d.extraction_json->>'invoiceNumber'), '')
             limit 1) as twin,
           (select i2.total_minor from invoices i2
             where i2.supplier_id = d.supplier_id
               and i2.invoice_number = nullif(trim(d.extraction_json->>'invoiceNumber'), '')
             limit 1) as twin_total
      from documents d
      left join invoices i on i.document_id = d.id
      left join statements st on st.document_id = d.id
      left join suppliers s on s.id = d.supplier_id
     /* «غير محدّد» منها: ورقةٌ لم يعرفها النموذجُ فأُرشفت بلا فاتورة (شباك، ٦ ديسمبر ٢٠٢٦) — لا تُرى في المورّدين ولا في المستحقّات */
     where d.status = 'ARCHIVED' and d.kind in ('TAX_INVOICE', 'SIMPLIFIED_INVOICE', 'UNKNOWN')
       and i.id is null and st.id is null
     order by d.created_at desc
     limit 20
  `),
    loadSettlementComparisons(),
    vatReturnsDue(),
    latestStatementMissing(),
    latestStatementGaps(),
    db.execute<{ m: string }>(sql`
      select distinct i.period_month as m from invoices i
       where i.period_month < (select max(mc.month) from month_closes mc where mc.status = 'CLOSED')
         and not exists (select 1 from month_closes mc where mc.month = i.period_month and mc.status = 'CLOSED')
       order by 1`),
    db.execute<{ id: string; invoice_id: string; invoice_number: string; supplier: string; description: string; up: number; med: number }>(sql`
      with med as (
        select supplier_product_id sp, percentile_cont(0.5) within group (order by unit_price_minor) m
          from invoice_lines
         where supplier_product_id is not null and unit_price_minor > 0
           and coalesce(pricing_basis, '') not in ('QTY_UNREAD', 'INCONSISTENT')
         group by 1 having count(*) >= 3)
      select l.id, i.id as invoice_id, i.invoice_number, s.name_ar as supplier, l.description, l.unit_price_minor as up, med.m::int as med
        from invoice_lines l
        join med on med.sp = l.supplier_product_id
        join invoices i on i.id = l.invoice_id
        join suppliers s on s.id = i.supplier_id
       where l.unit_price_minor > 0 and coalesce(l.pricing_basis, '') <> 'QTY_UNREAD'
         and (l.unit_price_minor >= 2 * med.m or l.unit_price_minor * 2 <= med.m)
         and not exists (select 1 from month_closes mc where mc.month = i.period_month and mc.status = 'CLOSED')
         /* ما صحّحه إنسانٌ بالقلم لا يُسأل عنه — معتادُ نادك نفسُه قراءةٌ خاطئة في الأشهر المقفلة */
         and not exists (select 1 from audit_logs a where a.action = 'INVOICE_LINE_CORRECTED' and a.entity_id = i.id and a.after->>'lineId' = l.id)
       order by i.invoice_date desc
       limit 40
    `),
    db.execute<{ id: string; name: string; bought: string; invoices: number }>(sql`
      with seen as (select max(business_date) as last from foodics_item_moves where kind = 8)
      select p.id, p.name_ar as name, sum(l.line_total_minor)::bigint as bought, count(distinct i.id)::int as invoices
        from products p
        join supplier_products sp on sp.product_id = p.id
        join invoice_lines l on l.supplier_product_id = sp.id
        join invoices i on i.id = l.invoice_id
        cross join seen
       where p.is_stock_item and p.is_active and p.foodics_item_sku is not null
         and seen.last >= to_char((now() at time zone 'Asia/Riyadh') - interval '7 days', 'YYYY-MM-DD')
         and i.invoice_date >= now() - interval '60 days'
         and not exists (select 1 from foodics_item_moves m where m.kind = 8 and m.sku = p.foodics_item_sku
                          and m.business_date >= to_char((now() at time zone 'Asia/Riyadh') - interval '45 days', 'YYYY-MM-DD'))
         /* أُصلح في فودكس: صار مكوّناً في وصفةٍ ساريةٍ من كتالوجه لمنتجٍ قائم — يصرفه البيعُ القادم، فلا يُسأل عنه
            خمسةً وأربعين يوماً بعد إصلاحه */
         and not exists (select 1 from recipe_ingredients ri
                           join recipe_versions v on v.id = ri.recipe_version_id and v.status = 'ACTIVE' and v.source = 'FOODICS_CATALOG'
                           join recipes r on r.id = v.recipe_id and r.is_active
                           join products mp on mp.id = r.product_id and mp.is_active
                          where ri.product_id = p.id)
       group by p.id, p.name_ar
       order by 3 desc
       limit 40
    `),
    db.execute<{ id: string; message: string; doc_id: string; file_name: string; invoice_id: string | null }>(sql`
      select i.id, i.message, d.id as doc_id, d.file_name,
             (select v.id from invoices v where v.document_id = d.id limit 1) as invoice_id
        from issues i join documents d on d.id = i.entity_id
       where i.status = 'OPEN' and i.severity = 'BLOCKER' order by d.period_month, i.created_at limit 30`),
    db.execute<{ id: string; message: string; file_name: string; since: string }>(sql`
      select d.id, i.message, d.file_name, i.created_at::text as since from issues i join documents d on d.id = i.entity_id
       where i.code = 'FILE_IN_WRONG_MONTH' and i.status = 'OPEN' order by i.created_at desc limit 20`),
    db.execute<{ id: string; message: string; file_name: string; invoice_id: string | null; allocated: string | number | null; since: string }>(sql`
      select d.id, i.message, d.file_name, v.id as invoice_id, i.created_at::text as since,
             (select sum(pa.amount_minor) from payment_allocations pa where pa.invoice_id = v.id)::bigint as allocated
        from issues i join documents d on d.id = i.entity_id
        left join invoices v on v.document_id = d.id
       where i.code = 'FILE_MISSING_IN_DRIVE' and i.status = 'OPEN' order by i.created_at desc limit 20`),
    db.execute<{ id: string; invoice_number: string; total_minor: number; name_ar: string; day: string }>(sql`
      select v.id, v.invoice_number, v.total_minor, s.name_ar,
             to_char((v.invoice_date at time zone 'Asia/Riyadh')::date, 'YYYY-MM-DD') as day
        from invoices v join suppliers s on s.id = v.supplier_id
       where (v.invoice_date at time zone 'Asia/Riyadh')::date > ${todayInRiyadh()}::date
       order by v.invoice_date desc limit 20`),
    loadLineReview(),
    unchosenCustomerRefunds(),
    loadFinishedUnenteredCash(today),
    loadYearEndNow(today),
  ]);
  const [[q0, q1, q2, q3, q4, q5, q6, q7, q8, q9, q10, q11, q12, q13, q14, q15], [silencedRows, supplierNameRows, unrecorded, settlements, vatDue, statementMissing, statementGaps, monthsLeftOpen, qtyMisreads, foodicsUnconsumed, openBlocker, misplaced, missingFiles, futureInvoices, lineReview, customerRefunds, vatCashUnentered, yearEnd]] = await Promise.all([Promise.all([
    db.execute<Row>(sql`
        select
          (select count(*)::int from issues where status='OPEN' and severity='BLOCKER')      as open_blockers,
          /* متى وصل آخرُ ما في كلّ طابور — «علمت به» لا يُسكت ما وصل بعده (attention-snooze.ts) */
          (select max(created_at)::text from documents where status in ('PENDING','NEEDS_REVIEW')) as newest_doc,
          (select max(created_at)::text from captures where status = 'PENDING')              as newest_capture,
          (select max(created_at)::text from bank_held_rows where resolved_at is null)       as newest_held,
          (select max(value_date)::text from ${bankTransactions} where ${pendingDecision()}) as newest_unclassified,
          (select count(*)::int from documents where status in ('PENDING','NEEDS_REVIEW'))   as pending_docs,
          (select count(*)::int from captures where status = 'PENDING')                       as team_captures,
          /* ما لا ضريبة فيه لا يخصم منه شيء — أوراق الزيتون ولافا (٦٦ فاتورة) بلا ضريبة أصلاً */
          (select count(*)::int from invoices where tax_status='INVALID' and vat_minor > 0
             and not ${vatRiskSilencedSql(today)})                                          as not_valid,
          (select coalesce(sum(vat_minor),0)::bigint from invoices
             where input_vat_status='NOT_ELIGIBLE' and vat_minor > 0
               and not ${vatRiskSilencedSql(today)})                                        as vat_at_risk,
          (select count(*)::int from invoices where tax_status='UNKNOWN')                    as unknown_tax,
          /*
            ── عدد البند هو عدد الطابور نفسه ──

            كان يعدّ ‎category='UNKNOWN'‎ بينما اللوح الذي يفتحه البند
            (‎ReviewSection‎) يقرأ ‎pendingDecision()‎. فالعدّان لشيء واحد
            بشرطين مختلفين — وتقاطعهما قد يكون صفراً: حركة تنتظر قراراً
            ولا بند يدلّ عليها، أو بند يفتح على لوح فارغ.

            فصار الشرط واحداً، يستدعى ولا ينسخ.
          */
          (select count(*)::int from ${bankTransactions} where ${pendingDecision()})          as unclassified,
          (select coalesce(sum(amount_minor),0)::bigint from ${bankTransactions}
             where ${pendingDecision()})                                                      as unclassified_amount,
          (select count(*)::int from bank_held_rows where resolved_at is null)                 as held_rows,
          /* فاتورة سطر الكشف (057) لا ملفّ لها يقرأ منه بنود — كانت ٤٢ «بلا بنود» كلّها منها */
          (select count(*)::int from invoices i join documents d on d.id = i.document_id
             where d.origin is null
               and not exists (select 1 from invoice_lines l where l.invoice_id=i.id))       as no_lines,
          (select max(i.created_at)::text from invoices i join documents d on d.id = i.document_id
             where d.origin is null
               and not exists (select 1 from invoice_lines l where l.invoice_id=i.id))       as newest_no_lines
      `),
    db.execute<Row>(sql`
        select invoices.id, invoices.invoice_number, s.name_ar, invoices.vat_minor, invoices.invoice_date::date
        from invoices left join suppliers s on s.id = invoices.supplier_id
        where invoices.input_vat_status='NOT_ELIGIBLE' and invoices.vat_minor > 0
          and not ${vatRiskSilencedSql(today)}
        order by invoices.vat_minor desc limit 10
      `),
    db.execute<Row>(sql`
        select i.id, i.invoice_number, s.name_ar, i.total_minor
        from invoices i left join suppliers s on s.id = i.supplier_id
        where i.tax_status='UNKNOWN' order by i.total_minor desc limit 10
      `),
    loadOverdueBalances(db, 60),
    loadMissingStatementSuppliers(statementRequestMonth(today)),
    db.execute<Row>(sql`
        select suppliers.name_ar,
               (select coalesce(sum(greatest(0, p.amount_minor - p.fee_minor
                  - coalesce((select sum(a.amount_minor)::int from payment_allocations a
                               where a.payment_id = p.id), 0))), 0)::bigint
                  from payments p
                 where p.supplier_id = suppliers.id and p.status not in ('REVERSED','VOID')) as unbacked
        /*
          القاعدة في supplier-policy-rules — تحقن ولا تعاد كتابتها.
          وبلا لقب للجدول عمداً: القاعدة تسمّي أعمدتها باسم الجدول،
          فلقب هنا يجعلها تشير إلى ما ليس في FROM.
        */
        from ${suppliers}
        where suppliers.is_active and ${needsContractSql()}
        order by unbacked desc
      `),
    /* تغيّرُ السعر من بابه الواحد (`lib/price-watch.ts`) — سنةٌ وشهران ليُعرف السعرُ المعتاد قبل التغيّر */
    loadPriceLines({ sinceDays: 430 }),
    db.execute<{ start: string | null; end: string | null }>(sql`
        select to_char(min(value_date), 'YYYY-MM-DD') as start,
               to_char(max(value_date), 'YYYY-MM-DD') as end
        from bank_transactions
        group by bank_import_id
      `),
    db.execute<{ credits: number | null; debits: number | null }>(sql`
        select coalesce(sum(amount_minor) filter (where direction = 'CREDIT'), 0)::bigint as credits,
               coalesce(sum(amount_minor) filter (where direction = 'DEBIT'), 0)::bigint  as debits
        from bank_transactions
      `),
    db.execute<{ account: string; ps: string; pe: string; opening: number | null; closing: number | null; reviewed: boolean }>(sql`
        select bank_account_id as account, period_start as ps, period_end as pe,
               opening_balance_minor as opening, closing_balance_minor as closing,
               (reviewed_at is not null) as reviewed
        from reconciliation_periods
      `),
    db.execute<{
        id: string; value_date: Date; amount_minor: number; direction: string;
        description: string | null; beneficiary_raw: string | null;
        category: string; operation_ref: string | null;
      }>(sql`
        select id, value_date, amount_minor, direction::text as direction,
               description, beneficiary_raw, category::text as category, operation_ref
        from bank_transactions
        where direction = 'DEBIT'
          /*
            الازدواج مبلغ واحد في يوم واحد (يوم UTC كما في findDoublePaid) — فما
            لا يتكرّر يومه ومبلغه بين الصادر لا يكون ازدواجاً. كان يجلب الصادر
            كلّه في كلّ رسم للقشرة لعدد واحد في الشريط الجانبيّ؛ والنتيجة هي هي.
          */
          and (to_char(value_date at time zone 'UTC', 'YYYY-MM-DD'), amount_minor) in (
            select to_char(value_date at time zone 'UTC', 'YYYY-MM-DD'), amount_minor
              from bank_transactions where direction = 'DEBIT'
             group by 1, 2 having count(*) > 1
          )
      `),
    loadUnbackedPayments(),
    db.execute<{ key: string; decision: string }>(sql`
        select key, decision from alert_resolutions where key like 'double:%' or key like 'bounce:%'
      `),
    db.execute<Record<string, unknown>>(sql`
        select id, period_month, occurred_on, category, label,
               amount_minor, source, bank_transaction_id
          from expenses
         where occurred_on >= to_char(now() - interval '120 days', 'YYYY-MM-DD')
           /*
             لا يتكرّر حدثٌ إلّا بصنفه ويومه ومبلغه (ومفتاحُ الحدث يزيد عليها الاسم):
             فما لا نظيرَ له فيها لا يدخل مجموعةً — كان يُجلب ١٣٠٢ مصروفاً في كلّ
             رسمٍ للقشرة ليُرمى أكثرُها. والكشفُ نفسُه في findDuplicateExpenses.
           */
           and (category, occurred_on, amount_minor) in (
             select category, occurred_on, amount_minor from expenses
              where occurred_on >= to_char(now() - interval '120 days', 'YYYY-MM-DD')
              group by 1, 2, 3 having count(*) > 1
           )
      `),
    db.execute<{
        id: string; amount_minor: number; lifecycle: string; match_status: string;
        matched_payment_id: string | null; description: string | null; value_date: string;
      }>(sql`
        select id, amount_minor, lifecycle::text as lifecycle, match_status::text as match_status,
               matched_payment_id, description, to_char(value_date, 'YYYY-MM-DD') as value_date
          from bank_transactions
         where (matched_payment_id is not null
                 and (match_status = 'IGNORED' or lifecycle not in ('CONFIRMED','POSTED')))
            or (lifecycle in ('CONFIRMED','POSTED') and matched_payment_id is null
                 and match_status <> 'IGNORED' and category = 'SUPPLIER' and direction = 'DEBIT')
         order by amount_minor desc
         limit 50
      `),
    db.execute<{
        id: string; value_date: string; amount_minor: number; direction: "DEBIT" | "CREDIT";
        party: string | null; supplier: string | null;
      }>(sql`
        select bt.id, to_char(bt.value_date, 'YYYY-MM-DD') as value_date, bt.amount_minor, bt.direction,
               coalesce(bt.beneficiary_raw, bt.description) as party, s.name_ar as supplier
          from bank_transactions bt
          left join payments p on p.id = bt.matched_payment_id
          left join suppliers s on s.id = coalesce(p.supplier_id, bt.supplier_id)
         where bt.amount_minor > 100
           and ((bt.direction = 'DEBIT' and (bt.matched_payment_id is not null or bt.category = 'SUPPLIER'))
             or (bt.direction = 'CREDIT' and bt.category <> 'INTERNAL'))
           /* الردّ صادر ووارد بالمبلغ نفسه — وما لا نظير لمبلغه في الاتّجاه الآخر لا يكون ردّاً (findReversals) */
           and bt.amount_minor in (
             select amount_minor from bank_transactions where amount_minor > 100
              group by amount_minor having count(distinct direction) = 2
           )
      `),
  ]), late]);


  const [counts] = (
    q0
  ).rows;

  const vatEvidence = (
    q1
  ).rows.map<AttentionEvidence>((r) => ({
    label: String(r.invoice_number),
    sub: `${r.name_ar ?? "—"} · ${isoDay(new Date(r.invoice_date as string))}`,
    amountMinor: Number(r.vat_minor),
    /*
      «بعضهم ما عندهم ضريبة، أو ما سجّلوا ضريبتي وتعدّلت» (أحمد) — فالإصلاحُ
      لكلّ فاتورةٍ في موضعها: رقمُنا الضريبيّ يُكتب إن صُحّحت الفاتورة، أو
      الضريبةُ صفرٌ إن لم يكن المورّدُ مسجَّلاً — والخادمُ يعيد اشتقاق الحال.
    */
    href: invoiceHref(String(r.id), "tax"),
    signalKey: vatRiskKey(String(r.id), Number(r.vat_minor)),
  }));

  const unknownEvidence = (
    q2
  ).rows.map<AttentionEvidence>((r) => ({
    label: String(r.invoice_number),
    sub: String(r.name_ar ?? "—"),
    amountMinor: Number(r.total_minor),
    /* كلُّ دليلٍ يفتح فاتورتَه — وفيها «أعد قراءة المستند» */
    href: invoiceHref(String(r.id), "tax"),
  }));

  /*
    المتأخّر بالمورّد لا بالفاتورة — والمصدر الذي يقول «عليك» في كلّ شاشة.
    كان يُجمع ما بقي على الفواتير القديمة بلا خصم رصيدنا عند المورّد ولا
    عتبة الهللة، فيقول «مستحقّ عليك» عن مالٍ دفعناه.
  */
  const overdue = q3;
  const overdueMinor = overdue.reduce((s, r) => s + r.owedMinor, 0);
  const overdueSuppliers = overdue.slice(0, 10).map<AttentionEvidence>((r) => ({
    label: r.nameAr,
    sub: r.creditMinor > 0 && r.owedMinor < r.overdueOpenMinor
      ? `أقدم دين منذ ${countNounGen(r.oldestDays, DAY)} · بعد خصم رصيدك عنده ${formatRiyalsDisplay(r.creditMinor)}`
      : `أقدم دين منذ ${countNounGen(r.oldestDays, DAY)}`,
    amountMinor: r.owedMinor,
  }));

  // مورّدون لهم فواتير ولم يصل كشفهم عن الشهر المنقضي — المصدر نفسه الذي تقرؤه /statements?missing=1
  const missingStatementRows = q4;
  const missingStatements = missingStatementRows.slice(0, 8).map((r) => r.nameAr);

  const noContractRows = (
    q5
  ).rows;
  const noContract = noContractRows.map((r) => String(r.name_ar));

  /*
   * ارتفاعاتُ الأسعار: ما أكّدته فاتورتان فأكثر ولا يفسّره غيرُ السعر (الضريبة، أو وحدةٌ
   * قُرئت خطأ)، ٥٪ فأكثر، ووقع في آخر ١٢٠ يوماً — `lib/price-watch.ts`. كان يقارن آخرَ
   * سطرين فيصير بندا فاتورةٍ واحدة بسعرين، أو قراءةٌ خاطئةٌ واحدة، «ارتفاعاً».
   * والمقارنة داخل المورّد الواحد عمداً — الانتقال من مورّد غالٍ إلى رخيص ليس «انخفاض سعر».
   */
  /* «علمتُ» على صنفٍ يُخرجه من البند حتى يرتفع سعرُه ثانيةً (`priceDecisionCovers`) */
  /*
    كلُّ القرارات لا بادئاتٌ مسمّاة: كانت ثلاثاً (price-rise · statement-gap · statement-missing)، فما
    أُسكت من «إشعارٍ دائن» أو «سدادٍ لم يقيّده» أو «كمّيّةٍ قُرئت خطأً» يُحفظ ولا يُطبَّق — عاد إشعارُ
    أفال المستردّ بعد أن أُسكت بسببه (٢٣ نوفمبر ٢٠٢٦). والجدولُ صغير: صفٌّ لكلّ قرار.
  */
  const silenced = silencedKeys((silencedRows).rows, todayInRiyadh());
  const silencedPrices = [...silenced].filter((k) => k.startsWith("price-rise:"));
  const supplierNames = new Map((supplierNameRows).map((r) => [r.id, r.name]));
  const recentFrom = addDays(today, -PRICE_RISE_RECENT_DAYS);
  const rises = trackPrices(q6, today)
    .flatMap((item) => {
      const s = item.state;
      if (!isRealMove(s) || s.deltaBp < PRICE_RISE_FLOOR_BP || s.sinceDay < recentFrom) return [];
      const key = priceRiseKey(item.supplierId, item.normalized, s.toMinor);
      if (silencedPrices.some((k) => priceDecisionCovers(k, key))) return [];
      return [{ item, s, annual: annualImpactMinor(item, s.fromMinor, s.toMinor) }];
    })
    .sort((a, b) => (b.annual ?? 0) - (a.annual ?? 0) || (b.s.toMinor - b.s.fromMinor) - (a.s.toMinor - a.s.fromMinor))
    .slice(0, 10);

  const priceRises = rises.map<AttentionEvidence>(({ item, s }) => ({
    label: item.displayName.slice(0, 40),
    sub: `${supplierNames.get(item.supplierId) ?? "—"} · ${formatRiyalsDisplay(s.fromMinor)} ← ${formatRiyalsDisplay(s.toMinor)}`,
    amountMinor: s.toMinor - s.fromMinor,
    signalKey: priceRiseKey(item.supplierId, item.normalized, s.toMinor),
  }));
  /* الارتفاعاتُ نفسُها بأرقامها — لمسؤول المشتريات في رابطه (`purchase-alerts.ts`) */
  const priceMoves = rises.map(({ item, s }) => ({
    key: priceRiseKey(item.supplierId, item.normalized, s.toMinor), itemName: item.displayName,
    supplierName: supplierNames.get(item.supplierId) ?? "مورّد غير معروف", fromMinor: s.fromMinor, toMinor: s.toMinor,
  }));
  /* الأثرُ ممّا عُرفت كمّيّتُه وحده — المجهولُ لا يُجمع صفراً ولا يُخترع */
  const priceRiseAnnualMinor = rises.reduce((sum, r) => sum + (r.annual ?? 0), 0);

  /*
    فجوات التغطية — تُحسب من فترات الاستيرادات نفسها.

    وكانت تُحسب عند الاستيراد وحده ثمّ تُنسى: تُعرَض في شاشة النتيجة
    مرّةً ولا يبقى منها أثر. فمن استورد كشفاً ناقصاً في أغسطس لا يذكّره
    شيءٌ في سبتمبر.
  */
  const periods = (
    q7
  ).rows
    .filter((r): r is { start: string; end: string } => r.start !== null && r.end !== null);

  const coverage = periods.length > 0 ? analyzeCoverage(periods) : null;
  const bankLastDay = coverage?.to ?? null;
  const bankStaleDays = bankLastDay ? daysSinceRiyadh(bankLastDay) : null;
  const gaps = coverage?.gaps ?? [];

  const bankGapRanges = gaps.slice(0, 8).map<AttentionEvidence>((g) => ({
    label: `${g.start} ← ${g.end}`,
    sub: `${countNoun(g.days, DAY)} بلا كشف`,
  }));

  /*
    معادلة الكشف على المدى المغطّى كلِّه.
    والمجهول يبقى `null` — لا صفراً؛ فالصفر هنا يقول «الحساب مضبوط»
    وهو لا يُعلم.
  */
  const [totals] = (
    q8
  ).rows;

  /*
    أوّلُ افتتاحيٍّ وآخرُ ختاميٍّ لكلّ حساب — لا جمعُ أرصدة الشهور كلِّها.
    الجمعُ لا يصحّ إلّا إن سُجّلت الشهور متّصلةً، فشهرٌ واحدٌ ناقصٌ كان
    يُظهر صافيَه فرقاً حرجاً في «رصيد البنك لا يطابق».
  */
  const balances = monthBalances(q9.rows.map((p) => ({
    bankAccountId: p.account, periodStart: String(p.ps), periodEnd: String(p.pe),
    openingMinor: p.opening === null ? null : Number(p.opening),
    closingMinor: p.closing === null ? null : Number(p.closing),
    reviewed: Boolean(p.reviewed),
  })));

  const balance = checkBalance({
    openingMinor: balances.openingMinor,
    closingMinor: balances.closingMinor,
    creditsMinor: Number(totals?.credits ?? 0),
    debitsMinor: Number(totals?.debits ?? 0),
  });

  /*
    السدادُ المزدوج — مالٌ خرج مرّتين في اليوم نفسه لجهةٍ واحدة.

    ويُقرأ من الحركات كلِّها لا من كشفٍ يُستورَد الآن: كان يُحسَب لحظةَ
    الاستيراد ويُعرَض في نتيجته، فيضيع بإغلاقها. ومن يفتح النظام بعد
    شهر لا يجد له أثراً — وقد خرج المال.
  */
  const outgoing = (
    q10
  ).rows;

  /*
    دفعاتٌ لا فاتورةَ تفسّرها — السؤال الأسبوعيّ الذي كان يُراجَع بيد.
    والاستعلام في `supplier-followups.service` يقرؤه التنبيه والصفحة التي
    يفتحها (/suppliers?unbacked=1)، فلا يفترق العدّان (BTN-110).
  */
  const unbacked = q11;

  const doublePaidAll = findDoublePaid(outgoing.map((r): DoublePaidTx => ({
    id: r.id,
    valueDate: new Date(r.value_date),
    amountMinor: Number(r.amount_minor),
    direction: "DEBIT",
    description: r.description,
    beneficiaryRaw: r.beneficiary_raw,
    category: r.category,
    operationRef: r.operation_ref,
  })));

  /*
    قرارُ الإنسان يُقرأ قبل العدّ (SCN-104). كان البند حرجاً دائماً لا
    يُغلَق: «استُردّ» و«ليس ازدواجاً» يُخرجانه، و«طالبتُ» يُبقيه بندٌ
    أهدأ — فالمال لم يعد بعد، ونسيانُه بعد المطالبة ضياعٌ ثانٍ.
  */
  const resolutions = (
    q12
  ).rows;
  const doublePaidSplit = partitionDoublePaid(
    doublePaidAll,
    new Map(resolutions.map((r) => [r.key, r.decision])),
  );
  const doublePaid = doublePaidSplit.open;

  /*
    ازدواج المصروف — يُكشَف ولا يُحذَف.

    والكشف في `lib/expenses.ts` دالّةً خالصة، وهي التي تستثني ما اختلف
    أثرُه: حركتان بنكيّتان مختلفتان حدثان لا حدث.
  */
  const expenseRows = (
    q13
  ).rows.map<Expense>((r) => ({
    id: String(r.id),
    periodMonth: String(r.period_month),
    occurredOn: String(r.occurred_on),
    category: r.category as Expense["category"],
    label: String(r.label),
    amountMinor: Number(r.amount_minor),
    source: r.source as Expense["source"],
    bankTransactionId: r.bank_transaction_id ? String(r.bank_transaction_id) : null,
  }));

  const dupExpenses = findDuplicateExpenses(expenseRows);

  /* ── حركاتٌ يتناقض قرارُها ومالُها — `detectAnomalies` موصولةً أخيراً ── */
  const anomalyRows = (
    q14
  ).rows;
  const anomalies = anomalyRows.flatMap((r) =>
    detectAnomalies({
      classified: true,
      hasCandidate: true,
      decided: r.lifecycle === "CONFIRMED" || r.lifecycle === "POSTED",
      posted: r.matched_payment_id !== null,
      ignored: r.match_status === "IGNORED",
    }).map((a) => ({ r, a })),
  );

  /*
    ── سدادُ مورّدٍ رُدّ ──

    الصادرُ لمورّدٍ (مصنَّفاً أو مقيَّداً دفعةً) والواردُ بالمبلغ نفسه بعده
    في أربعة عشر يوماً. ويُقصَر على ما فوق الريال: بغير هذا القيد التقط
    على البيانات الحقيقيّة هللةَ ضريبةٍ في نقاط البيع ولا شيء غيرها.
  */
  const bounceRows = (
    q15
  ).rows;
  /* ما حسمه إنسان («ارتدّت» · «ليست ردّاً») لا يعود بنداً */
  const bounceDecided = new Set(resolutions.filter((r) => r.key.startsWith("bounce:")).map((r) => r.key));
  const bounced = findReversals(bounceRows.map((r) => ({
    id: r.id,
    valueDate: new Date(`${r.value_date}T12:00:00Z`),
    amountMinor: Number(r.amount_minor),
    direction: r.direction,
    party: r.party,
  }))).filter((b) => !bounceDecided.has(reversalKey(b.outgoing.id, b.incoming.id)));
  const supplierOfTx = new Map(bounceRows.map((r) => [r.id, r.supplier]));

  /*
    ── فواتيرُ أُرشفت ولم تُقيَّد ──
    والنسخةُ تُعرف برقمها المقروء مقيَّداً لمورّدها نفسه — فيُقال «ارفضها» لا «قيّدها».
  */
  const unrecordedRows = (unrecorded).rows;

  /* كشوفُ المورّدين مقابلَ سداداتنا — تُقرأ مرّةً لبندين (ما لم يقيّده هو، وما لم نقيّده نحن) */
  
  return {
    unrecordedInvoices: unrecordedRows.map((r) => {
      const minor = r.total_text ? parseRiyals(r.total_text) : null;
      return {
        label: (r.supplier ?? r.file_name).slice(0, 45),
        /* الرقمُ نفسُه بمبلغٍ آخر فاتورةٌ أعاد المورّدُ إصدارَها — لا نسخة */
        sub: r.twin && minor !== null && r.twin_total !== null && Number(r.twin_total) !== minor
          ? `فاتورة مصحّحة للفاتورة ${r.twin} (${formatRiyalsDisplay(Number(r.twin_total))} ← ${formatRiyalsDisplay(minor)}). استبدل بها الفاتورة المسجّلة`
          : r.twin
          ? `نسخة من الفاتورة ${r.twin} المسجّلة، فارفضها`
          : `${r.file_name.slice(0, 40)}: سجّلها من ملفها`,
        amountMinor: minor ?? undefined,
        href: documentHref(r.id, "fix"),
      };
    }),
    bouncedPayments: bounced.map((b) => ({
      label: supplierOfTx.get(b.outgoing.id) ?? (b.outgoing.party ?? "حوالة").slice(0, 45),
      sub: `خرجت ${formatDay(b.outgoing.valueDate)} · عادت بعد ${countNounGen(b.daysApart, DAY)}${
        b.samePartyEvidence ? " من الطرف نفسه" : " (الطرف غير مطابق)"
      }`,
      amountMinor: b.outgoing.amountMinor,
      href: txHref(b.outgoing.id),
    })),
    bouncedPaymentMinor: bounced.reduce((s, b) => s + b.outgoing.amountMinor, 0),
    firstBouncedTransactionId: bounced[0]?.outgoing.id ?? null,
    lifecycleAnomalies: anomalies.map(({ r, a }) => ({
      label: (r.description ?? "حركة").slice(0, 45),
      sub: `${r.value_date} · ${a.detail}`,
      amountMinor: Number(r.amount_minor),
    })),
    lifecycleAnomalyMinor: anomalies.reduce((s, { r }) => s + Number(r.amount_minor), 0),
    firstAnomalyTransactionId: anomalies[0]?.r.id ?? null,
    duplicateExpenses: dupExpenses.length,
    duplicateExpenseAmountMinor: dupExpenses.reduce((s, d) => s + d.amountMinor, 0),
    duplicateExpenseEvidence: dupExpenses.slice(0, 6).map<AttentionEvidence>((d) => ({
      label: d.label.slice(0, 45),
      sub: `${d.occurredOn} · ${d.sources.join(" + ")}`,
      amountMinor: d.amountMinor,
    })),
    bankGapDays: gaps.reduce((sum, g) => sum + g.days, 0),
    bankGapRanges,
    bankBalanceDifferenceMinor: balance.differenceMinor,
    bankLastDay,
    bankStaleDays,
    vatReturnsDue: vatDue,
    yearEnd,
    vatCashUnentered,
    customerRefundsUnchosen: customerRefunds,
    openBlockers: Number(counts?.open_blockers ?? 0),
    pendingDocuments: Number(counts?.pending_docs ?? 0),
    newest: {
      documents: text(counts?.newest_doc), captures: text(counts?.newest_capture), heldRows: text(counts?.newest_held),
      unclassified: text(counts?.newest_unclassified), withoutLines: text(counts?.newest_no_lines),
      misplaced: misplaced.rows[0]?.since ?? null, missingFiles: missingFiles.rows[0]?.since ?? null,
    },
    teamCaptures: Number(counts?.team_captures ?? 0),
    /*
      كان هنا صفرٌ مكتوبٌ بيد، وتعليقٌ يحيل إلى صفحة البنك — وصفحةُ
      البنك لا تحسبه أيضاً. فالبندُ لم يظهر مرّةً واحدة، والشاشةُ تقول
      ضمناً «لا سداد مزدوج» وهي دعوى لم تُفحَص. **والصفرُ المكتوب أسوأ
      من الفراغ**، لأنّه يُقرأ جواباً.
    */
    duplicatePayments: doublePaid.length,
    duplicatePaymentsDistinct: doublePaid.filter((g) => g.distinctOperations).length,
    duplicatePaymentAmountMinor: recoverableMinor(doublePaid),
    duplicatePaymentEvidence: doublePaid.slice(0, 6).map(doublePaidEvidence),
    duplicatePaymentsClaimed: doublePaidSplit.claimed.length,
    duplicatePaymentClaimedMinor: recoverableMinor(doublePaidSplit.claimed),
    duplicatePaymentClaimedEvidence: doublePaidSplit.claimed.slice(0, 6).map(doublePaidEvidence),
    notTaxValidCount: Number(counts?.not_valid ?? 0),
    vatAtRiskMinor: Number(counts?.vat_at_risk ?? 0),
    vatAtRiskEvidence: vatEvidence,
    unknownTaxCount: Number(counts?.unknown_tax ?? 0),
    unknownTaxEvidence: unknownEvidence,
    overdueMinor,
    overdueSuppliers,
    unclassifiedBankTx: Number(counts?.unclassified ?? 0),
    heldBankRows: Number(counts?.held_rows ?? 0),
    unclassifiedBankAmountMinor: Number(counts?.unclassified_amount ?? 0),
    statementMissing: (statementMissing)
      .map((m) => ({ ...m, key: statementMissingKey(m.slug, m.ref, m.day, m.amountMinor) }))
      .filter((m) => !silenced.has(m.key)),
    /* شهرٌ فيه فواتير قبل آخر شهرٍ مقفل وهو مفتوح — يُكتب فيه بصمتٍ وما بعده مختوم */
    monthsLeftOpen: (monthsLeftOpen).rows.map((r) => r.m),
    /*
      ما قيّده المورّدُ في كشفه دائناً ولا نعرفه — إشعارٌ دائن (مالٌ لك عنده) أو سدادٌ لم نسجّله. وُجد
      في «أفال»: إشعارُ ١٬٩٩٨٫٧٠ «Reversal of INV/2026/00080» يظهر في صفحة المورّد وحدها.
    */
    /*
      بندٌ سعرُ وحدته ضعفا المعتاد عند مورّده للصنف نفسه أو نصفُه — قراءةٌ خاطئة للكمّيّة أو الوحدة
      على الأرجح: نادك «٦ × ٢٢٫٧٥» وهي ١٥ عبوةً بـ٩٫١٠. كان يُرى في «تحليل الأسعار» وحده. وفي
      الأشهر المفتوحة وحدها — المقفلُ لا يُصحَّح فيه شيء.
    */
    qtyMisreads: mergeQtyMisreads(
      (qtyMisreads).rows
        .map((r) => ({ lineId: r.id, invoiceId: r.invoice_id, invoiceNumber: r.invoice_number, supplierName: r.supplier, description: r.description, unitMinor: Number(r.up), usualMinor: Number(r.med), key: qtyOutlierKey(r.id) }))
        .filter((r) => !silenced.has(r.key)),
      lineReview.qtySuspects,
    ),
    /* صيغةُ اسمٍ لم تُربَط لصنفٍ معروف عند المورّد نفسه (`lib/inventory/line-review.ts`) */
    itemMisreads: lineReview.nameMisreads.map((m) => ({
      supplierProductId: m.supplierProductId, supplierName: m.supplierName, fromName: m.fromName, intoName: m.intoName, intoProductName: m.intoProductName,
      valueMinor: m.valueMinor, key: m.key,
    })),
    /*
      صنفٌ يُشترى ولا يصرفه فودكس عند البيع: منتجُه أو إضافتُه في فودكس بلا مكوّنات، فجردُه
      لا ينقص أبداً ومقارنةُ الاستهلاك عمياءُ عنه. وُجد يدوياً (٢٣ نوفمبر ٢٠٢٦): الكيكُ والكوكيز والماء
      والحليبُ النباتيّ — ١٨ ألف ريال في ستّين يوماً. ولا يُقال إلّا وصرفُ فودكس حيٌّ (قرأناه هذا الأسبوع).
    */
    foodicsUnconsumed: (foodicsUnconsumed).rows
      .map((r) => ({ productId: r.id, name: r.name, boughtMinor: Number(r.bought), invoices: Number(r.invoices), key: foodicsUnsoldKey(r.id) }))
      .filter((r) => !silenced.has(r.key)),
    statementCreditUnrecorded: settlements
      .flatMap((r) => r.comparison.theirsOnly.map((t) => ({
        supplierName: r.supplierName, slug: r.slug, day: t.line.day, ref: t.line.ref, amountMinor: t.line.amountMinor,
        creditNote: t.kind === "CREDIT_NOTE", key: statementCreditKey(r.statementId, t.line.day, t.line.amountMinor),
      })))
      .filter((c) => !silenced.has(c.key))
      .sort((a, b) => b.amountMinor - a.amountMinor),
    statementPaidMissing: settlements
      .flatMap((r) => r.comparison.oursOnly.filter((p) => !p.isCreditNote).map((p) => ({
        supplierName: r.supplierName, slug: r.slug, paymentId: p.paymentId, day: p.day,
        amountMinor: p.amountMinor, method: p.method, periodTo: r.periodTo,
        key: statementPaidKey(p.paymentId, r.statementId),
      })))
      .filter((p) => !silenced.has(p.key))
      .sort((a, b) => b.amountMinor - a.amountMinor),
    statementGaps: (statementGaps)
      .map((g) => ({ ...g, key: statementGapKey(g.slug, g.day, g.theirsMinor, g.oursMinor) }))
      .filter((g) => !silenced.has(g.key)),
    /* المانعُ المفتوح باسمه وموضعه — كان عدداً يُحيل إلى «تنتظر المراجعة» والمستندُ مؤرشف */
    openBlockerEvidence: (openBlocker).rows
      .map((r) => ({
        label: r.file_name.slice(0, 60),
        sub: r.message,
        href: r.invoice_id ? invoiceHref(r.invoice_id) : documentHref(r.doc_id),
        issueId: r.id,
      })),
    misplacedFiles: (misplaced).rows
      .map((r) => ({ label: r.file_name.slice(0, 50), sub: r.message.replace(/^«[^»]*» /, ""), href: documentHref(r.id) })),
    /*
      وفاتورتُه إن كانت له — وما خُصّص لها: ملفٌّ حُذف لأنّه مكرّر أو استُبدل يبقى قيدُه بسداده
      (أحمد، ٢٥ أكتوبر)، فالسطرُ يفتح «حذف القيد» على صفحتها.
    */
    missingFiles: (missingFiles).rows
      .map((r) => ({
        label: r.file_name.slice(0, 50),
        sub: r.message.replace(/^«[^»]*» /, "") + (Number(r.allocated ?? 0) > 0 ? " وعليها سداد مسجّل." : ""),
        href: r.invoice_id ? `${invoiceHref(r.invoice_id)}?act=remove#remove` : documentHref(r.id),
        ...(Number(r.allocated ?? 0) > 0 ? { amountMinor: Number(r.allocated) } : {}),
        removable: Boolean(r.invoice_id),
      })),
    /*
      فاتورةٌ تاريخُها بعد اليوم — قراءةٌ أخطأت اليومَ والشهر (نادك «١٠ نوفمبر» في ٢٥ أكتوبر).
      كانت لا يراها شيء: تفتح شهراً قادماً للإقفال، وتقول «آخر تعامل» بيومٍ لم يأتِ.
    */
    futureInvoices: (futureInvoices).rows
      .map((r) => ({
        label: `${r.name_ar} · ${r.invoice_number}`,
        sub: `بتاريخ ${formatDay(r.day)}`,
        href: `${invoiceHref(r.id)}?act=fix#fix`,
        amountMinor: Number(r.total_minor),
      })),
    suppliersMissingStatement: missingStatements,
    suppliersMissingStatementCount: missingStatementRows.length,
    suppliersWithoutContract: noContract,
    suppliersWithoutContractEvidence: noContractRows.map((r) => ({
      label: String(r.name_ar),
      sub: Number(r.unbacked) > 0 ? "دفعتَ له بلا فاتورة، والعقد هو المستند" : "لا توجد دفعات بلا مستند",
      amountMinor: Number(r.unbacked) > 0 ? Number(r.unbacked) : undefined,
    })),
    invoicesWithoutLines: Number(counts?.no_lines ?? 0),
    unbackedPaymentCount: unbacked.length,
    unbackedPaymentMinor: unbacked.reduce((n, r) => n + r.unbackedMinor, 0),
    unbackedPaymentEvidence: unbacked.slice(0, 6).map((r) => ({
      label: r.supplierName ?? "بلا مورّد",
      sub: `${r.paidOn} · من أصل ${formatRiyalsDisplay(r.amountMinor)}`,
      amountMinor: r.unbackedMinor,
    })),
    priceRises,
    priceMoves,
    // الزيادة × ما اشتُري فعلاً في آخر سنة — الحسابُ في الاستعلام أعلاه
    priceRiseAnnualMinor,
  };
}

function doublePaidEvidence(g: DoublePaidGroup): AttentionEvidence {
  return {
    label: g.payee,
    sub: `${g.day} · ${countNoun(g.transactions.length, TIME)}`
      + (g.distinctOperations ? " · بمراجع سداد مختلفة" : " · بلا مرجع يميّز بينهما"),
    amountMinor: g.excessMinor,
  };
}

/**
 * ردودُ العملاء التي لم يختَرها صاحبُها في إقرارٍ لم يُقدَّم.
 *
 * مرّت أربعةُ أيّامٍ على الحوالة (`SETTLEMENT_TAIL_DAYS`) فوصلت تسويةُ مبلغها، وربعُها غيرُ مقدَّم — فالاختيارُ ممكن.
 * ولا يُحفَظ في `vat_tx_choices` اختيارٌ يوافق الأصلَ («لا تُخصم»)، فمن قرّر ألّا يخصم يضغط «علمت».
 */
async function unchosenCustomerRefunds(): Promise<NonNullable<AttentionFacts["customerRefundsUnchosen"]>> {
  const rows = (await db.execute<{ id: string; day: string; amount_minor: number; who: string | null }>(sql`
    select bt.id, to_char(bt.value_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD') as day, bt.amount_minor, cp.display_name as who
      from bank_transactions bt
      left join vat_tx_choices c on c.bank_transaction_id = bt.id
      left join counterparties cp on cp.id = bt.counterparty_id
     where bt.category::text = 'CUSTOMER_REFUND' and bt.direction = 'DEBIT' and coalesce(c.included, false) = false
       and (bt.value_date at time zone 'Asia/Riyadh')::date <= ${addDays(todayInRiyadh(), -SETTLEMENT_TAIL_DAYS)}::date
     order by bt.value_date desc
     limit 20`)).rows;
  if (rows.length === 0) return [];
  const filed = new Set((await db.execute<{ k: string }>(sql`select period_key as k from vat_filings where voided_at is null`)).rows.map((r) => r.k));
  return rows
    .map((r) => ({ id: r.id, label: (r.who ?? "مستفيد غير معروف").slice(0, 45), day: r.day, amountMinor: Number(r.amount_minor), periodKey: periodKey(quarterOfMonth(r.day.slice(0, 7))) }))
    .filter((r) => !filed.has(r.periodKey));
}

/** إقرارُ الربع المنقضي إن لم يُسجَّل تقديمُه وفي الربع حركةُ بنك — وإلّا `null`. */
async function vatReturnsDue(): Promise<NonNullable<AttentionFacts["vatReturnsDue"]>> {
  const due = await loadUnfiledPastQuarters();
  return Promise.all(due.map(async (q) => {
    const deadline = filingDeadline(q);
    const paid = await loadTaxPaymentEvidence(q);
    return {
      periodKey: periodKey(q), label: quarterLabel(q), deadline, daysLeft: -daysSinceRiyadh(deadline),
      paid,
    };
  }));
}
