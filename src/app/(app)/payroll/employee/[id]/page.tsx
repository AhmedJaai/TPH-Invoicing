import { RecordHistory } from "@/components/record-history";
import { TEAM_APP_NAME } from "@/lib/team-app";
import { DAY, MINUTE, MONTH, TRANSFER, countNoun } from "@/lib/arabic";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowRight, CalendarClock, Timer, CalendarOff, Clock, FileBadge, HandCoins, History, Link2, Pencil, Printer, ReceiptText, Scale, TriangleAlert, Wallet } from "lucide-react";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { PhoneFold } from "@/components/ui-client";
import { PageShell } from "@/components/page-shell";
import { Money } from "@/components/money";
import { MaybeMoney, MonthTabs } from "@/components/finance-bits";
import { PostAction } from "@/components/post-action";
import { ObligationForm } from "@/components/obligation-form";
import {
  AdjustmentForm, CheckinLinkPanel, DayForm, DayShiftForm, DeleteEmployeeButton, EmployeeForm, LeaveForm, LinkTransferForm, RateForm, ViolationForm, WeekForm,
} from "@/components/payroll/forms";
import { Badge, Callout, Card, EmptyState, LinkButton, NoAccess, Section } from "@/components/ui";
import { monthsBetween } from "@/lib/finance/pnl";
import { formatRiyalsDisplay } from "@/lib/money";
import { absenceLineLabel, ADJUSTMENT_LABEL, ANNUAL_LEAVE_DAYS, ANNUAL_LEAVE_DAYS_AFTER_FIVE, endOfService, formatLeaveDays, formatMinutes, hoursLabel, leaveBalance, PURPOSE_LABEL, rateFor, suggestedPayMonth } from "@/lib/payroll/calc";
import { clock12, daysOffLabel, planOn, riyadhClock, planSummary, shiftEndOf, shiftRange, WEEKDAY_LABEL, workedMinutes } from "@/lib/payroll/attendance";
import { deductionItems } from "@/lib/payroll/deductions";
import { DeductionList } from "@/components/payroll/deduction-list";
import { EmployeeMonthAnswer, MonthHistoryRow } from "@/components/payroll/employee-month";
import { ORDINAL, penaltyLabel } from "@/lib/payroll/saudi-rules";
import { addDays, daysBetween, currentMonthRiyadh, formatDay, formatMonth, monthEndDay, todayInRiyadh } from "@/lib/riyadh-time";
import { deductionMonthOf, deductionPeriod, PAYDAY } from "@/lib/payroll/period";
import { settlementDeadlines } from "@/lib/payroll/settlement";
import { OBLIGATION_KIND_LABEL, isObligationKind } from "@/lib/obligations";
import {
  loadCheckins, loadEmployee, loadOvertime, loadEmployeeDocuments, loadEmployeeHistory, loadEmployeeLinks, loadLeave, LEAVE_TYPE_LABEL, loadOpenTransfers, loadPayrollMonth, loadSettled, transfersSince, witnessed,
} from "@/services/payroll.service";

export const dynamic = "force-dynamic";

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const riyadhClockLabel = (at: Date) => clock12(riyadhClock(at));

function Line({ label, minor, sign, strong, note, action }: { label: string; minor: number | null; sign?: "+" | "−"; strong?: boolean; note?: string; /** سحبُ البند من سطره — لا قائمةٌ ثانية تعيد الحساب نفسه. */ action?: React.ReactNode }) {
  return (
    <div className={`flex ${action ? "items-center" : "items-baseline"} justify-between gap-3 py-2 ${strong ? "border-t border-line font-bold" : ""}`}>
      <span className="min-w-0 flex-1 text-sm">{label}{note && <span className="block text-[11px] font-normal text-muted">{note}</span>}</span>
      {action}
      <span className="shrink-0">{minor === null ? <MaybeMoney minor={null} /> : <span dir="ltr">{sign && minor !== 0 && <span className="text-muted">{sign}</span>}<Money minor={minor} /></span>}</span>
    </div>
  );
}

/** تفصيلُ مبلغٍ فوقه لا يدخل الجمعَ ثانيةً — وسحبُه من سطره. */
function SubLine({ label, minor, id, canEdit }: { label: string; minor: number; id: string; canEdit: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 ps-4 text-xs text-ink-soft">
      <span className="min-w-0 flex-1">{label}</span>
      {canEdit && <PostAction url="/api/payroll/entry" body={{ action: "adjust-void", id }} variant="quiet" done="سُحب">اسحب</PostAction>}
      <Money minor={minor} />
    </div>
  );
}

/** الموظّفُ في شهر: قسيمتُه وبنودُها، وما حُوِّل له، وحضورُه — ثمّ ملفُّه كلُّه. */
export default async function EmployeePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ month?: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/login?from=/payroll/employees");
  if (!can(user.role, "payroll:view")) {
    return <PageShell user={user} title="الموظف"><NoAccess what="الرواتب" /></PageShell>;
  }
  const canEdit = can(user.role, "payroll:edit");
  const { id } = await params;
  const q = await searchParams;
  const employee = await loadEmployee(id);
  if (!employee) notFound();
  const today = todayInRiyadh();
  const current = currentMonthRiyadh();
  const month = q.month && MONTH_RE.test(q.month) ? q.month : current;
  const endMonth = employee.leftOn && employee.leftOn.slice(0, 7) < current ? employee.leftOn.slice(0, 7) : current;
  const workMonths = monthsBetween(employee.hiredOn.slice(0, 7), endMonth).reverse();

  const leaveFrom = deductionPeriod(deductionMonthOf(today)).from;
  const [sheet, links, docs, open, checkins, history, leave, allLeave, overtime, settled] = await Promise.all([
    loadPayrollMonth(month),
    loadEmployeeLinks(id),
    loadEmployeeDocuments(id),
    loadOpenTransfers(transfersSince(month)),
    /* تسجيلاتُ فترة الخصم — هي ما يُحسب منه تأخيرُ الشهر */
    loadCheckins(deductionPeriod(month).from, deductionPeriod(month).to),
    loadEmployeeHistory(id, workMonths.slice(0, 24)),
    loadLeave(id, leaveFrom),
    /* كلُّ إجازةٍ منذ المباشرة — للرصيد السنويّ */
    loadLeave(id, employee.hiredOn),
    /* العملُ الإضافيّ يُقاس من التسجيل لحظةَ الفتح، ويُكتب حين تُقرّه */
    loadOvertime(id, month),
    employee.leftOn ? loadSettled(id) : Promise.resolve(new Set<string>()),
  ]);
  /* سجلُّ الدوام من تاريخ: الأحدثُ أوّلاً، والنافذُ اليوم معلَّم */
  const currentPlan = planOn(today, employee.plans);
  const plans = [...employee.plans].reverse();
  const row = sheet.rows.find((r) => r.employee.id === id);
  const slip = row?.slip;
  const rate = rateFor(employee.rates, month);
  /* كلُّ يومٍ بخصمه — مجموعُه يساوي القسيمة هللةً بهللة (`deductions.ts`) */
  const weekRules = employee.shiftRules.filter((r) => r.weekday !== null && r.shiftStart).sort((a, b) => a.weekday! - b.weekday!);
  /* تغييراتُ أيّامٍ بعينها من بداية فترة الخصم — ما قبلها لا يغيّر شيئاً */
  const dayRules = employee.shiftRules.filter((r) => r.day !== null && r.day >= deductionPeriod(deductionMonthOf(today)).from).sort((a, b) => a.day!.localeCompare(b.day!));
  const manualViolations = row?.violations.filter((v) => v.source === "MANUAL") ?? [];
  const deductions = row ? deductionItems({
    kind: employee.kind, rateMinor: rate, shiftMinutes: row?.shiftMinutes ?? employee.shiftMinutes, graceMinutes: employee.lateGraceMinutes,
    attendance: row.attendance, violations: row.violations,
    /* ما في السماح لا يُعرض ولا يُعدّ (أحمد، ٢٧ نوفمبر ٢٠٢٦: «فترات السماح ما أبغاها تطلع في سجلات الخصومات») */
  }).filter((d) => !d.withinGrace).map((d) => ({ ...d, employeeId: id })) : [];
  /* حوالاتُه هو (برقم المستفيد) في كلّ الأشهر، وتحويلاتُك لحسابك حول هذا الشهر وحده */
  const windowEnd = addDays(monthEndDay(month), 10);
  const mine = open.filter((o) => o.suggestion?.employeeId === id || (o.viaOwner && o.day >= `${month}-01` && o.day <= windowEnd));
  const myCheckins = checkins.filter((c) => c.employeeId === id);
  const worked = workedMinutes(myCheckins.map((c) => ({ kind: c.kind, at: c.at, rejected: !witnessed(c) })));
  const loanLinks = links.filter((l) => l.purpose === "LOAN");
  const otherLinks = links.filter((l) => l.purpose === "INVOICE" || l.purpose === "EXPENSE" || l.purpose === "PERSONAL");
  const latestRate = rateFor(employee.rates, endMonth);
  const serviceDays = daysBetween(employee.hiredOn, employee.leftOn ?? today) + 1;
  const eos = latestRate !== null && employee.kind === "MONTHLY" ? endOfService(latestRate, serviceDays) : null;
  /* السنويّةُ وحدها تُطرح من الرصيد — المرضيّةُ وبلا أجرٍ لا (109) */
  const annual = employee.kind === "MONTHLY" ? leaveBalance(serviceDays, allLeave.filter((l) => l.leaveType === "ANNUAL").reduce((s, l) => s + l.days, 0), latestRate) : null;
  const defaultDay = month === current ? today : `${month}-01`;
  /*
    ما بقي له من كلِّ شهرٍ انتهى على حدة: مستحقُّه أكثرُ ممّا وصله. والشهرُ الجاري خارجه حتى ينتهي،
    وشهرٌ مستحقُّه مجهول يُقال ولا يُعدّ صفراً.
  */
  const closedMonths = history.filter((h) => h.month < current);
  const unknownMonths = closedMonths.filter((h) => h.slip.dueMinor === null).length;
  const owedGaps = closedMonths.filter((h) => h.slip.dueMinor !== null && h.slip.dueMinor > h.slip.paidMinor)
    .map((h) => ({ month: h.month, diff: (h.slip.dueMinor ?? 0) - h.slip.paidMinor }));
  /* من ترك العمل: كلُّ ما بقي له من أشهره، ورصيدُ إجازته ومكافأتُه إن لم تُضافا بعد */
  const leftSheet = employee.leftOn ? history.find((h) => h.month === employee.leftOn!.slice(0, 7)) : undefined;
  const settlement = employee.leftOn && employee.kind === "MONTHLY" ? {
    owedMinor: history.reduce((sum, h) => sum + Math.max(0, h.slip.remainingMinor ?? 0), 0),
    salaryKnown: (leftSheet?.slip.dueMinor ?? null) !== null,
    deadlines: settlementDeadlines(employee.leftOn),
    leaveAdded: settled.has("LEAVE"),
    eosAdded: settled.has("EOS"),
  } : null;
  const otDays = (overtime?.days ?? []).filter((d) => d.status !== "BELOW_MIN" || d.approvedId !== null);
  const otPending = otDays.filter((d) => d.approvedId === null && d.status === "SUGGESTED" && !d.dismissed);
  const otPendingMinor = otPending.reduce((sum, d) => sum + (d.amountMinor ?? 0), 0);
  const otBelow = (overtime?.days ?? []).filter((d) => d.status === "BELOW_MIN" && d.approvedId === null);
  const pendingMinor = open.filter((o) => o.suggestion?.employeeId === id).reduce((sum, o) => sum + o.freeMinor, 0);

  return (
    <PageShell
      user={user}
      title={employee.name}
      eyebrow={<>{employee.jobTitle ?? (employee.kind === "PART_TIME" ? "موظف جزئي" : "دوام كامل")} · منذ {formatDay(employee.hiredOn)}{employee.leftOn && <> · ترك العمل {formatDay(employee.leftOn)}</>}</>}
      actions={
        <>
          <LinkButton href={`/payroll?month=${month}`} variant="quiet" size="sm" icon={ArrowRight}>المسيّر</LinkButton>
          {/* القسيمةُ في الجواب أدناه حين يكون للشهر حساب */}
          {!row && <LinkButton href={`/payroll/slip/${id}?month=${month}`} variant="secondary" size="sm" icon={Printer}>قسيمة الراتب</LinkButton>}
        </>
      }
    >
      <MonthTabs base={`/payroll/employee/${id}`} months={workMonths.slice(0, 12)} active={month} />
      <nav aria-label="أقسام الصفحة" className="sticky top-(--app-header) z-10 -mx-1 mt-3 flex gap-1 overflow-x-auto bg-surface/90 px-1 py-2 backdrop-blur">
        {[["#month", "الشهر"], ["#deductions", "التأخير"], ["#overtime", "الإضافي"], ["#violations", "المخالفات"], ["#transfers", "الحوالات"], ["#salary", "الراتب"], ["#checkin", "TPH Team"], ["#docs", "الوثائق"], ["#history", "السجل"], ["#edit", "البيانات"]]
          .filter(([href]) => (employee.kind === "MONTHLY" || href !== "#violations") && (href !== "#deductions" || deductions.length > 0) && (href !== "#overtime" || otDays.length > 0))
          .map(([href, label]) => <a key={href} href={href} className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-line bg-raised px-3 text-xs font-bold text-ink-soft hover:bg-hover sm:min-h-8">{label}</a>)}
      </nav>
      {/* الجوابُ أوّلاً: حالُه هذا الشهر، والباقي له، وما نقص راتبَه بكلمات، والخطوةُ التالية */}
      {row && (
        <EmployeeMonthAnswer row={row} employeeId={id} month={month} today={today} kind={employee.kind} canEdit={canEdit}
          pendingTransfers={mine.filter((o) => o.suggestion?.employeeId === id).length}
          pendingMinor={mine.filter((o) => o.suggestion?.employeeId === id).reduce((sum, o) => sum + o.freeMinor, 0)}
          overtimePending={otPending.length} />
      )}
      {/*
        ما بقي له من أشهرٍ انتهت، شهراً شهراً. والزيادةُ لا تُقاصّ به ولا تُعرض تنبيهاً: ما زاد دُفع قصداً
        (أحمد، ٢٩ نوفمبر ٢٠٢٦)، ومقاصّتُه بشهرٍ ناقص كانت تخفي أنّ له مالاً. وهو مكتوبٌ على شهره في «الأشهر وقسائمها».
      */}
      {(owedGaps.length > 0 || pendingMinor > 0 || unknownMonths > 0) && (
        <Callout tone={owedGaps.length > 0 ? "warn" : "info"} icon={Wallet} className="mt-3"
          title={owedGaps.length > 0 ? `باقٍ له ${formatRiyalsDisplay(owedGaps.reduce((sum, g) => sum + g.diff, 0))} ريال من الأشهر الماضية`
            : pendingMinor > 0 ? `في الكشف حوالات له بـ${formatRiyalsDisplay(pendingMinor)} ريال لم توزَّع بعد`
            : `${countNoun(unknownMonths, MONTH)} بلا راتب مكتوب`}>
          {owedGaps.length > 0 && (
            <span className="flex flex-wrap gap-1.5">
              {owedGaps.map((g) => (
                <a key={g.month} href={`/payroll/employee/${id}?month=${g.month}`} className="inline-flex min-h-11 items-center sm:min-h-8 rounded-full border border-line bg-raised px-2.5 text-[11px] font-bold hover:bg-hover">
                  {formatMonth(g.month)}: باقٍ {formatRiyalsDisplay(g.diff)}
                </a>
              ))}
            </span>
          )}
          {pendingMinor > 0 && <span className="mt-1 block font-bold">{owedGaps.length > 0 && <>وفي الكشف حوالات له بـ{formatRiyalsDisplay(pendingMinor)} ريال لم توزَّع بعد. </>}<a className="underline" href="#transfers">وزّعها</a></span>}
          {unknownMonths > 0 && <span className="mt-1 block">{owedGaps.length > 0 || pendingMinor > 0 ? `و${countNoun(unknownMonths, MONTH)} بلا راتب مكتوب لم تدخل الحساب. ` : "فلا يُعرف ما يستحقه فيها. "}<a className="underline" href="#salary">اكتب الراتب</a></span>}
        </Callout>
      )}

      {settlement && (
        <Section id="settle" title="تصفية حقوقه" icon={HandCoins}
          hint={`ترك العمل ${formatDay(employee.leftOn!)}. تُصرف حقوقه قبل ${formatDay(settlement.deadlines.employer)} إن أنهيت أنت العقد، أو قبل ${formatDay(settlement.deadlines.resigned)} إن استقال (نظام العمل، م 88).`}>
          <Card>
            <div className="divide-y divide-line/60">
              <Line label="باقي راتبه" minor={settlement.salaryKnown ? settlement.owedMinor : null} strong
                note={!settlement.salaryKnown ? "اكتب راتبه أولاً" : settlement.owedMinor === 0 ? "وصله كل ما استحقه" : settlement.leaveAdded || settlement.eosAdded ? "ومعه ما أضفته أدناه" : undefined} />
              {annual && (annual.valueMinor ?? 0) > 0 && (
                <Line label={`رصيد إجازته: ${formatLeaveDays(annual.balanceMilliDays)} يوم`} minor={annual.valueMinor} note={settlement.leaveAdded ? "أُضيف إلى مستحقه" : "أيام استحقها ولم يأخذها، تُدفع بأجرها (م 111)"}
                  action={canEdit && !settlement.leaveAdded && <PostAction url="/api/payroll/entry" body={{ action: "settle", employeeId: id, part: "LEAVE" }} variant="secondary" done="أُضيف">أضفه إلى مستحقه</PostAction>} />
              )}
              {row && row.afterLeaving.length > 0 && (
                <p className="py-2 text-xs text-muted">{row.afterLeaving.length === 1
                  ? `سُجّل عليه يوم ${formatDay(row.afterLeaving[0].day)}، ولا يُدفع أجره بعد خروجه، فلم يُخصم منه.`
                  : `سُجّلت عليه ${countNoun(row.afterLeaving.length, DAY)} من ${formatDay(row.afterLeaving[0].day)}، ولا يُدفع أجرها بعد خروجه، فلم تُخصم منه.`}</p>
              )}
              {annual && annual.balanceMilliDays < 0 && <p className="py-2 text-xs text-muted">أخذ من الإجازة أكثر مما استحق بـ{formatLeaveDays(-annual.balanceMilliDays)} يوم، فلا رصيد له.</p>}
              {eos && eos.fullMinor > 0 && (settlement.eosAdded
                ? <p className="py-2 text-xs text-muted">أُضيفت مكافأة نهاية الخدمة إلى مستحقه.</p>
                : <>
                    <Line label="مكافأته إن أنهيت أنت العقد" minor={eos.fullMinor} note="لا تُستحق إن انتهى عقده وهو في فترة التجربة"
                      action={canEdit && <PostAction url="/api/payroll/entry" body={{ action: "settle", employeeId: id, part: "EOS_EMPLOYER" }} variant="secondary" done="أُضيفت">أضفها إلى مستحقه</PostAction>} />
                    <Line label="مكافأته إن استقال" minor={eos.resignationMinor} note={eos.resignationMinor === 0 ? "لا مكافأة لمن استقال قبل سنتين" : undefined}
                      action={canEdit && eos.resignationMinor > 0 && <PostAction url="/api/payroll/entry" body={{ action: "settle", employeeId: id, part: "EOS_RESIGNED" }} variant="secondary" done="أُضيفت">أضفها إلى مستحقه</PostAction>} />
                  </>)}
              {row && row.loanMinor > 0 && <Line label="عليه سلف متبقية" minor={row.loanMinor} sign="−" note="لا تُخصم وحدها: اتفق معه على سدادها" />}
            </div>
          </Card>
        </Section>
      )}

      {!row ? (
        <div className="mt-6"><EmptyState icon={ReceiptText} title={`لم يكن يعمل في ${formatMonth(month)}.`} /></div>
      ) : (
        <div id="month" className="mt-5 grid scroll-mt-28 grid-cols-[minmax(0,1fr)] gap-5 lg:items-start lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
          <Card>
            <h2 className="flex items-center gap-2 text-sm font-bold"><ReceiptText className="h-4 w-4 text-muted" aria-hidden />حساب {formatMonth(month)} بنداً بنداً</h2>
            <div className="mt-2 divide-y divide-line/60">
              <Line
                label={employee.kind === "PART_TIME" ? `أجر الأسابيع (${row.weeks.length})` : "الراتب"}
                minor={slip!.baseMinor}
                note={employee.kind === "MONTHLY" && slip!.days && slip!.days.worked !== slip!.days.of
                  ? `${slip!.days.range ? `${slip!.days.first ? "أول راتب" : "آخر راتب"} من ${formatDay(slip!.days.range.from)} إلى ${formatDay(slip!.days.range.to)}: ` : ""}${countNoun(slip!.days.worked, DAY)} من ${slip!.days.of} من راتب ${rate !== null ? formatRiyalsDisplay(rate) : "غير معروف"}`
                  : employee.kind === "PART_TIME" && rate !== null ? `أجر الساعة ${formatRiyalsDisplay(rate)}` : undefined}
              />
              {row.weeks.map((w) => (
                <div key={w.id} className="flex items-center justify-between gap-3 py-1.5 ps-4 text-xs text-ink-soft">
                  <span className="min-w-0 flex-1">أسبوع {formatDay(w.weekStart)}{w.minutes !== null && <span className="text-muted"> · ساعات العمل: <bdi className="nums">{formatMinutes(w.minutes)}</bdi></span>}</span>
                  {canEdit && <PostAction url="/api/payroll/entry" body={{ action: "week-clear", id: w.id }} variant="quiet" done="مُسح">امسح</PostAction>}
                  <Money minor={w.amountMinor} />
                </div>
              ))}
              {row.adjustments.filter((a) => a.kind === "BONUS" || a.kind === "OVERTIME" || a.kind === "ALLOWANCE").map((a) => (
                <Line key={a.id} label={ADJUSTMENT_LABEL[a.kind]} note={a.note ?? undefined} minor={a.amountMinor} sign="+" action={canEdit && <PostAction url="/api/payroll/entry" body={{ action: "adjust-void", id: a.id }} variant="quiet" done="سُحب">اسحب</PostAction>} />
              ))}
              {row.adjustments.filter((a) => a.kind === "DEDUCTION" || a.kind === "FINE" || a.kind === "LOAN_REPAYMENT").map((a) => (
                <Line key={a.id} label={ADJUSTMENT_LABEL[a.kind]} note={a.note ?? undefined} minor={a.amountMinor} sign="−" action={canEdit && <PostAction url="/api/payroll/entry" body={{ action: "adjust-void", id: a.id }} variant="quiet" done="سُحب">اسحب</PostAction>} />
              ))}
              {slip!.lateMinutes + slip!.earlyMinutes > 0 && (
                <Line label="أجر دقائق التأخير والانصراف المبكر" note={`${countNoun(slip!.lateMinutes + slip!.earlyMinutes, MINUTE)} لم يعملها${employee.lateGraceMinutes > 0 ? ` · ما كان في حدود سماح ${countNoun(employee.lateGraceMinutes, MINUTE)} لم يُحسب` : ""}`} minor={slip!.lateMinor} sign="−" />
              )}
              {absenceLineLabel(slip!) && <Line label={absenceLineLabel(slip!)!} minor={slip!.absenceMinor} sign="−" />}
              {(slip!.penaltiesMinor > 0 || slip!.warnings > 0) && (
                <Line label="جزاءات المخالفات (لائحة تنظيم العمل)"
                  note={[slip!.warnings > 0 ? `${slip!.warnings} إنذار كتابي بلا خصم` : null, slip!.penaltiesDroppedMinor > 0 ? `وزاد ${formatRiyalsDisplay(slip!.penaltiesDroppedMinor)} على حد أجر خمسة أيام فلا يُحسم` : null].filter(Boolean).join(" · ") || undefined}
                  minor={slip!.penaltiesMinor} sign="−" />
              )}
              {slip!.overHalfMinor > 0 && <p className="py-2 text-[11px] font-bold text-warn">زادت الخصومات على نصف الراتب، فلم يُحسم {formatRiyalsDisplay(slip!.overHalfMinor)} ريال (نظام العمل، م 92)</p>}
              <Line label="المستحق عن الشهر" minor={slip!.earnedMinor} strong />
              {row.adjustments.filter((a) => a.kind === "ADVANCE").map((a) => (
                <Line key={a.id} label={ADJUSTMENT_LABEL[a.kind]} note={a.note ?? undefined} minor={a.amountMinor} sign="−" action={canEdit && <PostAction url="/api/payroll/entry" body={{ action: "adjust-void", id: a.id }} variant="quiet" done="سُحب">اسحب</PostAction>} />
              ))}
              <Line label="حُوّل له" minor={slip!.paidMinor} sign="−" note={slip!.paidOutsideMinor > 0 ? `منها ${formatRiyalsDisplay(slip!.paidOutsideMinor)} خارج كشف البنك` : undefined} />
              {row.adjustments.filter((a) => a.kind === "PAID_OUTSIDE").map((a) => (
                <SubLine key={a.id} label={`${ADJUSTMENT_LABEL[a.kind]}${a.note ? ` · ${a.note}` : ""}`} minor={a.amountMinor} id={a.id} canEdit={canEdit} />
              ))}
              <Line label={slip!.remainingMinor !== null && slip!.remainingMinor < 0 ? "حُوّل له زيادة" : "الباقي للتحويل"} minor={slip!.remainingMinor === null ? null : Math.abs(slip!.remainingMinor)} strong />
            </div>
            {slip!.leaveDays - slip!.unpaidLeaveDays > 0 && <p className="mt-2 text-[11px] text-muted">وأخذ {countNoun(slip!.leaveDays - slip!.unpaidLeaveDays, DAY)} إجازة بأجر لا يُخصم عنها.</p>}
            {row.loanMinor > 0 && <p className="mt-2 flex items-center gap-1.5 text-xs font-bold text-warn"><HandCoins className="h-3.5 w-3.5" aria-hidden />عليه سلف متبقية بـ{formatRiyalsDisplay(row.loanMinor)} ريال</p>}
            {row.adjustments.filter((a) => a.kind === "LOAN_GIVEN").map((a) => (
              <SubLine key={a.id} label={`${ADJUSTMENT_LABEL[a.kind]}${a.note ? ` · ${a.note}` : ""}`} minor={a.amountMinor} id={a.id} canEdit={canEdit} />
            ))}
            {rate === null && employee.kind === "MONTHLY" && <Callout tone="warn" className="mt-3" title="لم يُكتب راتبه لهذا الشهر">اكتبه من «الراتب» أدناه ليُحسب مستحقه.</Callout>}
          </Card>

          {canEdit && (
            <div className="space-y-5">
              <Card><PhoneFold id="adjust" title="سلفة، مكافأة، بدل، تعويض ضرر…">
                <AdjustmentForm employeeId={id} month={month} loanMinor={row.loanMinor} />
              </PhoneFold></Card>
              {employee.kind === "MONTHLY" ? (
                <Card><PhoneFold id="add-day" title="تأخير، انصراف مبكر، غياب، إجازة">
                  {/* بعد يوم الصرف: ما يُسجَّل اليوم لا يظهر في هذا الشهر — يُقال قبل أن يُبحث عنه */}
                  {deductionMonthOf(defaultDay) !== month && (
                    <p className="mb-3 rounded-lg bg-sunken/60 px-3 py-2 text-[11px] leading-relaxed text-ink-soft">
                      صُرف راتب {formatMonth(month)} يوم {PAYDAY}، فما تسجّله من {formatDay(addDays(deductionPeriod(month).to, 1))} يُحسم من راتب {formatMonth(deductionMonthOf(defaultDay))}.{" "}
                      <Link href={`/payroll/employee/${id}?month=${deductionMonthOf(defaultDay)}`} className="font-bold text-accent hover:underline">افتح {formatMonth(deductionMonthOf(defaultDay))}</Link>
                    </p>
                  )}
                  <DayForm employeeId={id} salaryMinor={rate} shiftMinutes={employee.shiftMinutes} graceMinutes={employee.lateGraceMinutes} defaultDay={defaultDay} />
                </PhoneFold></Card>
              ) : (
                <Card>
                  <h2 className="mb-3 text-sm font-bold">أسبوع عمل</h2>
                  <WeekForm employeeId={id} defaultDay={defaultDay} suggestedHours={worked.minutes > 0 ? formatMinutes(worked.minutes) : undefined} />
                  {worked.minutes > 0 && <p className="mt-2 text-[11px] text-muted">ساعات العمل من تسجيل الحضور هذا الشهر: <bdi className="nums">{formatMinutes(worked.minutes)}</bdi>{worked.open > 0 ? `، و${worked.open} حضور بلا انصراف لم يُحسب` : ""}.</p>}
                </Card>
              )}
            </div>
          )}
        </div>
      )}

      {row && deductions.length > 0 && (
        <Section id="deductions" title="التأخير والغياب وخصمه" icon={Clock} count={deductions.length}
          hint={`كل يوم بما يُحسم عنه: أجر الوقت الذي لم يُعمل، وفوقه جزاء اللائحة. عدّل الدقائق، أو اعفُ عن الجزاء ويبقى أجر الوقت، أو ألغِ خصم اليوم كله. من ${formatDay(deductionPeriod(month).from)} إلى ${formatDay(deductionPeriod(month).to)}.`}>
          <DeductionList items={deductions} canEdit={canEdit} salaryKnown={rate !== null} />
          {slip && slip.penaltiesDroppedMinor > 0 && (
            <p className="mt-2 text-[11px] font-bold text-warn">زادت جزاءات الشهر على أجر خمسة أيام، فلا يُحسم منها {formatRiyalsDisplay(slip.penaltiesDroppedMinor)} ريال — القسيمة تحسب الحد.</p>
          )}
        </Section>
      )}

      {row && overtime && otDays.length > 0 && (
        <Section id="overtime" title="عمل إضافي من تسجيل الحضور" icon={Timer} count={otDays.length}
          hint={`ما بعد نهاية دوامه إلى انصرافه، ويوم الراحة كله. لا يُحسب حتى تقرّه، والأجر بالمادة 107 من نظام العمل: أجر الساعة ونصفه${overtime.hourMinor !== null ? ` (الساعة ${formatRiyalsDisplay(overtime.hourMinor)} ريال)` : ""}. التأخير لا يُقاصّ به. من ${formatDay(deductionPeriod(month).from)} إلى ${formatDay(deductionPeriod(month).to)}.`}
          action={canEdit && otPending.length > 1 ? (
            <PostAction url="/api/payroll/entry" body={{ action: "overtime-approve", employeeId: id, month, days: null }} variant="primary" done="أُقرّ">
              أقرّها كلها ({formatRiyalsDisplay(otPendingMinor)})
            </PostAction>
          ) : undefined}>
          {overtime.hourMinor === null && <Callout tone="warn" className="mb-3" title="لم يُكتب راتبه لهذا الشهر">أجر العمل الإضافي يُحسب من الراتب. اكتبه من «الراتب» أدناه.</Callout>}
          <ul className="divide-y divide-line rounded-xl border border-line bg-raised shadow-raised">
            {otDays.map((d) => (
              <li key={d.day} className={`flex flex-wrap items-center gap-3 px-4 py-2.5 ${d.dismissed && !d.approvedId ? "opacity-60" : ""}`}>
                <span className="min-w-0 flex-1 basis-56 text-sm">
                  {formatDay(d.day)} · <bdi className="nums">{countNoun(d.minutes, MINUTE)}</bdi> {d.restDay ? "في يوم راحته" : "بعد نهاية الدوام"}
                  <span className="block text-[11px] text-muted">
                    {d.firstIn ? <>حضر <bdi className="nums">{riyadhClockLabel(d.firstIn)}</bdi> · </> : "بلا حضور مسجّل · "}
                    انصرف <bdi className="nums">{riyadhClockLabel(d.lastOut)}</bdi>
                    {d.shiftEnd && <> · نهاية دوامه <bdi className="nums">{riyadhClockLabel(d.shiftEnd)}</bdi></>}
                  </span>
                </span>
                {d.approvedId ? <><Badge tone="ok">أُقرّ</Badge><Money minor={d.approvedMinor ?? 0} /></>
                  : d.status === "SUSPECT" ? <Badge tone="warn">تسجيل ناقص؟</Badge>
                  : d.dismissed ? <Badge tone="muted">ليس إضافياً</Badge>
                  : <MaybeMoney minor={d.amountMinor} />}
                {canEdit && !d.approvedId && (
                  <span className="flex gap-1">
                    {!d.dismissed && d.amountMinor !== null && (
                      <PostAction url="/api/payroll/entry" body={{ action: "overtime-approve", employeeId: id, month, days: [d.day] }} variant={d.status === "SUSPECT" ? "quiet" : "secondary"} done="أُقرّ">
                        {d.status === "SUSPECT" ? "أقرّه رغم ذلك" : "أقرّه"}
                      </PostAction>
                    )}
                    <PostAction url="/api/payroll/entry" body={{ action: "overtime-dismiss", employeeId: id, day: d.day, dismissed: !d.dismissed }} variant="quiet" done={d.dismissed ? "أُعيد" : "تُرك"}>
                      {d.dismissed ? "أعده" : "ليس إضافياً"}
                    </PostAction>
                  </span>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-muted">
            ما أُقرّ يظهر بيومه في حساب الشهر أعلاه وفي القسيمة، ويُسحب من سطره.
            {otBelow.length > 0 && ` و${countNoun(otBelow.length, DAY)} بقي فيها أقل من ربع ساعة بعد الدوام لا تُقترح.`}
            {otDays.some((d) => d.status === "SUSPECT") && " «تسجيل ناقص؟»: أطول من ست ساعات بعد الدوام أو بلا حضور — غالباً نسي الضغط."}
          </p>
        </Section>
      )}

      {row && employee.kind === "MONTHLY" && (
        <Section id="violations" title="مخالفات أخرى من اللائحة" icon={Scale} count={manualViolations.length}
          hint="ما سجّلته بيدك من جدول المخالفات في لائحة تنظيم العمل النموذجية (وجزاء التأخير والغياب مع كل يوم أعلاه): الجزاء بنوع المخالفة ومرتها خلال 180 يوماً، نسبةً من أجر اليوم، ولا يزيد جزاء المخالفة ولا مجموع الشهر على أجر خمسة أيام. لك أن تعفو عن أي جزاء.">
          {row.article80.map((a) => (
            <Callout key={a.start} tone="danger" icon={TriangleAlert} className="mb-3" title={`غاب ${countNoun(a.days, DAY)} متصلة من ${formatDay(a.start)}`}>
              الغياب أكثر من عشرة أيام متصلة يجيز الفصل دون مكافأة بشرط إنذاره كتابةً بعد خمسة أيام غياب (نظام العمل، م 80). هذا قرارك، ولا يُحسم له مبلغ هنا غير أجر أيام الغياب.
            </Callout>
          ))}
          {manualViolations.length === 0 ? <EmptyState compact icon={Scale} title="لا مخالفات أخرى هذا الشهر." /> : (
            <ul className="divide-y divide-line rounded-xl border border-line bg-raised shadow-raised">
              {manualViolations.map((v) => (
                <li key={v.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                  <span className="min-w-0 flex-1 basis-56 text-sm">
                    {v.detail} · {formatDay(v.day)}
                    <span className="block text-[11px] text-muted">البند {v.code}: {v.label} · المرة {ORDINAL[Math.min(v.occurrence, 4) - 1]} ← {penaltyLabel(v.penalty)}</span>
                  </span>
                  {v.waived ? <Badge tone="muted">معفى</Badge> : v.penalty.kind === "WARNING" ? <Badge tone="warn">إنذار</Badge> : v.amountMinor === null ? <Badge tone="danger">يجيز الفصل</Badge> : <Money minor={v.amountMinor} />}
                  {canEdit && (
                    <span className="flex gap-1">
                      <PostAction url="/api/payroll/entry" body={{ action: "waive", id: v.id, waived: !v.waived }} variant="quiet" done={v.waived ? "أُعيد الجزاء" : "عُفي عنه"}>{v.waived ? "أعد الجزاء" : "اعفُ عنه"}</PostAction>
                      {v.source === "MANUAL" && <PostAction url="/api/payroll/entry" body={{ action: "violation-void", id: v.id }} variant="quiet" done="سُحبت">اسحب</PostAction>}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-[11px] leading-relaxed text-muted">
            النظام يشترط قبل توقيع الجزاء أن يُبلَّغ العامل كتابةً بما نُسب إليه ويُسمع دفاعه، وأن يُبلَّغ بالجزاء كتابةً. قسيمة الراتب تذكر كل جزاء ببنده ومرته.
          </p>
          {canEdit && (
            <details className="mt-3 rounded-xl border border-line bg-raised">
              <summary className="cursor-pointer px-4 py-3 text-sm font-bold">سجّل مخالفة أخرى من اللائحة</summary>
              <div className="border-t border-line p-4"><ViolationForm employeeId={id} defaultDay={defaultDay} /></div>
            </details>
          )}
        </Section>
      )}

      <Section id="transfers" title="الحوالات له" icon={Link2} count={row?.links.length ?? 0} hint="ما وُزّع له عن هذا الشهر، بغرضه. ما حُوّل ليسدد فاتورة أو كمصروف لا يُحسب من راتبه.">
        {row && row.links.length > 0 ? (
          <ul className="divide-y divide-line rounded-xl border border-line bg-raised shadow-raised">
            {row.links.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
                <span className="min-w-0 flex-1 basis-48 text-sm">{PURPOSE_LABEL[l.purpose]}<span className="block text-[11px] text-muted">{l.viaOwner ? "من تحويلك لحسابك" : `حوالة إلى ${l.txPayee ?? "حساب غير معروف"}`} {formatDay(l.txDay)}{l.note ? ` · ${l.note}` : ""}</span></span>
                <Money minor={l.amountMinor} />
                {canEdit && <PostAction url="/api/payroll/link" body={{ action: "unlink", id: l.id }} variant="quiet" done="فُكّ الربط">فكّ</PostAction>}
              </li>
            ))}
          </ul>
        ) : <EmptyState compact icon={Link2} title="لم يُوزَّع له شيء عن هذا الشهر." />}
        {canEdit && mine.length > 0 && (
          <details className="group mt-3" open={mine.some((o) => o.suggestion?.employeeId === id)}>
            <summary className="mb-2 flex min-h-11 cursor-pointer items-center text-xs font-bold text-accent sm:min-h-8">{countNoun(mine.length, TRANSFER)} يمكن توزيعها له</summary>
            <div className="space-y-2">
            {mine.map((o) => (
              <details key={o.id} className="rounded-xl border border-line bg-raised shadow-raised">
                <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                  <span className="min-w-0 flex-1">{o.viaOwner ? "تحويل لحسابك" : o.payeeName} · {formatDay(o.day)}</span>
                  <span>باقٍ <Money minor={o.freeMinor} /></span>
                </summary>
                <div className="border-t border-line p-4">
                  <LinkTransferForm tx={{ id: o.id, freeMinor: o.freeMinor, freeText: formatRiyalsDisplay(o.freeMinor), viaOwner: o.viaOwner }} employees={[{ id, name: employee.name }]}
                    defaults={{ employeeId: id, month: o.suggestion?.month ?? (o.viaOwner ? month : suggestedPayMonth(o.day)), purpose: "SALARY" }} />
                </div>
              </details>
            ))}
            </div>
          </details>
        )}
      </Section>

      {(loanLinks.length > 0 || (row?.loanMinor ?? 0) > 0 || otherLinks.length > 0) && (
        <Section title="سلف ومبالغ أخرى" icon={HandCoins} hint="السلف التي تُسدَّد أقساطاً، وما حوّلته له لغير الراتب (سداد فواتير، مصروفات، شخصي) — في كل الأشهر.">
          <ul className="divide-y divide-line rounded-xl border border-line bg-raised shadow-raised">
            {[...loanLinks, ...otherLinks].map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1">{PURPOSE_LABEL[l.purpose]} · {formatDay(l.txDay)}{l.note && <span className="block text-[11px] text-muted">{l.note}</span>}</span>
                <Money minor={l.amountMinor} />
              </li>
            ))}
            <li className="flex items-center justify-between px-4 py-2.5 text-sm font-bold"><span>رصيد السلف الآن</span><Money minor={row?.loanMinor ?? 0} /></li>
          </ul>
        </Section>
      )}

      <Section id="salary" title="الراتب" icon={Wallet} count={employee.rates.length} hint={employee.kind === "MONTHLY" ? "كل تغيير يسري من شهره حتى التغيير التالي: مثلاً من مايو 3000، ومن سبتمبر 3500." : "أجر الساعة، يسري من شهره."}>
        {employee.rates.length > 0 && (
          <ul className="mb-3 divide-y divide-line rounded-xl border border-line bg-raised shadow-raised">
            {[...employee.rates].reverse().map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1">من {formatMonth(r.fromMonth)}</span>
                <Money minor={r.amountMinor} currency />
                {canEdit && <PostAction url="/api/payroll/employee" body={{ action: "rate-remove", rateId: r.id }} variant="quiet" done="حُذف">احذف</PostAction>}
              </li>
            ))}
          </ul>
        )}
        {canEdit && (employee.rates.length === 0
          ? <RateForm employeeId={id} kind={employee.kind} month={month} />
          : (
            <details className="rounded-xl border border-line bg-raised">
              <summary className="cursor-pointer px-4 py-3 text-sm font-bold">{employee.kind === "MONTHLY" ? "غيّر الراتب من شهر" : "غيّر أجر الساعة من شهر"}</summary>
              <div className="border-t border-line p-4"><RateForm employeeId={id} kind={employee.kind} month={month} /></div>
            </details>
          ))}
      </Section>

      {employee.kind === "MONTHLY" && (canEdit || leave.length > 0 || annual) && (
        <Section id="leave" title="الإجازات" icon={CalendarOff} count={leave.length}
          hint={`من يوم إلى يوم. كل يوم عمل فيها «إجازة» لا يُخصم عنه، وأيام الراحة تُترك. تظهر هنا إجازات فترة الخصم الجارية وما بعدها. ورصيد السنوية تقدير بنظام العمل: ${ANNUAL_LEAVE_DAYS} يوماً عن كل سنة خدمة، و${ANNUAL_LEAVE_DAYS_AFTER_FIVE} بعد خمس سنوات، تُستحق بقدر ما مضى. والمأخوذ كل يوم سُجّل إجازة سنوية، والمرضية وبلا أجر لا تُطرح منه. والقيمة بأجر اليوم (الراتب ÷ 30).`}>
          {/* الرصيدُ حيث تُسجَّل الإجازة: كان قسماً وحدَه بعد السجلّ، يُسأل عنه عند التسجيل ولا يُرى */}
          {annual && (
            <dl className="mb-3 grid grid-cols-3 gap-3 rounded-xl border border-line bg-raised px-4 py-3 shadow-raised">
              <div className="min-w-0">
                <dt className="text-[11px] text-muted">رصيد السنوية المتبقي</dt>
                <dd className={`mt-0.5 text-sm font-bold ${annual.balanceMilliDays < 0 ? "text-danger" : ""}`}><span className="nums">{formatLeaveDays(annual.balanceMilliDays)}</span> يوماً</dd>
                <dd className="mt-0.5 text-[11px] text-muted">
                  {annual.valueMinor === null ? "قيمته غير معروفة: لا راتب مكتوب" : annual.balanceMilliDays < 0 ? <>أخذ أكثر مما استحق بقيمة <Money minor={-annual.valueMinor} /></> : <>قيمته <Money minor={annual.valueMinor} /></>}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px] text-muted">استحق منذ المباشرة</dt>
                <dd className="mt-0.5 text-sm font-bold"><span className="nums">{formatLeaveDays(annual.accruedMilliDays)}</span> يوماً</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px] text-muted">أخذ</dt>
                <dd className="mt-0.5 text-sm font-bold">{annual.takenDays === 0 ? "لم يأخذ إجازة" : countNoun(annual.takenDays, DAY)}</dd>
              </div>
            </dl>
          )}
          {leave.length > 0 && (
            <ul className="mb-3 divide-y divide-line rounded-xl border border-line bg-raised shadow-raised">
              {leave.map((l) => (
                <li key={l.fromDay} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                  <span className="min-w-0 flex-1">
                    <span className="font-bold">{l.fromDay === l.toDay ? formatDay(l.fromDay) : <>من {formatDay(l.fromDay)} إلى {formatDay(l.toDay)}</>}</span>
                    <span className="block text-[11px] text-muted">{LEAVE_TYPE_LABEL[l.leaveType]} · {countNoun(l.days, DAY)} عمل{l.note && l.note !== LEAVE_TYPE_LABEL[l.leaveType] ? ` · ${l.note}` : ""}</span>
                  </span>
                  {l.toDay < today ? <Badge tone="muted">مضت</Badge> : l.fromDay <= today ? <Badge tone="accent">الآن</Badge> : <Badge tone="ok">قادمة</Badge>}
                  {canEdit && <PostAction url="/api/payroll/entry" body={{ action: "leave-clear", employeeId: id, fromDay: l.fromDay, toDay: l.toDay }} variant="quiet" done="أُزيلت الإجازة">أزلها</PostAction>}
                </li>
              ))}
            </ul>
          )}
          {canEdit && (
            <details className="rounded-xl border border-line bg-raised">
              <summary className="cursor-pointer px-4 py-3 text-sm font-bold">سجّل إجازة</summary>
              <div className="border-t border-line p-4"><LeaveForm employeeId={id} defaultDay={today} /></div>
            </details>
          )}
        </Section>
      )}

      <Section id="checkin" title="تطبيق TPH Team" icon={CalendarClock} hint="رابط خاص به يثبّته على شاشة جواله: منه يسجّل حضوره وانصرافه (ويُقرأ موقعه ليُعرف أنه في المقهى)، ويصوّر الفواتير، ويرسل لك اقتراحاته أو شكواه.">
        <p className="mb-3 text-xs text-ink-soft">
          {employee.shiftStart ? <>دوامه <span className="nums font-bold">{shiftRange(employee.shiftStart, employee.shiftMinutes)}</span> ({hoursLabel(employee.shiftMinutes)})</> : !employee.tracksAttendance ? <>وقت دوامه غير ثابت، ولا يسجّل حضوراً.</> : <>لم يُحدَّد وقت دوامه، فلا يُحسب التأخير من الحضور. <Link href="/payroll/employees#shifts" className="font-bold text-accent hover:underline">حدّده من جدول الدوام</Link></>}
          {daysOffLabel(employee.daysOff) && <> · راحته {daysOffLabel(employee.daysOff)}</>}
        </p>
        {plans.length > 1 && (
          <details className="mb-3 rounded-xl border border-line bg-raised">
            <summary className="cursor-pointer px-4 py-3 text-sm font-bold">تغييرات الدوام <span className="font-normal text-muted">({plans.length})</span></summary>
            <ul className="divide-y divide-line border-t border-line">
              {plans.map((p) => (
                <li key={p.fromDay} className="flex flex-wrap items-center gap-3 px-4 py-2 text-xs">
                  <span className="min-w-0 flex-1"><strong>من {formatDay(p.fromDay)}</strong> · <span className="nums">{planSummary(p)}</span></span>
                  {p === currentPlan ? <Badge tone="accent">الحالي</Badge> : p.fromDay > today ? (
                    <>
                      <Badge tone="ok">قادم</Badge>
                      {canEdit && <PostAction url="/api/payroll/employee" body={{ action: "shift-plan-remove", id, fromDay: p.fromDay }} variant="quiet" done="أُلغي التغيير القادم">ألغه</PostAction>}
                    </>
                  ) : <Badge tone="muted">سابق</Badge>}
                </li>
              ))}
            </ul>
          </details>
        )}
        {weekRules.length > 0 && (
          <p className="mb-3 text-xs text-ink-soft">
            وبوقت مخصّص: {weekRules.map((r) => <span key={r.weekday} className="me-2 inline-block">{WEEKDAY_LABEL[r.weekday!]} <span className="nums font-bold">{shiftRange(r.shiftStart, r.shiftMinutes!)}</span></span>)}
          </p>
        )}
        {dayRules.length > 0 && (
          <ul className="mb-3 divide-y divide-line rounded-xl border border-line bg-raised">
            {dayRules.map((r) => (
              <li key={r.day} className="flex flex-wrap items-center gap-3 px-4 py-2 text-sm">
                <span className="min-w-0 flex-1">{formatDay(r.day!)} · {r.off ? "راحة" : <span className="nums">{shiftRange(r.shiftStart, r.shiftMinutes!)}</span>}</span>
                {canEdit && <PostAction url="/api/payroll/employee" body={{ action: "shift-day-remove", id, day: r.day }} variant="quiet" done="عاد اليوم لجدوله">أعده للمعتاد</PostAction>}
              </li>
            ))}
          </ul>
        )}
        {canEdit && employee.kind === "MONTHLY" && employee.shiftStart && (
          <details className="mb-3 rounded-xl border border-line bg-raised">
            <summary className="cursor-pointer px-4 py-3 text-sm font-bold">غيّر دوام يوم بعينه</summary>
            <div className="border-t border-line p-4"><DayShiftForm employeeId={id} defaultDay={today} /></div>
          </details>
        )}
        {canEdit ? <CheckinLinkPanel employeeId={id} name={employee.name} phone={employee.phone} hasLink={employee.hasCheckinLink} /> : <Badge tone={employee.hasCheckinLink ? "ok" : "muted"}>{employee.hasCheckinLink ? "مفعّل" : "لا رابط"}</Badge>}
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-raised px-4 py-3">
          <div className="min-w-0 flex-1 basis-56">
            <p className="flex items-center gap-2 text-sm font-bold">يسجّل حضوره {employee.tracksAttendance ? <Badge tone="ok">نعم</Badge> : <Badge tone="muted">لا</Badge>}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">{employee.tracksAttendance
              ? "يظهر في صفحة الحضور وفي «حضور اليوم» في أيام دوامه، ويُحسب تأخيره من تسجيله."
              : "وقته غير ثابت: لا يظهر في الحضور، ولا يُحسب له تأخير ولا انصراف مبكر وإن سجّل. رابطه يبقى للفواتير والرسائل."}</p>
          </div>
          {canEdit && (
            <PostAction url="/api/payroll/employee" body={{ action: "tracks-attendance", id, on: !employee.tracksAttendance }} variant="quiet"
              done={employee.tracksAttendance ? "لم يعد يظهر في الحضور" : "صار يظهر في الحضور"}>
              {employee.tracksAttendance ? "لا يسجّل حضوراً" : "اجعله يسجّل حضوره"}
            </PostAction>
          )}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-raised px-4 py-3">
          <div className="min-w-0 flex-1 basis-56">
            <p className="flex items-center gap-2 text-sm font-bold">يستلم فواتير الفريق {employee.receivesInvoices ? <Badge tone="ok">نعم</Badge> : <Badge tone="muted">لا</Badge>}</p>
            <p className="mt-0.5 text-xs leading-relaxed text-muted">كل فاتورة يصوّرها أي موظف تصله في «الفواتير» في {TEAM_APP_NAME} ليُدخلها في فودكس. وتنتقل إليه تنبيهات المشتريات من «يحتاج قرارك»: سعر ارتفع، وفاتورة لم تدخل فودكس أو لم تصل ورقتها. يرى الفاتورة أو السعر نفسه فقط، لا الأرصدة ولا السداد.</p>
          </div>
          {canEdit && (
            <PostAction url="/api/payroll/employee" body={{ action: "invoice-receiver", id, on: !employee.receivesInvoices }} variant={employee.receivesInvoices ? "quiet" : "secondary"}
              done={employee.receivesInvoices ? "لم تعد تصله الفواتير" : "صارت تصله الفواتير"}>
              {employee.receivesInvoices ? "أوقف" : "اجعله يستلمها"}
            </PostAction>
          )}
        </div>
      </Section>

      <Section id="docs" title="الوثائق" icon={FileBadge} count={docs.length} hint="الإقامة والشهادة الصحية وغيرها، ويُذكّرك النظام قبل انتهائها." action={canEdit ? <ObligationForm preset={{ kind: "HEALTH_CERTIFICATE", holder: employee.name, employeeId: id }} /> : undefined}>
        {docs.length === 0 ? <EmptyState compact icon={FileBadge} title="لا وثائق مسجّلة له." /> : (
          <ul className="divide-y divide-line rounded-xl border border-line bg-raised shadow-raised">
            {docs.map((d) => {
              const left = daysBetween(today, d.expiresOn);
              return (
                <li key={d.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                  <span className="min-w-0 flex-1">{d.title}<span className="block text-[11px] text-muted">{isObligationKind(d.kind) ? OBLIGATION_KIND_LABEL[d.kind] : d.kind}{d.reference ? ` · ${d.reference}` : ""}</span></span>
                  <span className="text-xs">تنتهي {formatDay(d.expiresOn)}</span>
                  {d.closedAt ? <Badge tone="muted">مؤرشفة</Badge> : left < 0 ? <Badge tone="danger">منتهية</Badge> : left <= d.remindDays ? <Badge tone="warn">باقي {countNoun(left, DAY)}</Badge> : <Badge tone="ok">سارية</Badge>}
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      {history.length > 0 && (
        <Section id="history" title="الأشهر وقسائمها" icon={History} count={history.length} hint="كل شهر بحاله: ما استحقه وما وصله. افتح الشهر لتفصيله، أو قسيمته لطباعتها وإرسالها.">
          <ul className="divide-y divide-line rounded-xl border border-line bg-raised shadow-raised">
            {history.map((h) => <MonthHistoryRow key={h.month} employeeId={id} month={h.month} slip={h.slip} active={h.month === month} />)}
          </ul>
        </Section>
      )}

      {eos && !settlement && (
        <Section title="مكافأة نهاية الخدمة (تقدير)" icon={HandCoins} hint="بنظام العمل: نصف راتب عن كل سنة من الخمس الأولى، وراتب كامل عن كل سنة بعدها. وفي الاستقالة: لا شيء قبل سنتين، وثلثها حتى خمس، وثلثاها حتى عشر. تقدير على آخر راتب، لا حكم نظامي.">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-3">
            <Card><p className="text-xs text-muted">مدة الخدمة</p><p className="mt-1 text-lg font-bold">{countNoun(serviceDays, DAY)}</p></Card>
            <Card><p className="text-xs text-muted">إن انتهى العقد من جهتك</p><p className="mt-1 text-lg font-bold"><Money minor={eos.fullMinor} currency /></p></Card>
            <Card><p className="text-xs text-muted">إن استقال هو</p><p className="mt-1 text-lg font-bold"><Money minor={eos.resignationMinor} currency /></p></Card>
          </div>
        </Section>
      )}

      {canEdit && (
        <Section id="edit" title="تعديل البيانات" icon={Pencil} hint="الاسم والنوع ورقم المستفيد والدوام وأيام الراحة، ويوم الخروج إن ترك العمل.">
          <details className="rounded-xl border border-line bg-raised">
            <summary className="cursor-pointer px-4 py-3 text-sm font-bold">افتح البيانات</summary>
            <div className="border-t border-line p-3">
              <EmployeeForm initial={{
                id, name: employee.name, kind: employee.kind, jobTitle: employee.jobTitle ?? "", phone: employee.phone ?? "",
                nationalId: employee.nationalId ?? "", bankBeneficiaryId: employee.bankBeneficiaryId ?? "", iban: employee.iban ?? "",
                hiredOn: employee.hiredOn, leftOn: employee.leftOn ?? "", shiftStart: employee.shiftStart ?? "",
                shiftEnd: employee.shiftStart ? shiftEndOf(employee.shiftStart, employee.shiftMinutes) : "", lateGraceMinutes: String(employee.lateGraceMinutes), daysOff: employee.daysOff, note: employee.note ?? "",
              }} />
              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-[11px] text-muted">
                أضفته خطأً؟ <DeleteEmployeeButton employeeId={id} name={employee.name} />
              </div>
            </div>
          </details>
        </Section>
      )}
      {/* سجلُّ القرار على الموظّف: أجرُه وحسابُه ودوامُه وإجازاتُه — بفاعلها ووقتها */}
      {can(user.role, "audit:view") && <RecordHistory viewerId={user.id} entities={[{ type: "employee", id }]} />}
    </PageShell>
  );
}
