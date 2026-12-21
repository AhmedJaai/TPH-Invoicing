/**
 * ما تقرؤه صفحةُ «حركة البنك» — قراءةٌ وحدها، لا كتابة.
 *
 * نُقلت الاستعلاماتُ من الصفحة إلى هنا كي تبقى الصفحةُ ترتيباً لما يُعرَض.
 * والشروطُ كما كانت حرفاً بحرف: طابورُ الصفحة يبدأ من `pendingDecision()`
 * نفسِه الذي يعدّ به «يحتاج قرارك»، والتجميعُ بـ`groupByIdentity` نفسِه
 * الذي يتحقّق به الخادمُ قبل الكتابة — فما تراه الشاشةُ مجموعةً يراه
 * الخادمُ مجموعة.
 */
import { and, asc, desc, eq, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { alertResolutions, bankTransactions, suppliers } from "@/db/schema";
import { pendingDecision } from "@/lib/bank/pending";
import { toCanonical, type CanonicalTransaction } from "@/lib/bank/canonical";
import { groupByIdentity } from "@/lib/bank/pattern";
import type { TxCategory } from "@/lib/bank/rules";
import type { LedgerSearch } from "@/lib/bank/ledger-search";
import { hasLedgerFilters, type LedgerFilters } from "@/lib/bank/ledger-filters";
import { LEDGER_RECENT, ledgerPages, ledgerWindow } from "@/lib/bank/ledger-window";
import { findDoublePaid, partitionDoublePaid, type DoublePaidTx } from "@/lib/bank/double-paid";
import { SETTLED_TOLERANCE_MINOR } from "@/lib/supplier-balances";
import { loadSupplierBalances } from "@/services/supplier-balance.service";
import type { QueueGroup, QueueItem, QueueReason } from "@/components/reconcile-queue";
import type { MatchExplanation } from "@/components/match-explain";
import { isoDay } from "@/lib/riyadh-time";

/* ─────────────────────────── التغطية ─────────────────────────── */

export interface BankCoverage {
  txCount: number;
  firstDay: string | null;
  lastDay: string | null;
  /** إيداعاتُ الشبكة — من أين يدخل المال، لا «مبيعات». */
  settledMinor: number;
  /** فواتيرُ مفتوحة — لمدخل «طريقة سداد أخرى» تحت الاستيراد. */
  openInvoices: number;
}

export async function loadBankCoverage(): Promise<BankCoverage> {
  const r = (await db.execute<Record<string, unknown>>(sql`
    select
      (select count(*)::int from bank_transactions)                                as tx,
      (select to_char(min(value_date), 'YYYY-MM-DD') from bank_transactions)       as first_day,
      (select to_char(max(value_date), 'YYYY-MM-DD') from bank_transactions)       as last_day,
      (select coalesce(sum(amount_minor),0)::bigint from bank_transactions
        where direction = 'CREDIT' and category = 'POS_SETTLEMENT')               as settled,
      (select count(*)::int from invoices i
        where i.total_minor > coalesce((select sum(pa.amount_minor)::int
          from payment_allocations pa where pa.invoice_id = i.id), 0) + ${SETTLED_TOLERANCE_MINOR}) as open
  `)).rows[0] ?? {};
  return {
    txCount: Number(r.tx ?? 0),
    firstDay: r.first_day ? String(r.first_day) : null,
    lastDay: r.last_day ? String(r.last_day) : null,
    settledMinor: Number(r.settled ?? 0),
    openInvoices: Number(r.open ?? 0),
  };
}

/* ─────────────────────────── الأدلّة ─────────────────────────── */

/**
 * أدلّةُ المطابقة من عمود JSON — تُقرأ حقلاً حقلاً لا بـ`as`.
 * ما لم يكن بالشكل المتوقَّع يسقط، ولا يُعرَض نصٌّ ليس نصّاً.
 */
export function readEvidence(v: unknown): MatchExplanation["evidence"] {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const strings = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : undefined);
  return {
    تصنيف: typeof o["تصنيف"] === "string" ? o["تصنيف"] : undefined,
    مستفيد: strings(o["مستفيد"]),
    مطابقة: strings(o["مطابقة"]),
    درجةالمستفيد: typeof o["درجةالمستفيد"] === "number" ? o["درجةالمستفيد"] : undefined,
  };
}

/* ─────────────────────────── الطابور ─────────────────────────── */

export interface BankQueue {
  groups: QueueGroup[];
  /** معرّفاتُ ما في طابور هذه الصفحة — ليقول السجلُّ «في الطابور أعلاه». */
  queuedIds: Set<string>;
  suppliers: { id: string; nameAr: string; slug: string; folder: string | null }[];
}

export async function loadBankQueue(): Promise<BankQueue> {
  const [supplierRows, balances, pending] = await Promise.all([
    db.select({ id: suppliers.id, nameAr: suppliers.nameAr, slug: suppliers.slug, folder: suppliers.driveFolderName })
      .from(suppliers).where(eq(suppliers.isActive, true)).orderBy(asc(suppliers.nameAr)),

    /*
      ما على كلّ مورّد الآن — ليُعرَض قبل السداد على حسابه لا بعده، ومن
      المصدر الواحد لـ«عليك».
    */
    loadSupplierBalances(db),

    db.select({
      id: bankTransactions.id,
      valueDate: bankTransactions.valueDate,
      amountMinor: bankTransactions.amountMinor,
      direction: bankTransactions.direction,
      description: bankTransactions.description,
      beneficiaryRaw: bankTransactions.beneficiaryRaw,
      matchEvidence: bankTransactions.matchEvidence,
      matchOutcome: bankTransactions.matchOutcome,
      matchDisposition: bankTransactions.matchDisposition,
      supplierId: bankTransactions.supplierId,
      transactionType: bankTransactions.transactionType,
    })
      .from(bankTransactions)
      /*
        الأساسُ مشتركٌ مع «يحتاج قرارك» — `pendingDecision()` — وما بعده
        خاصٌّ بهذه الشاشة: الجهةُ المجهولة، وسدادُ المورّد الذي لم يُعرَف
        مورّدُه أو وقف عند ترجيح. والأساسُ يُستدعى ولا يُنسَخ.
      */
      .where(sql`${pendingDecision()}
        and (
          ${bankTransactions.category} = 'UNKNOWN'
          or (${bankTransactions.category} = 'SUPPLIER' and (
                ${bankTransactions.supplierId} is null
                or ${bankTransactions.matchDisposition} in ('SUGGEST','REVIEW')
             ))
        )`)
      .orderBy(desc(bankTransactions.amountMinor))
      /* الوحدةُ المجموعةُ لا الحركة: ستّون حركةً قد تكون ثماني مجموعات */
      .limit(400),
  ]);

  const supplierName = new Map(supplierRows.map((s) => [s.id, s.nameAr]));
  const outstanding = new Map(balances.filter((b) => b.owedMinor > 0).map((b) => [b.supplierId, b.owedMinor]));

  type Row = (typeof pending)[number];

  /** يترجم ما قرّره المحرّك إلى سببٍ يُقرأ. */
  function reasonOf(t: Row): QueueReason {
    if (t.matchOutcome === "PARTIAL_PAYMENT") return "PARTIAL_PAYMENT";
    if (t.matchOutcome === "OVERPAYMENT") return "OVERPAYMENT";
    if (t.matchOutcome === "AMOUNT_MISMATCH") return "AMOUNT_MISMATCH";
    /* «المورّد معروف ولا فاتورة» سببٌ قائم بذاته لا «مرشّحان متقاربان» */
    if (t.matchOutcome === "KNOWN_SUPPLIER_NO_INVOICE") return "KNOWN_SUPPLIER_NO_INVOICE";
    if (t.matchDisposition === "SUGGEST") return "SUGGESTED";
    if (t.supplierId === null) return "UNKNOWN_ENTITY";
    return "CLOSE_CANDIDATES";
  }

  /*
    الحركة تُحوَّل مرّةً واحدة، ويُقرأ منها العرضُ والتجميع معاً. و`beneficiary_raw`
    ملوَّثٌ في الصفوف القديمة باسم المورّد الذي طابقه نظامُنا — فلا يُعرَض خاماً.
  */
  const canonical = new Map(pending.map((t) => [t.id, canonicalOf(t)]));

  const toItem = (t: Row): QueueItem => {
    const ev = readEvidence(t.matchEvidence);
    return {
      id: t.id,
      date: isoDay(t.valueDate),
      amountMinor: t.amountMinor,
      direction: t.direction,
      description: (t.description ?? "").slice(0, 160),
      beneficiaryRaw: canonical.get(t.id)?.beneficiary ?? null,
      reason: reasonOf(t),
      guessName: t.supplierId ? supplierName.get(t.supplierId) ?? null : null,
      guessKind: null,
      why: [ev?.تصنيف, ...(ev?.مستفيد ?? []), ...(ev?.مطابقة ?? [])]
        .filter((x): x is string => Boolean(x))
        .slice(0, 4),
    };
  };

  const { groups: rawGroups, ungrouped } = groupByIdentity(
    pending,
    (t) => canonical.get(t.id)!,
    (t) => t.amountMinor,
  );

  const titleOf = (t: Row) =>
    canonical.get(t.id)?.beneficiary?.trim()
    || (t.description ?? "").trim().slice(0, 70)
    || "بلا وصف";

  const groups: QueueGroup[] = [
    ...rawGroups.map((g) => {
      const items = g.items.map(toItem);
      const supplierIds = new Set(g.items.map((t) => t.supplierId));
      const only = supplierIds.size === 1 ? [...supplierIds][0] : null;
      return {
        key: g.key,
        identityLabel: g.identity.label,
        title: titleOf(g.items[0]),
        totalMinor: g.totalMinor,
        items,
        guessName: only ? supplierName.get(only) ?? null : null,
        why: items[0]?.why ?? [],
        supplierId: only,
        supplierName: only ? supplierName.get(only) ?? null : null,
        outstandingMinor: only ? outstanding.get(only) ?? 0 : undefined,
      };
    }),
    /* ما لا هويّة له يُعرَض على حدة ولا يُدسّ في مجموعة — يُحسَم وحده */
    ...ungrouped.map((t) => ({
      key: `bare:${t.id}`,
      identityLabel: "بلا هوية معروفة، يُقرَّر فيها وحدها",
      title: titleOf(t),
      totalMinor: t.amountMinor,
      items: [toItem(t)],
      guessName: t.supplierId ? supplierName.get(t.supplierId) ?? null : null,
      why: [],
    })),
  ];

  return { groups, queuedIds: new Set(pending.map((t) => t.id)), suppliers: supplierRows };
}

/* ─────────────────────────── مالٌ خرج مرّتين ─────────────────────────── */

/** ما لم يُحسَم من «مالٌ خرج مرّتين» — والحسمُ في موضعه الواحد («يحتاج قرارك»). */
export async function countOpenDoublePaid(): Promise<number> {
  const outgoing = await db.select({
    id: bankTransactions.id,
    valueDate: bankTransactions.valueDate,
    amountMinor: bankTransactions.amountMinor,
    description: bankTransactions.description,
    beneficiaryRaw: bankTransactions.beneficiaryRaw,
    category: bankTransactions.category,
    operationRef: bankTransactions.operationRef,
  })
    .from(bankTransactions)
    .where(eq(bankTransactions.direction, "DEBIT"));

  const found = findDoublePaid(outgoing.map((r): DoublePaidTx => ({ ...r, direction: "DEBIT" })));
  if (found.length === 0) return 0;
  const decisions = new Map(
    (await db.select({ key: alertResolutions.key, decision: alertResolutions.decision }).from(alertResolutions))
      .map((r) => [r.key, r.decision] as const),
  );
  const split = partitionDoublePaid(found, decisions);
  return split.open.length + split.claimed.length;
}

/* ─────────────────────────── السجلّ ─────────────────────────── */

/** ألسنةُ السجلّ — في العنوان (`?show=`) فتُحفَظ وتُشارَك. */
export const TX_VIEWS = ["out", "in", "fees", "unknown", "all"] as const;
export type TxView = (typeof TX_VIEWS)[number];

const FEE_CATEGORIES = sql`('POS_FEE','POS_VAT','BANK_FEE','BANK_VAT')`;

function viewWhere(view: TxView): SQL | undefined {
  switch (view) {
    case "out": return sql`${bankTransactions.direction} = 'DEBIT' and ${bankTransactions.category} not in ${FEE_CATEGORIES}`;
    case "in": return sql`${bankTransactions.direction} = 'CREDIT'`;
    case "fees": return sql`${bankTransactions.category} in ${FEE_CATEGORIES}`;
    case "unknown": return sql`${bankTransactions.category} = 'UNKNOWN'`;
    case "all": return undefined;
  }
}

/**
 * المرشِّحُ إلى شرط — والحالُ كما ترسمه خانةُ «الحالة» حرفاً (`StateCell`):
 * «تنتظر قرارك» من `pendingDecision()` نفسها، و«مطابَقة» ما له سدادٌ أو قرار.
 */
function filterWhere(f: LedgerFilters): SQL | undefined {
  /* يومُ الحركة بتوقيت الرياض كما يقرؤه `loadCashPosition` — لا بمنطقة الجلسة */
  const day = sql`(${bankTransactions.valueDate} at time zone 'Asia/Riyadh')::date`;
  return and(
    f.fromDay ? sql`${day} >= ${f.fromDay}::date` : undefined,
    f.toDay ? sql`${day} <= ${f.toDay}::date` : undefined,
    f.minMinor !== null ? sql`${bankTransactions.amountMinor} >= ${f.minMinor}` : undefined,
    f.maxMinor !== null ? sql`${bankTransactions.amountMinor} <= ${f.maxMinor}` : undefined,
    f.category ? sql`${bankTransactions.category} = ${f.category}` : undefined,
    f.state === "pending" ? sql`(${pendingDecision()})` : undefined,
    f.state === "matched"
      ? sql`(${bankTransactions.matchedPaymentId} is not null or ${bankTransactions.matchDisposition} is not null or ${bankTransactions.matchOutcome} = 'NOT_A_PAYMENT')`
      : undefined,
  );
}

export interface LedgerRow {
  id: string;
  valueDate: Date;
  description: string | null;
  /** اسمُ الجهة من نصّ البنك — لا من عمودٍ يكتبه نظامُنا. */
  who: string | null;
  /** المورّدُ الذي قُيّدت له دفعتُها — باسمه عندنا لا باسمه في البنك. */
  supplier: string | null;
  amountMinor: number;
  direction: "DEBIT" | "CREDIT";
  category: TxCategory;
  pending: boolean;
  match: MatchExplanation;
}

export interface Ledger {
  rows: LedgerRow[];
  /** كم في هذا اللسان والشهر — قبل القصّ. */
  total: number;
  counts: Record<TxView, number>;
  months: string[];
  /** حوالاتُ رواتب حُجبت عمّن لا يملك `payroll:view` — عددُها وحده (`lib/payroll/visibility.ts`). */
  hiddenSalary: number;
  /** الصفحةُ المعروضة من الشهر، وعددُ صفحاته (`ledger-window.ts`) — ١ و١ بلا شهر. */
  page: number;
  pages: number;
  /** كم صفّاً يُرسَم بلا شهر — لجملة «المعروض هو أحدث …». */
  recentLimit: number;
  /**
   * مع البحث أو المرشِّح: مجموعُ ما طابق كلِّه (لا المرسومِ وحده) خارجاً وداخلاً
   * بالهللات — جوابُ «كم حوّلتُ لفلان في هذه الفترة؟». وبلاهما `null`.
   */
  sums: { outMinor: number; inMinor: number } | null;
}

/** اسمُ المورّد من الدفعة المقيَّدة بالحركة — `null` لا دفعةَ لها. */
const MATCHED_SUPPLIER = sql`(select s.name_ar from payments p join suppliers s on s.id = p.supplier_id where p.id = ${bankTransactions}.matched_payment_id)`;

export async function loadLedger(
  view: TxView, month: string | null, search: LedgerSearch | null = null,
  /** لمن لا يرى الرواتب: حوالاتُ «راتب أو أجر» لا تُرسم ولا تُبحث ولا تُعدّ في الألسنة */
  hideSalaries = false,
  page = 1,
  filters: LedgerFilters | null = null,
): Promise<Ledger> {
  const noSalary = hideSalaries ? sql`${bankTransactions.category} <> 'SALARY'` : undefined;
  const filtered = filters !== null && hasLedgerFilters(filters);
  const narrowing = search !== null || filtered;
  const window = ledgerWindow(month, narrowing, page);
  const inMonth = month ? sql`to_char(${bankTransactions.valueDate}, 'YYYY-MM') = ${month}` : undefined;
  /*
    البحثُ في الخادم لا في الصفوف المرسومة: نصُّ البنك واسمُ المستفيد، أو المبلغ إن
    قُرئ ما كُتب مبلغاً — في الحركات كلِّها (ضمن اللسان والشهر المختارَين).
  */
  const matches = search
    ? sql`(${bankTransactions.description} ilike ${search.like} or ${bankTransactions.beneficiaryRaw} ilike ${search.like} or ${MATCHED_SUPPLIER} ilike ${search.like}${
        search.amount
          ? sql` or ${bankTransactions.amountMinor} between ${search.amount.fromMinor} and ${search.amount.toMinor}`
          : sql``})`
    : undefined;
  const where = and(viewWhere(view), inMonth, matches, noSalary, filters && filtered ? filterWhere(filters) : undefined);

  const [rows, countRows, monthRows, matchedRows, hiddenRows] = await Promise.all([
    db.select({
      id: bankTransactions.id,
      valueDate: bankTransactions.valueDate,
      description: bankTransactions.description,
      beneficiaryRaw: bankTransactions.beneficiaryRaw,
      transactionType: bankTransactions.transactionType,
      amountMinor: bankTransactions.amountMinor,
      direction: bankTransactions.direction,
      category: bankTransactions.category,
      matchedPaymentId: bankTransactions.matchedPaymentId,
      matchDisposition: bankTransactions.matchDisposition,
      matchScore: bankTransactions.matchScore,
      matchOutcome: bankTransactions.matchOutcome,
      matchEvidence: bankTransactions.matchEvidence,
      matchStatus: bankTransactions.matchStatus,
      lifecycle: bankTransactions.lifecycle,
      supplier: sql<string | null>`${MATCHED_SUPPLIER}`,
      pending: sql<boolean>`(${pendingDecision()})`,
    })
      .from(bankTransactions)
      .where(where)
      /* المعرّفُ آخرَ الترتيب: حركتان باليوم والمبلغ نفسيهما لا تتبادلان الصفحتين */
      .orderBy(desc(bankTransactions.valueDate), desc(bankTransactions.amountMinor), desc(bankTransactions.id))
      .limit(window.limit)
      .offset(window.offset),

    db.execute<Record<TxView, number>>(sql`
      select
        count(*) filter (where direction = 'DEBIT' and category not in ${FEE_CATEGORIES})::int as out,
        count(*) filter (where direction = 'CREDIT')::int                                   as in,
        count(*) filter (where category in ${FEE_CATEGORIES})::int                          as fees,
        count(*) filter (where category = 'UNKNOWN')::int                                   as unknown,
        count(*)::int                                                                       as all
        from bank_transactions
       where ${month ? sql`to_char(value_date, 'YYYY-MM') = ${month}` : sql`true`}
         ${hideSalaries ? sql`and category <> 'SALARY'` : sql``}
    `),

    db.execute<{ m: string }>(sql`
      select distinct to_char(value_date, 'YYYY-MM') as m from bank_transactions order by 1 desc
    `),

    /* عددُ ما طابق البحثَ كلّه ومجموعُه — كي يُقال «أوّلُ ٣٠٠ من N» ولا تُقصّ القائمة بصمت */
    narrowing
      ? db.select({
          n: sql<number>`count(*)::int`,
          outMinor: sql<string>`coalesce(sum(${bankTransactions.amountMinor}) filter (where ${bankTransactions.direction} = 'DEBIT'), 0)::bigint`,
          inMinor: sql<string>`coalesce(sum(${bankTransactions.amountMinor}) filter (where ${bankTransactions.direction} = 'CREDIT'), 0)::bigint`,
        }).from(bankTransactions).where(where)
      : Promise.resolve(null),

    hideSalaries
      ? db.select({ n: sql<number>`count(*)::int` }).from(bankTransactions).where(and(inMonth, sql`${bankTransactions.category} = 'SALARY'`))
      : Promise.resolve(null),
  ]);

  const c = countRows.rows[0];
  const counts: Record<TxView, number> = {
    out: Number(c?.out ?? 0),
    in: Number(c?.in ?? 0),
    fees: Number(c?.fees ?? 0),
    unknown: Number(c?.unknown ?? 0),
    all: Number(c?.all ?? 0),
  };

  return {
    rows: rows.map((t) => ({
      id: t.id,
      valueDate: t.valueDate,
      description: t.description,
      who: canonicalOf(t).beneficiary ?? null,
      supplier: t.supplier,
      amountMinor: t.amountMinor,
      direction: t.direction,
      category: t.category,
      pending: Boolean(t.pending),
      match: {
        transactionId: t.id,
        disposition: t.matchDisposition,
        score: t.matchScore,
        outcome: t.matchOutcome,
        amountMinor: t.amountMinor,
        matched: t.matchedPaymentId !== null,
        status: t.matchStatus,
        lifecycle: t.lifecycle,
        evidence: readEvidence(t.matchEvidence),
      },
    })),
    total: matchedRows ? Number(matchedRows[0]?.n ?? rows.length) : counts[view],
    counts,
    months: monthRows.rows.map((r) => r.m),
    hiddenSalary: hiddenRows ? Number(hiddenRows[0]?.n ?? 0) : 0,
    page: window.page,
    pages: ledgerPages(counts[view], month, narrowing),
    recentLimit: LEDGER_RECENT,
    sums: matchedRows
      ? { outMinor: Number(matchedRows[0]?.outMinor ?? 0), inMinor: Number(matchedRows[0]?.inMinor ?? 0) }
      : null,
  };
}

/* ─────────────────────────── الحركة المطلوبة ─────────────────────────── */

export interface FocusedTx {
  id: string;
  valueDate: Date;
  description: string | null;
  who: string | null;
  transactionType: string | null;
  amountMinor: number;
  direction: "DEBIT" | "CREDIT";
  category: TxCategory;
  /** الدفعةُ التي قُيّدت بها — وما خُصم منها لكلّ فاتورة في `loadTxAllocations`. */
  paymentId: string | null;
  match: MatchExplanation;
}

/** حوالةُ راتبٍ طُلبت ممّن لا يرى الرواتب — تُقال ولا تُعرض. */
export const HIDDEN_SALARY_TX = "HIDDEN_SALARY" as const;

export async function loadFocusedTx(id: string, hideSalaries = false): Promise<FocusedTx | typeof HIDDEN_SALARY_TX | null> {
  const [t] = await db.select({
    id: bankTransactions.id,
    valueDate: bankTransactions.valueDate,
    description: bankTransactions.description,
    beneficiaryRaw: bankTransactions.beneficiaryRaw,
    transactionType: bankTransactions.transactionType,
    amountMinor: bankTransactions.amountMinor,
    direction: bankTransactions.direction,
    category: bankTransactions.category,
    matchedPaymentId: bankTransactions.matchedPaymentId,
    matchDisposition: bankTransactions.matchDisposition,
    matchScore: bankTransactions.matchScore,
    matchOutcome: bankTransactions.matchOutcome,
    matchEvidence: bankTransactions.matchEvidence,
    matchStatus: bankTransactions.matchStatus,
    lifecycle: bankTransactions.lifecycle,
  })
    .from(bankTransactions)
    .where(eq(bankTransactions.id, id))
    .limit(1);
  if (!t) return null;
  if (hideSalaries && t.category === "SALARY") return HIDDEN_SALARY_TX;
  return {
    id: t.id,
    valueDate: t.valueDate,
    description: t.description,
    who: canonicalOf(t).beneficiary ?? null,
    transactionType: t.transactionType,
    amountMinor: t.amountMinor,
    direction: t.direction,
    category: t.category,
    paymentId: t.matchedPaymentId,
    match: {
      transactionId: t.id,
      disposition: t.matchDisposition,
      score: t.matchScore,
      outcome: t.matchOutcome,
      amountMinor: t.amountMinor,
      matched: t.matchedPaymentId !== null,
      status: t.matchStatus,
      lifecycle: t.lifecycle,
      evidence: readEvidence(t.matchEvidence),
    },
  };
}

function canonicalOf(t: {
  valueDate: Date;
  description: string | null;
  beneficiaryRaw: string | null;
  transactionType: string | null;
  amountMinor: number;
  direction: "DEBIT" | "CREDIT";
}): CanonicalTransaction {
  return toCanonical({
    valueDate: t.valueDate,
    description: t.description,
    beneficiaryRaw: t.beneficiaryRaw,
    transactionType: t.transactionType,
    amountMinor: t.amountMinor,
    direction: t.direction,
  });
}

/**
 * ما سدّدته الحركة — كلُّ فاتورةٍ خُصم لها من دفعتها، بمبلغها ومورّدها.
 * يجيب «ماذا دفعتُ بهذه الحوالة؟» في ملفّ الحركة دون الذهاب إلى المورّد.
 */
export async function loadTxAllocations(paymentId: string): Promise<{
  invoiceId: string;
  invoiceNumber: string;
  invoiceDate: Date;
  supplierName: string;
  supplierSlug: string;
  amountMinor: number;
}[]> {
  const rows = await db.execute<{
    invoice_id: string;
    invoice_number: string;
    invoice_date: Date;
    supplier_name: string;
    supplier_slug: string;
    amount_minor: number;
  }>(sql`
    select i.id as invoice_id, i.invoice_number, i.invoice_date, s.name_ar as supplier_name, s.slug as supplier_slug,
           pa.amount_minor::int as amount_minor
      from payment_allocations pa
      join invoices i on i.id = pa.invoice_id
      join suppliers s on s.id = i.supplier_id
     where pa.payment_id = ${paymentId}
     order by i.invoice_date asc
  `);
  return rows.rows.map((r) => ({
    invoiceId: r.invoice_id,
    invoiceNumber: r.invoice_number,
    invoiceDate: new Date(r.invoice_date),
    supplierName: r.supplier_name,
    supplierSlug: r.supplier_slug,
    amountMinor: Number(r.amount_minor),
  }));
}
