import Link from "next/link";
import { ArrowLeft, Users } from "lucide-react";
import { Badge, Section, type Tone } from "@/components/ui";
import { EMPLOYEE, MINUTE, countNoun } from "@/lib/arabic";
import { dayShiftRange, riyadhClock } from "@/lib/payroll/attendance";
import { presentLine, type BoardState } from "@/lib/payroll/day-board";
import { todayInRiyadh } from "@/lib/riyadh-time";
import { loadDayBoard } from "@/services/payroll.service";

const STATE: Record<Exclude<BoardState, "IN">, { label: string; tone: Tone }> = {
  MISSING: { label: "لم يسجّل", tone: "warn" },
  NOT_STARTED: { label: "لم يبدأ دوامه", tone: "muted" },
  ABSENT: { label: "غائب", tone: "danger" },
  LEAVE: { label: "إجازة", tone: "muted" },
  NO_LINK: { label: "بلا رابط حضور", tone: "muted" },
  EXTRA: { label: "ليس يومه", tone: "muted" },
};

/**
 * حضورُ اليوم في الصفحة الأولى — من في دوامه اليوم وحده (`day-board.ts`)، ومن حضر ومتى، ومن لم يسجّل.
 * والقرارُ (غائب أو إجازة) في صفحة الحضور: البطاقةُ تُري ولا تكتب.
 */
export async function TodayAttendance() {
  const today = todayInRiyadh();
  const board = await loadDayBoard(today);
  /* لا موظّفين أصلاً: لا بطاقة — لا يُقال «لم يحضر أحد» وليس في المقهى أحد */
  if (board.rows.length === 0 && board.resting.length === 0 && board.onLeave.length === 0) return null;
  const { counts } = board;
  const hint = counts.scheduled === 0 ? "لا أحد في دوامه اليوم بحسب جدول الدوام."
    : `${presentLine(counts.in, counts.scheduled)}${counts.missing > 0 ? ` · ${countNoun(counts.missing, EMPLOYEE)} ${counts.missing === 1 ? "لم يسجّل" : counts.missing === 2 ? "لم يسجّلا" : "لم يسجّلوا"}` : ""}.`;
  return (
    <Section title="حضور اليوم" icon={Users} count={counts.scheduled} hint={hint} className="mt-0!"
      action={<Link href="/payroll/attendance" className="inline-flex min-h-11 items-center gap-1 text-xs font-bold text-accent hover:underline sm:min-h-0">الحضور<ArrowLeft className="h-3.5 w-3.5" aria-hidden /></Link>}>
      {board.rows.length > 0 && (
        <ul className="divide-y divide-line rounded-xl border border-line bg-raised shadow-raised">
          {board.rows.map((r) => {
            const range = dayShiftRange(r.shift);
            const late = r.status.find((s) => s.kind === "LATE");
            const firstIn = r.ins[0];
            return (
              <li key={r.employee.id}>
                <Link href="/payroll/attendance" className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm hover:bg-hover">
                  <span className="min-w-0 flex-1">
                    <span className="font-bold">{r.employee.name}</span>
                    <span className="block text-[11px] text-muted">{range ? <span className="nums">{range}</span> : r.employee.kind === "PART_TIME" ? "جزئي" : "بلا وقت دوام"}</span>
                  </span>
                  <span className="flex flex-wrap items-center gap-1">
                    {r.state === "IN" && firstIn
                      ? <Badge tone="ok" dot>حضر <span className="nums" dir="ltr">{riyadhClock(firstIn.at)}</span></Badge>
                      : r.state !== "IN" && <Badge tone={STATE[r.state].tone} dot>{r.state === "NOT_STARTED" && !range ? "لم يسجّل بعد" : STATE[r.state].label}</Badge>}
                    {late && <Badge tone="warn">تأخر {countNoun(late.minutes ?? 0, MINUTE)}</Badge>}
                    {r.outs.length > 0 && <Badge>انصرف <span className="nums" dir="ltr">{riyadhClock(r.outs[r.outs.length - 1].at)}</span></Badge>}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {board.onLeave.length > 0 && (
        <p className="mt-2 text-xs text-muted">في إجازة: {board.onLeave.map((e) => e.name).join("، ")}.</p>
      )}
      {board.resting.length > 0 && (
        <p className="mt-2 text-xs text-muted">في راحته اليوم: {board.resting.map((e) => e.name).join("، ")}.</p>
      )}
    </Section>
  );
}

export function TodayAttendanceSkeleton() {
  return (
    <div aria-busy="true" className="space-y-2">
      <div className="skeleton h-4 w-28 rounded" />
      <div className="skeleton h-12 rounded-xl" />
      <div className="skeleton h-12 rounded-xl" />
      <div className="skeleton h-12 rounded-xl" />
    </div>
  );
}
