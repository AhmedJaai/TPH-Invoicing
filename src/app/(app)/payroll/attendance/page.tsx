import { DAY, DISCIPLINARY, EMPLOYEE, MINUTE, countNoun, countNounGen } from "@/lib/arabic";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarClock, CalendarDays, Clock, MapPin, ShieldCheck, Users } from "lucide-react";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { PageShell } from "@/components/page-shell";
import { Money } from "@/components/money";
import { PostAction } from "@/components/post-action";
import { Badge, Callout, DataTable, EmptyState, LinkButton, LinkTabs, NoAccess, Section, type Column } from "@/components/ui";
import { dayShiftRange, riyadhClock, trusted, VERDICT_LABEL, WEEKDAY_LABEL } from "@/lib/payroll/attendance";
import { employedOn, presentLine, type DayBoard } from "@/lib/payroll/day-board";
import { deductionItems } from "@/lib/payroll/deductions";
import { EmployeeDeductions, type DeductionRow, type PersonDeductions } from "@/components/payroll/deduction-list";
import { T } from "@/components/i18n/t";
import { addDays, formatDay, formatMonth, todayInRiyadh } from "@/lib/riyadh-time";
import { deductionMonthOf, deductionPeriod } from "@/lib/payroll/period";
import {
  loadAttendanceSettings, loadDayBoard, loadEmployees, loadPayrollMonth, loadRecordedDays, loadUnreviewedCheckins, teamGaps, type CheckinView, type EmployeeView,
} from "@/services/payroll.service";

export const dynamic = "force-dynamic";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

type BoardRow = DayBoard<EmployeeView, CheckinView>["rows"][number];

/**
 * الحضور — من حضر اليوم ومتى، ومن لم يسجّل، وما سُجّل من خارج المقهى. بلا بصمة ولا كاميرات:
 * الموظّفُ يسجّل من رابطه، والموقعُ والشبكةُ يشهدان، وصاحبُ المقهى يحكم فيما لا شاهدَ له.
 */
export default async function AttendancePage({ searchParams }: { searchParams: Promise<{ day?: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/login?from=/payroll/attendance");
  if (!can(user.role, "payroll:view")) {
    return <PageShell user={user} title="الحضور"><NoAccess what="الحضور" /></PageShell>;
  }
  const canEdit = can(user.role, "payroll:edit");
  const q = await searchParams;
  const today = todayInRiyadh();
  const day = q.day && DAY_RE.test(q.day) && q.day <= today ? q.day : today;
  /* اليومُ يُقرأ من مسيّر الراتب الذي يُحسم منه: ما وقع من ٢٧ فصاعداً لراتب الشهر القادم (`period.ts`) */
  const month = deductionMonthOf(day);
  const period = deductionPeriod(month);

  const [list, settings, dayBoard, unreviewed, sheet] = await Promise.all([
    loadEmployees(),
    loadAttendanceSettings(),
    loadDayBoard(day),
    loadUnreviewedCheckins(),
    loadPayrollMonth(month),
  ]);
  /* ما لم يُسجَّل في أسبوعين: من يترك الانصراف، ومن جاء في غير دوامه المكتوب */
  const since = addDays(today, -13);
  const active = list.filter((e) => employedOn(e, today));
  const [gaps, recorded] = await Promise.all([teamGaps(active, since), loadRecordedDays(since, today)]);
  const noOut = active.map((e) => ({ employee: e, days: gaps.filter((g) => g.employeeId === e.id && g.what === "OUT"), of: recorded.get(e.id) ?? 0 }))
    .filter((x) => x.days.length > 0).sort((a, b) => b.days.length - a.days.length);
  const oddDays = gaps.filter((g) => g.what !== "OUT");
  /* من في المقهى يومَها — لروابط TPH Team؛ واللوحُ نفسُه من يُفترض أن يداوم وحده (`day-board.ts`) */
  const working = list.filter((e) => employedOn(e, day));
  const names = new Map(list.map((e) => [e.id, e.name]));
  const board = dayBoard.rows;
  const missing = board.filter((b) => b.state === "MISSING");
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, -i));

  const columns: Column<BoardRow>[] = [
    { key: "name", header: "الموظف", primary: true, cell: (b) => <span><span className="font-bold">{b.employee.name}</span><span className="block text-[11px] text-muted">{b.employee.kind === "PART_TIME" ? "جزئي" : dayShiftRange(b.shift) ? <span className="nums">{dayShiftRange(b.shift)}</span> : b.shift.off ? "" : "بلا وقت دوام"}{!b.scheduled && (b.employee.kind === "MONTHLY" ? " · يوم راحته" : " · ليس يومه")}</span></span> },
    {
      key: "in", header: "الحضور",
      cell: (b) => b.ins.length === 0 ? <span className="text-muted">لم يسجّل</span> : (
        <span className="flex flex-wrap gap-1">{b.ins.map((c) => <Badge key={c.id} tone={trusted(c.verdict) || c.review === "ACCEPTED" ? "ok" : "warn"}><span className="nums" dir="ltr">{riyadhClock(c.at)}</span> · {VERDICT_LABEL[c.verdict]}</Badge>)}</span>
      ),
    },
    {
      key: "out", header: "الانصراف",
      cell: (b) => b.outs.length === 0 ? <span className="text-muted">لم يسجّل</span> : (
        <span className="flex flex-wrap gap-1">{b.outs.map((c) => <Badge key={c.id} tone={trusted(c.verdict) || c.review === "ACCEPTED" ? "ok" : c.verdict === "SAID" ? "muted" : "warn"}><span className="nums" dir="ltr">{riyadhClock(c.at)}</span>{c.verdict === "SAID" && ` · ${VERDICT_LABEL.SAID}`}</Badge>)}</span>
      ),
    },
    {
      key: "status", header: "الحال",
      cell: (b) => b.status.length === 0 ? (b.ins.length > 0 ? <span className="text-muted">—</span>
        : b.state === "NO_LINK" ? <Badge tone="muted">بلا رابط حضور</Badge>
        : b.state === "MISSING" ? <Badge tone="warn">لم يسجّل</Badge>
        : b.state === "NOT_STARTED" ? <Badge tone="muted">{b.shift.off || !b.shift.start ? "لم يسجّل بعد" : "لم يبدأ دوامه"}</Badge>
        : <span className="text-muted">—</span>) : (
        <span className="flex flex-wrap gap-1">{b.status.map((s, i) => (
          <Badge key={i} tone={s.kind === "LEAVE" ? "muted" : "danger"}>
            {s.kind === "LATE" ? `تأخر ${countNoun(s.minutes ?? 0, MINUTE)}` : s.kind === "EARLY" ? `خرج مبكراً ${countNoun(s.minutes ?? 0, MINUTE)}` : s.kind === "ABSENT" ? "غائب" : "إجازة"}
          </Badge>
        ))}</span>
      ),
    },
    ...(canEdit ? [{
      key: "act", header: "", wrap: true,
      cell: (b: BoardRow) => b.ins.length > 0 || !b.workday || b.status.some((s) => s.kind === "ABSENT" || s.kind === "LEAVE") ? null : (
        <span className="flex flex-wrap gap-1">
          <PostAction url="/api/payroll/entry" body={{ action: "day", employeeId: b.employee.id, day, kind: "ABSENT" }} variant="quiet" done="سُجّل غائباً">غائب</PostAction>
          <PostAction url="/api/payroll/entry" body={{ action: "day", employeeId: b.employee.id, day, kind: "LEAVE" }} variant="quiet" done="سُجّلت إجازة">إجازة</PostAction>
        </span>
      ),
    } satisfies Column<BoardRow>] : []),
  ];

  const monthRows = sheet.rows.filter((r) => r.employee.kind === "MONTHLY");
  /* كلُّ خصومِ الفترة في مكانٍ واحد — الأحدثُ أوّلاً — ليُعدَّل أو يُلغى بلا فتح كلّ موظّف */
  const deductions: DeductionRow[] = monthRows.flatMap((r) => deductionItems({
    kind: r.employee.kind, rateMinor: r.rateMinor, shiftMinutes: r.shiftMinutes, graceMinutes: r.employee.lateGraceMinutes,
    attendance: r.attendance, violations: r.violations,
  }).map((d) => ({ ...d, employeeId: r.employee.id, employeeName: r.employee.name })))
    .filter((d) => d.kind !== "LEAVE")
    .sort((a, b) => b.day.localeCompare(a.day) || (a.employeeName ?? "").localeCompare(b.employeeName ?? ""));
  /*
    موظّفٌ بعد موظّف، لا ٥٣ سطراً أكثرُها «في حدود السماح، لا يُخصم»: ما يُخصم يُفتح تحت اسمه، وما
    عُفي عنه بالسماح يُعَدّ عدّاً، وتفصيلُه في ملفّ الموظّف.
  */
  const people: PersonDeductions[] = monthRows.map((r) => {
    const mine = deductions.filter((d) => d.employeeId === r.employee.id);
    const charged = mine.filter((d) => !d.withinGrace);
    return {
      id: r.employee.id, name: r.employee.name,
      charged: charged.map((d) => ({ ...d, employeeName: undefined })),
      graced: mine.length - charged.length,
      totalMinor: charged.reduce<number | null>((sum, d) => (sum === null || d.wageMinor === null ? null : sum + d.wageMinor + (d.penalty?.amountMinor ?? 0)), 0),
      salaryKnown: r.rateMinor !== null,
      summary: [
        r.slip.lateMinutes + r.slip.earlyMinutes > 0 ? `تأخير ${countNoun(r.slip.lateMinutes + r.slip.earlyMinutes, MINUTE)}` : null,
        r.slip.absentDays > 0 ? `غياب ${countNoun(r.slip.absentDays, DAY)}` : null,
        r.slip.leaveDays > 0 ? `إجازة ${countNoun(r.slip.leaveDays, DAY)}` : null,
        r.slip.warnings > 0 ? countNoun(r.slip.warnings, DISCIPLINARY) : null,
      ].filter((x): x is string => x !== null).join(" · "),
    };
  }).sort((a, b) => (b.totalMinor ?? 0) - (a.totalMinor ?? 0) || b.charged.length - a.charged.length || a.name.localeCompare(b.name, "ar"));
  const graced = people.reduce((n, p) => n + p.graced, 0);
  const deductedMinor = deductions.reduce<number | null>((sum, d) => (sum === null || d.wageMinor === null ? null : sum + d.wageMinor + (d.penalty?.amountMinor ?? 0)), 0);
  const noShift = working.filter((e) => e.kind === "MONTHLY" && e.tracksAttendance && !e.shiftStart).length;

  return (
    <PageShell user={user} title="الحضور" intro="يسجّل كل موظف حضوره وانصرافه من تطبيق TPH Team على جواله. يُتحقق من موقعه عند المقهى أو من شبكته، ويُحسب التأخير وخصمه وحده من وقت دوامه.">
      {!settings.place && !settings.networkIp && (
        <Callout tone="warn" icon={MapPin} title="لم يُضبط موقع المقهى ولا شبكته بعد">
          بدونهما تُسجَّل كل الحضورات «بعيدة عن المقهى» وتنتظر مراجعتك. <Link href="/payroll/team#place" className="font-bold underline">اضبطهما وأنت في المقهى</Link>.
        </Callout>
      )}

      <div className="mt-4">
        <LinkTabs label="اليوم" items={days.map((d) => ({ href: `/payroll/attendance?day=${d}`, label: d === today ? "اليوم" : `${WEEKDAY_LABEL[new Date(`${d}T00:00:00Z`).getUTCDay()]} ${Number(d.slice(8))}`, active: d === day }))} />
        <form method="get" className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-soft">
          <label htmlFor="att-day">يوم آخر</label>
          <input id="att-day" type="date" name="day" dir="ltr" max={today} defaultValue={day} className="min-h-11 sm:min-h-10 rounded-lg border border-line-input bg-raised px-2" />
          <button type="submit" className="min-h-11 sm:min-h-10 rounded-lg border border-line px-3 font-bold hover:bg-hover">اعرض</button>
        </form>
      </div>

      <Section title={day === today ? "اليوم" : formatDay(day)} icon={CalendarDays} count={dayBoard.counts.scheduled}
        hint={[
          dayBoard.counts.scheduled > 0 ? `${presentLine(dayBoard.counts.in, dayBoard.counts.scheduled, day === today)} في دوامهم ${day === today ? "اليوم" : "يومها"}.` : null,
          missing.length > 0 ? `${countNoun(missing.length, EMPLOYEE)} ${missing.length === 1 ? "لم يسجّل" : missing.length === 2 ? "لم يسجّلا" : "لم يسجّلوا"} حضوراً. إن غاب أحدهم فاضغط «غائب» ليُخصم يومه، أو «إجازة» فلا يُخصم.` : null,
        ].filter(Boolean).join(" ") || undefined}>
        {board.length === 0
          ? <EmptyState icon={Users} title={dayBoard.resting.length + dayBoard.onLeave.length > 0 ? "لا أحد في دوامه هذا اليوم." : "لا موظفين يعملون في هذا اليوم."} hint={dayBoard.resting.length + dayBoard.onLeave.length > 0 ? "كلُّهم في راحتهم أو إجازتهم." : "أضف الموظفين وأوقات دوامهم أولاً، فيظهر هنا حضورُ كلٍّ منهم."} action={<LinkButton href="/payroll/employees#shifts" size="sm">جدول الدوام</LinkButton>} />
          : <DataTable columns={columns} rows={board} keyOf={(b) => b.employee.id} hrefOf={(b) => `/payroll/employee/${b.employee.id}?month=${month}`} />}
        {dayBoard.onLeave.length > 0 && (
          <p className="mt-2 text-xs text-muted">في إجازة: {dayBoard.onLeave.map((e) => e.name).join("، ")}.</p>
        )}
        {board.length > 0 && dayBoard.resting.length > 0 && (
          <p className="mt-2 text-xs text-muted">
            ليس في دوامه {day === today ? "اليوم" : "يومها"}: {dayBoard.resting.map((e) => e.name).join("، ")}. <Link href="/payroll/employees#shifts" className="underline">جدول الدوام</Link>
          </p>
        )}
      </Section>

      {unreviewed.length > 0 && (
      <Section id="review" title="تسجيلات تحتاج حكمك" icon={ShieldCheck} count={unreviewed.length} hint="سُجّلت والجوال بعيد عن المقهى، أو بلا موقع، ولم يكن على شبكة المقهى. أو نسي حضوره فكتب وقته بعدها. اقبلها إن كان في المقهى فعلاً، أو ردّها فلا تُحسب ويسقط ما حُسب منها. وإن سجّل وهو خارج المقهى عمداً فهي مخالفة «التلاعب في إثبات الحضور» (البند 2/7).">
                  <ul className="divide-y divide-line rounded-xl border border-line bg-raised shadow-raised">
            {unreviewed.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1 basis-56">
                  <strong>{names.get(c.employeeId) ?? "موظف"}</strong> · {c.kind === "IN" ? "حضور" : "انصراف"} {formatDay(c.day)} <span className="nums" dir="ltr">{riyadhClock(c.at)}</span>
                  <span className="block text-[11px] text-muted">{c.verdict === "SAID" ? "نسي تسجيله وكتبه بعدها. إن قبلته حُسب تأخيره به، وإن رددته حُسب بأول تسجيل من جواله" : VERDICT_LABEL[c.verdict]}{c.distanceM !== null && ` · على بعد ${c.distanceM >= 1000 ? `${Math.round(c.distanceM / 100) / 10} كم` : `${c.distanceM} م`}`}{c.accuracyM !== null && ` · دقة القراءة ${c.accuracyM} م`}</span>
                </span>
                {canEdit && (
                  <span className="flex flex-wrap gap-1">
                    <PostAction url="/api/payroll/attendance" body={{ action: "review", id: c.id, decision: "ACCEPTED" }} variant="secondary" done="قُبل">اقبل</PostAction>
                    <PostAction url="/api/payroll/attendance" body={{ action: "review", id: c.id, decision: "REJECTED" }} variant="danger" done="رُدّ">ردّ</PostAction>
                    {c.verdict !== "SAID" && <PostAction url="/api/payroll/attendance" body={{ action: "review", id: c.id, decision: "REJECTED", manipulation: true }} variant="quiet" done="رُدّ وسُجّلت المخالفة">ردّ وسجّل تلاعباً</PostAction>}
                  </span>
                )}
              </li>
            ))}
          </ul>
      </Section>
      )}

      {(noOut.length > 0 || oddDays.length > 0) && (
        <Section id="gaps" title="ما لم يُسجَّل في آخر أسبوعين" icon={Clock} hint="يُسأل الموظف في تطبيقه عمّا نسيه من أسبوعه، ولا يُخصم عليه ما لا يُعرف. ومن لا يسجّل انصرافه لا يُعرف إن خرج قبل نهاية دوامه، ولا يُحسب له عمل إضافي.">
          <ul className="divide-y divide-line rounded-xl border border-line bg-raised shadow-raised">
            {noOut.map((x) => (
              <li key={x.employee.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-4 py-2.5 text-sm">
                <Link href={`/payroll/employee/${x.employee.id}`} className="inline-flex min-h-11 items-center font-bold hover:underline sm:min-h-0">{x.employee.name}</Link>
                <span className="text-ink-soft"><T s="بلا انصراف في {0} من {1}" a={[countNounGen(x.days.length, DAY), String(x.of)]} /></span>
              </li>
            ))}
            {oddDays.map((g) => (
              <li key={`${g.employeeId}:${g.day}`} className="px-4 py-2.5 text-sm">
                <Link href={`/payroll/employee/${g.employeeId}#checkin`} className="font-bold hover:underline">{names.get(g.employeeId) ?? "موظف"}</Link>{" · "}{formatDay(g.day)}
                <span className="block text-xs leading-relaxed text-muted">
                  {g.what === "SHIFT"
                    ? <T s="حضر {0} بعد نهاية دوامه المكتوب ({1})، فلم يُحسب عليه تأخير. إن تغيّر دوامه ذلك اليوم فاكتبه في صفحته." a={[g.arrivedAt ? riyadhClock(g.arrivedAt) : "—", dayShiftRange(g.shift) ?? "—"]} />
                    : "لا يُعرف متى حضر: لم يسجّل إلا عند انصرافه. سُئل في تطبيقه."}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {noShift > 0 && (
        <Callout tone="warn" icon={CalendarClock} className="mt-4" title={`${countNoun(noShift, EMPLOYEE)} بلا وقت دوام`}>
          بلا وقت دوام لا يُحسب التأخير من الحضور. <Link href="/payroll/employees#shifts" className="font-bold underline">اكتبه من جدول الدوام</Link>
        </Callout>
      )}

      {monthRows.length > 0 && (
        <Section id="deductions" title={`خصومات راتب ${formatMonth(month)}`} icon={Clock}
          hint={`ما وقع من ${formatDay(period.from)} إلى ${formatDay(period.to)} ويُحسم من راتب ${formatMonth(month)}. افتح اسم الموظف لتعدّل دقائقه، أو تعفو عن الجزاء، أو تلغي خصم اليوم.`}
          action={deductedMinor !== null && deductedMinor > 0 ? <span className="text-sm"><T s="المجموع {0}" a={[<strong key="0"><Money minor={deductedMinor} currency /></strong>]} /></span> : undefined}>
          {people.every((p) => p.charged.length === 0)
            ? <EmptyState compact icon={Clock} title="لا خصم على أحد في هذه الفترة." hint={graced > 0 ? `كل التأخيرات (${graced}) في حدود السماح.` : undefined} />
            : <EmployeeDeductions people={people} month={month} canEdit={canEdit} />}
        </Section>
      )}
    </PageShell>
  );
}
