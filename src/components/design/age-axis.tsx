"use client";

import Link from "next/link";
import { useState } from "react";
import { Money } from "@/components/money";
import { axisLabel, niceScale, topPct } from "@/lib/chart-scale";
import { DAY, countNounGen } from "@/lib/arabic";

export interface AgePoint { id: string; name: string; href: string; days: number; owedMinor: number }

/**
 * المستحقّاتُ على محور العمر: كلُّ مورّدٍ ساقٌ عند عمر أقدم فاتورةٍ عليه، وطولُها ما له. فيُرى بنظرةٍ مَن
 * كبُر دَينُه ومَن تأخّر — ومَن كبُر وتأخّر معاً. والخطوطُ عند ٣٠ و٦٠ و٩٠ يوماً.
 */
export function AgeAxis({ points, className = "h-56" }: { points: readonly AgePoint[]; className?: string }) {
  const [on, setOn] = useState<string | null>(null);
  if (points.length === 0) return null;
  const scale = niceScale(points.map((p) => p.owedMinor), 3);
  const oldest = Math.max(...points.map((p) => p.days));
  const end = oldest <= 26 ? 30 : oldest <= 55 ? 60 : oldest <= 85 ? 90 : oldest + 10;
  const x = (d: number) => 2 + (d / end) * 95;
  const top = [...points].sort((a, b) => b.owedMinor - a.owedMinor);
  const picked = points.find((p) => p.id === on) ?? top[0];
  /* مورّدان بعمرٍ واحد: يُزاح الثاني قليلاً كي يُرى الاثنان */
  const seen = new Map<number, number>();
  const placed = points.map((p) => {
    const n = seen.get(p.days) ?? 0;
    seen.set(p.days, n + 1);
    return { ...p, at: x(p.days) + n * 1.1 };
  });
  return (
    <figure className="min-w-0">
      <figcaption className="flex min-h-7 flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
        <Link href={picked.href} className="font-bold hover:text-accent hover:underline hover:underline-offset-4">{picked.name}</Link>
        <strong className="text-warn"><Money minor={picked.owedMinor} /></strong>
        <span className="text-xs text-muted">أقدمها منذ {countNounGen(picked.days, DAY)}</span>
      </figcaption>
      <div className="mt-3 flex gap-2">
        <div className={`relative min-w-0 flex-1 ${className}`} onPointerLeave={() => setOn(null)}>
          {scale.ticks.map((t) => <span key={t} className="absolute inset-x-0 border-t border-chart-grid" style={{ top: `${topPct(scale, t)}%` }} aria-hidden />)}
          {[30, 60, 90].filter((d) => d < end).map((d) => <span key={d} className={`absolute inset-y-0 border-s border-dashed ${d === 90 ? "border-danger/60" : d === 60 ? "border-warn/60" : "border-line-strong"}`} style={{ insetInlineStart: `${x(d)}%` }} aria-hidden />)}
          {placed.map((p, i) => {
            const active = p.id === picked.id;
            const tone = p.days > 90 ? "bg-danger" : p.days > 60 ? "bg-warn" : "bg-accent";
            return (
              <Link
                key={p.id}
                href={p.href}
                aria-label={`${p.name}، منذ ${countNounGen(p.days, DAY)}`}
                onPointerEnter={() => setOn(p.id)}
                onFocus={() => setOn(p.id)}
                className="absolute bottom-0 flex w-6 translate-x-1/2 justify-center rounded-sm ltr:-translate-x-1/2"
                style={{ insetInlineStart: `${p.at}%`, height: `max(1.75rem, calc(${100 - topPct(scale, p.owedMinor)}% + 6px))` }}
              >
                <span className={`grow-y relative mt-auto w-[3px] rounded-full transition-opacity ${tone} ${active ? "" : "opacity-50"}`} style={{ height: `${Math.max(2, 100)}%`, "--i": i } as React.CSSProperties} aria-hidden>
                  <span className={`absolute -top-0.5 left-1/2 h-3 w-3 -translate-x-1/2 rounded-full border-2 border-raised ${tone} transition-transform duration-200 ${active ? "scale-125" : ""}`} />
                </span>
              </Link>
            );
          })}
          <span className="absolute inset-x-0 bottom-0 border-t border-line-strong" aria-hidden />
        </div>
        <div className="relative w-12 shrink-0 text-end text-[11px] text-muted" aria-hidden>
          {scale.ticks.map((t) => <span key={t} className="nums absolute end-0 -translate-y-1/2 whitespace-nowrap" style={{ top: `${topPct(scale, t)}%` }}>{axisLabel("money", t, scale.hi)}</span>)}
        </div>
      </div>
      <div className="relative me-14 mt-1.5 h-4 text-[11px] text-muted" aria-hidden>
        {(end <= 30 ? [0, 10, 20, 30] : [0, 30, 60, 90].filter((d) => d <= end)).map((d) => (
          <span key={d} className="absolute whitespace-nowrap" style={{ insetInlineStart: `${x(d)}%`, transform: `translateX(calc(var(--flow, -1) * ${d === 0 ? "-10%" : d === end ? "-100%" : "-50%"}))` }}>{d === 0 ? "اليوم" : `${d} يوماً`}</span>
        ))}
      </div>
    </figure>
  );
}
