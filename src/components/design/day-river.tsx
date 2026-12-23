"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Money } from "@/components/money";
import { axisLabel, niceScale } from "@/lib/chart-scale";
import { TRANSACTION, countNoun } from "@/lib/arabic";
import { formatRiyalsDisplay } from "@/lib/money";
import { useScrub } from "./scrub";

export interface RiverEntry { id: string; day: string; label: string; amountMinor: number; credit: boolean }
export interface RiverDay { day: string; short: string; title: string; href: string }

/**
 * الحسابُ يوماً بيوم: ما دخل فوق الخطّ وما خرج تحته، كلُّ حركةٍ عمودٌ وحدها على مقياسٍ واحد. فيُرى متى
 * دخل المال ومتى خرج كبيرُه. واليومُ الذي يقف عنده المؤشّرُ تُقرأ حركاتُه تحت الرسم بأسمائها.
 */
export function DayRiver({ days, entries, className = "h-60" }: { days: readonly RiverDay[]; entries: readonly RiverEntry[]; className?: string }) {
  const [at, setAt] = useState<number | null>(null);
  const count = days.length;
  const lastBusy = days.reduce((m, d, i) => (entries.some((e) => e.day === d.day) ? i : m), count - 1);
  const shown = at ?? lastBusy;
  const { ref, handlers } = useScrub({
    onMove: (f) => setAt(Math.min(count - 1, Math.floor(f * count))),
    onStep: (d) => setAt(Math.min(count - 1, Math.max(0, shown + d))),
    onEdge: (e) => setAt(e === "start" ? 0 : count - 1),
  });
  const day = days[shown];
  if (!day) return null;
  const scale = niceScale(entries.map((e) => e.amountMinor), 2);
  const list = entries.filter((e) => e.day === day.day).sort((a, b) => b.amountMinor - a.amountMinor);
  /* ما دونَ أصغر عمودٍ يُرى يبقى نقطةً لا يختفي — والمحورُ جذريٌّ كي لا تبتلع حوالةٌ واحدة شهراً */
  const h = (v: number) => Math.max(1.5, Math.sqrt(v / scale.hi) * 100);
  const say = `${day.title}: ${list.length === 0 ? "لا حركة" : list.map((e) => `${e.credit ? "دخل" : "خرج"} ${formatRiyalsDisplay(e.amountMinor)}`).join("، ")}`;

  return (
    <div className="min-w-0">
      <div className="flex gap-2">
        <div ref={ref} {...handlers} role="slider" tabIndex={0} aria-label="حركات البنك يوماً بيوم" aria-valuemin={0} aria-valuemax={count - 1} aria-valuenow={shown} aria-valuetext={say} className={`relative flex min-w-0 flex-1 cursor-crosshair touch-pan-y select-none ${className}`}>
          {[0.25, 1].flatMap((f) => [50 - Math.sqrt(f) * 50, 50 + Math.sqrt(f) * 50]).map((top) => <span key={top} className="absolute inset-x-0 border-t border-chart-grid" style={{ top: `${top}%` }} aria-hidden />)}
          <span className="absolute inset-x-0 top-1/2 border-t border-line-strong" aria-hidden />
          {days.map((d, i) => {
            const of = entries.filter((e) => e.day === d.day);
            return (
              <span key={d.day} className={`relative flex min-w-0 flex-1 justify-center rounded-md transition-colors duration-150 ${i === shown ? "bg-hover" : ""}`} aria-hidden>
                <Side list={of.filter((e) => e.credit)} h={h} up on={i === shown} i={i} />
                <Side list={of.filter((e) => !e.credit)} h={h} on={i === shown} i={i} />
              </span>
            );
          })}
        </div>
        <div className="relative w-12 shrink-0 text-end text-[11px] text-muted" aria-hidden>
          {[1, 0.25].map((f) => <span key={`u${f}`} className="nums absolute end-0 -translate-y-1/2 whitespace-nowrap" style={{ top: `${50 - Math.sqrt(f) * 50}%` }}>{axisLabel("money", scale.hi * f, scale.hi)}</span>)}
          <span className="absolute end-0 top-1/2 -translate-y-1/2">0</span>
          {[1, 0.25].map((f) => <span key={`d${f}`} className="nums absolute end-0 -translate-y-1/2 whitespace-nowrap" style={{ top: `${50 + Math.sqrt(f) * 50}%` }}>{axisLabel("money", scale.hi * f, scale.hi)}</span>)}
        </div>
      </div>
      <div className="me-14 mt-1.5 flex text-[11px] text-muted" aria-hidden>
        {days.map((d, i) => <span key={d.day} className={`nums min-w-0 flex-1 text-center ${i === shown ? "font-bold text-ink" : i % 3 !== 0 ? "max-md:invisible" : ""}`}>{d.short}</span>)}
      </div>
      <p className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-1.5 rounded-t-[2px] bg-ok" aria-hidden /> دخل، فوق الخط</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-1.5 rounded-b-[2px] bg-warn" aria-hidden /> خرج، تحته</span>
        <span>كل عمود حركة. المقياس يقرّب الكبير من الصغير، فاقرأ المبلغ لا الطول.</span>
      </p>
      <div className="mt-5 min-h-28 border-t border-(--rule,var(--line)) pt-4">
        <p className="flex flex-wrap items-baseline justify-between gap-3">
          <strong className="text-sm"><bdi>{day.title}</bdi> <span className="font-normal text-muted">{list.length === 0 ? "لا حركة" : countNoun(list.length, TRANSACTION)}</span></strong>
          {list.length > 0 && <Link href={day.href} className="relative inline-flex items-center gap-1 text-xs font-bold text-accent after:absolute after:-inset-3 hover:underline hover:underline-offset-4">افتح اليوم في السجل<ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} aria-hidden /></Link>}
        </p>
        <ul className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-x-10 sm:grid-cols-2">
          {list.slice(0, 6).map((e) => (
            <li key={e.id} className="flex items-baseline justify-between gap-3 py-1 text-[13px]">
              <span className="min-w-0 truncate" dir="auto">{e.label}</span>
              <span className={`shrink-0 font-bold ${e.credit ? "text-ok" : ""}`} dir="ltr">{e.credit ? "+" : "−"}<Money minor={e.amountMinor} /></span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** نصفُ اليوم ينمو كتلةً واحدة: لو تحرّك كلُّ عمودٍ وحده لحسب المتصفّح أنماط مئات العناصر في كلّ إطار */
function Side({ list, h, up = false, on, i }: { list: readonly RiverEntry[]; h: (v: number) => number; up?: boolean; on: boolean; i: number }) {
  if (list.length === 0) return null;
  return (
    <span data-down={up ? undefined : ""} className={`grow-y absolute inset-x-[12%] flex h-1/2 justify-center gap-px ${up ? "bottom-1/2 items-end" : "top-1/2 items-start"}`} style={{ "--i": i } as React.CSSProperties}>
      {list.map((e) => (
        <span key={e.id} className={`min-w-0 max-w-2 flex-1 ${up ? "rounded-t-[2px] bg-ok" : "rounded-b-[2px] bg-warn"} ${on ? "" : "opacity-60"}`} style={{ height: `${h(e.amountMinor)}%` }} />
      ))}
    </span>
  );
}
