"use client";

import { useState } from "react";
import { areaPath, smoothPath } from "@/lib/chart-path";
import { axisLabel, niceScale, topPct } from "@/lib/chart-scale";
import { hourLabel } from "@/lib/finance/sales-heatmap";
import { formatRiyalsDisplay } from "@/lib/money";
import { useScrub } from "./scrub";

export interface CurveHour { hour: number; todayMinor: number | null; lastWeekMinor: number }

/**
 * اليومُ ساعةً بساعة فوق نظيره من الأسبوع الماضي — خطٌّ ممتلئ فوق خطٍّ متقطّع على محورٍ واحد.
 * مرّر أو اسحب فيقف عند ساعةٍ ويقول رقمَيها؛ والساعةُ التي لم تأتِ بعد لا خطَّ لها.
 */
export function DayCurve({ hours, lastLabel, className = "h-52" }: { hours: readonly CurveHour[]; lastLabel: string; className?: string }) {
  const [at, setAt] = useState<number | null>(null);
  const count = hours.length;
  const scale = niceScale(hours.flatMap((h) => [h.todayMinor, h.lastWeekMinor]), 3);
  const x = (i: number) => (count < 2 ? 500 : (i / (count - 1)) * 1000);
  const y = (v: number) => topPct(scale, v) * 10;
  const points = hours.flatMap((h, i) => (h.todayMinor === null ? [] : [{ x: x(i), y: y(h.todayMinor) }]));
  /* الساعةُ الجارية لم تكتمل: نقطةٌ وحدها بلا خطٍّ إليها، فلا يُقرأ أوّلُها هبوطاً */
  const live = points.length > 1 && points.length < count;
  const known = live ? points.slice(0, -1) : points;
  const before = hours.map((h, i) => ({ x: x(i), y: y(h.lastWeekMinor) }));
  const lastKnown = hours.reduce((m, h, i) => (h.todayMinor === null ? m : i), -1);
  const shown = at ?? (lastKnown < 0 ? count - 1 : live ? lastKnown - 1 : lastKnown);
  const h = hours[shown];
  const every = Math.max(1, Math.ceil(count / 7));
  const { ref, handlers } = useScrub({
    onMove: (f) => setAt(Math.round(f * (count - 1))),
    onLeave: () => setAt(null),
    onStep: (d) => setAt(Math.min(count - 1, Math.max(0, shown + d))),
    onEdge: (e) => setAt(e === "start" ? 0 : count - 1),
  });
  if (count === 0 || !h) return null;
  const say = `الساعة ${hourLabel(h.hour)}: اليوم ${h.todayMinor === null ? "لم تأتِ بعد" : formatRiyalsDisplay(h.todayMinor)}، ${lastLabel} ${formatRiyalsDisplay(h.lastWeekMinor)}`;

  return (
    <figure className="min-w-0">
      <figcaption className="flex min-h-6 flex-wrap items-baseline gap-x-5 gap-y-1 text-xs text-ink-soft">
        <span className="font-bold text-ink"><bdi>{hourLabel(h.hour)}</bdi>{live && shown === lastKnown && <span className="font-normal text-muted"> (لم تكتمل)</span>}</span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-[3px] w-4 rounded-full bg-accent" aria-hidden /> اليوم{" "}
          {h.todayMinor === null ? <span className="text-muted">لم تأتِ بعد</span> : <strong className="nums text-ink" dir="ltr">{formatRiyalsDisplay(h.todayMinor)}</strong>}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0 w-4 border-t-2 border-dashed border-line-strong" aria-hidden /> {lastLabel} <strong className="nums" dir="ltr">{formatRiyalsDisplay(h.lastWeekMinor)}</strong>
        </span>
      </figcaption>
      <div className="mt-3 flex gap-2">
        <div
          ref={ref}
          {...handlers}
          role="slider"
          tabIndex={0}
          aria-label="المبيعات بالساعة"
          aria-valuemin={0}
          aria-valuemax={count - 1}
          aria-valuenow={shown}
          aria-valuetext={say}
          className={`relative min-w-0 flex-1 cursor-crosshair touch-pan-y select-none rounded-sm ${className}`}
        >
          {scale.ticks.map((t) => (
            <span key={t} className="absolute inset-x-0 border-t border-chart-grid" style={{ top: `${topPct(scale, t)}%` }} aria-hidden />
          ))}
          <div className="draw absolute inset-0" aria-hidden>
            <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" className="h-full w-full overflow-visible rtl:-scale-x-100">
              <path d={smoothPath(before)} fill="none" stroke="var(--line-strong)" strokeWidth={2} strokeDasharray="5 5" vectorEffect="non-scaling-stroke" />
              <path d={areaPath(known, y(0))} fill="var(--accent)" opacity={0.13} />
              <path d={smoothPath(known)} fill="none" stroke="var(--accent)" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            </svg>
          </div>
          {live && <span className="absolute h-2 w-2 -translate-y-1/2 translate-x-1/2 rounded-full border-2 border-accent bg-surface ltr:-translate-x-1/2" style={{ insetInlineStart: `${x(lastKnown) / 10}%`, top: `${topPct(scale, hours[lastKnown].todayMinor ?? 0)}%` }} aria-hidden />}
          <Head pct={count < 2 ? 50 : (shown / (count - 1)) * 100}>
            <span className="absolute inset-y-0 start-0 w-px bg-ink/45" />
            <span className="absolute start-0 h-2.5 w-2.5 -translate-y-1/2 translate-x-1/2 rounded-full border-2 border-surface bg-line-strong ltr:-translate-x-1/2" style={{ top: `${topPct(scale, h.lastWeekMinor)}%` }} />
            {h.todayMinor !== null && <span className="absolute start-0 h-3.5 w-3.5 -translate-y-1/2 translate-x-1/2 rounded-full border-2 border-surface bg-accent ltr:-translate-x-1/2" style={{ top: `${topPct(scale, h.todayMinor)}%` }} />}
          </Head>
        </div>
        <div className="relative w-9 shrink-0 text-end text-[11px] text-muted" aria-hidden>
          {scale.ticks.map((t) => <span key={t} className="nums absolute end-0 -translate-y-1/2 whitespace-nowrap" style={{ top: `${topPct(scale, t)}%` }}>{axisLabel("money", t, scale.hi)}</span>)}
        </div>
      </div>
      <div className="@container relative me-11 mt-2 h-4 text-[11px] text-muted" aria-hidden>
        {hours.map((r, i) => i % every !== 0 ? null : (
          <span key={r.hour} className={`absolute whitespace-nowrap ${(i / every) % 2 === 1 ? "hidden @sm:block" : ""}`} style={{ insetInlineStart: `${x(i) / 10}%`, transform: `translateX(calc(var(--flow, -1) * ${i === 0 ? "0%" : i === count - 1 ? "-100%" : "-50%"}))` }}><bdi>{hourLabel(r.hour)}</bdi></span>
        ))}
      </div>
      <table className="sr-only">
        <caption>المبيعات بالساعة بالريال</caption>
        <thead><tr><th>الساعة</th><th>اليوم</th><th>{lastLabel}</th></tr></thead>
        <tbody>{hours.map((r) => <tr key={r.hour}><td>{hourLabel(r.hour)}</td><td>{r.todayMinor === null ? "لم تأتِ بعد" : formatRiyalsDisplay(r.todayMinor)}</td><td>{formatRiyalsDisplay(r.lastWeekMinor)}</td></tr>)}</tbody>
      </table>
    </figure>
  );
}

/**
 * مؤشّرٌ على الرسم ينتقل بـ`transform` وحدها: طبقةٌ بعرض الرسم تنزاح بنسبةٍ من عرضها، وما فيها يقف
 * عند بدايتها — فلا قياسَ ولا إعادةَ تخطيط مع كلّ حركة إصبع.
 */
export function Head({ pct, children }: { pct: number; children: React.ReactNode }) {
  return (
    /* الطبقةُ المنزاحة تُقصّ أفقياً، وإلّا مدّت الصفحةَ عرضاً */
    <div className="pointer-events-none absolute -inset-x-2 inset-y-0 overflow-x-clip" aria-hidden>
      <div className="relative mx-2 h-full" style={{ transform: `translateX(calc(var(--flow, -1) * ${pct}%))` }}>{children}</div>
    </div>
  );
}
