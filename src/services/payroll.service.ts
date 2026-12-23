/**
 * الموظّفون والرواتب — مَن يعمل في الشهر، وكم يستحقّ، وكم حُوِّل له، وكم بقي.
 *
 * المسيّرُ يُحسَب عند كلّ قراءة (`lib/payroll/calc.ts`) من بنوده: الراتبُ النافذ بأيّام الشهر،
 * والخصوماتُ والإضافات، وأيّامُ التأخير والغياب، وأسابيعُ الجزئيّ، والحوالاتُ المربوطة بغرضها.
 * لا «صافي» مكتوب.
 *
 * والحوالةُ تُربط بموظّفٍ **بغرضها** — ليس كلُّ ما حُوِّل للوليد راتباً (بعضُه ليسدّد فاتورة)،
 * وليس كلُّ ما حوّله المالكُ لنفسه شخصيّاً (بعضُه رواتب دفعها منه). والحوالةُ الواحدة تُقسَم.
 * والمبلغُ يُحسب في الخادم من الحوالة، والقاعدةُ ترفض ما يتجاوزها (084).
 */
import { deductionMonthOf, deductionPeriod, PAYDAY } from "@/lib/payroll/period";
import { createHash, randomBytes } from "node:crypto";
import { cache } from "react";
import { and, desc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  alertResolutions, appSettings, attendanceCheckins, auditLogs, employeeRates, employeeShiftPlans, employeeShifts, employees, obligations, payrollAdjustments, payrollAttendance, payrollLinks, payrollViolations, payrollWeeks,
  type AttendanceKind, type CheckinVerdict, type LeaveType, type PayrollAdjustmentKind, type PayrollLinkPurpose,
} from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { formatRiyalsDisplay } from "@/lib/money";
import {
  activeIn, beneficiaryIdOf, EARLY_GRACE_MINUTES, beneficiaryNameOf, hoursPayMinor, loanBalance, PAYS_SALARY, payslip, rateFor, reclassTarget,
  suggestedPayMonth, weekMonth, weekStartOf, workedDays, type Payslip, type ReclassTarget,
} from "@/lib/payroll/calc";
import {
  DEFAULT_RADIUS_M, dayForOut, riyadhClock, repeatOf, earlyMinutesAt, judgeCheckin, lateMinutesAt, MAX_SHIFT_MINUTES, riyadhDay, checkinCounts, derivesFromCheckins, CHECKIN_COUNTS_FROM, COUNTS_FROM_START, shiftOn, usualOn, type CafePlace, type ShiftPlan, type ShiftRule,
} from "@/lib/payroll/attendance";
import { addDays, formatDay, monthEndDay, todayInRiyadh } from "@/lib/riyadh-time";
import { bankPayeeKey, silencedKeys } from "@/lib/signal-decisions";
import { deductionItems } from "@/lib/payroll/deductions";
import { inPaydayWindow, paydayProposals, type PaydayProposal, type PaydaySheet } from "@/lib/payroll/payday-match";
import {
  damageCapMinor, isViolationCode, loanCapMinor, monthViolations, REPEAT_WINDOW_DAYS, type AssessedViolation,
} from "@/lib/payroll/saudi-rules";
import { pgErrorCode } from "@/lib/pg-error";
import { buildDayBoard, type DayBoard } from "@/lib/payroll/day-board";
import { measureOvertime, overtimeHourMinor, overtimeMinor, type OvertimeDay } from "@/lib/payroll/overtime";
import { countNoun, countNounGen, MINUTE } from "@/lib/arabic";
import { assertMonthsOpen, closedMonthsAmong } from "./month-guard";
import { unreadTeamMessages } from "./team.service";
import { pendingRequestCount } from "./team-requests-count";
import { loadSilenced } from "./signals.service";
import type { Conn, Tx } from "./types";
import { untilCommit } from "@/lib/until-commit";

export class PayrollRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PayrollRefused";
  }
}

/* ─────────────────────────── الموظّفون ─────────────────────────── */

export interface EmployeeView {
  id: string;
  name: string;
  kind: "MONTHLY" | "PART_TIME";
  jobTitle: string | null;
  phone: string | null;
  nationalId: string | null;
  bankBeneficiaryId: string | null;
  iban: string | null;
  hiredOn: string;
  leftOn: string | null;
  shiftStart: string | null;
  shiftMinutes: number;
  lateGraceMinutes: number;
  daysOff: string;
  hasCheckinLink: boolean;
  /** يسجّل حضوراً (123) — وإلّا لا يظهر في لوح الحضور ولا يُحسب له تأخير. */
  tracksAttendance: boolean;
  /** يستلم فواتيرَ الفريق ليُدخلها في فودكس (105)، ومنذ متى. */
  receivesInvoices: boolean;
  invoicesSince: Date | null;
  note: string | null;
  rates: { id: string; fromMonth: string; amountMinor: number }[];
  /** الدوامُ المخصَّص لأيّام الأسبوع ولأيّامٍ بعينها (099). أيّامُ الأسبوع هنا ما ينفذ اليوم. */
  shiftRules: ShiftRule[];
  /** الدوامُ من تاريخ (106) — الماضي والقادم، والحاليُّ منها ما فوقه. */
  plans: ShiftPlan[];
}

type EmployeeRow = typeof employees.$inferSelect;

type ShiftRow = typeof employeeShifts.$inferSelect;
const toRule = (r: ShiftRow): ShiftRule => ({ id: r.id, weekday: r.weekday, day: r.day, shiftStart: r.shiftStart, shiftMinutes: r.shiftMinutes, off: r.off });
type PlanRow = typeof employeeShiftPlans.$inferSelect;
const toPlan = (p: PlanRow): ShiftPlan => ({ fromDay: p.fromDay, shiftStart: p.shiftStart, shiftMinutes: p.shiftMinutes, daysOff: p.daysOff, week: p.week });

/**
 * الدوامُ كما ينفذ اليوم — من سطر التاريخ إن وُجد، فلا يبقى الموظّفُ على دوامه القديم بعد أن
 * يحلّ يومُ التغيير. وأيّامُ الأسبوع في `shiftRules` ما ينفذ اليوم، والأيّامُ بعينها كما هي.
 */
function withPlans<T extends { shiftStart: string | null; shiftMinutes: number; daysOff: string }>(e: T, rules: ShiftRule[], plans: ShiftPlan[], today = todayInRiyadh()): T & { shiftRules: ShiftRule[]; plans: ShiftPlan[] } {
  const usual = usualOn(today, { ...e, plans }, rules);
  return {
    ...e, shiftStart: usual.shiftStart, shiftMinutes: usual.shiftMinutes, daysOff: usual.daysOff, plans,
    shiftRules: [
      ...rules.filter((r) => r.day !== null),
      ...usual.week.map((w) => ({ weekday: w.weekday, day: null, shiftStart: w.shiftStart, shiftMinutes: w.shiftMinutes, off: false })),
    ],
  };
}

function toView(e: EmployeeRow, rates: readonly (typeof employeeRates.$inferSelect)[], shifts: readonly ShiftRow[] = [], plans: readonly PlanRow[] = []): EmployeeView {
  return withPlans({
    id: e.id, name: e.name, kind: e.kind, jobTitle: e.jobTitle, phone: e.phone, nationalId: e.nationalId,
    bankBeneficiaryId: e.bankBeneficiaryId, iban: e.iban, hiredOn: e.hiredOn, leftOn: e.leftOn,
    shiftStart: e.shiftStart, shiftMinutes: e.shiftMinutes, lateGraceMinutes: e.lateGraceMinutes, daysOff: e.daysOff,
    hasCheckinLink: e.checkinTokenHash !== null, tracksAttendance: e.tracksAttendance, receivesInvoices: e.invoicesSince !== null, invoicesSince: e.invoicesSince, note: e.note,
    rates: rates.filter((r) => r.employeeId === e.id).map((r) => ({ id: r.id, fromMonth: r.fromMonth, amountMinor: r.amountMinor })),
  }, shifts.filter((r) => r.employeeId === e.id).map(toRule), plans.filter((p) => p.employeeId === e.id).sort((a, b) => a.fromDay.localeCompare(b.fromDay)).map(toPlan));
}

/** دوامُ الموظّف كلُّه لحكم الأيّام: صفُّه وأيّامُه المخصّصة وسطورُ التاريخ. */
async function shiftContext(t: Conn, emp: EmployeeRow): Promise<{ base: EmployeeRow & { plans: ShiftPlan[] }; rules: ShiftRule[] }> {
  const [rules, plans] = await Promise.all([
    t.select().from(employeeShifts).where(eq(employeeShifts.employeeId, emp.id)),
    t.select().from(employeeShiftPlans).where(eq(employeeShiftPlans.employeeId, emp.id)),
  ]);
  return { base: { ...emp, plans: plans.map(toPlan) }, rules: rules.map(toRule) };
}

/*
  مرّةً في رسم الصفحة (`cache` من React، كأرصدة المورّدين): كان يُقرأ أربعَ مرّاتٍ في تحميل «اليوم»
  (يحتاج قرارك، ومسيّرُ الشهر، ودفعةُ الشهر). والمعاملةُ (`t`) تقرأ بنفسها دائماً — لا ذاكرةَ تعبر كتابة.
*/
const loadEmployeesOncePerRender = cache((): Promise<EmployeeView[]> => readEmployees(db));

export function loadEmployees(conn: Conn = db): Promise<EmployeeView[]> {
  return conn === db ? loadEmployeesOncePerRender() : readEmployees(conn);
}

async function readEmployees(conn: Conn): Promise<EmployeeView[]> {
  const [rows, rates, shifts, plans] = await Promise.all([
    conn.select().from(employees).orderBy(employees.name),
    conn.select().from(employeeRates).orderBy(employeeRates.fromMonth),
    conn.select().from(employeeShifts).orderBy(employeeShifts.day),
    conn.select().from(employeeShiftPlans),
  ]);
  return rows.map((e) => toView(e, rates, shifts, plans));
}

export async function loadEmployee(id: string, conn: Conn = db): Promise<EmployeeView | null> {
  const [row] = await conn.select().from(employees).where(eq(employees.id, id)).limit(1);
  if (!row) return null;
  const [rates, shifts, plans] = await Promise.all([
    conn.select().from(employeeRates).where(eq(employeeRates.employeeId, id)).orderBy(employeeRates.fromMonth),
    conn.select().from(employeeShifts).where(eq(employeeShifts.employeeId, id)).orderBy(employeeShifts.day),
    conn.select().from(employeeShiftPlans).where(eq(employeeShiftPlans.employeeId, id)),
  ]);
  return toView(row, rates, shifts, plans);
}

/* ─────────────────────────── المسيّر ─────────────────────────── */

export interface LinkView {
  id: string;
  employeeId: string;
  month: string;
  purpose: PayrollLinkPurpose;
  amountMinor: number;
  txId: string;
  txDay: string;
  txAmountMinor: number;
  /** حوالةٌ إلى المالك نفسه دفع منها. */
  viaOwner: boolean;
  /** باقي الحوالة غيرُ موزَّع. */
  txFreeMinor: number;
  /** صاحبُ الحساب الذي ذهبت إليه الحوالة — يميّز حوالتين بالمبلغ نفسه في اليوم نفسه. */
  txPayee: string | null;
  note: string | null;
}

export interface PayrollRow {
  employee: EmployeeView;
  /** الراتبُ النافذ في الشهر (للجزئيّ أجرُ الساعة). */
  rateMinor: number | null;
  /** طولُ الدوام النافذ آخرَ فترة الخصم — منه أجرُ الدقيقة. لا دوامُ اليوم: تغييرٌ بعدها لا يُعيد حسابَها. */
  shiftMinutes: number;
  slip: Payslip;
  /** `workDay`: يومُ العمل الإضافيّ المُقرّ من التسجيل (119). */
  adjustments: { id: string; kind: PayrollAdjustmentKind; amountMinor: number; note: string | null; createdAt: Date; workDay: string | null; minutes: number | null }[];
  attendance: { id: string; day: string; kind: AttendanceKind; minutes: number | null; source: "MANUAL" | "CHECKIN"; note: string | null; disrupted: boolean; penaltyWaived: boolean; leaveType: LeaveType | null;
    waivedAt: Date | null; waivedWageMinor: number | null; waivedPenaltyMinor: number | null }[];
  /** مخالفاتُ الشهر بجزائها من جدول اللائحة — من الحضور ومن المسجَّل بيده. */
  violations: (AssessedViolation & { source: "ATTENDANCE" | "MANUAL" })[];
  /** غيابٌ فوق عشرة أيّامٍ متّصلة — المادّة ٨٠، قرارٌ لا مبلغ. */
  article80: { start: string; days: number }[];
  weeks: { id: string; weekStart: string; minutes: number | null; amountMinor: number; note: string | null }[];
  /** كلُّ ما رُبط به في الشهر — راتباً أو غيره. */
  links: LinkView[];
  /** رصيدُ سلفه اليوم — كلُّ الأشهر. */
  loanMinor: number;
}

export interface PayrollMonth {
  month: string;
  rows: PayrollRow[];
}

export async function loadPayrollMonth(month: string, conn: Conn = db): Promise<PayrollMonth> {
  return (await loadPayrollMonths([month], conn))[0];
}

/**
 * مسيّراتُ عدّة أشهرٍ بالاستعلامات نفسها — لا مسيّرٌ كاملٌ لكلّ شهر: سجلُّ الموظّف (أربعةٌ وعشرون شهراً)
 * والمستحقّاتُ لزرّ «املأ بما بقي» تُقرأ مرّةً. وعلى Vercel اتّصالٌ واحد، فالمئتا استعلامٍ تصطفّ.
 */
export async function loadPayrollMonths(months: readonly string[], conn: Conn = db): Promise<PayrollMonth[]> {
  return conn === db ? sheetsUntilCommit(months.join(",")) : readPayrollMonths(months, conn);
}

const sheetsUntilCommit = untilCommit((months) => readPayrollMonths(months ? months.split(",") : [], db));

async function readPayrollMonths(months: readonly string[], conn: Conn): Promise<PayrollMonth[]> {
  if (months.length === 0) return [];
  const sorted = [...new Set(months)].sort();
  const first = sorted[0], last = sorted[sorted.length - 1];
  const lastDay = monthEndDay(last);
  /* التكرارُ يُعدّ من ١٨٠ يوماً قبل المخالفة — فيُقرأ ما قبل أوّل شهرٍ بقدرها وفوقه سلسلةٌ أطول */
  const historyFrom = addDays(deductionPeriod(first).from, -(REPEAT_WINDOW_DAYS * 2));
  const firstWeek = weekStartOf(`${first}-01`);
  const monthList = sql.join(sorted.map((m) => sql`${m}`), sql`, `);
  const [list, adjAll, attAll, weeksAll, linksAll, loans, manualAll] = await Promise.all([
    loadEmployees(conn),
    conn.select().from(payrollAdjustments).where(and(sql`${payrollAdjustments.month} in (${monthList})`, isNull(payrollAdjustments.voidedAt))).orderBy(payrollAdjustments.createdAt),
    conn.select().from(payrollAttendance).where(and(gte(payrollAttendance.day, historyFrom), lte(payrollAttendance.day, lastDay), isNull(payrollAttendance.voidedAt))).orderBy(payrollAttendance.day),
    conn.select().from(payrollWeeks).where(and(gte(payrollWeeks.weekStart, firstWeek), lte(payrollWeeks.weekStart, lastDay), isNull(payrollWeeks.voidedAt))).orderBy(payrollWeeks.weekStart),
    loadLinks(conn, sql`pl.month in (${monthList})`),
    loadLoanBalances(conn),
    conn.select().from(payrollViolations).where(and(gte(payrollViolations.day, historyFrom), lte(payrollViolations.day, lastDay), isNull(payrollViolations.voidedAt))),
  ]);
  const manualIds = new Set(manualAll.map((v) => v.id));
  return months.map((month) => {
    /* الحضورُ والمخالفاتُ بفترة الخصم لا بالشهر: من ٢٧ السابق إلى ٢٦ منه (`period.ts`) */
    const period = deductionPeriod(month);
    const adj = adjAll.filter((a) => a.month === month);
    const links = linksAll.filter((l) => l.month === month);
    const rows: PayrollRow[] = [];
    for (const employee of list) {
      const mine = <T extends { employeeId: string }>(xs: readonly T[]) => xs.filter((x) => x.employeeId === employee.id);
      const myLinks = mine(links);
      const myAdj = mine(adj);
      /* مَن خرج من الشهر وبقي له فيه مالٌ مربوط أو بند لا يختفي */
      if (!activeIn(employee, month) && myLinks.length === 0 && myAdj.length === 0) continue;
      const myWeeks = mine(weeksAll).filter((w) => weekMonth(w.weekStart) === month);
      /*
        مَن ترك العمل بعد ٢٦ من شهره (٢٧–٣١) يُدفع له عن تلك الأيّام في شهره الأخير، وحضورُها يقع في
        فترة الشهر التالي — وهو لا يعمل فيه فلا يُقرأ. فكان غيابُ أيّامه الأخيرة لا يُخصم أبداً.
        فتمتدّ فترةُ شهره الأخير إلى يوم خروجه، ولا يُقرأ ما حتى يومِ خروجه في شهرٍ بعده (لا يُخصم مرّتين).
      */
      const left = employee.leftOn;
      const window = left && left.slice(0, 7) === month && left > period.to ? { from: period.from, to: left }
        : left && left.slice(0, 7) < month ? { from: addDays(left, 1) > period.from ? addDays(left, 1) : period.from, to: period.to }
        : period;
      const myAtt = mine(attAll).filter((a) => a.day >= window.from && a.day <= window.to);
      const rateMinor = rateFor(employee.rates, month);
      /* دوامُ الفترة لا دوامُ اليوم (106) */
      const usual = usualOn(period.to, employee, employee.shiftRules);
      const regs = employee.kind === "MONTHLY" && rateMinor !== null
        ? monthViolations({
            month, monthlyMinor: rateMinor, graceMinutes: employee.lateGraceMinutes, daysOff: usual.daysOff,
            /* التاريخُ حتى آخر أيّام هذا الراتب وحده — مخالفةٌ بعدها لا تُشدّد جزاءَ ما قبلها، ويومُ خروجٍ بعد ٢٦ داخلٌ فيه */
            history: mine(attAll).filter((a) => a.day <= window.to),
            manual: mine(manualAll).filter((v) => v.day <= window.to).map((v) => ({ id: v.id, day: v.day, code: v.code, waived: v.waived, note: v.note })),
            window,
          })
        : null;
      rows.push({
        employee, rateMinor, shiftMinutes: usual.shiftMinutes,
        slip: payslip({
          kind: employee.kind,
          salaryMinor: employee.kind === "MONTHLY" ? rateMinor : null,
          days: workedDays(employee, month) ?? { worked: 0, of: 1 },
          weeksMinor: myWeeks.map((w) => w.amountMinor),
          policy: { shiftMinutes: usual.shiftMinutes, graceMinutes: employee.lateGraceMinutes },
          adjustments: myAdj,
          attendance: myAtt,
          penalties: regs?.capped,
          paidMinor: myLinks.filter((l) => PAYS_SALARY.has(l.purpose)).reduce((sum, l) => sum + l.amountMinor, 0),
        }),
        adjustments: myAdj.map((a) => ({ id: a.id, kind: a.kind, amountMinor: a.amountMinor, note: a.note, createdAt: a.createdAt, workDay: a.workDay, minutes: a.minutes })),
        attendance: myAtt.map((a) => ({ id: a.id, day: a.day, kind: a.kind, minutes: a.minutes, source: a.source, note: a.note, disrupted: a.disrupted, penaltyWaived: a.penaltyWaived, leaveType: a.leaveType,
          waivedAt: a.waivedAt, waivedWageMinor: a.waivedWageMinor, waivedPenaltyMinor: a.waivedPenaltyMinor })),
        violations: (regs?.items ?? []).map((v) => ({ ...v, source: manualIds.has(v.id) ? "MANUAL" as const : "ATTENDANCE" as const })),
        article80: regs?.article80 ?? [],
        weeks: myWeeks.map((w) => ({ id: w.id, weekStart: w.weekStart, minutes: w.minutes, amountMinor: w.amountMinor, note: w.note })),
        links: myLinks,
        loanMinor: loans.get(employee.id) ?? 0,
      });
    }
    return { month, rows };
  });
}

async function loadLinks(conn: Conn, where: ReturnType<typeof sql>): Promise<LinkView[]> {
  const { rows } = await conn.execute<{ id: string; employee_id: string; month: string; purpose: string; amount_minor: number; tx_id: string; day: string; tx_amount: number; category: string; used: string; note: string | null; beneficiary: string | null; description: string | null }>(sql`
    select pl.id, pl.employee_id, pl.month, pl.purpose, pl.amount_minor, bt.id as tx_id,
           bt.beneficiary_raw as beneficiary, bt.description,
           to_char(bt.value_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD') as day,
           bt.amount_minor as tx_amount, bt.category::text as category, pl.note,
           (select coalesce(sum(x.amount_minor), 0) from payroll_links x where x.bank_transaction_id = bt.id and x.voided_at is null)::bigint as used
      from payroll_links pl join bank_transactions bt on bt.id = pl.bank_transaction_id
     where pl.voided_at is null and ${where}
     order by bt.value_date, pl.created_at
  `);
  return rows.map((r) => ({
    id: r.id, employeeId: r.employee_id, month: r.month, purpose: r.purpose as PayrollLinkPurpose, amountMinor: r.amount_minor,
    txId: r.tx_id, txDay: r.day, txAmountMinor: r.tx_amount, viaOwner: r.category === "PERSONAL",
    txFreeMinor: r.tx_amount - Number(r.used), txPayee: beneficiaryNameOf(r.beneficiary, r.description), note: r.note,
  }));
}

/** رصيدُ سلف كلّ موظّف: حوالاتُ «سلفة بالأقساط» + سلفٌ نقداً − أقساطٌ سُدّدت. */
async function loadLoanBalances(conn: Conn): Promise<Map<string, number>> {
  const { rows } = await conn.execute<{ employee_id: string; links: string; given: string; repaid: string }>(sql`
    select e.id as employee_id,
           coalesce((select sum(amount_minor) from payroll_links where employee_id = e.id and purpose = 'LOAN' and voided_at is null), 0)::bigint as links,
           coalesce((select sum(amount_minor) from payroll_adjustments where employee_id = e.id and kind = 'LOAN_GIVEN' and voided_at is null), 0)::bigint as given,
           coalesce((select sum(amount_minor) from payroll_adjustments where employee_id = e.id and kind = 'LOAN_REPAYMENT' and voided_at is null), 0)::bigint as repaid
      from employees e
  `);
  return new Map(rows.map((r) => [r.employee_id, loanBalance({ loanLinksMinor: Number(r.links), loanGivenMinor: Number(r.given), repaidMinor: Number(r.repaid) })]));
}

/** كلُّ ما رُبط بالموظّف — لصفحته. */
export async function loadEmployeeLinks(employeeId: string, conn: Conn = db): Promise<LinkView[]> {
  return loadLinks(conn, sql`pl.employee_id = ${employeeId}`);
}

/** شهورُ الموظّف: المستحقّ والمحوَّل والباقي لكلّ شهرٍ عمل فيه — لصفحته. */
export async function loadEmployeeHistory(employeeId: string, months: readonly string[]): Promise<{ month: string; slip: Payslip }[]> {
  const sheets = await loadPayrollMonths(months);
  return sheets.flatMap((sheet) => {
    const row = sheet.rows.find((r) => r.employee.id === employeeId);
    return row ? [{ month: sheet.month, slip: row.slip }] : [];
  });
}

/* ─────────────────────────── الحوالات ─────────────────────────── */

export interface TransferView {
  id: string;
  day: string;
  amountMinor: number;
  /** ما لم يُوزَّع بعد. */
  freeMinor: number;
  viaOwner: boolean;
  payeeName: string | null;
  beneficiaryId: string | null;
  /** موظّفٌ يُعرف برقم المستفيد — والشهرُ المقترح. */
  suggestion: { employeeId: string; employeeName: string; month: string } | null;
  /** حوالةُ راتبٍ لم تُقيَّد مصروفاً — فلا تظهر في قائمة الدخل. */
  notInPnl: boolean;
}

/**
 * حوالاتُ «راتب» وتحويلاتُ المالك لنفسه التي بقي منها ما لم يُوزَّع — من `since` فما بعد.
 * وحوالةٌ إلى رقمِ مستفيدٍ معروف تأتي باقتراحها.
 */
/** حوالةُ «راتب» قال صاحبُها إنّها ليست لموظّف (سالم باحاج…) — تخرج من القائمة وتُعاد من «ما قرّرته». */
export const notPayrollKey = (txId: string) => `payroll-tx:${txId}`;

export async function loadOpenTransfers(since: string, conn: Conn = db, salarySince = "2000-01-01"): Promise<TransferView[]> {
  const [list, txs, hidden] = await Promise.all([
    conn.select({ id: employees.id, name: employees.name, ben: employees.bankBeneficiaryId }).from(employees),
    conn.execute<{ id: string; day: string; amount_minor: number; linked: string; category: string; beneficiary: string | null; description: string | null; has_expense: boolean }>(sql`
      select bt.id, to_char(bt.value_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD') as day, bt.amount_minor,
             coalesce((select sum(pl.amount_minor) from payroll_links pl where pl.bank_transaction_id = bt.id and pl.voided_at is null), 0)::bigint as linked,
             bt.category::text as category, bt.beneficiary_raw as beneficiary, bt.description,
             exists (select 1 from expenses e where e.bank_transaction_id = bt.id) as has_expense
        from bank_transactions bt
       where bt.direction = 'DEBIT'
         and ((bt.category = 'PERSONAL' and to_char(bt.value_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD') >= ${since})
           or (bt.category = 'SALARY' and to_char(bt.value_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD') >= ${salarySince}))
       order by bt.value_date desc
    `),
    conn.execute<{ key: string; decision: string }>(sql`select key, decision from alert_resolutions where key like 'payroll-tx:%'`),
  ]);
  const silenced = silencedKeys(hidden.rows, todayInRiyadh());
  const byBen = new Map(list.filter((e) => e.ben).map((e) => [e.ben, e]));
  const out: TransferView[] = [];
  for (const t of txs.rows) {
    const freeMinor = t.amount_minor - Number(t.linked);
    if (freeMinor <= 0 || silenced.has(notPayrollKey(t.id))) continue;
    const beneficiaryId = beneficiaryIdOf(t.description, t.beneficiary);
    const viaOwner = t.category === "PERSONAL";
    /* رسومُ «راتب» بعشرين ريالاً بلا مستفيد ليست حوالةً لأحد */
    if (!viaOwner && !beneficiaryId && !beneficiaryNameOf(t.beneficiary, t.description)) continue;
    const who = beneficiaryId ? byBen.get(beneficiaryId) : undefined;
    out.push({
      id: t.id, day: t.day, amountMinor: t.amount_minor, freeMinor, viaOwner,
      payeeName: beneficiaryNameOf(t.beneficiary, t.description), beneficiaryId,
      suggestion: who ? { employeeId: who.id, employeeName: who.name, month: suggestedPayMonth(t.day) } : null,
      notInPnl: !viaOwner && !t.has_expense,
    });
  }
  return out;
}

export interface BankPayee {
  beneficiaryId: string;
  name: string;
  transfers: number;
  totalMinor: number;
  lastMinor: number;
  firstDay: string;
  lastDay: string;
}

/**
 * مَن حُوِّل له «راتب» في الكشف ولم يُسجَّل موظّفاً — يُضاف بضغطة. و«تحويل شخصي» حسابُ المالك نفسه،
 * فلا يُعرض موظّفاً (كان يُقترح في الصفحة كلَّ يوم بخمسٍ وستّين حوالة).
 */
export async function loadBankPayees(conn: Conn = db, { withHidden = false } = {}): Promise<BankPayee[]> {
  const [silenced, known, txs] = await Promise.all([
    loadSilenced("bank-payee", conn),
    conn.select({ ben: employees.bankBeneficiaryId }).from(employees),
    conn.execute<{ day: string; amount_minor: number; beneficiary: string | null; description: string | null }>(sql`
      select to_char(value_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD') as day, amount_minor, beneficiary_raw as beneficiary, description
        from bank_transactions where direction = 'DEBIT' and category = 'SALARY' order by value_date
    `),
  ]);
  const taken = new Set(known.map((k) => k.ben).filter(Boolean));
  const map = new Map<string, BankPayee>();
  for (const t of txs.rows) {
    const ben = beneficiaryIdOf(t.description, t.beneficiary);
    if (!ben || taken.has(ben) || (!withHidden && silenced.has(bankPayeeKey(ben)))) continue;
    const name = beneficiaryNameOf(t.beneficiary, t.description) ?? ben;
    const p = map.get(ben) ?? { beneficiaryId: ben, name, transfers: 0, totalMinor: 0, lastMinor: 0, firstDay: t.day, lastDay: t.day };
    p.transfers++;
    p.totalMinor += t.amount_minor;
    p.lastMinor = t.amount_minor;
    p.lastDay = t.day;
    map.set(ben, p);
  }
  return [...map.values()].sort((a, b) => b.lastDay.localeCompare(a.lastDay));
}

/**
 * أثرُ الربط في قائمة دخل الشهر: ما يُنقل من فئة الحوالة إلى فئة غرضها، أو يُخرج.
 * تحويلاتُ المالك بشهر الحوالة (كما تقرؤها قائمةُ الدخل)، وحوالاتُ «راتب» بشهر مصروفها
 * المقيَّد — وما لم يُقيَّد مصروفاً لا يُنقل منه شيء (ليس في القائمة أصلاً).
 */
export async function payrollReclass(month: string, conn: Conn = db): Promise<{ from: "SALARY" | "PERSONAL"; to: ReclassTarget; purpose: PayrollLinkPurpose; amountMinor: number; transfers: number }[]> {
  const { rows } = await conn.execute<{ category: string; purpose: string; total: string; n: number }>(sql`
    select bt.category::text as category, pl.purpose, sum(pl.amount_minor)::bigint as total, count(distinct bt.id)::int as n
      from payroll_links pl join bank_transactions bt on bt.id = pl.bank_transaction_id
     where pl.voided_at is null and bt.direction = 'DEBIT'
       and ((bt.category = 'PERSONAL' and to_char(bt.value_date at time zone 'Asia/Riyadh', 'YYYY-MM') = ${month})
         or (bt.category = 'SALARY'
             and exists (select 1 from expenses e where e.bank_transaction_id = bt.id and e.period_month = ${month} and e.category = 'SALARY')
             and not exists (select 1 from finance_declarations d where d.bank_transaction_id = bt.id and d.voided_at is null and d.kind = 'SPREAD')))
     group by 1, 2
  `);
  const out: { from: "SALARY" | "PERSONAL"; to: ReclassTarget; purpose: PayrollLinkPurpose; amountMinor: number; transfers: number }[] = [];
  for (const r of rows) {
    const from = r.category === "PERSONAL" ? "PERSONAL" as const : "SALARY" as const;
    const purpose = r.purpose as PayrollLinkPurpose;
    const to = reclassTarget(from, purpose);
    if (to) out.push({ from, to, purpose, amountMinor: Number(r.total), transfers: r.n });
  }
  return out;
}

/** ما وُزّع من كلّ حوالةٍ بغرضه — مفتاحُه الحوالة. تقسمها `transferParts` لكلّ شاشةٍ تعرض حركات البنك بأبوابها. */
export async function loadTransferPurposes(conn: Conn = db): Promise<Map<string, { purpose: PayrollLinkPurpose; amountMinor: number }[]>> {
  const rows = await conn.select({ txId: payrollLinks.bankTransactionId, purpose: payrollLinks.purpose, amountMinor: payrollLinks.amountMinor })
    .from(payrollLinks).where(isNull(payrollLinks.voidedAt));
  const out = new Map<string, { purpose: PayrollLinkPurpose; amountMinor: number }[]>();
  for (const { txId, ...part } of rows) out.set(txId, [...(out.get(txId) ?? []), part]);
  return out;
}

/* ─────────────────────────── الكتابة: الموظّف ─────────────────────────── */

export interface EmployeeInput {
  name: string;
  kind: "MONTHLY" | "PART_TIME";
  jobTitle: string | null;
  phone: string | null;
  nationalId: string | null;
  bankBeneficiaryId: string | null;
  iban: string | null;
  hiredOn: string;
  leftOn: string | null;
  shiftStart: string | null;
  shiftMinutes: number;
  lateGraceMinutes: number;
  daysOff: string;
  note: string | null;
}

export async function saveEmployee(id: string | null, input: EmployeeInput, firstRateMinor: number | null, actorId: string): Promise<string> {
  if (input.leftOn && input.leftOn < input.hiredOn) throw new PayrollRefused("يوم الخروج قبل يوم المباشرة.");
  return db.transaction(async (t) => {
    if (input.bankBeneficiaryId) {
      const [other] = await t.select({ id: employees.id, name: employees.name }).from(employees)
        .where(eq(employees.bankBeneficiaryId, input.bankBeneficiaryId)).limit(1);
      if (other && other.id !== id) throw new PayrollRefused(`رقم المستفيد هذا مسجّل للموظف «${other.name}».`);
    }
    if (id) {
      const [before] = await t.select().from(employees).where(eq(employees.id, id)).limit(1);
      if (!before) throw new PayrollRefused("الموظف غير موجود. حدّث الصفحة.");
      /* الدوامُ لا يُعدَّل من هنا: له تاريخٌ يسري منه (`saveShift`)، وكتابتُه فوق الصفّ تُخالف سطورَ التاريخ */
      const { shiftStart: _s, shiftMinutes: _m, daysOff: _d, lateGraceMinutes: _g, ...details } = input;
      void _s; void _m; void _d; void _g;
      await t.update(employees).set({ ...details, updatedAt: new Date() }).where(eq(employees.id, id));
      const { checkinTokenHash: _hidden, ...shown } = before;
      void _hidden;
      await recordAudit({ actorId, action: "EMPLOYEE_SAVED", entityType: "employee", entityId: id, before: shown, after: details }, t);
      return id;
    }
    const [row] = await t.insert(employees).values({ ...input, createdById: actorId }).returning({ id: employees.id });
    if (firstRateMinor !== null) {
      await t.insert(employeeRates).values({ employeeId: row.id, fromMonth: input.hiredOn.slice(0, 7), amountMinor: firstRateMinor, createdById: actorId });
    }
    await recordAudit({ actorId, action: "EMPLOYEE_SAVED", entityType: "employee", entityId: row.id, before: null, after: { ...input, rateMinor: firstRateMinor } }, t);
    return row.id;
  });
}

/**
 * حذفُ موظّفٍ أُضيف خطأً — ما دام لا أثرَ له: لا حوالةٌ وُزّعت عليه، ولا بندٌ، ولا حضور. ومن له أثرٌ
 * لا يُحذف بل يُكتب يومُ خروجه، فيبقى ما دُفع له في سجلّه.
 */
export async function deleteEmployee(id: string, actorId: string): Promise<boolean> {
  return db.transaction(async (t) => {
    const [before] = await t.select().from(employees).where(eq(employees.id, id)).for("update");
    if (!before) return false;
    const { rows } = await t.execute<{ n: number }>(sql`
      select (select count(*) from payroll_links where employee_id = ${id})
           + (select count(*) from payroll_adjustments where employee_id = ${id})
           + (select count(*) from payroll_attendance where employee_id = ${id})
           + (select count(*) from payroll_weeks where employee_id = ${id})
           + (select count(*) from payroll_violations where employee_id = ${id})
           + (select count(*) from attendance_checkins where employee_id = ${id}) as n`);
    if (Number(rows[0]?.n ?? 0) > 0) throw new PayrollRefused("له سجلّ (حوالات أو بنود أو حضور)، فلا يُحذف. اكتب يوم خروجه بدلاً من ذلك.");
    await t.delete(employees).where(eq(employees.id, id));
    const { checkinTokenHash: _hidden, ...shown } = before;
    void _hidden;
    await recordAudit({ actorId, action: "EMPLOYEE_DELETED", entityType: "employee", entityId: id, before: shown, after: null }, t);
    return true;
  });
}

/** «من سبتمبر ٣٥٠٠» — وإن كان للشهر نفسه راتبٌ استُبدل. */
export async function setRate(employeeId: string, fromMonth: string, amountMinor: number, actorId: string): Promise<void> {
  if (!(amountMinor > 0)) throw new PayrollRefused("اكتب الراتب رقماً أكبر من صفر.");
  await db.transaction(async (t) => {
    await assertEmployee(t, employeeId);
    const [before] = await t.select().from(employeeRates).where(and(eq(employeeRates.employeeId, employeeId), eq(employeeRates.fromMonth, fromMonth))).limit(1);
    if (before) await t.update(employeeRates).set({ amountMinor, createdById: actorId }).where(eq(employeeRates.id, before.id));
    else await t.insert(employeeRates).values({ employeeId, fromMonth, amountMinor, createdById: actorId });
    await recordAudit({ actorId, action: "EMPLOYEE_RATE_SET", entityType: "employee", entityId: employeeId, before: before ?? null, after: { fromMonth, amountMinor } }, t);
  });
}

export async function removeRate(rateId: string, actorId: string): Promise<boolean> {
  return db.transaction(async (t) => {
    const gone = await t.delete(employeeRates).where(eq(employeeRates.id, rateId)).returning();
    if (gone.length === 0) return false;
    await recordAudit({ actorId, action: "EMPLOYEE_RATE_REMOVED", entityType: "employee", entityId: gone[0].employeeId, before: gone[0], after: null }, t);
    return true;
  });
}

async function assertEmployee(t: Conn, employeeId: string): Promise<{ id: string; kind: "MONTHLY" | "PART_TIME"; name: string }> {
  const [e] = await t.select({ id: employees.id, kind: employees.kind, name: employees.name }).from(employees).where(eq(employees.id, employeeId)).limit(1);
  if (!e) throw new PayrollRefused("الموظف غير موجود. حدّث الصفحة.");
  return e;
}

/* ─────────────────────────── الكتابة: بنود الشهر ─────────────────────────── */

export async function addAdjustment(input: { employeeId: string; month: string; kind: PayrollAdjustmentKind; amountMinor: number; note: string | null }, actorId: string): Promise<string> {
  if (!(input.amountMinor > 0)) throw new PayrollRefused("اكتب المبلغ رقماً أكبر من صفر.");
  return db.transaction(async (t) => {
    await assertEmployee(t, input.employeeId);
    /* حدُّ الرصيد والنسبة يُقرأ ثمّ يُكتب: نقرتان متزامنتان كانتا تمرّان معاً فوق الحدّ — كما في `approveOvertime` */
    if (input.kind === "LOAN_REPAYMENT" || input.kind === "FINE") {
      await t.select({ id: employees.id }).from(employees).where(eq(employees.id, input.employeeId)).for("update");
    }
    if (input.kind === "LOAN_REPAYMENT") {
      const balance = (await loadLoanBalances(t)).get(input.employeeId) ?? 0;
      if (input.amountMinor > balance) throw new PayrollRefused(balance > 0 ? "القسط أكبر من رصيد سلفه." : "لا سلفة عليه لتُسدَّد. سجّل السلفة أولاً.");
    }
    /* حدودُ نظام العمل تُفرض عند الكتابة: قسطُ القرض ≤ ١٠٪ من الأجر (م ٩٢)، والتعويضُ ≤ أجر ٥ أيّام في الشهر (م ٩١) */
    if (input.kind === "LOAN_REPAYMENT" || input.kind === "FINE") {
      const rates = await t.select().from(employeeRates).where(eq(employeeRates.employeeId, input.employeeId));
      const wage = rateFor(rates, input.month);
      if (wage === null) throw new PayrollRefused("اكتب راتبه لهذا الشهر أولاً: الحد النظامي يُحسب منه.");
      const [{ total }] = await t.select({ total: sql<string>`coalesce(sum(${payrollAdjustments.amountMinor}), 0)` }).from(payrollAdjustments)
        .where(and(eq(payrollAdjustments.employeeId, input.employeeId), eq(payrollAdjustments.month, input.month), eq(payrollAdjustments.kind, input.kind), isNull(payrollAdjustments.voidedAt)));
      const cap = input.kind === "FINE" ? damageCapMinor(wage) : loanCapMinor(wage);
      const room = cap - Number(total);
      if (input.amountMinor > room) {
        const what = input.kind === "FINE" ? "لا يُحسم لتعويض الضرر في الشهر أكثر من أجر خمسة أيام (نظام العمل، م 91)" : "لا يزيد قسط السلفة على 10٪ من الراتب (نظام العمل، م 92)";
        throw new PayrollRefused(`${what}: الحد ${formatRiyalsDisplay(cap)} ريال${Number(total) > 0 ? `، وسُجّل منه ${formatRiyalsDisplay(Number(total))}` : ""}. سجّل الباقي في الشهر القادم.`);
      }
    }
    const [row] = await t.insert(payrollAdjustments).values({ ...input, createdById: actorId }).returning({ id: payrollAdjustments.id });
    await recordAudit({ actorId, action: "PAYROLL_ADJUSTMENT_ADDED", entityType: "payroll_adjustment", entityId: row.id, before: null, after: input }, t);
    return row.id;
  });
}

export async function voidAdjustment(id: string, actorId: string): Promise<boolean> {
  return db.transaction(async (t) => {
    const done = await t.update(payrollAdjustments).set({ voidedAt: new Date(), voidedById: actorId })
      .where(and(eq(payrollAdjustments.id, id), isNull(payrollAdjustments.voidedAt))).returning();
    if (done.length === 0) return false;
    /* سلفةٌ سُدّد منها لا تُسحب: يصير رصيدُه سالباً — اسحب الأقساط أوّلاً */
    if (done[0].kind === "LOAN_GIVEN" && ((await loadLoanBalances(t)).get(done[0].employeeId) ?? 0) < 0) {
      throw new PayrollRefused("سُدّد من هذه السلفة أقساط، فسحبها يجعل رصيده سالباً. اسحب الأقساط أولاً.");
    }
    await recordAudit({ actorId, action: "PAYROLL_ADJUSTMENT_VOIDED", entityType: "payroll_adjustment", entityId: id, before: done[0], after: null }, t);
    return true;
  });
}

/* ─────────────── العملُ الإضافيّ من تسجيل الحضور (119) ─────────────── */

export interface OvertimeView extends OvertimeDay {
  /** أجرُه بالمادّة ١٠٧ — `null` بلا راتبٍ مكتوب. */
  amountMinor: number | null;
  /** بندُ «عمل إضافي» الذي أُقرّ به — `null` لم يُقرّ. */
  approvedId: string | null;
  approvedMinor: number | null;
  dismissed: boolean;
}

export interface OvertimeMonth {
  days: OvertimeView[];
  /** أجرُ الساعة الإضافيّة — `null` بلا راتب. */
  hourMinor: number | null;
  shiftMinutes: number;
}

const overtimeKey = (employeeId: string, day: string) => `overtime:${employeeId}:${day}`;

/**
 * أيّامُ العمل الإضافيّ في فترة خصم الشهر — تُقاس من التسجيل لحظةَ الطلب (`overtime.ts`) ولا تُخزَّن
 * إلّا حين يُقرّها المالك. وأجرُ الدقيقة بدوام آخر الفترة كأجر التأخير.
 */
export async function loadOvertime(employeeId: string, month: string, conn: Conn = db): Promise<OvertimeMonth | null> {
  const [emp] = await conn.select().from(employees).where(eq(employees.id, employeeId));
  if (!emp || emp.kind !== "MONTHLY") return null;
  const period = deductionPeriod(month);
  const [{ base, rules }, checkins, rates, approved, dismissed] = await Promise.all([
    shiftContext(conn, emp),
    conn.select().from(attendanceCheckins).where(and(eq(attendanceCheckins.employeeId, employeeId), gte(attendanceCheckins.day, period.from), lte(attendanceCheckins.day, period.to))),
    conn.select().from(employeeRates).where(eq(employeeRates.employeeId, employeeId)),
    conn.select().from(payrollAdjustments).where(and(eq(payrollAdjustments.employeeId, employeeId), eq(payrollAdjustments.kind, "OVERTIME"), isNull(payrollAdjustments.voidedAt),
      gte(payrollAdjustments.workDay, period.from), lte(payrollAdjustments.workDay, period.to))),
    conn.select({ key: alertResolutions.key }).from(alertResolutions).where(sql`${alertResolutions}.key like ${`overtime:${employeeId}:%`}`),
  ]);
  const rate = rateFor(rates, month);
  const shiftMinutes = usualOn(period.to, base, rules).shiftMinutes;
  const measured = measureOvertime({
    checkins: checkins.filter((c) => checkinCounts(c.day, emp.id)).map((c) => ({ kind: c.kind, at: c.at, day: c.day, rejected: c.review === "REJECTED" })),
    shiftFor: (d) => shiftOn(d, base, rules),
    fromDay: period.from, toDay: period.to,
  });
  const byDay = new Map(approved.map((a) => [a.workDay, a]));
  const silenced = new Set(dismissed.map((d) => d.key));
  return {
    shiftMinutes,
    hourMinor: rate === null ? null : overtimeHourMinor(rate, shiftMinutes),
    days: measured.map((d) => ({
      ...d,
      amountMinor: rate === null ? null : overtimeMinor(rate, shiftMinutes, d.minutes),
      approvedId: byDay.get(d.day)?.id ?? null,
      approvedMinor: byDay.get(d.day)?.amountMinor ?? null,
      dismissed: silenced.has(overtimeKey(employeeId, d.day)),
    })),
  };
}

/**
 * يُقرّ أيّاماً من العمل الإضافيّ: كلُّ يومٍ بندُ «عمل إضافي» بيومه ودقائقه ومبلغه، يحسبه الخادم من
 * التسجيل الآن لا ممّا عرضته الشاشة. «كلّها» (`days: null`) للمقترَح وحده — المشكوكُ يُقرّ بيومه فقط.
 * وما أُقرّ لا يُكتب ثانيةً (الفهرسُ الفريد يحرس النقرتين المتزامنتين).
 */
export async function approveOvertime(input: { employeeId: string; month: string; days: readonly string[] | null }, actorId: string): Promise<number> {
  return db.transaction(async (t) => {
    await t.select({ id: employees.id }).from(employees).where(eq(employees.id, input.employeeId)).for("update");
    const ot = await loadOvertime(input.employeeId, input.month, t);
    if (!ot) throw new PayrollRefused("العمل الإضافي من التسجيل للموظفين الشهريين.");
    if (ot.hourMinor === null) throw new PayrollRefused("اكتب راتبه لهذا الشهر أولاً: أجر العمل الإضافي يُحسب منه.");
    const wanted = input.days === null ? null : new Set(input.days);
    const targets = ot.days.filter((d) => d.approvedId === null && d.status !== "BELOW_MIN" && d.amountMinor !== null
      && (wanted === null ? d.status === "SUGGESTED" && !d.dismissed : wanted.has(d.day)));
    if (wanted !== null && targets.length < wanted.size) {
      const missing = [...wanted].filter((d) => !targets.some((x) => x.day === d));
      if (missing.every((d) => ot.days.some((x) => x.day === d && x.approvedId !== null))) return 0;
      throw new PayrollRefused("تغيّر تسجيل هذا اليوم فلم يعد فيه عمل إضافي. حدّث الصفحة.");
    }
    if (targets.length === 0) return 0;
    const rows = await t.insert(payrollAdjustments).values(targets.map((d) => ({
      employeeId: input.employeeId,
      month: deductionMonthOf(d.day),
      kind: "OVERTIME" as const,
      amountMinor: d.amountMinor!,
      note: `${formatDay(d.day)}: ${countNoun(d.minutes, MINUTE)} ${d.restDay ? "في يوم راحته" : "بعد نهاية الدوام"}`,
      workDay: d.day,
      minutes: d.minutes,
      createdById: actorId,
    }))).onConflictDoNothing().returning({ id: payrollAdjustments.id, workDay: payrollAdjustments.workDay, amountMinor: payrollAdjustments.amountMinor });
    if (rows.length > 0) {
      await t.delete(alertResolutions).where(inArray(alertResolutions.key, rows.map((r) => overtimeKey(input.employeeId, r.workDay!))));
      await recordAudit({ actorId, action: "PAYROLL_OVERTIME_APPROVED", entityType: "employee", entityId: input.employeeId, before: null,
        after: { month: input.month, days: rows.map((r) => ({ day: r.workDay, amountMinor: r.amountMinor })) } }, t);
    }
    return rows.length;
  });
}

/** «ليس عملاً إضافياً» ليومٍ مقترح — يبقى معروضاً بلونٍ خافت ولا يدخل «أقرّها كلّها»، ويُعاد بضغطة. */
export async function dismissOvertime(input: { employeeId: string; day: string; dismissed: boolean }, actorId: string): Promise<void> {
  await db.transaction(async (t) => {
    const key = overtimeKey(input.employeeId, input.day);
    if (input.dismissed) {
      await t.insert(alertResolutions).values({ key, decision: "DISMISSED", userId: actorId })
        .onConflictDoUpdate({ target: alertResolutions.key, set: { decision: "DISMISSED", userId: actorId, at: new Date() } });
    } else {
      await t.delete(alertResolutions).where(eq(alertResolutions.key, key));
    }
    await recordAudit({ actorId, action: "PAYROLL_OVERTIME_DISMISSED", entityType: "employee", entityId: input.employeeId, before: null, after: { day: input.day, dismissed: input.dismissed } }, t);
  });
}

/* ─────────────── الإعفاءُ الجماعيّ من التأخير (120) ─────────────── */

/**
 * يُعفي كلَّ الموظّفين من كلّ تأخيرٍ في فترة خصم الشهر (أحمد، ٢٧ نوفمبر ٢٠٢٦): البندُ يبقى ولا يُحسم
 * منه أجرُ وقتٍ ولا جزاء، ويُحفظ ما كان سيُحسم لحظتَها (من المسيّر نفسه، `deductionItems`) ليُكتب في
 * القسيمة. والجزاءُ المعفى لا يُعدّ في التكرار. ما في حدود السماح لم يكن خصماً فلا يُمسّ، وما أُعفي قبلُ لا يُعاد.
 */
export async function waiveMonthLates(month: string, actorId: string): Promise<{ rows: number; employees: number; wageMinor: number; penaltyMinor: number }> {
  return db.transaction(async (t) => {
    const sheet = await loadPayrollMonth(month, t);
    const now = new Date();
    let rows = 0, wageMinor = 0, penaltyMinor = 0;
    const touched = new Set<string>();
    for (const r of sheet.rows) {
      if (r.employee.kind !== "MONTHLY") continue;
      const items = deductionItems({ kind: r.employee.kind, rateMinor: r.rateMinor, shiftMinutes: r.shiftMinutes, graceMinutes: r.employee.lateGraceMinutes, attendance: r.attendance, violations: r.violations });
      for (const i of items) {
        if (i.kind !== "LATE" || i.withinGrace || i.waivedAt) continue;
        const wage = i.wageMinor ?? 0;
        const pen = i.penalty && !i.penalty.waived && i.penalty.amountMinor !== null ? i.penalty.amountMinor : 0;
        await t.update(payrollAttendance).set({ waivedAt: now, waivedById: actorId, waivedWageMinor: wage, waivedPenaltyMinor: pen, waivedPrevPenalty: i.penaltyWaived, penaltyWaived: true })
          .where(and(eq(payrollAttendance.id, i.id), isNull(payrollAttendance.voidedAt), isNull(payrollAttendance.waivedAt)));
        rows++; wageMinor += wage; penaltyMinor += pen; touched.add(r.employee.id);
      }
    }
    await recordAudit({ actorId, action: "PAYROLL_LATES_WAIVED", entityType: "payroll_month", entityId: month, before: null, after: { month, rows, employees: touched.size, wageMinor, penaltyMinor } }, t);
    return { rows, employees: touched.size, wageMinor, penaltyMinor };
  });
}

/** سحبُ الإعفاء الجماعيّ: يعود كلُّ تأخيرٍ أُعفي في فترة الشهر كما كان، والعفوُ عن جزائه كما كان قبله. */
export async function unwaiveMonthLates(month: string, actorId: string): Promise<number> {
  return db.transaction(async (t) => {
    const period = deductionPeriod(month);
    const done = await t.update(payrollAttendance)
      .set({ waivedAt: null, waivedById: null, waivedWageMinor: null, waivedPenaltyMinor: null, penaltyWaived: sql`coalesce(${payrollAttendance}.waived_prev_penalty, false)`, waivedPrevPenalty: null })
      .where(and(gte(payrollAttendance.day, period.from), lte(payrollAttendance.day, period.to), eq(payrollAttendance.kind, "LATE"), sql`${payrollAttendance}.waived_at is not null`))
      .returning({ id: payrollAttendance.id });
    await recordAudit({ actorId, action: "PAYROLL_LATES_UNWAIVED", entityType: "payroll_month", entityId: month, before: null, after: { month, rows: done.length } }, t);
    return done.length;
  });
}

/* ─────────────── ما أُلغي من الخصم — للقسيمة ─────────────── */

export interface CancelledDeduction {
  day: string | null;
  /** «تأخر ٤٠ دقيقة» · «غياب» · «خصم بموافقته الخطية» · بندُ مخالفة. */
  what: string;
  kind: "ATTENDANCE" | "VIOLATION" | "ADJUSTMENT";
  /** لبنود الحضور: نوعُها ودقائقُها — لسجلّ الحضور في القسيمة. */
  attKind?: AttendanceKind;
  minutes?: number | null;
  /** ما كان سيُحسم لو لم يُلغَ: أجرُ الوقت + جزاءُ البند بمرّته — `null` بلا راتبٍ معروف. */
  amountMinor: number | null;
  /** تفصيلُه: «أجر الوقت ٨٫٦٤ + جزاء ٢٩٫١٧». */
  detail?: string;
}

/**
 * خصومٌ ألغاها المالك في الشهر (أحمد، ٢٧ نوفمبر ٢٠٢٦: «أيّ خصمٍ ألغيته يُكتب في القسيمة أنّه كان
 * ثمّ أُلغي، ليعرف الموظّف» — «وجنبه المبلغ»): يومُ تأخيرٍ أو انصرافٍ أو غيابٍ أُلغي بـ«ألغِ الخصم»
 * (سجلُّ التدقيق يميّزه عمّا استبدله النظامُ أو تعديلُ الدقائق) ولم يحلّ محلَّه بندٌ من نوعه، ومخالفةٌ
 * سُحبت، وخصمٌ يدويٌّ سُحب. والمبلغُ يُحسب كأنّه لم يُلغَ: البنودُ الملغاة تُعاد إلى السجلّ في حسابٍ
 * افتراضيّ (`monthViolations` · `deductionItems`) فيُعرف أجرُ وقتها وجزاؤها بمرّته. لا يُكتب شيء.
 */
export async function loadCancelledDeductions(employeeId: string, month: string, graceMinutes: number, conn: Conn = db): Promise<CancelledDeduction[]> {
  const period = deductionPeriod(month);
  const historyFrom = addDays(period.from, -(REPEAT_WINDOW_DAYS * 2));
  const [[emp], rates, cleared, history, viol, manualLive, adj] = await Promise.all([
    conn.select().from(employees).where(eq(employees.id, employeeId)),
    conn.select().from(employeeRates).where(eq(employeeRates.employeeId, employeeId)),
    conn.select().from(payrollAttendance)
      .where(and(eq(payrollAttendance.employeeId, employeeId), gte(payrollAttendance.day, period.from), lte(payrollAttendance.day, period.to),
        inArray(payrollAttendance.kind, ["LATE", "EARLY", "ABSENT"]), sql`${payrollAttendance}.voided_at is not null`,
        sql`exists (select 1 from ${auditLogs} where ${auditLogs}.action = 'PAYROLL_ATTENDANCE_CLEARED' and ${auditLogs}.entity_id = ${payrollAttendance}.id)`)),
    conn.select().from(payrollAttendance)
      .where(and(eq(payrollAttendance.employeeId, employeeId), gte(payrollAttendance.day, historyFrom), lte(payrollAttendance.day, period.to), isNull(payrollAttendance.voidedAt))),
    conn.select().from(payrollViolations)
      .where(and(eq(payrollViolations.employeeId, employeeId), gte(payrollViolations.day, period.from), lte(payrollViolations.day, period.to), sql`${payrollViolations}.voided_at is not null`)),
    conn.select().from(payrollViolations)
      .where(and(eq(payrollViolations.employeeId, employeeId), gte(payrollViolations.day, historyFrom), lte(payrollViolations.day, period.to), isNull(payrollViolations.voidedAt))),
    conn.select({ kind: payrollAdjustments.kind, amountMinor: payrollAdjustments.amountMinor, note: payrollAdjustments.note }).from(payrollAdjustments)
      .where(and(eq(payrollAdjustments.employeeId, employeeId), eq(payrollAdjustments.month, month), inArray(payrollAdjustments.kind, ["DEDUCTION", "FINE", "LOAN_REPAYMENT"]), sql`${payrollAdjustments}.voided_at is not null`)),
  ]);
  if (!emp) return [];
  /* بقي لليوم بندٌ من نوعه (عُدّلت دقائقه) أو غيابٌ أو إجازةٌ تنفيه: ليس إلغاءً */
  const inPeriod = history.filter((a) => a.day >= period.from);
  const live = new Set(inPeriod.map((a) => `${a.day}:${a.kind}`));
  const replaced = (day: string, kind: AttendanceKind) => live.has(`${day}:${kind}`) || live.has(`${day}:ABSENT`) || live.has(`${day}:LEAVE`);
  const seen = new Set<string>();
  const picked: typeof cleared = [];
  for (const a of [...cleared].sort((x, y) => x.day.localeCompare(y.day) || (y.voidedAt?.getTime() ?? 0) - (x.voidedAt?.getTime() ?? 0))) {
    const key = `${a.day}:${a.kind}`;
    if (seen.has(key) || replaced(a.day, a.kind)) continue;
    /* ما كان في السماح لم يكن خصماً */
    if (a.kind === "LATE" && (a.minutes ?? 0) <= graceMinutes) continue;
    if (a.kind === "EARLY" && (a.minutes ?? 0) <= EARLY_GRACE_MINUTES) continue;
    seen.add(key);
    picked.push(a);
  }

  /* الحسابُ الافتراضيّ: الملغى قائمٌ (بلا إعفاءٍ ولا عفو)، والمسحوبُ من المخالفات قائم */
  const rate = emp.kind === "MONTHLY" ? rateFor(rates, month) : null;
  const { base, rules } = await shiftContext(conn, emp);
  const usual = usualOn(period.to, base, rules);
  const restored = picked.map((a) => ({ ...a, voidedAt: null, waivedAt: null, penaltyWaived: false }));
  const hypHistory = [...history, ...restored];
  const hypManual = [...manualLive, ...viol.map((v) => ({ ...v, voidedAt: null, waived: false }))];
  const regs = rate === null ? null : monthViolations({
    month, monthlyMinor: rate, graceMinutes, daysOff: usual.daysOff,
    history: hypHistory, manual: hypManual.map((v) => ({ id: v.id, day: v.day, code: v.code, waived: v.waived, note: v.note })),
  });
  const items = rate === null || !regs ? [] : deductionItems({
    kind: emp.kind, rateMinor: rate, shiftMinutes: usual.shiftMinutes, graceMinutes,
    attendance: [...inPeriod, ...restored], violations: regs.items,
  });
  const itemById = new Map(items.map((i) => [i.id, i]));
  const violById = new Map((regs?.items ?? []).map((v) => [v.id, v]));

  const out: CancelledDeduction[] = [];
  for (const a of picked) {
    const i = itemById.get(a.id);
    const wage = i?.wageMinor ?? null;
    const pen = i?.penalty && !i.penalty.warning && i.penalty.amountMinor !== null ? i.penalty.amountMinor : 0;
    out.push({
      day: a.day, kind: "ATTENDANCE", attKind: a.kind, minutes: a.minutes,
      what: a.kind === "LATE" ? `تأخر ${countNoun(a.minutes ?? 0, MINUTE)}` : a.kind === "EARLY" ? `انصرف قبل الموعد بـ${countNounGen(a.minutes ?? 0, MINUTE)}` : "غياب",
      amountMinor: wage === null ? null : wage + pen,
      detail: wage === null ? undefined : `${a.kind === "ABSENT" ? "أجر اليوم" : "أجر الوقت"} ${formatRiyalsDisplay(wage)}${pen > 0 ? ` + جزاء ${formatRiyalsDisplay(pen)}` : i?.penalty?.warning ? " + إنذار" : ""}`,
    });
  }
  for (const v of viol) {
    const x = violById.get(v.id);
    out.push({ day: v.day, kind: "VIOLATION", what: `مخالفة البند ${v.code}${v.note ? ` (${v.note})` : ""}`, amountMinor: x?.amountMinor ?? null });
  }
  for (const a of adj) out.push({ day: null, kind: "ADJUSTMENT", what: `${a.kind === "DEDUCTION" ? "خصم بموافقته الخطية" : a.kind === "FINE" ? "تعويض ضرر أو مخالفة بلدية" : "قسط سلفة"}${a.note ? ` (${a.note})` : ""}`, amountMinor: a.amountMinor });
  return out.sort((x, y) => (x.day ?? "9999").localeCompare(y.day ?? "9999"));
}

const MINUTE_KINDS: ReadonlySet<AttendanceKind> = new Set(["LATE", "EARLY"]);

/**
 * يومُ تأخيرٍ أو انصرافٍ مبكّر أو غيابٍ أو إجازة — يستبدل ما سُجّل لليوم نفسه بالنوع نفسه.
 * والغيابُ والإجازةُ لا يجتمعان في يوم، ولا يجتمعان مع تأخير.
 */
export async function setAttendance(input: { employeeId: string; day: string; kind: AttendanceKind; minutes: number | null; note: string | null; disrupted?: boolean; leaveType?: LeaveType }, actorId: string | null, conn?: Conn): Promise<void> {
  const minutes = MINUTE_KINDS.has(input.kind) ? input.minutes : null;
  if (MINUTE_KINDS.has(input.kind) && !(minutes && minutes > 0)) throw new PayrollRefused("اكتب عدد الدقائق.");
  const run = async (t: Conn) => {
    await assertEmployee(t, input.employeeId);
    const clash: AttendanceKind[] = input.kind === "ABSENT" || input.kind === "LEAVE" ? ["LATE", "EARLY", "ABSENT", "LEAVE"] : [input.kind, "ABSENT", "LEAVE"];
    const before = await t.update(payrollAttendance).set({ voidedAt: new Date() })
      .where(and(eq(payrollAttendance.employeeId, input.employeeId), eq(payrollAttendance.day, input.day), inArray(payrollAttendance.kind, clash), isNull(payrollAttendance.voidedAt)))
      .returning();
    const [row] = await t.insert(payrollAttendance).values({ ...input, minutes, disrupted: input.kind === "LATE" && input.disrupted === true, leaveType: input.kind === "LEAVE" ? input.leaveType ?? "ANNUAL" : null, source: "MANUAL", createdById: actorId }).returning({ id: payrollAttendance.id });
    await recordAudit({ actorId, action: "PAYROLL_ATTENDANCE_SET", entityType: "payroll_attendance", entityId: row.id, before: before.length > 0 ? before : null, after: { ...input, minutes } }, t);
  };
  if (conn) await run(conn);
  else await db.transaction(run);
}

export async function clearAttendance(id: string, actorId: string): Promise<boolean> {
  return db.transaction(async (t) => {
    const done = await t.update(payrollAttendance).set({ voidedAt: new Date() })
      .where(and(eq(payrollAttendance.id, id), isNull(payrollAttendance.voidedAt))).returning();
    if (done.length === 0) return false;
    await recordAudit({ actorId, action: "PAYROLL_ATTENDANCE_CLEARED", entityType: "payroll_attendance", entityId: id, before: done[0], after: null }, t);
    return true;
  });
}

/**
 * تراجعٌ عن إلغاء خصم يوم — يعود البندُ كما كان، ما لم يُسجَّل لليوم بعده ما يحلّ محلّه
 * (النوعُ نفسُه، أو غيابٌ أو إجازة تنفيه).
 */
export async function restoreAttendance(id: string, actorId: string): Promise<boolean> {
  return db.transaction(async (t) => {
    const [row] = await t.select().from(payrollAttendance).where(eq(payrollAttendance.id, id)).for("update");
    if (!row || row.voidedAt === null) return false;
    const clash: AttendanceKind[] = row.kind === "ABSENT" || row.kind === "LEAVE" ? ["LATE", "EARLY", "ABSENT", "LEAVE"] : [row.kind, "ABSENT", "LEAVE"];
    const [taken] = await t.select({ id: payrollAttendance.id }).from(payrollAttendance)
      .where(and(eq(payrollAttendance.employeeId, row.employeeId), eq(payrollAttendance.day, row.day), inArray(payrollAttendance.kind, clash), isNull(payrollAttendance.voidedAt))).limit(1);
    if (taken) throw new PayrollRefused("سُجّل لهذا اليوم بعده ما يحلّ محلّه. عدّله من بنود الشهر.");
    await t.update(payrollAttendance).set({ voidedAt: null }).where(eq(payrollAttendance.id, id));
    await recordAudit({ actorId, action: "PAYROLL_ATTENDANCE_RESTORED", entityType: "payroll_attendance", entityId: id, before: null, after: { day: row.day, kind: row.kind, minutes: row.minutes } }, t);
    return true;
  });
}

export interface ShiftInput {
  shiftStart: string | null;
  shiftMinutes: number;
  lateGraceMinutes: number;
  daysOff: string;
  /** وقتٌ مخصَّص لأيّامٍ من الأسبوع — يحلّ محلّ ما قبله كلّه. `undefined`: يبقى ما كان نافذاً. */
  week?: readonly { weekday: number; shiftStart: string; shiftMinutes: number }[];
  /** يسري من هذا اليوم (106). `undefined`: من اليوم. */
  fromDay?: string;
}

export interface ShiftSaved {
  late: number;
  early: number;
  /** بنودُ تأخيرٍ وانصرافٍ حُسبت من الحضور فأُعيد حسابُها بالدوام الجديد (تغييرٌ بتاريخٍ مضى). */
  recalculated: number;
}

/** أبعدُ ما يُرجَع إليه بتاريخ التغيير، وأبعدُ ما يُقدَّم — سنةٌ في كلٍّ منهما. */
const PLAN_REACH_DAYS = 366;

/**
 * الدوامُ: من الساعة كم إلى كم، وأيّامُ الراحة، ووقتُ أيّام الأسبوع — نافذاً من يومٍ يختاره المالك
 * (106)، والسماحُ للموظّف كلّه. ما قبل اليوم يبقى بدوامه: أوّلُ تغييرٍ بتاريخ يحفظ الدوامَ السابق
 * سطراً من يوم المباشرة. وصفُّ الموظّف يُساير الدوامَ النافذ اليوم.
 * وتغييرٌ من اليوم أو قبله يُعيد حسابَ ما حُسب من الحضور في فترة الخصم الجارية منذ ذلك اليوم
 * (`recalcFromCheckins`)، ويحسب ما سُجّل ولم يُحسب (`backfillFromCheckins`).
 */
export async function saveShift(employeeId: string, input: ShiftInput, actorId: string, today = todayInRiyadh(), conn: Conn = db): Promise<ShiftSaved> {
  const fromDay = input.fromDay ?? today;
  if (fromDay < addDays(today, -PLAN_REACH_DAYS) || fromDay > addDays(today, PLAN_REACH_DAYS)) throw new PayrollRefused("اختر تاريخاً خلال سنة من اليوم.");
  return conn.transaction(async (t) => {
    const [before] = await t.select().from(employees).where(eq(employees.id, employeeId)).for("update");
    if (!before) throw new PayrollRefused("الموظف غير موجود. حدّث الصفحة.");
    if (before.leftOn && fromDay > before.leftOn) throw new PayrollRefused("هذا التاريخ بعد خروجه من العمل.");
    const ctx = await shiftContext(t, before);
    const prior = usualOn(fromDay, ctx.base, ctx.rules);
    const plans = ctx.base.plans;

    /* أوّلُ تغييرٍ بتاريخٍ بعد المباشرة: الدوامُ السابق سطرٌ من يوم المباشرة، فلا يتبدّل حكمُ ما مضى */
    if (plans.length === 0 && fromDay > before.hiredOn) {
      await t.insert(employeeShiftPlans).values({ employeeId, fromDay: before.hiredOn, shiftStart: prior.shiftStart, shiftMinutes: prior.shiftMinutes, daysOff: prior.daysOff, week: [...prior.week], createdById: actorId });
    }
    /* يومُ الراحة لا وقتَ له، ووقتٌ يساوي الأصل لا يُكتب */
    const week = (input.week ?? prior.week).filter((w) => input.shiftStart && !input.daysOff.includes(String(w.weekday)) && !(w.shiftStart === input.shiftStart && w.shiftMinutes === input.shiftMinutes))
      .map((w) => ({ weekday: w.weekday, shiftStart: w.shiftStart, shiftMinutes: w.shiftMinutes }));
    const replaced = await t.delete(employeeShiftPlans).where(and(eq(employeeShiftPlans.employeeId, employeeId), eq(employeeShiftPlans.fromDay, fromDay))).returning();
    await t.insert(employeeShiftPlans).values({ employeeId, fromDay, shiftStart: input.shiftStart, shiftMinutes: input.shiftMinutes, daysOff: input.daysOff, week, createdById: actorId });

    /* صفُّ الموظّف وأيّامُ أسبوعه = النافذُ اليوم — لمن يقرأ الصفَّ وحده */
    const after = await shiftContext(t, before);
    const now = usualOn(today, after.base, after.rules);
    await t.update(employees).set({ shiftStart: now.shiftStart, shiftMinutes: now.shiftMinutes, daysOff: now.daysOff, lateGraceMinutes: input.lateGraceMinutes, updatedAt: new Date() }).where(eq(employees.id, employeeId));
    await t.delete(employeeShifts).where(and(eq(employeeShifts.employeeId, employeeId), sql`${employeeShifts}.weekday is not null`));
    if (now.week.length > 0) {
      await t.insert(employeeShifts).values(now.week.map((w) => ({ employeeId, weekday: w.weekday, shiftStart: w.shiftStart, shiftMinutes: w.shiftMinutes, createdById: actorId })));
    }
    await recordAudit({
      actorId, action: "EMPLOYEE_SHIFT_SAVED", entityType: "employee", entityId: employeeId,
      before: { fromDay, prior, replaced: replaced[0] ?? null, lateGraceMinutes: before.lateGraceMinutes },
      after: { ...input, fromDay, week },
    }, t);

    /* «من اليوم» يشمل ما حُسب اليومَ قبل الحفظ — دخولُ الصباح حُكم عليه بالدوام القديم */
    const recalculated = fromDay <= today ? await recalcFromCheckins(t, employeeId, fromDay, actorId, today) : 0;
    const found = fromDay <= today ? await backfillFromCheckins(t, employeeId, today) : { late: 0, early: 0 };
    return { ...found, recalculated };
  });
}

/**
 * يُعيد حسابَ ما حُسب من الحضور (لا ما كتبه المالك ولا ما ألغاه) منذ يومٍ بدوامه النافذ فيه —
 * في فترة الخصم الجارية وحدها، فما قبلها صُرف. الدقائقُ تُعدَّل، وما لم يعد تأخيراً يُلغى. ومرّتين = مرّة.
 */
async function recalcFromCheckins(t: Conn, employeeId: string, fromDay: string, actorId: string, today: string): Promise<number> {
  const [emp] = await t.select().from(employees).where(eq(employees.id, employeeId)).limit(1);
  if (!emp || emp.kind !== "MONTHLY") return 0;
  const period = deductionPeriod(deductionMonthOf(today));
  const from = fromDay > period.from ? fromDay : period.from;
  if (from > today) return 0;
  const { base, rules } = await shiftContext(t, emp);
  const [derived, checks] = await Promise.all([
    t.select().from(payrollAttendance).where(and(eq(payrollAttendance.employeeId, employeeId), eq(payrollAttendance.source, "CHECKIN"), inArray(payrollAttendance.kind, ["LATE", "EARLY"]),
      isNull(payrollAttendance.voidedAt), gte(payrollAttendance.day, from), lte(payrollAttendance.day, today))),
    t.select().from(attendanceCheckins).where(and(eq(attendanceCheckins.employeeId, employeeId), gte(attendanceCheckins.day, from), lte(attendanceCheckins.day, today))).orderBy(attendanceCheckins.at),
  ]);
  const counted = checks.filter((c) => c.review !== "REJECTED");
  let changed = 0;
  for (const row of derived) {
    const shift = shiftOn(row.day, base, rules);
    let minutes = 0;
    /* من لا يسجّل حضوراً لا يُشتقّ له شيء: ما كُتب عليه يُلغى بتدقيقه */
    if (derivesFromCheckins(emp) && !shift.off && shift.start) {
      const ins = counted.filter((c) => c.day === row.day && c.kind === "IN");
      const outs = counted.filter((c) => c.day === row.day && c.kind === "OUT");
      if (row.kind === "LATE" && ins.length > 0) minutes = lateMinutesAt(ins[0].at, row.day, shift.start);
      if (row.kind === "EARLY" && ins.length > 0 && outs.length > 0) minutes = earlyMinutesAt(outs[outs.length - 1].at, row.day, shift.start, shift.minutes);
      minutes = Math.min(shift.minutes, MAX_SHIFT_MINUTES, minutes);
    }
    if (minutes === row.minutes) continue;
    if (minutes > 0) await t.update(payrollAttendance).set({ minutes }).where(eq(payrollAttendance.id, row.id));
    else await t.update(payrollAttendance).set({ voidedAt: new Date() }).where(eq(payrollAttendance.id, row.id));
    await recordAudit({ actorId, action: "PAYROLL_ATTENDANCE_SET", entityType: "payroll_attendance", entityId: row.id, before: { day: row.day, kind: row.kind, minutes: row.minutes }, after: minutes > 0 ? { minutes, why: "تغيّر الدوام من تاريخ" } : null }, t);
    changed++;
  }
  return changed;
}

/** يُلغي تغييرَ دوامٍ قادماً لم يحلّ يومُه — وما مضى لا يُلغى، يُكتب فوقه تغييرٌ جديد. */
export async function removeShiftPlan(employeeId: string, fromDay: string, actorId: string, today = todayInRiyadh(), conn: Conn = db): Promise<boolean> {
  if (fromDay <= today) throw new PayrollRefused("هذا الدوام بدأ. لتغييره اكتب دواماً جديداً من تاريخ.");
  return conn.transaction(async (t) => {
    const done = await t.delete(employeeShiftPlans).where(and(eq(employeeShiftPlans.employeeId, employeeId), eq(employeeShiftPlans.fromDay, fromDay))).returning();
    if (done.length === 0) return false;
    await recordAudit({ actorId, action: "EMPLOYEE_SHIFT_SAVED", entityType: "employee", entityId: employeeId, before: done[0], after: null }, t);
    return true;
  });
}

/** أطولُ إجازةٍ تُكتب مرّةً واحدة. */
export const MAX_LEAVE_SPAN_DAYS = 60;

/**
 * إجازةٌ من يومٍ إلى يوم — «إجازة» لكلّ يوم عملٍ فيها، لا يُخصم عنه ولا يُعدّ غياباً. أيّامُ الراحة
 * تُترك. يحلّ محلّ ما سُجّل لليوم من تأخيرٍ أو غياب (`setAttendance`)، ومعاملةٌ واحدة: كلُّها أو لا شيء.
 */
export async function setLeave(input: { employeeId: string; fromDay: string; toDay: string; note: string | null; leaveType?: LeaveType }, actorId: string, conn: Conn = db): Promise<{ days: number; restDays: number }> {
  if (input.toDay < input.fromDay) throw new PayrollRefused("آخر يوم في الإجازة قبل أولها.");
  const span = Math.round((Date.parse(`${input.toDay}T00:00:00Z`) - Date.parse(`${input.fromDay}T00:00:00Z`)) / 86_400_000) + 1;
  if (span > MAX_LEAVE_SPAN_DAYS) throw new PayrollRefused(`الإجازة أطول من ${MAX_LEAVE_SPAN_DAYS} يوماً. اكتبها على دفعتين.`);
  return conn.transaction(async (t) => {
    const [emp] = await t.select().from(employees).where(eq(employees.id, input.employeeId)).for("update");
    if (!emp) throw new PayrollRefused("الموظف غير موجود. حدّث الصفحة.");
    if (input.fromDay < emp.hiredOn) throw new PayrollRefused("أول الإجازة قبل مباشرته.");
    if (emp.leftOn && input.toDay > emp.leftOn) throw new PayrollRefused("آخر الإجازة بعد خروجه من العمل.");
    const { base, rules } = await shiftContext(t, emp);
    let days = 0, restDays = 0;
    for (let i = 0; i < span; i++) {
      const day = addDays(input.fromDay, i);
      if (shiftOn(day, base, rules).off) { restDays++; continue; }
      await setAttendance({ employeeId: emp.id, day, kind: "LEAVE", minutes: null, note: input.note ?? LEAVE_TYPE_LABEL[input.leaveType ?? "ANNUAL"], leaveType: input.leaveType ?? "ANNUAL" }, actorId, t);
      days++;
    }
    if (days === 0) throw new PayrollRefused("كل هذه الأيام أيام راحته. لا شيء يُسجَّل.");
    return { days, restDays };
  });
}

/** يُزيل الإجازةَ من يومٍ إلى يوم — يُبطَل بندُ كلِّ يومٍ ولا يُحذف. */
export async function clearLeave(input: { employeeId: string; fromDay: string; toDay: string }, actorId: string, conn: Conn = db): Promise<number> {
  return conn.transaction(async (t) => {
    const done = await t.update(payrollAttendance).set({ voidedAt: new Date() })
      .where(and(eq(payrollAttendance.employeeId, input.employeeId), eq(payrollAttendance.kind, "LEAVE"), isNull(payrollAttendance.voidedAt),
        gte(payrollAttendance.day, input.fromDay), lte(payrollAttendance.day, input.toDay))).returning({ id: payrollAttendance.id, day: payrollAttendance.day });
    if (done.length > 0) {
      await recordAudit({ actorId, action: "PAYROLL_ATTENDANCE_CLEARED", entityType: "employee", entityId: input.employeeId, before: { leave: done.map((d) => d.day) }, after: null }, t);
    }
    return done.length;
  });
}

export interface LeaveSpan { fromDay: string; toDay: string; days: number; note: string | null; leaveType: LeaveType }

export const LEAVE_TYPE_LABEL: Record<LeaveType, string> = { ANNUAL: "إجازة سنوية", SICK: "إجازة مرضية", UNPAID: "إجازة بلا أجر" };

/**
 * إجازاتُه من يومٍ فصاعداً، أيّاماً متّصلةً في سطر — أيّامُ الراحة بينها لا تقطعها.
 */
export async function loadLeave(employeeId: string, fromDay: string, conn: Conn = db): Promise<LeaveSpan[]> {
  const rows = await conn.select({ day: payrollAttendance.day, note: payrollAttendance.note, leaveType: payrollAttendance.leaveType }).from(payrollAttendance)
    .where(and(eq(payrollAttendance.employeeId, employeeId), eq(payrollAttendance.kind, "LEAVE"), isNull(payrollAttendance.voidedAt), gte(payrollAttendance.day, fromDay)))
    .orderBy(payrollAttendance.day);
  return groupLeave(rows);
}

/** يجمع أيّامَ الإجازة سطوراً: يومٌ يلي سابقَه بثلاثة أيّامٍ أو أقلّ (راحةٌ بينهما) من السطر نفسه — والنوعُ نفسُه. */
export function groupLeave(rows: readonly { day: string; note: string | null; leaveType?: LeaveType | null }[]): LeaveSpan[] {
  const spans: LeaveSpan[] = [];
  for (const r of rows) {
    const type = r.leaveType ?? "ANNUAL";
    const last = spans[spans.length - 1];
    if (last && last.leaveType === type && r.day <= addDays(last.toDay, 3) && r.day > last.toDay) { last.toDay = r.day; last.days++; continue; }
    if (last && r.day === last.toDay) continue;
    spans.push({ fromDay: r.day, toDay: r.day, days: 1, note: r.note, leaveType: type });
  }
  return spans;
}

/**
 * دوامُ يومٍ بعينه — وقتٌ غيرُ المعتاد، أو راحة، أو دوامٌ في يوم راحته. يستبدل ما كُتب لليوم.
 * ما سُجّل لليوم من حضورٍ يُحسب بالدوام الجديد من تسجيلاته التالية، وما حُسب قبله يبقى ويُعدَّل من قائمة الخصم.
 */
export async function setDayShift(employeeId: string, input: { day: string; off: boolean; shiftStart: string | null; shiftMinutes: number | null; note: string | null }, actorId: string): Promise<void> {
  if (!input.off && (!input.shiftStart || !input.shiftMinutes)) throw new PayrollRefused("اكتب وقت الدوام لهذا اليوم، أو اجعله راحة.");
  await db.transaction(async (t) => {
    await assertEmployee(t, employeeId);
    const before = await t.delete(employeeShifts).where(and(eq(employeeShifts.employeeId, employeeId), eq(employeeShifts.day, input.day))).returning();
    await t.insert(employeeShifts).values({
      employeeId, day: input.day, off: input.off, shiftStart: input.off ? null : input.shiftStart, shiftMinutes: input.off ? null : input.shiftMinutes,
      note: input.note, createdById: actorId,
    });
    await recordAudit({ actorId, action: "EMPLOYEE_SHIFT_SAVED", entityType: "employee", entityId: employeeId, before: before.length > 0 ? before : null, after: input }, t);
  });
}

export async function removeDayShift(employeeId: string, day: string, actorId: string): Promise<boolean> {
  return db.transaction(async (t) => {
    const done = await t.delete(employeeShifts).where(and(eq(employeeShifts.employeeId, employeeId), eq(employeeShifts.day, day))).returning();
    if (done.length === 0) return false;
    await recordAudit({ actorId, action: "EMPLOYEE_SHIFT_SAVED", entityType: "employee", entityId: employeeId, before: done, after: null }, t);
    return true;
  });
}

/**
 * يحسب التأخيرَ والانصرافَ المبكّر من تسجيلات فترة الخصم الجارية — للأيّام التي لم يُكتب لها شيءٌ
 * قطّ من نوعها. ما ألغاه صاحبُ المقهى (بندٌ ملغى) أو كتبه بيده أو ردّه لا يُعاد: يومٌ له أيُّ بندٍ
 * من النوع — قائمٍ أو ملغى — يُترك كما هو. ويُعطي النتيجةَ نفسَها إن شُغِّل مرّتين.
 */
export async function backfillFromCheckins(t: Conn, employeeId: string, today = todayInRiyadh()): Promise<{ late: number; early: number }> {
  const [emp] = await t.select().from(employees).where(eq(employees.id, employeeId)).limit(1);
  if (!emp || !derivesFromCheckins(emp)) return { late: 0, early: 0 };
  const { base, rules } = await shiftContext(t, emp);
  const period = deductionPeriod(deductionMonthOf(today));
  const from = [emp.hiredOn, period.from, COUNTS_FROM_START.has(emp.id) ? period.from : CHECKIN_COUNTS_FROM].sort()[2];
  const to = today < period.to ? today : period.to;
  if (from > to) return { late: 0, early: 0 };
  const [checks, rows] = await Promise.all([
    t.select().from(attendanceCheckins).where(and(eq(attendanceCheckins.employeeId, employeeId), gte(attendanceCheckins.day, from), lte(attendanceCheckins.day, to))).orderBy(attendanceCheckins.at),
    t.select({ day: payrollAttendance.day, kind: payrollAttendance.kind, voidedAt: payrollAttendance.voidedAt, source: payrollAttendance.source }).from(payrollAttendance)
      .where(and(eq(payrollAttendance.employeeId, employeeId), gte(payrollAttendance.day, from), lte(payrollAttendance.day, to))),
  ]);
  const touched = new Set(rows.map((r) => `${r.day}:${r.kind}`));
  const excused = new Set(rows.filter((r) => r.voidedAt === null && (r.kind === "ABSENT" || r.kind === "LEAVE")).map((r) => r.day));
  const counted = checks.filter((c) => c.review !== "REJECTED");
  const days = [...new Set(counted.map((c) => c.day))];
  let late = 0, early = 0;
  for (const day of days) {
    const shift = shiftOn(day, base, rules);
    if (shift.off || !shift.start || excused.has(day)) continue;
    const ins = counted.filter((c) => c.day === day && c.kind === "IN");
    const outs = counted.filter((c) => c.day === day && c.kind === "OUT");
    if (ins.length > 0 && !touched.has(`${day}:LATE`)) {
      const minutes = lateMinutesAt(ins[0].at, day, shift.start);
      if (minutes > 0) { await insertDerived(t, employeeId, day, "LATE", minutes, shift.minutes); late++; }
    }
    if (outs.length > 0 && ins.length > 0 && !touched.has(`${day}:EARLY`)) {
      const minutes = earlyMinutesAt(outs[outs.length - 1].at, day, shift.start, shift.minutes);
      if (minutes > 0) { await insertDerived(t, employeeId, day, "EARLY", minutes, shift.minutes); early++; }
    }
  }
  return { late, early };
}

/**
 * أسبوعُ الجزئيّ: بالساعات (والأجرُ = الساعات × أجر الساعة النافذ في شهر الأسبوع) أو بمبلغٍ مكتوب.
 * يستبدل ما سُجّل للأسبوع نفسه.
 */
export async function setWeek(input: { employeeId: string; day: string; minutes: number | null; amountMinor: number | null; note: string | null }, actorId: string): Promise<number> {
  const weekStart = weekStartOf(input.day);
  return db.transaction(async (t) => {
    const e = await assertEmployee(t, input.employeeId);
    if (e.kind !== "PART_TIME") throw new PayrollRefused("الأسابيع للموظف الجزئي. الموظف الشهري يُحسب براتبه.");
    let amountMinor = input.amountMinor;
    if (amountMinor === null) {
      if (!input.minutes) throw new PayrollRefused("اكتب الساعات أو المبلغ.");
      const rates = await t.select().from(employeeRates).where(eq(employeeRates.employeeId, input.employeeId));
      const hourly = rateFor(rates, weekMonth(weekStart));
      if (hourly === null) throw new PayrollRefused("لم يُحدَّد أجر الساعة لهذا الموظف بعد. اكتب المبلغ، أو حدّد أجر الساعة من صفحته.");
      amountMinor = hoursPayMinor(input.minutes, hourly);
    }
    if (!(amountMinor > 0)) throw new PayrollRefused("المبلغ يجب أن يكون أكبر من صفر.");
    const before = await t.update(payrollWeeks).set({ voidedAt: new Date() })
      .where(and(eq(payrollWeeks.employeeId, input.employeeId), eq(payrollWeeks.weekStart, weekStart), isNull(payrollWeeks.voidedAt)))
      .returning();
    const [row] = await t.insert(payrollWeeks).values({ employeeId: input.employeeId, weekStart, minutes: input.minutes, amountMinor, note: input.note, createdById: actorId }).returning({ id: payrollWeeks.id });
    await recordAudit({ actorId, action: "PAYROLL_WEEK_SET", entityType: "payroll_week", entityId: row.id, before: before[0] ?? null, after: { weekStart, minutes: input.minutes, amountMinor } }, t);
    return amountMinor;
  });
}

export async function clearWeek(id: string, actorId: string): Promise<boolean> {
  return db.transaction(async (t) => {
    const done = await t.update(payrollWeeks).set({ voidedAt: new Date() })
      .where(and(eq(payrollWeeks.id, id), isNull(payrollWeeks.voidedAt))).returning();
    if (done.length === 0) return false;
    await recordAudit({ actorId, action: "PAYROLL_WEEK_CLEARED", entityType: "payroll_week", entityId: id, before: done[0], after: null }, t);
    return true;
  });
}

/* ─────────────────────────── مخالفاتُ اللائحة ─────────────────────────── */

export async function addViolation(input: { employeeId: string; day: string; code: string; note: string | null }, actorId: string): Promise<string> {
  if (!isViolationCode(input.code) || input.code.startsWith("1/")) throw new PayrollRefused("بندٌ غير معروف. مخالفات المواعيد تُسجَّل من التأخير والغياب.");
  return db.transaction(async (t) => {
    await assertEmployee(t, input.employeeId);
    const [row] = await t.insert(payrollViolations).values({ ...input, createdById: actorId }).returning({ id: payrollViolations.id });
    await recordAudit({ actorId, action: "PAYROLL_VIOLATION_ADDED", entityType: "payroll_violation", entityId: row.id, before: null, after: input }, t);
    return row.id;
  });
}

export async function voidViolation(id: string, actorId: string): Promise<boolean> {
  return db.transaction(async (t) => {
    const done = await t.update(payrollViolations).set({ voidedAt: new Date(), voidedById: actorId })
      .where(and(eq(payrollViolations.id, id), isNull(payrollViolations.voidedAt))).returning();
    if (done.length === 0) return false;
    await recordAudit({ actorId, action: "PAYROLL_VIOLATION_VOIDED", entityType: "payroll_violation", entityId: id, before: done[0], after: null }, t);
    return true;
  });
}

/** العفوُ عن جزاء مخالفةٍ أو سحبُه — من الحضور أو من المسجَّل بيده. أجرُ الوقت يبقى محسوماً. */
export async function setPenaltyWaived(id: string, waived: boolean, actorId: string): Promise<boolean> {
  return db.transaction(async (t) => {
    const fromAttendance = await t.update(payrollAttendance).set({ penaltyWaived: waived })
      .where(and(eq(payrollAttendance.id, id), isNull(payrollAttendance.voidedAt))).returning({ id: payrollAttendance.id });
    const fromManual = fromAttendance.length > 0 ? [] : await t.update(payrollViolations).set({ waived })
      .where(and(eq(payrollViolations.id, id), isNull(payrollViolations.voidedAt))).returning({ id: payrollViolations.id });
    if (fromAttendance.length + fromManual.length === 0) return false;
    await recordAudit({ actorId, action: waived ? "PAYROLL_PENALTY_WAIVED" : "PAYROLL_PENALTY_RESTORED", entityType: fromAttendance.length > 0 ? "payroll_attendance" : "payroll_violation", entityId: id, before: { عفو: !waived }, after: { عفو: waived } }, t);
    return true;
  });
}

/* ─────────────────────────── الكتابة: الحوالات ─────────────────────────── */

/**
 * يوزّع حوالةً (أو جزءاً منها) على موظّفٍ بغرضها. المبلغُ إن لم يُكتب = ما بقي من الحوالة
 * غيرَ موزَّع. وشهرُ الحوالة المقفل يردّه الحارسُ هنا والمؤثِّرُ في القاعدة.
 */
export interface LinkPart {
  employeeId: string;
  month: string;
  purpose: PayrollLinkPurpose;
  /** `null`: ما بقي من الحوالة. */
  amountMinor: number | null;
  note: string | null;
}

export async function linkTransfer(input: LinkPart & { bankTransactionId: string }, actorId: string): Promise<number> {
  const { bankTransactionId, ...part } = input;
  const [amount] = await splitTransfer(bankTransactionId, [part], actorId);
  return amount;
}

/**
 * يقسم حوالةً واحدة على عدّة موظّفين بأغراضهم وأشهرهم — **كلُّها أو لا شيء**، في معاملةٍ واحدة:
 * تحويلُ المالك لنفسه ١١٬٤٥٣ يصير ستّة رواتب بضغطة، ولا يبقى نصفُ توزيعٍ إن رُفض جزء.
 * المجموعُ لا يتجاوز ما بقي من الحوالة (هنا ثمّ في مؤثِّر القاعدة)، وكلُّ جزءٍ يمرّ بحرّاسه.
 */
export async function splitTransfer(bankTransactionId: string, parts: readonly LinkPart[], actorId: string, conn?: Tx): Promise<number[]> {
  if (parts.length === 0) throw new PayrollRefused("أضف سطراً واحداً على الأقل.");
  if (parts.filter((p) => p.amountMinor === null).length > 1) throw new PayrollRefused("اكتب مبلغ كل سطر، وسطراً واحداً على الأكثر يأخذ الباقي.");
  const run = async (t: Tx): Promise<number[]> => {
    const tx = (await t.execute<{ amount_minor: number; direction: string; category: string; month: string; linked: string; description: string | null; beneficiary: string | null }>(sql`
      select bt.amount_minor, bt.direction::text as direction, bt.category::text as category,
             bt.description, bt.beneficiary_raw as beneficiary,
             to_char(bt.value_date at time zone 'Asia/Riyadh', 'YYYY-MM') as month,
             coalesce((select sum(pl.amount_minor) from payroll_links pl where pl.bank_transaction_id = bt.id and pl.voided_at is null), 0)::bigint as linked
        from bank_transactions bt where bt.id = ${bankTransactionId}
    `)).rows[0];
    if (!tx || tx.direction !== "DEBIT") throw new PayrollRefused("الحوالة غير موجودة أو ليست خارجة.");
    if (tx.category !== "SALARY" && tx.category !== "PERSONAL") throw new PayrollRefused("صنّف الحركة «راتب» أو «تحويل لحساب المالك» أولاً من «حركة البنك».");
    await assertMonthsOpen(t, [tx.month]);
    const free = tx.amount_minor - Number(tx.linked);
    if (free <= 0) throw new PayrollRefused("هذه الحوالة موزّعة كلها من قبل.");
    const fixed = parts.reduce((s, p) => s + (p.amountMinor ?? 0), 0);
    const amounts = parts.map((p) => p.amountMinor ?? free - fixed);
    if (amounts.some((a) => !(a > 0))) throw new PayrollRefused("كل مبلغ يجب أن يكون أكبر من صفر.");
    const total = amounts.reduce((s, a) => s + a, 0);
    if (total > free) throw new PayrollRefused(`المجموع ${formatRiyalsDisplay(total)} أكبر مما بقي من الحوالة (${formatRiyalsDisplay(free)}).`);
    const ben = tx.category !== "PERSONAL" ? beneficiaryIdOf(tx.description, tx.beneficiary) : null;
    const [benOwner] = ben ? await t.select({ id: employees.id, name: employees.name }).from(employees).where(eq(employees.bankBeneficiaryId, ben)).limit(1) : [];
    for (const [i, p] of parts.entries()) {
      const [emp] = await t.select({ name: employees.name, bankBeneficiaryId: employees.bankBeneficiaryId }).from(employees).where(eq(employees.id, p.employeeId)).limit(1);
      if (!emp) throw new PayrollRefused("أحد الموظفين غير موجود. حدّث الصفحة.");
      /*
        حوالةٌ إلى حساب شخصٍ لا تُنسب لغيره: حوالةُ صالح لا تُحسب راتباً للوليد. تحويلُ المالك لنفسه
        وحده يُقسم على من شاء — هو من دفع لهم.
      */
      if (ben && ((emp.bankBeneficiaryId && emp.bankBeneficiaryId !== ben) || (benOwner && benOwner.id !== p.employeeId))) {
        const to = benOwner?.name ?? beneficiaryNameOf(tx.beneficiary, tx.description) ?? ben;
        throw new PayrollRefused(`هذه الحوالة لحساب «${to}» لا لحساب ${emp.name}.`);
      }
      const [row] = await t.insert(payrollLinks).values({ ...p, bankTransactionId, amountMinor: amounts[i], createdById: actorId }).returning({ id: payrollLinks.id });
      await recordAudit({ actorId, action: "PAYROLL_LINKED", entityType: "payroll_link", entityId: row.id, before: null, after: { ...p, bankTransactionId, amountMinor: amounts[i] } }, t);
    }
    return amounts;
  };
  return conn ? run(conn) : db.transaction(run);
}

/**
 * المقترحاتُ كلُّها بضغطة — حوالاتُ «راتب» إلى رقمِ مستفيدٍ معروف، راتباً لشهرها المقترح.
 * الخادمُ يعيد اشتقاقها، ولا يأخذ من المتصفّح إلّا معرّفاتها. وتحويلاتُ المالك لنفسه لا تُربط
 * جملةً: قسمتُها قرارُه.
 */
export async function linkSuggested(txIds: readonly string[], since: string, actorId: string): Promise<{ linked: number; skipped: number }> {
  const open = await loadOpenTransfers(since);
  const byId = new Map(open.map((o) => [o.id, o]));
  let linked = 0, skipped = 0;
  for (const id of txIds) {
    const o = byId.get(id);
    if (!o?.suggestion || o.viaOwner) { skipped++; continue; }
    try {
      await linkTransfer({ employeeId: o.suggestion.employeeId, month: o.suggestion.month, purpose: "SALARY", bankTransactionId: id, amountMinor: null, note: null }, actorId);
      linked++;
    } catch (e) {
      if (e instanceof PayrollRefused) { skipped++; continue; }
      throw e;
    }
  }
  return { linked, skipped };
}

/** المسيّرُ كما يقرؤه `paydayProposals`: ما بقي لكلٍّ. ومن لا يُعرف مستحقُّه لا يدخل جمعاً. */
export function paydaySheet(sheet: { month: string; rows: readonly { employee: { id: string; name: string }; slip: { remainingMinor: number | null } }[] }): PaydaySheet {
  return { month: sheet.month, people: sheet.rows.map((r) => ({ employeeId: r.employee.id, name: r.employee.name, remainingMinor: r.slip.remainingMinor ?? 0 })) };
}

/** تحويلاتُ المالك لنفسه التي تساوي رواتبَ بعينها بالهللة ولم توزَّع (`payday-match.ts`) — وشهرُها مفتوح. */
export async function loadPaydayProposals(today = todayInRiyadh(), conn: Conn = db): Promise<PaydayProposal[]> {
  const open = await loadOpenTransfers(transfersSince(today.slice(0, 7)), conn);
  const own = open.filter((t) => t.viaOwner && inPaydayWindow(t.day));
  if (own.length === 0) return [];
  const [closed, sheets] = await Promise.all([
    closedMonthsAmong(conn, own.map((t) => t.day.slice(0, 7))),
    loadPayrollMonths([...new Set(own.map((t) => suggestedPayMonth(t.day)))], conn),
  ]);
  return paydayProposals(open.filter((t) => !t.viaOwner || !closed.has(t.day.slice(0, 7))), sheets.map(paydaySheet));
}

/**
 * يوزّع تحويلَ المالك على الرواتب التي يساويها. لا يأخذ من المتصفّح إلّا الحوالة: لمن وكم يُعاد حسابُه
 * في المعاملة نفسها، وما تغيّر منذ عُرض (راتبٌ عُدّل، حوالةٌ رُبطت) يُردّ ولا يُكتب.
 */
export async function linkPayday(txId: string, actorId: string, conn?: Tx, today = todayInRiyadh()): Promise<PaydayProposal> {
  const run = async (t: Tx): Promise<PaydayProposal> => {
    const proposal = (await loadPaydayProposals(today, t)).find((p) => p.txId === txId);
    if (!proposal) throw new PayrollRefused("لم تعد هذه الحوالة تساوي رواتب بعينها. حدّث الصفحة ووزّعها بيدك.");
    await splitTransfer(txId, proposal.parts.map((p) => ({ employeeId: p.employeeId, month: proposal.month, purpose: "SALARY", amountMinor: p.amountMinor, note: null })), actorId, t);
    return proposal;
  };
  return conn ? run(conn) : db.transaction(run);
}

/** يتراجع عن آخر توزيعٍ لحوالة: أجزاؤه كُتبت في معاملةٍ واحدة فتاريخُها واحد، وما وُزّع قبلها يبقى. */
export async function unlinkLastSplit(txId: string, actorId: string, conn?: Tx): Promise<number> {
  const run = async (t: Tx): Promise<number> => {
    const links = await t.select({ id: payrollLinks.id, at: payrollLinks.createdAt }).from(payrollLinks)
      .where(and(eq(payrollLinks.bankTransactionId, txId), isNull(payrollLinks.voidedAt)));
    const last = Math.max(...links.map((l) => l.at.getTime()));
    const mine = links.filter((l) => l.at.getTime() === last);
    for (const l of mine) await unlinkTransfer(l.id, actorId, t);
    return mine.length;
  };
  return conn ? run(conn) : db.transaction(run);
}

export async function unlinkTransfer(id: string, actorId: string, conn?: Tx): Promise<boolean> {
  const run = async (t: Tx): Promise<boolean> => {
    const [link] = await t.select().from(payrollLinks).where(and(eq(payrollLinks.id, id), isNull(payrollLinks.voidedAt))).limit(1);
    if (!link) return false;
    if (link.purpose === "LOAN") {
      const balance = (await loadLoanBalances(t)).get(link.employeeId) ?? 0;
      if (balance - link.amountMinor < 0) throw new PayrollRefused("سُدّد من هذه السلفة أقساط، فإلغاء ربطها يجعل رصيده سالباً. اسحب الأقساط أولاً.");
    }
    const tx = (await t.execute<{ month: string }>(sql`select to_char(value_date at time zone 'Asia/Riyadh', 'YYYY-MM') as month from bank_transactions where id = ${link.bankTransactionId}`)).rows[0];
    await assertMonthsOpen(t, [tx?.month]);
    await t.update(payrollLinks).set({ voidedAt: new Date(), voidedById: actorId }).where(eq(payrollLinks.id, id));
    await recordAudit({ actorId, action: "PAYROLL_UNLINKED", entityType: "payroll_link", entityId: id, before: link, after: null }, t);
    return true;
  };
  return conn ? run(conn) : db.transaction(run);
}

/** أوّلُ يومٍ تُعرض منه الحوالاتُ المفتوحة: أوّلُ الشهر الذي قبل المعروض. */
export function transfersSince(month: string): string {
  return addDays(`${month}-01`, -1).slice(0, 7) + "-01";
}

/* ─────────────────────────── وثائقُ الموظّف ─────────────────────────── */

export async function loadEmployeeDocuments(employeeId: string, conn: Conn = db) {
  return conn.select().from(obligations).where(eq(obligations.employeeId, employeeId)).orderBy(obligations.expiresOn);
}

/* ─────────────────────────── الحضور ─────────────────────────── */

const PLACE_KEY = "attendance.place";
const NETWORK_KEY = "attendance.network";
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{24,64}$/;
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export interface AttendanceSettings {
  place: CafePlace | null;
  /** عنوانُ شبكة المقهى العامّ كما رآه الخادم حين ثبّته صاحبُه من الواي فاي. */
  networkIp: string | null;
}

function parsePlace(raw: string | undefined): CafePlace | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== "object" || v === null) return null;
    const p = v as Record<string, unknown>;
    if (Number.isInteger(p.latMicro) && Number.isInteger(p.lngMicro) && Number.isInteger(p.radiusM)) {
      return { latMicro: p.latMicro as number, lngMicro: p.lngMicro as number, radiusM: p.radiusM as number };
    }
  } catch { /* قيمةٌ تالفة = لم يُضبط */ }
  return null;
}

export async function loadAttendanceSettings(conn: Conn = db): Promise<AttendanceSettings> {
  const rows = await conn.select().from(appSettings).where(inArray(appSettings.key, [PLACE_KEY, NETWORK_KEY]));
  const get = (k: string) => rows.find((r) => r.key === k)?.value;
  return { place: parsePlace(get(PLACE_KEY)), networkIp: get(NETWORK_KEY) ?? null };
}

async function saveSetting(key: string, value: string | null, actorId: string): Promise<void> {
  await db.transaction(async (t) => {
    const [before] = await t.select().from(appSettings).where(eq(appSettings.key, key)).for("update");
    if (value === null) await t.delete(appSettings).where(eq(appSettings.key, key));
    else await t.insert(appSettings).values({ key, value, updatedById: actorId })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedById: actorId, updatedAt: new Date() } });
    await recordAudit({ actorId, action: "ATTENDANCE_SETTINGS_SET", entityType: "setting", entityId: key, before: before?.value ?? null, after: value }, t);
  });
}

export async function saveCafePlace(place: { latMicro: number; lngMicro: number; radiusM: number | null } | null, actorId: string): Promise<void> {
  if (place && (Math.abs(place.latMicro) > 90_000_000 || Math.abs(place.lngMicro) > 180_000_000)) throw new PayrollRefused("الإحداثيات غير صحيحة.");
  const radiusM = place?.radiusM ?? DEFAULT_RADIUS_M;
  if (place && (radiusM < 30 || radiusM > 1000)) throw new PayrollRefused("نصف القطر بين 30 و1000 متر.");
  await saveSetting(PLACE_KEY, place ? JSON.stringify({ latMicro: place.latMicro, lngMicro: place.lngMicro, radiusM }) : null, actorId);
}

export async function saveCafeNetwork(ip: string | null, actorId: string): Promise<void> {
  await saveSetting(NETWORK_KEY, ip, actorId);
}

/** رابطُ حضورٍ جديد — يُرجع الرمزَ مرّةً واحدة ويُلغي ما قبله. */
export async function issueCheckinLink(employeeId: string, actorId: string): Promise<string> {
  const token = randomBytes(24).toString("base64url");
  await db.transaction(async (t) => {
    await assertEmployee(t, employeeId);
    await t.update(employees).set({ checkinTokenHash: hashToken(token), updatedAt: new Date() }).where(eq(employees.id, employeeId));
    await recordAudit({ actorId, action: "EMPLOYEE_CHECKIN_LINK_ISSUED", entityType: "employee", entityId: employeeId, before: null, after: { رابط: "جديد" } }, t);
  });
  return token;
}

export async function revokeCheckinLink(employeeId: string, actorId: string): Promise<boolean> {
  return db.transaction(async (t) => {
    const done = await t.update(employees).set({ checkinTokenHash: null, updatedAt: new Date() })
      .where(and(eq(employees.id, employeeId), sql`${employees.checkinTokenHash} is not null`)).returning({ id: employees.id });
    if (done.length === 0) return false;
    await recordAudit({ actorId, action: "EMPLOYEE_CHECKIN_LINK_REVOKED", entityType: "employee", entityId: employeeId, before: { رابط: "قائم" }, after: null }, t);
    return true;
  });
}

/** يجعله مستلمَ فواتير الفريق في «TPH Team» (يراها ويُنبَّه بها) أو يسحب ذلك — للمالك (105). */
export async function setInvoiceReceiver(employeeId: string, on: boolean, actorId: string): Promise<boolean> {
  return db.transaction(async (t) => {
    const done = await t.update(employees).set({ invoicesSince: on ? new Date() : null, updatedAt: new Date() })
      .where(and(eq(employees.id, employeeId), on ? sql`${employees}.invoices_since is null` : sql`${employees}.invoices_since is not null`)).returning({ id: employees.id });
    if (done.length === 0) return false;
    await recordAudit({ actorId, action: "EMPLOYEE_INVOICE_RECEIVER_CHANGED", entityType: "employee", entityId: employeeId, before: { "يستلم الفواتير": !on }, after: { "يستلم الفواتير": on } }, t);
    return true;
  });
}

/** يسجّل حضوراً أو لا (123) — من لا يسجّل لا يظهر في لوح الحضور ولا يُحسب له تأخيرٌ من تسجيله. */
export async function setTracksAttendance(employeeId: string, on: boolean, actorId: string): Promise<boolean> {
  return db.transaction(async (t) => {
    const done = await t.update(employees).set({ tracksAttendance: on, updatedAt: new Date() })
      .where(and(eq(employees.id, employeeId), eq(employees.tracksAttendance, !on))).returning({ id: employees.id });
    if (done.length === 0) return false;
    await recordAudit({ actorId, action: "EMPLOYEE_ATTENDANCE_TRACKING_CHANGED", entityType: "employee", entityId: employeeId, before: { "يسجّل حضوراً": !on }, after: { "يسجّل حضوراً": on } }, t);
    /*
      ما اشتُقّ من تسجيلاته في فترة الخصم الجارية يتبع العلَم: يُطفأ فيُلغى بتدقيقه، ويُشعَل
      فيُحسب ما سُجّل. وما قبل الفترة صُرف فلا يُمسّ.
    */
    const today = todayInRiyadh();
    if (on) await backfillFromCheckins(t, employeeId, today);
    else await recalcFromCheckins(t, employeeId, deductionPeriod(deductionMonthOf(today)).from, actorId, today);
    return true;
  });
}

export interface CheckinEmployee {
  id: string;
  name: string;
  kind: "MONTHLY" | "PART_TIME";
  shiftStart: string | null;
  shiftMinutes: number;
  lateGraceMinutes: number;
  daysOff: string;
  shiftRules: ShiftRule[];
  plans: ShiftPlan[];
  receivesInvoices: boolean;
  invoicesSince: Date | null;
}

/** الموظّفُ لهذا الرمز — ما دام لم يخرج ورابطُه لم يُلغَ. */
export async function resolveCheckinToken(token: string | null | undefined): Promise<CheckinEmployee | null> {
  if (!token || !TOKEN_SHAPE.test(token)) return null;
  const [row] = await db.select().from(employees).where(eq(employees.checkinTokenHash, hashToken(token))).limit(1);
  if (!row) return null;
  if (row.leftOn && row.leftOn < riyadhDay(new Date())) return null;
  const { base, rules } = await shiftContext(db, row);
  return withPlans({
    id: row.id, name: row.name, kind: row.kind, shiftStart: row.shiftStart, shiftMinutes: row.shiftMinutes,
    lateGraceMinutes: row.lateGraceMinutes, daysOff: row.daysOff, receivesInvoices: row.invoicesSince !== null, invoicesSince: row.invoicesSince,
  }, rules, base.plans);
}

export interface MyPeriod {
  /** فترةُ الخصم الجارية — من ٢٧ السابق إلى ٢٦ منه. */
  from: string;
  to: string;
  /** تأخيرٌ فوق السماح: أيّامُه ودقائقُه. */
  lateDays: number;
  lateMinutes: number;
  earlyDays: number;
  earlyMinutes: number;
  absentDays: number;
}

/**
 * ما يراه الموظّفُ عن نفسه في «TPH Team»: تأخيرُه وغيابُه في فترة الخصم الجارية — أيّاماً ودقائق،
 * بلا مالٍ ولا جزاء. ما ألغاه صاحبُ المقهى لا يظهر.
 */
export async function myPeriod(employee: CheckinEmployee, today = todayInRiyadh()): Promise<MyPeriod> {
  const period = deductionPeriod(deductionMonthOf(today));
  const rows = await db.select({ kind: payrollAttendance.kind, minutes: payrollAttendance.minutes }).from(payrollAttendance)
    .where(and(eq(payrollAttendance.employeeId, employee.id), gte(payrollAttendance.day, period.from), lte(payrollAttendance.day, period.to), isNull(payrollAttendance.voidedAt)));
  const late = rows.filter((r) => r.kind === "LATE" && (r.minutes ?? 0) > employee.lateGraceMinutes);
  const early = rows.filter((r) => r.kind === "EARLY" && (r.minutes ?? 0) > EARLY_GRACE_MINUTES);
  return {
    from: period.from, to: period.to,
    lateDays: late.length, lateMinutes: late.reduce((s, r) => s + (r.minutes ?? 0), 0),
    earlyDays: early.length, earlyMinutes: early.reduce((s, r) => s + (r.minutes ?? 0), 0),
    absentDays: rows.filter((r) => r.kind === "ABSENT").length,
  };
}

export interface CheckinView {
  id: string;
  employeeId: string;
  kind: "IN" | "OUT";
  at: Date;
  day: string;
  verdict: CheckinVerdict;
  distanceM: number | null;
  accuracyM: number | null;
  review: "ACCEPTED" | "REJECTED" | null;
}

export async function recentCheckins(employeeId: string, limit = 6): Promise<CheckinView[]> {
  const rows = await db.select().from(attendanceCheckins).where(eq(attendanceCheckins.employeeId, employeeId)).orderBy(desc(attendanceCheckins.at)).limit(limit);
  return rows.map(toCheckinView);
}

function toCheckinView(r: typeof attendanceCheckins.$inferSelect): CheckinView {
  return { id: r.id, employeeId: r.employeeId, kind: r.kind, at: r.at, day: r.day, verdict: r.verdict, distanceM: r.distanceM, accuracyM: r.accuracyM, review: r.review };
}

export async function loadCheckins(fromDay: string, toDay: string, conn: Conn = db): Promise<CheckinView[]> {
  const rows = await conn.select().from(attendanceCheckins)
    .where(and(gte(attendanceCheckins.day, fromDay), lte(attendanceCheckins.day, toDay)))
    .orderBy(attendanceCheckins.at);
  return rows.map(toCheckinView);
}

/**
 * لوحُ يومٍ — من يُفترض أن يداوم ومن حضر ومن لم يسجّل (`day-board.ts`). يومٌ واحد بثلاثة استعلامات،
 * لا مسيّرُ الشهر كلّه: تقرؤه الصفحةُ الأولى كلَّ صباح.
 */
export async function loadDayBoard(day: string, now = new Date(), conn: Conn = db): Promise<DayBoard<EmployeeView, CheckinView>> {
  const [list, checkins, attendance] = await Promise.all([
    loadEmployees(conn),
    loadCheckins(day, day, conn),
    conn.select({ employeeId: payrollAttendance.employeeId, day: payrollAttendance.day, kind: payrollAttendance.kind, minutes: payrollAttendance.minutes, source: payrollAttendance.source })
      .from(payrollAttendance).where(and(eq(payrollAttendance.day, day), isNull(payrollAttendance.voidedAt))),
  ]);
  const today = riyadhDay(now);
  return buildDayBoard({ day, today, clock: day === today ? riyadhClock(now) : "24:00", employees: list, checkins, attendance });
}

/** تسجيلاتٌ بلا شاهدٍ (بعيدة أو بلا موقع) لم يُبَتّ فيها. */
export async function loadUnreviewedCheckins(conn: Conn = db): Promise<CheckinView[]> {
  const rows = await conn.select().from(attendanceCheckins)
    .where(and(inArray(attendanceCheckins.verdict, ["FAR", "NO_LOCATION"]), isNull(attendanceCheckins.review)))
    .orderBy(desc(attendanceCheckins.at)).limit(200);
  return rows.map(toCheckinView);
}

/**
 * تسجيلُ حضورٍ أو انصراف من رابط الموظّف. يُحفظ دائماً ويُحكم عليه، ثمّ يُحسب منه التأخيرُ
 * (أوّلُ حضورٍ في اليوم) أو الانصرافُ المبكّر (آخرُ انصراف) — ما لم يكتب صاحبُ المقهى اليومَ بيده.
 */
export async function recordCheckin(input: {
  employee: CheckinEmployee;
  kind: "IN" | "OUT";
  position: { latMicro: number; lngMicro: number; accuracyM: number | null } | null;
  ip: string | null;
  userAgent: string | null;
}): Promise<{
  id: string; at: Date; day: string; verdict: CheckinVerdict; distanceM: number | null; lateMinutes: number; earlyMinutes: number;
  /** تكرارٌ لم يُكتب — أُعيد السابق (`repeatOf`). */
  duplicate: boolean; repeat: "DOUBLE_TAP" | "ALREADY_IN" | null;
}> {
  const settings = await loadAttendanceSettings();
  const now = new Date();
  return db.transaction(async (t) => {
    /* قفلُ الموظّف: ضغطتان متزامنتان لا تكتبان تسجيلين */
    const [emp] = await t.select().from(employees).where(eq(employees.id, input.employee.id)).for("update");
    if (!emp) throw new PayrollRefused("الرابط لم يعد يعمل.");
    const [last] = await t.select().from(attendanceCheckins).where(eq(attendanceCheckins.employeeId, emp.id)).orderBy(desc(attendanceCheckins.at)).limit(1);
    /* ضغطتان، أو إعادةُ طلبٍ ضاع ردُّه، أو حضورٌ ثانٍ في يومه — يُعاد السابق ولا يُكتب */
    const repeat = last ? repeatOf({ kind: last.kind, at: last.at, day: last.day, rejected: last.review === "REJECTED" }, input.kind, now) : null;
    if (last && repeat) {
      return { id: last.id, at: last.at, day: last.day, verdict: last.verdict, distanceM: last.distanceM, lateMinutes: 0, earlyMinutes: 0, duplicate: true, repeat };
    }
    let day = riyadhDay(now);
    const { base, rules } = await shiftContext(t, emp);
    /* له دوامٌ مكتوب في أيّ وقت — من صفّه أو من سطور التاريخ */
    const hasShift = Boolean(emp.shiftStart) || base.plans.some((p) => p.shiftStart);
    if (input.kind === "OUT") {
      const [lastIn] = await t.select({ at: attendanceCheckins.at, day: attendanceCheckins.day }).from(attendanceCheckins)
        .where(and(eq(attendanceCheckins.employeeId, emp.id), eq(attendanceCheckins.kind, "IN"), sql`coalesce(${attendanceCheckins}.review, '') <> 'REJECTED'`))
        .orderBy(desc(attendanceCheckins.at)).limit(1);
      day = dayForOut(now, lastIn ?? null, hasShift ? (d) => shiftOn(d, base, rules) : undefined);
    }
    const onNetwork = settings.networkIp !== null && input.ip !== null && input.ip === settings.networkIp;
    const { verdict, distanceM } = judgeCheckin({ place: settings.place, position: input.position, onNetwork });
    const [row] = await t.insert(attendanceCheckins).values({
      employeeId: emp.id, kind: input.kind, at: now, day,
      latMicro: input.position?.latMicro ?? null, lngMicro: input.position?.lngMicro ?? null, accuracyM: input.position?.accuracyM ?? null,
      distanceM, ip: input.ip, verdict, userAgent: input.userAgent?.slice(0, 300) ?? null,
    }).returning({ id: attendanceCheckins.id });

    let lateMinutes = 0, earlyMinutes = 0;
    const shift = hasShift ? shiftOn(day, base, rules) : ({ off: true } as const);
    /* من لا يسجّل حضوراً (123) يُكتب تسجيلُه ولا يُحسب منه تأخيرٌ ولا انصرافٌ مبكّر */
    if (!shift.off && shift.start && derivesFromCheckins(emp) && checkinCounts(day, emp.id)) {
      const manual = await t.select({ kind: payrollAttendance.kind }).from(payrollAttendance)
        .where(and(eq(payrollAttendance.employeeId, emp.id), eq(payrollAttendance.day, day), eq(payrollAttendance.source, "MANUAL"), isNull(payrollAttendance.voidedAt)));
      const manualKinds = new Set(manual.map((m) => m.kind));
      const handled = manualKinds.has("ABSENT") || manualKinds.has("LEAVE");
      if (input.kind === "IN") {
        const [earlier] = await t.select({ id: attendanceCheckins.id }).from(attendanceCheckins)
          .where(and(eq(attendanceCheckins.employeeId, emp.id), eq(attendanceCheckins.day, day), eq(attendanceCheckins.kind, "IN"), sql`${attendanceCheckins.id} <> ${row.id}`)).limit(1);
        lateMinutes = lateMinutesAt(now, day, shift.start);
        if (!earlier && !handled && !manualKinds.has("LATE") && lateMinutes > 0) {
          await writeDerived(t, emp.id, day, "LATE", lateMinutes, shift.minutes);
        }
      } else {
        /* انصرافٌ بلا حضورٍ في يومه لا يُحسب مبكّراً: لا يُعرف دوامُ أيّ يومٍ كان (نسي أن يسجّل حضوره) */
        const [hadIn] = await t.select({ id: attendanceCheckins.id }).from(attendanceCheckins)
          .where(and(eq(attendanceCheckins.employeeId, emp.id), eq(attendanceCheckins.day, day), eq(attendanceCheckins.kind, "IN"), sql`coalesce(${attendanceCheckins}.review, '') <> 'REJECTED'`)).limit(1);
        earlyMinutes = hadIn ? earlyMinutesAt(now, day, shift.start, shift.minutes) : 0;
        if (!handled && !manualKinds.has("EARLY")) {
          await t.update(payrollAttendance).set({ voidedAt: now })
            .where(and(eq(payrollAttendance.employeeId, emp.id), eq(payrollAttendance.day, day), eq(payrollAttendance.kind, "EARLY"), eq(payrollAttendance.source, "CHECKIN"), isNull(payrollAttendance.voidedAt)));
          if (earlyMinutes > 0) await writeDerived(t, emp.id, day, "EARLY", earlyMinutes, shift.minutes);
        }
      }
    }
    return { id: row.id, at: now, day, verdict, distanceM, lateMinutes, earlyMinutes, duplicate: false, repeat: null };
  });
}

async function writeDerived(t: Conn, employeeId: string, day: string, kind: "LATE" | "EARLY", minutes: number, shiftMinutes: number): Promise<void> {
  await t.update(payrollAttendance).set({ voidedAt: new Date() })
    .where(and(eq(payrollAttendance.employeeId, employeeId), eq(payrollAttendance.day, day), eq(payrollAttendance.kind, kind), eq(payrollAttendance.source, "CHECKIN"), isNull(payrollAttendance.voidedAt)));
  await insertDerived(t, employeeId, day, kind, minutes, shiftMinutes);
}

/**
 * التأخيرُ المحسوب لا يزيد على طول الدوام: من حضر بعد انقضاء دوامه لم يعمل يومَه، وأجرُ تأخيره لا
 * يتجاوز أجرَ اليوم (حضورٌ في ١٨:١٦ لدوامٍ من ٧ إلى ١٧ كان يُحسب ٦٧٦ دقيقة: ١٣١٫٤٤ وأجرُ اليوم ١١٦٫٦٧).
 */
async function insertDerived(t: Conn, employeeId: string, day: string, kind: "LATE" | "EARLY", minutes: number, shiftMinutes: number): Promise<void> {
  const capped = Math.min(shiftMinutes, MAX_SHIFT_MINUTES, minutes);
  await t.insert(payrollAttendance).values({ employeeId, day, kind, minutes: capped, source: "CHECKIN", note: "من تسجيل الحضور" });
}

/**
 * قبولُ تسجيلٍ مشكوك أو ردُّه. المردودُ لا يُحسب في ساعات الجزئيّ، ويسقط ما حُسب منه (تأخيرٌ من حضورٍ
 * مردود، أو انصرافٌ مبكّر من انصرافٍ مردود) ما لم يبقَ في اليوم تسجيلٌ آخر من نوعه. و`manipulation`:
 * ردٌّ مع مخالفة «التلاعب في إثبات الحضور والانصراف» (البند ٢/٧).
 */
export async function reviewCheckin(id: string, decision: "ACCEPTED" | "REJECTED", actorId: string, manipulation = false): Promise<boolean> {
  return db.transaction(async (t) => {
    const done = await t.update(attendanceCheckins).set({ review: decision, reviewedById: actorId, reviewedAt: new Date() })
      .where(eq(attendanceCheckins.id, id)).returning({ employeeId: attendanceCheckins.employeeId, at: attendanceCheckins.at, verdict: attendanceCheckins.verdict, kind: attendanceCheckins.kind, day: attendanceCheckins.day });
    if (done.length === 0) return false;
    const c = done[0];
    if (decision === "REJECTED") {
      const [other] = await t.select({ id: attendanceCheckins.id }).from(attendanceCheckins)
        .where(and(eq(attendanceCheckins.employeeId, c.employeeId), eq(attendanceCheckins.day, c.day), eq(attendanceCheckins.kind, c.kind),
          sql`${attendanceCheckins.id} <> ${id}`, sql`coalesce(${attendanceCheckins.review}, '') <> 'REJECTED'`)).limit(1);
      if (!other) {
        await t.update(payrollAttendance).set({ voidedAt: new Date() })
          .where(and(eq(payrollAttendance.employeeId, c.employeeId), eq(payrollAttendance.day, c.day), eq(payrollAttendance.kind, c.kind === "IN" ? "LATE" : "EARLY"),
            eq(payrollAttendance.source, "CHECKIN"), isNull(payrollAttendance.voidedAt)));
      }
      if (manipulation) {
        const [v] = await t.insert(payrollViolations).values({ employeeId: c.employeeId, day: c.day, code: "2/7", note: "تسجيل حضور من خارج المقهى ردّه صاحب العمل", createdById: actorId }).returning({ id: payrollViolations.id });
        await recordAudit({ actorId, action: "PAYROLL_VIOLATION_ADDED", entityType: "payroll_violation", entityId: v.id, before: null, after: { code: "2/7", day: c.day } }, t);
      }
    }
    await recordAudit({ actorId, action: "ATTENDANCE_CHECKIN_REVIEWED", entityType: "attendance_checkin", entityId: id, before: { verdict: c.verdict }, after: { decision, manipulation } }, t);
    return true;
  });
}

/* ─────────────────────────── ما يحتاج قرارك ─────────────────────────── */

export interface PayrollAttentionFacts {
  /** حوالاتُ «راتب» إلى مستفيدٍ لم تُوزَّع — آخرُ ستّين يوماً. */
  unlinkedSalary: { count: number; amountMinor: number };
  /** تسجيلاتُ حضورٍ بلا شاهد لم يُبَتّ فيها. */
  unreviewedCheckins: number;
  /** موظّفون يعملون هذا الشهر بلا راتبٍ مكتوب. */
  missingRates: string[];
  /**
   * رواتبُ لم تُحوَّل كاملة: الشهرُ الماضي من أوّل الشهر، والجاري من يوم الصرف (٢٧، `PAYDAY`).
   * `null`: لا شيء باقٍ.
   */
  owed: { month: string; remainingMinor: number; people: number } | null;
  /** رسائلُ من الفريق (TPH Team) لم تُقرأ، ومنها الشكاوى. */
  unreadMessages: { count: number; complaints: number };
  /** طلباتُ الفريق تنتظر قرارك (إجازة · تبديل · تالف · تعديل مرجع). */
  pendingRequests: number;
  /** تحويلاتُك لحسابك التي تساوي رواتبَ بعينها ولم توزَّع. */
  payday: { count: number; amountMinor: number; people: number } | null;
  /** آخرُ ما وصل في كلّ طابور (ISO) — «علمت به» لا يُسكت ما بعده. */
  newest: { checkins: string | null; messages: string | null; requests: string | null; transfers: string | null };
}

export async function loadPayrollAttentionFacts(today: string, conn: Conn = db): Promise<PayrollAttentionFacts> {
  try {
    const month = today.slice(0, 7);
    const [open, unreviewed, list, unreadMessages, pendingRequests, payday] = await Promise.all([
      loadOpenTransfers(addDays(today, -60), conn, addDays(today, -60)),
      conn.execute<{ n: number; newest: string | null; request: string | null }>(sql`
        select count(*)::int as n, max(at)::text as newest, (select max(created_at)::text from team_requests where status = 'PENDING') as request
          from attendance_checkins where verdict in ('FAR', 'NO_LOCATION') and review is null`),
      loadEmployees(conn),
      unreadTeamMessages(conn),
      pendingRequestCount(conn),
      loadPaydayProposals(today, conn),
    ]);
    const salary = open.filter((o) => !o.viaOwner);
    /* من يوم الصرف (٢٧) يُسأل عن رواتب الشهر الجاري، وقبله عن الماضي */
    const owedMonth = Number(today.slice(8, 10)) >= PAYDAY ? month : addDays(`${month}-01`, -1).slice(0, 7);
    let owed: PayrollAttentionFacts["owed"] = null;
    if (list.some((e) => activeIn(e, owedMonth))) {
      const sheet = await loadPayrollMonth(owedMonth, conn);
      const left = sheet.rows.filter((r) => (r.slip.remainingMinor ?? 0) > 0);
      const remainingMinor = left.reduce((s, r) => s + (r.slip.remainingMinor ?? 0), 0);
      if (remainingMinor > 0) owed = { month: owedMonth, remainingMinor, people: left.length };
    }
    return {
      unlinkedSalary: { count: salary.length, amountMinor: salary.reduce((s, o) => s + o.freeMinor, 0) },
      unreviewedCheckins: unreviewed.rows[0]?.n ?? 0,
      missingRates: list.filter((e) => activeIn(e, month) && rateFor(e.rates, month) === null).map((e) => e.name),
      owed,
      unreadMessages,
      pendingRequests,
      payday: payday.length === 0 ? null : { count: payday.length, amountMinor: payday.reduce((s, p) => s + p.amountMinor, 0), people: payday.reduce((s, p) => s + p.parts.length, 0) },
      newest: {
        checkins: unreviewed.rows[0]?.newest ?? null, messages: unreadMessages.newest, requests: unreviewed.rows[0]?.request ?? null,
        transfers: salary.map((o) => o.day).sort().at(-1) ?? null,
      },
    };
  } catch (e) {
    /* جدولٌ لم تُطبَّق هجرتُه بعد لا يُسقط «يحتاج قرارك» */
    if (pgErrorCode(e) === "42P01") {
      return { unlinkedSalary: { count: 0, amountMinor: 0 }, unreviewedCheckins: 0, missingRates: [], owed: null, unreadMessages: { count: 0, complaints: 0 }, pendingRequests: 0, payday: null, newest: { checkins: null, messages: null, requests: null, transfers: null } };
    }
    throw e;
  }
}

/**
 * حضورُ الأسبوع الماضي للفريق كلّه — سطرُ إشعار صباح الأحد: كم تأخيراً (فوق السماح) وانصرافاً
 * مبكّراً وغياباً، بلا أسماءٍ ولا مبالغ. `null` لا موظّفين بدوامٍ مكتوب (لا يُقال «بلا تأخير» وهو لا يعرف).
 */
export async function weekAttendanceSummary(today = todayInRiyadh(), conn: Conn = db): Promise<{ late: number; early: number; absent: number } | null> {
  try {
    const r = await conn.execute<{ late: number; early: number; absent: number; known: number }>(sql`
      select
        count(*) filter (where a.kind = 'LATE' and a.minutes > e.late_grace_minutes)::int as late,
        count(*) filter (where a.kind = 'EARLY' and a.minutes > ${EARLY_GRACE_MINUTES})::int as early,
        count(*) filter (where a.kind = 'ABSENT')::int as absent,
        (select count(*)::int from employees x where x.shift_start is not null and (x.left_on is null or x.left_on >= ${today})) as known
      from payroll_attendance a join employees e on e.id = a.employee_id
      where a.voided_at is null and a.day >= ${addDays(today, -7)} and a.day < ${today}`);
    const row = r.rows[0];
    if (!row || Number(row.known) === 0) return null;
    return { late: Number(row.late), early: Number(row.early), absent: Number(row.absent) };
  } catch (e) {
    if (pgErrorCode(e) === "42P01") return null;
    throw e;
  }
}

/* ─────────────────────────── قسيمةُ الموظّف في TPH Team ─────────────────────────── */

const SLIP_KEY = (month: string) => `payroll.published.${month}`;

/** يُظهر قسائمَ الشهر للموظّفين في تطبيقهم — أو يخفيها. لا يرى أحدٌ قسيمته قبل أن تنشرها. */
export async function setSlipsPublished(month: string, published: boolean, actorId: string): Promise<void> {
  await db.transaction(async (t) => {
    if (published) {
      await t.insert(appSettings).values({ key: SLIP_KEY(month), value: new Date().toISOString(), updatedById: actorId })
        .onConflictDoUpdate({ target: appSettings.key, set: { value: new Date().toISOString(), updatedById: actorId, updatedAt: new Date() } });
    } else {
      await t.delete(appSettings).where(eq(appSettings.key, SLIP_KEY(month)));
    }
    await recordAudit({ actorId, action: "PAYROLL_SLIP_PUBLISHED", entityType: "setting", entityId: SLIP_KEY(month), before: null, after: { month, published } }, t);
  });
}

/** الأشهرُ المنشورةُ قسائمُها، الأحدثُ أوّلاً. */
export async function publishedSlipMonths(conn: Conn = db): Promise<string[]> {
  const rows = await conn.select({ key: appSettings.key }).from(appSettings).where(sql`${appSettings}.key like 'payroll.published.%'`);
  return rows.map((r) => r.key.slice("payroll.published.".length)).filter((m) => /^\d{4}-\d{2}$/.test(m)).sort().reverse();
}

export interface MySlip {
  month: string;
  baseMinor: number | null;
  additionsMinor: number;
  deductionsMinor: number | null;
  advancesMinor: number;
  dueMinor: number | null;
  paidMinor: number;
  remainingMinor: number | null;
}

/** قسيمةُ آخر شهرٍ منشور للموظّف — `null` لا منشور، أو لم يعمل فيه. */
export async function mySlip(employeeId: string): Promise<MySlip | null> {
  const [month] = await publishedSlipMonths();
  if (!month) return null;
  const row = (await loadPayrollMonth(month)).rows.find((r) => r.employee.id === employeeId);
  if (!row) return null;
  const s = row.slip;
  return { month, baseMinor: s.baseMinor, additionsMinor: s.additionsMinor, deductionsMinor: s.deductionsMinor, advancesMinor: s.advancesMinor, dueMinor: s.dueMinor, paidMinor: s.paidMinor, remainingMinor: s.remainingMinor };
}

/** دوامُ الأيّام السبعة القادمة — لصفحة الموظّف في تطبيقه. */
export function weekAhead(employee: CheckinEmployee, today = todayInRiyadh()): { day: string; shift: ReturnType<typeof shiftOn> }[] {
  return Array.from({ length: 7 }, (_, i) => addDays(today, i)).map((day) => ({ day, shift: shiftOn(day, employee, employee.shiftRules) }));
}
