"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { Money } from "./money";
import { axisLabel, niceScale, topPct, type ChartUnit, type Scale } from "@/lib/chart-scale";
import { formatDuration } from "@/lib/finance/performance";

/**
 * رسمُ الأعمدة الواحد — شهراً بشهر، يوماً بيوم، ساعةً بساعة.
 *
 * كانت الرسومُ قوائمَ أشرطةٍ أفقيّة أرقامُها بعيدةٌ عنها، أو كتلاً بلا محورٍ ولا رقم. هنا: محورٌ برقمٍ
 * مستدير، وخطوطُ شبكةٍ شعريّة، وأعمدةٌ رفيعة (٢٤ بكسلاً على الأكثر) طرفُها مستدير وقاعدتُها على
 * الصفر، والمرورُ أو التركيزُ على أيّ عمودٍ يقول أرقامَه كلّها. والزمنُ يمشي كما تُقرأ الصفحة: الأقدمُ
 * أوّلاً (يميناً) والأحدثُ آخراً.
 *
 * - المجهولُ (`null`) خانةٌ مقطّعةٌ صغيرة لا عمودٌ بصفر.
 * - الفترةُ الناقصة (`faded`) باهتةٌ مخطّطة — لا تُقرأ كما يُقرأ شهرٌ تامّ.
 * - سلسلةٌ واحدة: العمودُ المختار (`active`) بلونه كاملاً والباقي أخفّ، ورقمُه فوقه.
 *   سلسلتان: مفتاحٌ فوق الرسم، والمختارُ تحته أرضيّةٌ خفيفة.
 * - جدولٌ مخفيٌّ بالأرقام كلّها لقارئ الشاشة.
 */

export interface ChartPoint {
  /** مفتاحٌ ثابت: «2026-11»، «2026-12-03»، «14». */
  key: string;
  /** تسميةُ المحور القصيرة: «نوفمبر»، «3»، «2 م». */
  label: string;
  /** عنوانُ التلميح الكامل: «نوفمبر 2026». */
  title?: string;
  /** قيمةٌ لكلّ سلسلة بوحدة الرسم — `null` مجهول. */
  values: readonly (number | null)[];
  href?: string;
  /** فترةٌ لم تكتمل — تُرسم باهتةً مخطّطة. */
  faded?: boolean;
  /** عمودٌ من الفترة المقصودة (آخرُ أربعة أسابيع): يبقى بلونه كاملاً ويخفّ ما سواها. */
  strong?: boolean;
  /** سطرٌ في التلميح: «جزئي · حتى 2 ديسمبر». */
  note?: string;
  /** أسطرٌ إضافيّة في التلميح، منسَّقةً نصّاً: «الهامش: 23.5٪». */
  extra?: readonly { label: string; value: string }[];
}

export interface ChartSeries {
  name: string;
}

const SERIES_BG = ["bg-chart-1", "bg-chart-2"] as const;
const HATCH = "bg-[repeating-linear-gradient(135deg,transparent_0_3px,var(--raised)_3px_5px)]";

function formatValue(unit: ChartUnit, v: number): React.ReactNode {
  if (unit === "money") return <Money minor={v} signed={v < 0} />;
  if (unit === "seconds") return <span className="nums">{formatDuration(Math.round(v))}</span>;
  if (unit === "bp") return <span className="nums">{`⁦${(Math.round(v / 10) / 10).toFixed(1)}٪⁩`}</span>;
  return <span className="nums">{Math.round(v).toLocaleString("en-US")}</span>;
}

/** مقياسُ الثواني بالدقيقة: علاماتٌ كـ٥ د و١٠ د لا ٢٠٠ ث و٤٠٠ ث. */
function scaleFor(unit: ChartUnit, values: (number | null)[]): Scale {
  if (unit !== "seconds") return niceScale(values);
  const s = niceScale(values.map((v) => (v === null ? null : v / 60)), 4, true);
  return { lo: s.lo * 60, hi: s.hi * 60, ticks: s.ticks.map((t) => t * 60) };
}

export function ColumnChart({
  points,
  series,
  unit,
  label,
  active,
  height = 180,
  compact = false,
  framed = true,
  summary,
  legendExtra,
  negativeDanger = false,
}: {
  points: readonly ChartPoint[];
  series: readonly ChartSeries[];
  unit: ChartUnit;
  /** اسمُ الرسم لقارئ الشاشة وعنوانُ جدوله. */
  label: string;
  active?: string | null;
  /** ارتفاعُ منطقة الرسم بالبكسل (بلا تسميات المحور). */
  height?: number;
  /** بلا محورٍ رأسيّ ولا شبكة — داخل بطاقة رقم. */
  compact?: boolean;
  framed?: boolean;
  /** سطرٌ فوق الرسم في البداية: «أعلى شهر: يوليو». */
  summary?: React.ReactNode;
  /** ما يُضاف إلى المفتاح: «مخطّط = ينقصه بند». */
  legendExtra?: React.ReactNode;
  /** السالبُ (خسارة) بلون الخطر — حكمٌ لا تمييز. */
  negativeDanger?: boolean;
}) {
  const uid = useId();
  const [hover, setHover] = useState<number | null>(null);
  const n = points.length;
  if (n === 0) return null;

  const all = points.flatMap((p) => p.values.slice(0, series.length));
  const scale = scaleFor(unit, all);
  const zero = topPct(scale, 0);
  const top = Math.max(Math.abs(scale.hi), Math.abs(scale.lo));
  const single = series.length === 1;
  const activeIdx = active ? points.findIndex((p) => p.key === active) : -1;
  /* الرقمُ المكتوب فوق عموده: المختارُ، وإلّا الأعلى — رقمٌ واحدٌ لا رقمٌ على كلّ عمود */
  const anyStrong = single && points.some((p) => p.strong);
  const labelIdx = single
    ? activeIdx >= 0
      ? activeIdx
      : points.reduce((best, p, i) => ((p.values[0] ?? -Infinity) > (points[best].values[0] ?? -Infinity) ? i : best), 0)
    : -1;
  /* رقمُ العمود الأعلى يعلوه: إن لامس العمودُ سقفَ المحور خرج الرقمُ من البطاقة وركب ما فوقها — فيُفسَح له */
  const labelled = labelIdx >= 0 ? points[labelIdx].values[0] : null;
  const headroom = compact || labelled === null || labelled === undefined ? 0
    : Math.max(0, Math.ceil(20 - (topPct(scale, Math.max(labelled, 0)) * height) / 100));
  const every = Math.max(1, Math.ceil(n / (compact ? 8 : 12)));
  const shownLabel = (i: number) => (n - 1 - i) % every === 0 || i === activeIdx;
  const tip = hover;
  /* كلُّها ناقصة: الباهتُ لا يميّز شيئاً — تُرسم كاملةً، والنقصُ في تلميح كلٍّ وفي نصّ الصفحة */
  const fadeShown = !points.every((p) => p.faded);

  const body = (
    <figure className="min-w-0" aria-labelledby={`${uid}-cap`}>
      <figcaption id={`${uid}-cap`} className="sr-only">{label}</figcaption>
      {(summary || series.length > 1 || legendExtra) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
          {summary ? <div className="min-w-0 text-[13px] text-ink-soft">{summary}</div> : <span />}
          {(series.length > 1 || legendExtra) && (
            <div aria-hidden className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px] font-medium text-ink-soft">
              {series.length > 1 && series.map((s, i) => (
                <span key={s.name} className="inline-flex items-center gap-1.5">
                  <span className={`h-2.5 w-2.5 rounded-[3px] ${SERIES_BG[i] ?? SERIES_BG[0]}`} />
                  {s.name}
                </span>
              ))}
              {legendExtra}
            </div>
          )}
        </div>
      )}

      <div className="flex gap-2" style={headroom > 0 ? { paddingTop: headroom } : undefined} aria-hidden>
        {!compact && (
          <div className="relative w-11 shrink-0" style={{ height }}>
            {scale.ticks.map((t) => (
              <span key={t} className="nums absolute end-0 -translate-y-1/2 whitespace-nowrap text-[10px] leading-none text-muted" style={{ top: `${topPct(scale, t)}%` }}>
                {axisLabel(unit, t, top)}
              </span>
            ))}
          </div>
        )}

        <div className="relative min-w-0 flex-1">
          {/* `chart-plot`: الأعمدةُ تنمو من خطّ الصفر حين يدخل الرسمُ الشاشة (`motion.css`) */}
          <div className="chart-plot relative" style={{ height }}>
            {!compact && scale.ticks.map((t) => (
              <span key={t} className={`absolute inset-x-0 border-t ${t === 0 ? "border-line-input" : "border-chart-grid"}`} style={{ top: `${topPct(scale, t)}%` }} />
            ))}
            {compact && <span className="absolute inset-x-0 border-t border-line" style={{ top: `${zero}%` }} />}

            <div className="absolute inset-0 flex" onMouseLeave={() => setHover(null)}>
              {points.map((p, i) => {
                const on = i === activeIdx;
                const cls = `group relative flex h-full min-w-0 flex-1 justify-center gap-[2px] rounded-md outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-accent ${
                  tip === i ? "bg-hover" : on && !single ? "bg-accent-soft/60" : ""
                }`;
                /* العمودُ ٢٤ بكسلاً على الأكثر، ونصيبُه من خانته ثلثاها — الباقي هواءٌ يفصل الأشهر. (نسبةٌ من
                   عرض الخانة لا حشوٌ بالنسبة: حشوُ عنصرٍ مرن يُحسب من عرض أبيه كلّه فتنهار الخانات.) */
                const colWidth = `min(24px, ${(66 / series.length).toFixed(1)}%)`;
                const cols = series.map((_, s) => {
                  const v = p.values[s] ?? null;
                  const dim = anyStrong ? !p.strong : single && activeIdx >= 0 && !on;
                  return (
                    <span key={s} className="relative h-full min-w-[2px] shrink-0" style={{ width: colWidth }}>
                      {v === null ? (
                        <span className="absolute inset-x-0 h-1.5 -translate-y-full rounded-[3px] border border-dashed border-line-input" style={{ top: `${zero}%` }} />
                      ) : v === 0 ? null : (
                        <span
                          data-neg={v < 0 ? "" : undefined}
                          className={`chart-bar absolute inset-x-0 transition-opacity duration-150 ${v > 0 ? "rounded-t-[4px]" : "rounded-b-[4px]"} ${
                            negativeDanger && v < 0 ? "bg-danger" : SERIES_BG[s] ?? SERIES_BG[0]
                          } ${p.faded && fadeShown ? `opacity-45 ${HATCH}` : dim ? "opacity-35 group-hover:opacity-70" : ""}`}
                          style={v > 0 ? { top: `${topPct(scale, v)}%`, height: `${zero - topPct(scale, v)}%` } : { top: `${zero}%`, height: `${topPct(scale, v) - zero}%` }}
                        />
                      )}
                      {i === labelIdx && s === 0 && v !== null && v !== 0 && !compact && (
                        <span className="absolute left-1/2 -translate-x-1/2 -translate-y-[calc(100%+4px)] whitespace-nowrap text-[11px] font-bold text-ink" style={{ top: `${topPct(scale, Math.max(v, 0))}%` }}>
                          {formatValue(unit, v)}
                        </span>
                      )}
                    </span>
                  );
                });
                const handlers = {
                  onMouseEnter: () => setHover(i),
                  onFocus: () => setHover(i),
                  onBlur: () => setHover(null),
                };
                const name = `${p.title ?? p.label}`;
                return p.href ? (
                  <Link key={p.key} href={p.href} scroll={false} aria-label={name} aria-current={on ? "true" : undefined} className={cls} {...handlers}>
                    {cols}
                  </Link>
                ) : (
                  <button key={p.key} type="button" aria-label={name} className={cls} onClick={() => setHover(tip === i ? null : i)} {...handlers}>
                    {cols}
                  </button>
                );
              })}
            </div>

            {tip !== null && points[tip] && <Tooltip point={points[tip]} index={tip} n={n} series={series} unit={unit} />}
          </div>

          {/* التسميةُ تفيض على جارتيها الفارغتين ولا تُقصّ («…2» لا تُقرأ)، وعلى الجوّال تُرقّق مرّةً أخرى */}
          <div className="mt-1.5 flex" data-axis>
            {points.map((p, i) => (
              <span key={p.key} className={`flex min-w-0 flex-1 justify-center whitespace-nowrap text-[10px] leading-4 ${i === activeIdx ? "font-bold text-ink" : "text-muted"} ${
                n > 12 && i !== activeIdx && (n - 1 - i) % (every * 2) !== 0 ? "max-sm:invisible" : ""
              }`}>
                {shownLabel(i) ? p.label : ""}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* الجدولُ داخل غلافٍ مخفيّ — `sr-only` على الجدول نفسه لا يضيّقه (الجدولُ يتّسع لمحتواه) فيمدّ الصفحة */}
      <div className="sr-only">
      <table>
        <caption>{label}</caption>
        <thead>
          <tr>
            <th scope="col">الفترة</th>
            {series.map((s) => <th key={s.name} scope="col">{s.name}</th>)}
          </tr>
        </thead>
        <tbody>
          {points.map((p) => (
            <tr key={p.key}>
              <th scope="row">{p.title ?? p.label}{p.note ? ` (${p.note})` : ""}</th>
              {series.map((s, i) => <td key={s.name}>{p.values[i] === null || p.values[i] === undefined ? "غير معروف" : formatValue(unit, p.values[i]!)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </figure>
  );

  return framed ? <div data-spot className="rounded-2xl border border-line bg-raised p-4 shadow-raised sm:p-5">{body}</div> : body;
}

function Tooltip({ point: p, index, n, series, unit }: { point: ChartPoint; index: number; n: number; series: readonly ChartSeries[]; unit: ChartUnit }) {
  const frac = (index + 0.5) / n;
  /* قرب الحافّة يلتصق بها ولا يخرج منها */
  const anchor = frac < 0.2 ? "" : frac > 0.8 ? "-translate-x-full rtl:translate-x-full" : "-translate-x-1/2 rtl:translate-x-1/2";
  const style = frac < 0.2 ? { insetInlineStart: 0 } : frac > 0.8 ? { insetInlineStart: `${((index + 1) / n) * 100}%` } : { insetInlineStart: `${frac * 100}%` };
  return (
    <div role="presentation" className={`pointer-events-none absolute -top-2 z-20 min-w-[10rem] max-w-[16rem] -translate-y-full animate-fade rounded-xl border border-line bg-raised px-3 py-2.5 text-[11px] shadow-lifted ${anchor}`} style={style}>
      <p className="mb-1.5 text-[12px] font-bold text-ink">{p.title ?? p.label}</p>
      <ul className="space-y-1">
        {series.map((s, i) => {
          const v = p.values[i] ?? null;
          return (
            <li key={s.name} className="flex items-center justify-between gap-4">
              <span className="inline-flex items-center gap-1.5 text-ink-soft">
                {series.length > 1 && <span className={`h-2 w-2 rounded-[2px] ${SERIES_BG[i] ?? SERIES_BG[0]}`} />}
                {s.name}
              </span>
              <span className="font-bold text-ink">{v === null ? <span className="font-normal text-muted">غير معروف</span> : formatValue(unit, v)}</span>
            </li>
          );
        })}
        {p.extra?.map((x) => (
          <li key={x.label} className="flex items-center justify-between gap-4">
            <span className="text-ink-soft">{x.label}</span>
            <span className="nums font-bold text-ink">{x.value}</span>
          </li>
        ))}
      </ul>
      {p.note && <p className="mt-1.5 border-t border-line-soft pt-1.5 font-bold text-warn">{p.note}</p>}
    </div>
  );
}
