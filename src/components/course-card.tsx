import Link from "next/link";
import { ArrowLeft, CalendarCheck2 } from "lucide-react";
import { CourseBar, Rough } from "@/components/course-bar";
import { T } from "@/components/i18n/t";
import { Money } from "@/components/money";
import { courseHeadline, courseMood } from "@/lib/finance/course-words";
import type { MonthCourse } from "@/lib/finance/month-course";

/**
 * «هل يربح هذا الشهر؟» في بطاقةٍ واحدة — الرئيسيّةُ و«الربح» معاً. كان الجوابُ رقمين متناقضين: ربحٌ حتى اليوم
 * بلا إيجار، و«بعد كل ما عليك» يطرح مصاريفَ الشهر كلِّه من بعضه. فصار واحداً: أين يستقرّ الشهر.
 */
export function CourseCard({ course: c, soFarMinor = null, className = "" }: {
  course: MonthCourse;
  /** ربحُ ما مضى كما في «الربح» — بعد رواتبه وتحويلات المالك. `null` لا يُعرف. */
  soFarMinor?: number | null;
  className?: string;
}) {
  const mood = courseMood(c);
  const today = c.days.find((d) => d.partial);
  const left = today ? today.needMinor - (today.paidMinor ?? 0) : null;
  /* يُقال «بعد الرواتب» حين تكون فيه فعلاً — من المسيّر أو البنك أو المعتاد */
  const salaries = c.costs.some((x) => (x.id === "SALARY" || x.id === "payroll" || x.id === "usual-SALARY") && x.amountMinor > 0);
  return (
    <section aria-labelledby="course-title" className={`rounded-2xl border bg-raised p-5 shadow-raised sm:p-6 ${mood === "bad" ? "border-danger/40" : "border-line"} ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h2 id="course-title" className="flex items-center gap-2 text-sm font-bold">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent"><CalendarCheck2 className="h-4 w-4" strokeWidth={2} aria-hidden /></span>
            {courseHeadline(c)}
          </h2>
          {today && left !== null && (
            <p className="mt-2 text-xs leading-relaxed text-ink-soft">
              {left > 0
                ? <T s="نصيب اليوم من المصاريف {0}، وبقي منه {1}." a={[<strong key="0" className="text-ink"><Money minor={today.needMinor} /></strong>, <strong key="1" className="text-ink"><Money minor={left} /></strong>]} />
                : <T s="نصيب اليوم من المصاريف {0}، وقد غطّاه." a={[<strong key="0" className="text-ink"><Money minor={today.needMinor} /></strong>]} />}
            </p>
          )}
          {salaries && soFarMinor !== null && !c.ended && (
            <p className="mt-1 text-xs leading-relaxed text-ink-soft">
              <Link href={`/finance?month=${c.month}`} className="hover:underline hover:underline-offset-4">
                <T s={c.ownerMinor > 0 ? "ربحك حتى اليوم {0}، بعد رواتب ما مضى من الشهر وتحويلاتك." : "ربحك حتى اليوم {0}، بعد رواتب ما مضى من الشهر."} a={[<strong key="0" className={soFarMinor < 0 ? "text-danger" : "text-ink"}><Money minor={soFarMinor} signed /></strong>]} />
              </Link>
            </p>
          )}
        </div>
        <div className="text-start sm:text-end">
          <p className="text-[11px] font-bold text-muted">{salaries
            ? c.ownerMinor > 0 ? "ربح الشهر كما يتّجه، بعد الرواتب وقبل تحويلاتك" : "ربح الشهر كما يتّجه، بعد الرواتب"
            : c.ownerMinor > 0 ? "ربح الشهر كما يتّجه، قبل تحويلاتك" : "ربح الشهر كما يتّجه"}</p>
          <p className={`mt-1 text-xl font-bold leading-none ${mood === "bad" ? "text-danger" : ""}`}><Rough minor={c.landing.expectedMinor} /></p>
          {c.ownerMinor > 0 && <p className="mt-1.5 text-[11px] text-ink-soft"><T s="وبعدها {0}" a={[<strong key="0" className={c.landingAfterOwner.expectedMinor < 0 ? "text-danger" : "text-ink"}><Rough minor={c.landingAfterOwner.expectedMinor} /></strong>]} /></p>}
        </div>
      </div>
      <div className="mt-4"><CourseBar course={c} /></div>
      <Link href={`/finance/target?month=${c.month}`} className="mt-3 inline-flex min-h-11 items-center gap-1 text-xs font-bold text-accent hover:underline hover:underline-offset-4 sm:min-h-0">
        <T s="هدف البيع يوماً بيوم {0}" a={[<ArrowLeft key="0" className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />]} />
      </Link>
    </section>
  );
}

export function CourseCardSkeleton({ className = "" }: { className?: string }) {
  return (
    <div className={`rounded-2xl border border-line bg-raised p-5 shadow-raised sm:p-6 ${className}`} aria-hidden>
      <div className="skeleton h-4 w-56 max-w-full rounded" />
      <div className="skeleton mt-6 h-7 w-full rounded-lg" />
      <div className="skeleton mt-3 h-3 w-64 max-w-full rounded" />
    </div>
  );
}
