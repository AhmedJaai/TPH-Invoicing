"use client";

import { useState } from "react";
import { Money } from "@/components/money";
import { axisLabel, niceScale, topPct } from "@/lib/chart-scale";
import { formatWeekday } from "@/lib/riyadh-time";
import type { MonthCourse } from "@/lib/finance/month-course";

/**
 * خطُّ الشهر: ما بقي من البيعات يتراكم يوماً بيوم حتى يعبر مصاريفَ المقهى، ثمّ تحويلاتِ المالك فوقها.
 * المتّصلُ واقعٌ، والمتقطّعُ معتادُ الأيّام الباقية، والظلُّ حوله خطأُ الطريقة حين جُرّبت على ما مضى.
 * محورٌ واحد بالريال والزمنُ كما تُقرأ الصفحة (`rtl:-scale-x-100` يقلب الرسمَ وحده لا نصوصَه).
 */
export function CourseChart({ course: c, height = 240 }: { course: MonthCourse; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const n = c.days.length;
  const target = c.fixedMinor + c.ownerMinor;
  const scale = niceScale([target, c.days[n - 1].cumulativeMinor, c.landing.highMinor === null ? null : c.landing.highMinor + c.fixedMinor]);
  const top = Math.max(Math.abs(scale.hi), Math.abs(scale.lo));
  const y = (v: number) => topPct(scale, v);
  const x = (i: number) => ((i + 1) / n) * 100;
  /* آخرُ نقطةٍ واقعة: ما قبل أوّل يومٍ لم يكتمل — وما بعدها من عندها */
  const firstOpen = c.days.findIndex((d) => d.expectedMinor !== null);
  const lastReal = firstOpen === -1 ? n - 1 : firstOpen - 1;
  const at = (i: number) => (i < 0 ? 0 : c.days[i].cumulativeMinor);
  const real = [`0,${y(0)}`, ...c.days.slice(0, lastReal + 1).map((d, i) => `${x(i)},${y(d.cumulativeMinor)}`)];
  const joint = `${lastReal < 0 ? 0 : x(lastReal)},${y(at(lastReal))}`;
  const rest = c.days.slice(lastReal + 1);
  const ahead = [joint, ...rest.map((d, k) => `${x(lastReal + 1 + k)},${y(d.cumulativeMinor)}`)];
  const from = at(lastReal);
  const reach = c.days[n - 1].cumulativeMinor - from;
  const edge = (landing: number | null) => {
    if (landing === null || reach <= 0) return null;
    const f = (landing + c.fixedMinor - from) / reach;
    return rest.map((d, k) => `${x(lastReal + 1 + k)},${y(from + (d.cumulativeMinor - from) * f)}`);
  };
  const low = edge(c.landing.lowMinor);
  const high = edge(c.landing.highMinor);
  const band = !c.ended && low && high ? [joint, ...high, ...[...low].reverse()].join(" ") : null;
  const lines = [
    { id: "fixed", v: c.fixedMinor, label: "مصاريف المقهى", cls: "border-ink-soft" },
    ...(c.ownerMinor > 0 ? [{ id: "owner", v: target, label: "ومعها تحويلاتك", cls: "border-chart-2" }] : []),
  ];
  const tip = hover === null ? null : c.days[hover];
  const every = 5;

  return (
    <figure data-spot className="rounded-2xl border border-line bg-raised p-4 shadow-raised sm:p-5">
      <figcaption className="mb-4 flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[12px] text-ink-soft">
        <span aria-live="polite">
          {tip ? (
            <>
              <strong className="text-ink">{formatWeekday(tip.day)}</strong>{" · "}
              {tip.paidMinor !== null && !tip.partial ? <>بيع <Money minor={tip.paidMinor} /></> : <>معتاده {tip.expectedMinor === null ? "غير معروف" : <Money minor={tip.expectedMinor} />}</>}
              {" · "}تراكم <strong className="text-ink"><Money minor={tip.cumulativeMinor} /></strong>
            </>
          ) : "ما يبقى من البيع بعد المكوّنات، متراكماً يوماً بيوم"}
        </span>
        <span aria-hidden className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px]">
          <span className="inline-flex items-center gap-1.5"><span className="h-[3px] w-5 rounded bg-chart-1" />ما حدث</span>
          {!c.ended && <span className="inline-flex items-center gap-1.5"><span className="w-5 border-t-2 border-dashed border-chart-1" />تقدير الباقي ومداه</span>}
        </span>
      </figcaption>
      <div className="flex gap-2" aria-hidden>
        <div className="relative w-11 shrink-0" style={{ height }}>
          {scale.ticks.map((t) => (
            <span key={t} className="nums absolute end-0 -translate-y-1/2 whitespace-nowrap text-[10px] leading-none text-muted" style={{ top: `${y(t)}%` }}>{axisLabel("money", t, top)}</span>
          ))}
        </div>
        <div className="min-w-0 flex-1">
          <div className="relative" style={{ height }} onMouseLeave={() => setHover(null)}>
            {scale.ticks.map((t) => (
              <span key={t} className={`absolute inset-x-0 border-t ${t === 0 ? "border-line-input" : "border-chart-grid"}`} style={{ top: `${y(t)}%` }} />
            ))}
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible rtl:-scale-x-100">
              <polygon points={[...real, `${lastReal < 0 ? 0 : x(lastReal)},${y(0)}`].join(" ")} className="fill-chart-1 opacity-10" />
              {band && <polygon points={band} className="fill-chart-1 opacity-15" />}
              <polyline points={real.join(" ")} fill="none" className="stroke-chart-1" strokeWidth={2.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              {rest.length > 0 && <polyline points={ahead.join(" ")} fill="none" className="stroke-chart-1" strokeWidth={2} strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />}
            </svg>
            {lines.map((l) => (
              <span key={l.id} className={`absolute inset-x-0 border-t-2 border-dotted ${l.cls}`} style={{ top: `${y(l.v)}%` }}>
                <span className="absolute start-1 -translate-y-[calc(100%+3px)] whitespace-nowrap rounded bg-raised/85 px-1 text-[11px] font-bold text-ink">{l.label} <Money minor={l.v} /></span>
              </span>
            ))}
            <div className="absolute inset-0 flex">
              {c.days.map((d, i) => (
                <button key={d.day} type="button" tabIndex={-1} aria-hidden onMouseEnter={() => setHover(i)} onClick={() => setHover(hover === i ? null : i)} className={`relative h-full min-w-0 flex-1 ${hover === i ? "bg-hover/60" : ""}`}>
                  {hover === i && <span className="absolute end-0 h-2.5 w-2.5 translate-x-1/2 -translate-y-1/2 rounded-full bg-chart-1 ring-2 ring-raised rtl:-translate-x-1/2" style={{ top: `${y(d.cumulativeMinor)}%` }} />}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-1.5 flex">
            {c.days.map((d, i) => (
              <span key={d.day} className="flex min-w-0 flex-1 justify-center whitespace-nowrap text-[10px] leading-4 text-muted">{(i + 1) % every === 0 || i === 0 ? Number(d.day.slice(8)) : ""}</span>
            ))}
          </div>
        </div>
      </div>
      <div className="sr-only">
        <table>
          <caption>ما يبقى من البيع متراكماً مقابل مصاريف الشهر</caption>
          <thead><tr><th scope="col">اليوم</th><th scope="col">بيع أو معتاد</th><th scope="col">المتراكم</th></tr></thead>
          <tbody>
            {c.days.map((d) => (
              <tr key={d.day}><th scope="row">{formatWeekday(d.day)}</th><td>{d.paidMinor !== null && !d.partial ? <Money minor={d.paidMinor} /> : d.expectedMinor === null ? "غير معروف" : <Money minor={d.expectedMinor} />}</td><td><Money minor={d.cumulativeMinor} /></td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
