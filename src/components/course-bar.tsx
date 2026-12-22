import { formatWholeRiyals } from "@/lib/money";
import { Money } from "@/components/money";
import { T } from "@/components/i18n/t";
import type { MonthCourse } from "@/lib/finance/month-course";
import { roughMinor } from "@/lib/finance/course-words";

/** مبلغٌ مقدَّر: «نحو 26,400» بلا هللات — دقّةٌ لا نملكها لا تُكتب. و`.nums` فيُخفى مع المبالغ. */
export function Rough({ minor, signed = false }: { minor: number; signed?: boolean }) {
  return <bdi dir="ltr" className="nums whitespace-nowrap">{formatWholeRiyals(roughMinor(minor), { plus: signed })}</bdi>;
}

/**
 * شريطُ المسار: ما بقي من بيعات الشهر حتى الآن (ممتلئ)، وما يُتوقّع للباقي (مخطّط)، وعليه حدّان: مصاريفُ
 * المقهى، ومعها تحويلاتُ المالك. يُقرأ في ثانيةٍ ما لا تقوله ثلاثةُ أرقام: أين نحن من الحدّ.
 */
export function CourseBar({ course: c }: { course: MonthCourse }) {
  const target = c.fixedMinor + c.ownerMinor;
  const keptEnd = c.landing.expectedMinor + c.fixedMinor;
  const max = Math.max(target, keptEnd, c.keptSoFarMinor, 1) * 1.02;
  const pct = (v: number) => Math.min(100, Math.max(0, (v / max) * 100));
  const marks = [
    { id: "fixed", at: pct(c.fixedMinor), label: "مصاريف المقهى", minor: c.fixedMinor },
    ...(c.ownerMinor > 0 ? [{ id: "owner", at: pct(target), label: "ومعها تحويلاتك", minor: target }] : []),
  ];
  return (
    <figure className="min-w-0" aria-label="ما بقي من مبيعات الشهر مقابل مصاريفه">
      <div className="relative h-7 overflow-hidden rounded-lg bg-sunken">
        <span className="absolute inset-y-0 start-0 bg-accent" style={{ width: `${pct(c.keptSoFarMinor)}%` }} />
        {!c.ended && (
          <span
            className="absolute inset-y-0 bg-accent opacity-35 bg-[repeating-linear-gradient(135deg,transparent_0_4px,var(--raised)_4px_7px)]"
            style={{ insetInlineStart: `${pct(c.keptSoFarMinor)}%`, width: `${Math.max(0, pct(keptEnd) - pct(c.keptSoFarMinor))}%` }}
          />
        )}
        {marks.map((m) => (
          <span key={m.id} className="absolute inset-y-0 w-[3px] -translate-x-1/2 bg-ink ring-2 ring-raised rtl:translate-x-1/2" style={{ insetInlineStart: `${m.at}%` }} />
        ))}
      </div>
      <figcaption className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-ink-soft">
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[3px] bg-accent" aria-hidden /><T s="بقي من المبيعات بعد المكوّنات {0}" a={[<strong key="0" className="text-ink"><Money minor={c.keptSoFarMinor} /></strong>]} /></span>
        {marks.map((m) => (
          <span key={m.id} className="inline-flex items-center gap-1.5"><span className="h-3 w-[3px] bg-ink" aria-hidden />{m.label} <strong className="text-ink"><Money minor={m.minor} /></strong></span>
        ))}
      </figcaption>
    </figure>
  );
}
