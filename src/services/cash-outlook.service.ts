/**
 * النقد القادم من القاعدة — الدفعتان من `payment-run.service`، والمتكرّرُ من
 * `recurring_expenses`، والرصيدُ من آخر فترة تسويةٍ معروفة. والبناءُ في
 * `lib/cash-outlook.ts` الخالصة.
 */
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { expenses, recurringExpenses } from "@/db/schema";
import { asCadence } from "@/lib/cadence";
import { CATEGORY_LABEL, isTxCategory } from "@/lib/bank/rules";
import {
  buildCashOutlook, withoutPayrollDuplicates, dueThisWeek, floorBreach, type CashOutlook, type FloorBreach, type PayrollDue, type RecurringInput, type SupplierDue, type VatDue, type WeekDue, prepaidRenewals, type PrepaidRenewal, scheduledAhead, scheduledDues, mergePrepaid, semiannualSuggestions, type RecurringSuggestion,
} from "@/lib/cash-outlook";
import { addMonths } from "@/lib/filing";
import { loadPayrollDues } from "./payroll-dues.service";
import { previousMonth } from "@/lib/filing";
import { buildPaymentRun, type PaymentRun } from "@/lib/payment-run";
import { currentMonthRiyadh, todayInRiyadh } from "@/lib/riyadh-time";
import { loadCashPosition } from "./briefing.service";
import { loadHoldOverrides } from "./payment-hold.service";
import { loadPayableInvoices } from "./payment-run.service";
import { loadSupplierBalances } from "./supplier-balance.service";
import { filingDeadline, periodKey, quarterLabel, quarterOfMonth, type VatQuarter } from "@/lib/vat-return";
import { loadTaxPaymentEvidence, loadUnfiledPastQuarters, loadVatReturn } from "./vat-return.service";
import { loadUnenteredCash } from "./vat-cash.service";
import { dividendDues, type DividendDue } from "@/lib/dividends";
import { loadDividends } from "./dividend.service";
import { loadCashFloor } from "./app-settings.service";
import { loadDeclarations } from "./profit.service";
import { buildCommitments, type Commitments } from "@/lib/commitments";
import { OBLIGATION_KIND_LABEL } from "@/lib/obligations";
import { loadObligations } from "./obligation.service";
import { pgErrorCode } from "@/lib/pg-error";
import { untilCommit } from "@/lib/until-commit";

function dues(run: PaymentRun): SupplierDue[] {
  return run.ready.map((s) => ({ supplierId: s.supplierId, supplierName: s.supplierName, amountMinor: s.totalMinor }));
}

/** المصروفاتُ المتكرّرة الفاعلة بصيغة الإسقاط — للنقد القادم ولـ«هذا الأسبوع» في الإحاطة. */
export async function loadRecurringInputs(): Promise<RecurringInput[]> {
  const rows = await db.select().from(recurringExpenses).where(eq(recurringExpenses.isActive, true));
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    amountMinor: r.amountMinor,
    cadence: asCadence(r.cadence),
    startsOn: r.startsOn,
    endsOn: r.endsOn,
    category: r.category,
  }));
}

/**
 * ما سيأتي من دفعاتٍ كبيرة غيرِ شهريّة (إيجارُ نصفِ سنة): المسجَّلُ في «المصروفات المتكررة» بيومه ومبلغه، وإلّا المشتقُّ من التوزيع
 * تقديراً. للمالية («الوضع الآن»). والرواتبُ يحملها المسيّر فلا تُعرض هنا.
 */
export async function loadUpcomingDues(): Promise<PrepaidRenewal[]> {
  const [declarations, recurring] = await Promise.all([loadDeclarations(), loadRecurringInputs()]);
  const today = todayInRiyadh();
  return mergePrepaid(
    prepaidRenewals(declarations, today.slice(0, 7)).filter((p) => p.category !== "SALARY"),
    scheduledDues(recurring.filter((r) => r.category !== "SALARY"), today),
  );
}

/**
 * دفعاتٌ مقدّمة معروفة (إيجارُ نصفِ سنة) يُقترح تسجيلُها متكرّرةً في الإعدادات — بآخر مبلغٍ دُفع ويومِه وموعد التالية.
 * القراءةُ وحدها: يُسجَّل بضغطة صاحب الصلاحية على نموذج المصروفات المتكررة، لا من هنا.
 */
export async function loadRecurringSuggestions(): Promise<RecurringSuggestion[]> {
  const [declarations, recurring] = await Promise.all([loadDeclarations(), loadRecurringInputs()]);
  const ids = declarations.flatMap((d) => (d.kind === "SPREAD" && d.bankTransactionId ? [d.bankTransactionId] : []));
  if (ids.length === 0) return [];
  const { rows } = await db.execute<{ id: string; day: string }>(sql`
    select id, to_char(value_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD') as day
      from bank_transactions where id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`);
  return semiannualSuggestions({
    declarations,
    txDay: new Map(rows.map((r) => [r.id, r.day])),
    registeredCategories: new Set(recurring.flatMap((r) => (r.category ? [r.category] : []))),
    categoryLabel: (c) => (isTxCategory(c) ? CATEGORY_LABEL[c] : c),
    today: todayInRiyadh(),
  });
}

/**
 * ما يخرج في الأيّام السبعة القادمة — من دفعة الشهر المنقضي والمتكرّرِ
 * الفاعل، وكلاهما يطلبه المتّصلُ مع غيره معاً (الإحاطةُ تحمل الدفعةَ سلفاً)،
 * فلا يُنتظَر استعلامٌ بعد استعلام.
 */
export function weekDue(
  run: PaymentRun,
  recurring: readonly RecurringInput[],
  payroll: readonly PayrollDue[] = [],
  /* ما دُفع من المتكرّر هذا الشهر، والضريبةُ المستحقّة — من المصدرين اللذين يقرؤهما «النقد القادم» */
  extra: { paidThisMonth?: ReadonlySet<string>; vat?: readonly VatDue[]; dividends?: readonly DividendDue[] } = {},
): WeekDue {
  return dueThisWeek({
    today: todayInRiyadh(), overdueRun: dues(run), recurring: withoutPayrollDuplicates(recurring, payroll), payroll,
    paidThisMonth: extra.paidThisMonth, vat: extra.vat, dividends: extra.dividends,
  });
}

/** المتكرّرُ الذي قُيِّد له مصروفٌ هذا الشهر — دُفع (ولو قبل يومه). */
export async function loadPaidRecurringThisMonth(): Promise<Set<string>> {
  const rows = await db.select({ id: expenses.recurringExpenseId })
    .from(expenses)
    .where(and(eq(expenses.periodMonth, currentMonthRiyadh()), isNotNull(expenses.recurringExpenseId)));
  return new Set(rows.flatMap((p) => (p.id ? [p.id] : [])));
}

/**
 * مستحقُّ الضريبة لربعٍ من حساب الإقرار نفسه (`loadVatReturn`) — لا حسابٌ ثانٍ.
 * `null`: الربعُ المنقضي قُدِّم (لا خروجَ ينتظر)، أو لا حركةَ فيه ولا فاتورة.
 * والمبلغُ `null` حين يغيب كشفُ شهرٍ انقضى من الربع: الناقصُ لا يُكتب رقماً.
 */
async function vatDueFor(quarter: VatQuarter, accruing: boolean): Promise<VatDue | null> {
  const view = await loadVatReturn(quarter);
  if (view.filing) return null;
  if (view.txs.length === 0 && view.invoices.length === 0) return null;
  const blind = view.coverage.some((c) => !c.open && c.gapDays === null);
  /* النقدُ الذي لم يُكتب في الإقرار بعدُ سيُدفع عنه: يدخل التوقّع بسطره، ولا يُكتب في الإقرار */
  const cashVatMinor = (await loadUnenteredCash(view.cash)).reduce((s, c) => s + c.vatMinor, 0);
  return {
    periodKey: periodKey(quarter),
    label: quarterLabel(quarter),
    deadline: filingDeadline(quarter),
    amountMinor: blind ? null : view.result.netMinor + cashVatMinor,
    accruing,
    cashVatMinor,
  };
}

/**
 * كلُّ ربعٍ منقضٍ لم يُقدَّم (`loadUnfiledPastQuarters` — الذي يقرؤه التذكيرُ نفسُه)، والربعُ
 * الجاري «حتى اليوم». كان الربعُ السابقُ وحده، فدفعةُ ربعٍ فات موعدُه تسقط من التوقّع (F4).
 */
export async function loadVatDues(): Promise<VatDue[]> {
  const current = quarterOfMonth(currentMonthRiyadh());
  const past = await loadUnfiledPastQuarters();
  /* سُدِّد للهيئة في موعده ولم يُسجَّل تقديمُه: ليس مالاً سيخرج — والتذكيرُ بتسجيله في الطابور */
  const dues = await Promise.all([
    ...past.map(async (q) => ((await loadTaxPaymentEvidence(q)) ? null : vatDueFor(q, false))),
    vatDueFor(current, true),
  ]);
  return dues.flatMap((v) => (v ? [v] : []));
}

/** وقائعُ الإسقاط كما حُمّلت — يبني منها تقويمُ الالتزامات يوماً بيوم، بلا تحميلٍ ثانٍ. */
export interface OutlookInputs {
  overdueRun: SupplierDue[];
  nextRun: SupplierDue[];
  recurring: RecurringInput[];
  paidThisMonth: Set<string>;
  vat: VatDue[];
  payroll: PayrollDue[];
  payrollHref: boolean;
  dividends: DividendDue[];
}

/**
 * `withVat: false` يعرض الإسقاطَ كما كان قبل أن تدخله الضريبة — زرٌّ في الصفحة،
 * كي يرى صاحبُها الرقمين ويعرف من أين الفرق.
 */
export async function loadCashOutlook(opts: CashOutlookOptions = {}): Promise<CashOutlookView> {
  return outlookUntilCommit(JSON.stringify({ withVat: opts.withVat ?? true, canSeePayroll: opts.canSeePayroll ?? false }));
}

interface CashOutlookOptions { withVat?: boolean; canSeePayroll?: boolean }
type CashOutlookView = CashOutlook & { runMonth: string; thisMonth: string; vatOff: VatDue[]; floorMinor: number | null; breach: FloorBreach | null; inputs: OutlookInputs; prepaid: PrepaidRenewal[] };

const outlookUntilCommit = untilCommit((key) => readCashOutlook(JSON.parse(key) as Required<CashOutlookOptions>));

async function readCashOutlook(opts: Required<CashOutlookOptions>): Promise<CashOutlookView> {
  const { withVat } = opts;
  const thisMonth = currentMonthRiyadh();
  const runMonth = previousMonth(thisMonth);

  /*
    الدفعتان من استعلامٍ واحد: صفوفُ الشهر الجاري تحوي صفوفَ ما قبله، والبناءُ
    يعيد فحصَ الشهر — فلا رحلتان إلى القاعدة بعد انتهاء ما فوقهما.
  */
  const [balances, recurring, cash, paid, payable, overrides, vat, floorMinor, payroll, declarations, dividend] = await Promise.all([
    loadSupplierBalances(),
    loadRecurringInputs(),
    loadCashPosition(),
    /* ما قُيِّد من مصروفٍ هذا الشهر مربوطاً بمتوقَّعه — دُفع، فلا يُسقَط ثانيةً */
    db.select({ id: expenses.recurringExpenseId })
      .from(expenses)
      .where(and(eq(expenses.periodMonth, thisMonth), isNotNull(expenses.recurringExpenseId))),
    loadPayableInvoices(thisMonth),
    loadHoldOverrides(),
    loadVatDues(),
    loadCashFloor(),
    loadPayrollDues([runMonth, thisMonth, addMonths(thisMonth, 1)]),
    loadDeclarations(),
    loadDividends(),
  ]);
  const dividends = dividendDues(dividend);
  const credit = new Map(balances.map((b) => [b.supplierId, b.creditMinor]));
  const overdue = buildPaymentRun(payable, runMonth, { includeOlderUnpaid: true, creditBySupplier: credit, overrides });
  /* ما خصمته الدفعةُ الأولى من رصيدنا لا يُخصم ثانيةً من الثانية */
  const left = new Map(credit);
  for (const s of [...overdue.ready, ...overdue.coveredByCredit, ...overdue.tooSmall]) {
    left.set(s.supplierId, Math.max(0, (left.get(s.supplierId) ?? 0) - s.creditAppliedMinor));
  }
  const next = buildPaymentRun(payable, thisMonth, { includeOlderUnpaid: false, creditBySupplier: left, overrides });

  const paidThisMonth = new Set(paid.flatMap((p) => (p.id ? [p.id] : [])));
  const outlook = buildCashOutlook({
    today: todayInRiyadh(),
    runMonth,
    overdueRun: dues(overdue),
    /* محجوزُ الدفعتين معاً — كان محجوزُ الشهر الماضي وحده، فقالت الشاشة «١٠» والمحجوزُ ١٬١٩٣ */
    heldMinor: overdue.heldTotalMinor + next.heldTotalMinor,
    nextRun: dues(next),
    recurring: withoutPayrollDuplicates(recurring, payroll),
    paidThisMonth,
    balanceMinor: cash.balanceMinor,
    balanceAsOf: cash.asOf,
    vat: withVat ? vat : [],
    payroll,
    dividends,
  });
  /* الرواتبُ للمالك وحده (`payroll.md`): لغيره سطرٌ مجموع بلا رابطٍ إلى المسيّر */
  if (!opts.canSeePayroll) for (const b of outlook.buckets) for (const l of b.lines) if (l.kind === "PAYROLL") delete l.href;
  /* ما أُخرج بطلب صاحبه يُسمّى — فلا يُظنّ أنّ الضريبةَ صفر */
  return {
    ...outlook, runMonth, thisMonth, vatOff: withVat ? [] : vat, floorMinor, breach: floorBreach(outlook.buckets, floorMinor),
    prepaid: mergePrepaid(prepaidRenewals(declarations, thisMonth), scheduledAhead(recurring, thisMonth)),
    inputs: { overdueRun: dues(overdue), nextRun: dues(next), recurring, paidThisMonth, vat, payroll, payrollHref: opts.canSeePayroll, dividends },
  };
}

/** كم شهراً يعرض التقويم — الجاري والقادم (أفقُ «النقد القادم» نفسُه) وشهرٌ بعدهما للوثائق والضريبة. */
export const COMMITMENT_MONTHS = 3;

/**
 * تقويمُ الالتزامات — من وقائع «النقد القادم» نفسها ووثائقِ الانتهاء.
 * وجدولُ الوثائق إن لم تُطبَّق هجرتُه بعد (`42P01`) يُقرأ «لا وثائق».
 */
export async function loadCommitments(opts: { canSeePayroll?: boolean } = {}): Promise<Commitments & { fromMonth: string; hasObligations: boolean }> {
  const [outlook, docs] = await Promise.all([
    loadCashOutlook({ canSeePayroll: opts.canSeePayroll }),
    loadObligations().then((v) => v.open).catch((e: unknown) => {
      if (pgErrorCode(e) === "42P01") return [];
      throw e;
    }),
  ]);
  const built = buildCommitments({
    today: todayInRiyadh(),
    fromMonth: outlook.thisMonth,
    months: COMMITMENT_MONTHS,
    ...outlook.inputs,
    expiries: docs.map((o) => ({ id: o.id, title: o.title, kindLabel: OBLIGATION_KIND_LABEL[o.kind], expiresOn: o.expiresOn })),
  });
  return { ...built, fromMonth: outlook.thisMonth, hasObligations: docs.length > 0 };
}
