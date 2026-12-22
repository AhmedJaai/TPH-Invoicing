"use client";

import { useState } from "react";
import { Money } from "@/components/money";
import { axisLabel, niceScale, topPct } from "@/lib/chart-scale";
import { formatRiyalsDisplay } from "@/lib/money";
import { Hero } from "./island/hero";
import { RollingMoney } from "./rolling-money";
import { useScrub } from "./scrub";

export interface ScrubDay { day: string; short: string; title: string; paidMinor: number; orders: string; avgMinor: number | null; weekend: boolean }

/**
 * أيّامُ الشهر أعمدةً، والرقمُ الكبير فوقها لها كلِّها — فإذا وقف الإصبعُ على يومٍ صار الرقمُ رقمَه، وعاد
 * إلى مجموع الشهر حين يُرفع. فالمجموعُ وأجزاؤه في موضعٍ واحد.
 */
export function MonthScrub({ days, totalMinor, totalLabel, children, big = false, center = false, className = "h-52" }: {
  days: readonly ScrubDay[];
  totalMinor: number | null;
  totalLabel: string;
  /** ما يُقال تحت المجموع حين لا يومَ مختاراً. */
  children?: React.ReactNode;
  big?: boolean;
  /** الرقمُ في وسط الصفحة تحت الجزيرة، وتحمله معها حين يغيب. */
  center?: boolean;
  className?: string;
}) {
  const [at, setAt] = useState<number | null>(null);
  const scale = niceScale(days.map((d) => d.paidMinor), 3);
  const best = days.reduce((m, d, i) => (d.paidMinor > (days[m]?.paidMinor ?? -1) ? i : m), 0);
  const count = days.length;
  const day = at === null ? null : days[at];
  const { ref, handlers } = useScrub({
    onMove: (f) => setAt(Math.min(count - 1, Math.floor(f * count))),
    onLeave: () => setAt(null),
    onStep: (d) => setAt(at === null ? (d === 1 ? 0 : count - 1) : Math.min(count - 1, Math.max(0, at + d))),
    onEdge: (e) => setAt(e === "start" ? 0 : count - 1),
  });
  if (count === 0) return null;

  const answer = (
      <div className="min-h-24">
        <p className="text-xs font-bold text-muted">{day ? <bdi>{day.title}</bdi> : totalLabel}</p>
        <p className={`mt-1 font-bold leading-none tracking-tight ${big ? "text-(length:--fs-hero)" : "text-[2.25rem] sm:text-[2.75rem]"}`}>
          {day ? <RollingMoney minor={day.paidMinor} /> : totalMinor === null ? <span className="text-2xl text-muted">غير معروف</span> : <RollingMoney minor={totalMinor} />}
        </p>
        <div className="mt-2.5 text-sm text-ink-soft">
          {day ? <span>{day.orders}{day.avgMinor !== null && <> · متوسط الطلب <strong className="text-ink"><Money minor={day.avgMinor} /></strong></>}</span> : children}
        </div>
      </div>
  );
  return (
    <div className="min-w-0">
      {center ? <Hero label={totalLabel} minor={totalMinor}>{answer}</Hero> : answer}
      <div className="mt-4 flex gap-2">
        <div
          ref={ref}
          {...handlers}
          role="slider"
          tabIndex={0}
          aria-label="مبيعات أيام الشهر"
          aria-valuemin={0}
          aria-valuemax={count - 1}
          aria-valuenow={at ?? 0}
          aria-valuetext={day ? `${day.title}: ${formatRiyalsDisplay(day.paidMinor)}، ${day.orders}` : totalLabel}
          className={`relative min-w-0 flex-1 cursor-crosshair touch-pan-y select-none ${className}`}
        >
          {scale.ticks.map((t) => <span key={t} className="absolute inset-x-0 border-t border-chart-grid" style={{ top: `${topPct(scale, t)}%` }} aria-hidden />)}
          <div className="absolute inset-0 flex items-end gap-[2px] sm:gap-1" aria-hidden>
            {days.map((d, i) => (
              <span key={d.day} className="flex h-full min-w-0 flex-1 items-end">
                <span
                  className={`grow-y block w-full rounded-t-[4px] bg-accent transition-opacity duration-150 ${at === null ? (i === best ? "" : d.weekend ? "opacity-75" : "opacity-45") : i === at ? "" : "opacity-25"}`}
                  style={{ height: `${100 - topPct(scale, d.paidMinor)}%`, "--i": i } as React.CSSProperties}
                />
              </span>
            ))}
          </div>
        </div>
        <div className="relative w-12 shrink-0 text-end text-[11px] text-muted" aria-hidden>
          {scale.ticks.map((t) => <span key={t} className="nums absolute end-0 -translate-y-1/2 whitespace-nowrap" style={{ top: `${topPct(scale, t)}%` }}>{axisLabel("money", t, scale.hi)}</span>)}
        </div>
      </div>
      <div className="me-14 mt-1.5 flex gap-[2px] text-[11px] text-muted sm:gap-1" aria-hidden>
        {days.map((d, i) => <span key={d.day} className={`nums min-w-0 flex-1 text-center ${i === at ? "font-bold text-ink" : ""} ${count > 16 && i % 3 !== 0 && i !== at ? "max-md:invisible" : ""}`}>{d.short}</span>)}
      </div>
      <p className="mt-1.5 text-[11px] text-muted">الخميس والجمعة أوضح لوناً، وأوضحها أكثر يوم مبيعاً. اسحب على الأيام لتقرأ كل يوم.</p>
      <table className="sr-only">
        <caption>مبيعات أيام الشهر</caption>
        <thead><tr><th>اليوم</th><th>المبيعات</th><th>الطلبات</th></tr></thead>
        <tbody>{days.map((d) => <tr key={d.day}><td>{d.title}</td><td>{formatRiyalsDisplay(d.paidMinor)}</td><td>{d.orders}</td></tr>)}</tbody>
      </table>
    </div>
  );
}
