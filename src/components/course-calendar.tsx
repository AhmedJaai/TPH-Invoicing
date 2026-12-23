import { T } from "@/components/i18n/t";
import { WEEKDAY_LABEL, weekdayOf } from "@/lib/sales/weekday-habit";
import type { CourseDay, MonthCourse } from "@/lib/finance/month-course";
import { formatRiyalsDisplay, formatWholeRiyals } from "@/lib/money";
import { formatWeekday } from "@/lib/riyadh-time";
import { Rough } from "./course-bar";

type State = "over" | "cafe" | "under" | "ahead" | "unread";
const stateOf = (d: CourseDay, owner: boolean): State =>
  d.unread ? "unread"
  : d.paidMinor === null || d.partial ? "ahead"
  : d.paidMinor >= d.needWithOwnerMinor && owner ? "over"
  : d.paidMinor >= d.needMinor ? (owner ? "cafe" : "over")
  : "under";
const LOOK: Record<State, string> = {
  over: "border-ok/25 bg-ok-bg",
  cafe: "border-accent-line bg-accent-soft/70",
  under: "border-danger/30 bg-danger-bg",
  ahead: "border-dashed border-line bg-transparent",
  unread: "border-dashed border-warn/50 bg-warn-bg",
};
const SAY: Record<State, string> = { over: "غطّى نصيبه ونصيب التحويلات", cafe: "غطّى نصيبه من مصاريف المقهى", under: "لم يغطِّ نصيبه", ahead: "لم يكتمل", unread: "لم تُقرأ مبيعاته، والرقم معتاده" };

/**
 * أيّامُ الشهر بأسابيعها: كم بيع في كلّ يوم وهل حمل نصيبَه. نصيبُ اليوم بوزن يومه — الأحدُ لا يُحاسَب بنصيب
 * الخميس — فالأحمرُ هنا يومٌ ضعيفٌ على معتاده، لا كلُّ أيّام وسط الأسبوع.
 */
export function CourseCalendar({ course: c }: { course: MonthCourse }) {
  const owner = c.ownerMinor > 0;
  const lead = weekdayOf(c.days[0].day);
  const used = new Set(c.days.map((d) => stateOf(d, owner)));
  return (
    <div className="rounded-2xl border border-line bg-raised p-3 shadow-raised sm:p-4">
      <div className="grid grid-cols-7 gap-1 sm:gap-1.5" role="list" aria-label="أيام الشهر">
        {WEEKDAY_LABEL.map((w) => <span key={w} aria-hidden className="pb-1 text-center text-[10px] font-bold text-muted">{w}</span>)}
        {Array.from({ length: lead }, (_, i) => <span key={`lead-${i}`} aria-hidden />)}
        {c.days.map((d) => {
          const s = stateOf(d, owner);
          const shown = d.paidMinor !== null && !d.partial ? d.paidMinor : d.expectedMinor;
          return (
            <div key={d.day} role="listitem" className={`flex min-w-0 flex-col items-center rounded-lg border px-0.5 py-1.5 sm:py-2 ${LOOK[s]}`}
              title={`${formatWeekday(d.day)}: يلزم ${formatRiyalsDisplay(d.needMinor)}`}>
              <span className={`text-[10px] leading-none ${d.partial ? "font-bold text-accent" : "text-muted"}`}>{Number(d.day.slice(8))}{d.partial && <span className="sr-only"> (اليوم)</span>}</span>
              <span className={`mt-1 text-[11px] leading-none sm:text-[13px] ${s === "ahead" || s === "unread" ? "text-muted" : "font-bold text-ink"}`}>
                {shown === null ? "؟" : s === "ahead" || s === "unread" ? <Rough minor={shown} /> : <bdi dir="ltr" className="nums">{formatWholeRiyals(shown)}</bdi>}
              </span>
              <span className="sr-only">{SAY[s]}</span>
            </div>
          );
        })}
      </div>
      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-soft">
        {(["over", "cafe", "under", "unread", "ahead"] as const).filter((s) => used.has(s)).map((s) => (
          <span key={s} className="inline-flex items-center gap-1.5"><span className={`h-3 w-3 rounded border ${LOOK[s]}`} aria-hidden />{s === "over" && !owner ? "غطّى نصيبه" : s === "ahead" ? <T s="لم يكتمل، والرقم معتاده" /> : SAY[s]}</span>
        ))}
      </p>
    </div>
  );
}
