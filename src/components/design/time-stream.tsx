"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, CircleAlert } from "lucide-react";
import { Money } from "@/components/money";
import { T } from "@/components/i18n/t";
import { axisLabel, niceScale, topPct } from "@/lib/chart-scale";
import type { StreamStop, StreamView } from "@/lib/design-stream";
import { formatRiyalsDisplay } from "@/lib/money";
import { Head } from "./day-curve";
import { Hero } from "./island/hero";
import { RollingMoney } from "./rolling-money";
import { useScrub } from "./scrub";

/**
 * خطُّ الزمن: يمينَ «اليوم» ما دخل البنك، ويسارَه الرصيدُ وهو ينزل مع كلّ مستحقّ في يومه.
 *
 * اسحب الزمن فيتحرّك الرصيدُ والقائمةُ معاً. وكلُّ رقمٍ يُقرأ من الحساب القائم (`design-stream.ts`)؛
 * والداخلُ من المبيعات غير محسوبٍ في القادم، فيُقال «على الأقل».
 */
export function TimeStream({ view, answer, href, tall = false, list: withList = true, center = false, headingLevel: H = "h2" }: {
  view: StreamView;
  /** جوابُ «هل يكفي؟» جملةً — من الحساب نفسه. */
  answer: React.ReactNode;
  /** صفحةُ التفصيل، أو `null` في صفحتها نفسها. */
  href: string | null;
  tall?: boolean;
  /** القائمةُ بجانب الرسم — تُترك حين تعرضها الصفحةُ كاملةً تحته. */
  list?: boolean;
  /** الرصيدُ في وسط الصفحة تحت الجزيرة، وتحمله معها حين يغيب. */
  center?: boolean;
  headingLevel?: "h1" | "h2";
}) {
  const { from, to, stops, past } = view;
  const span = to - from;
  const x = (at: number) => ((at - from) / span) * 100;
  /** `null` عند «الآن»؛ وغيرُه يومٌ على المحور. */
  const [cursor, setCursor] = useState<number | null>(null);
  const t = cursor ?? 0;
  const future = cursor !== null && t > 0;
  const active = future ? stops.reduce((m, s, i) => (s.at <= t + 0.5 ? i : m), -1) : -1;
  const stop: StreamStop | undefined = stops[active];
  const pastDay = cursor !== null && t < 0 ? Math.round(t) : null;
  const entries = pastDay === null ? [] : past.filter((e) => e.at === pastDay);

  const known = view.balanceMinor !== null;
  const shownMinor = stop?.afterMinor ?? view.balanceMinor;
  const scale = useMemo(() => niceScale([view.balanceMinor, ...stops.map((s) => s.afterMinor)], 4), [view.balanceMinor, stops]);
  const inScale = useMemo(() => niceScale(past.map((e) => e.amountMinor), 2), [past]);

  const marks = [0, ...stops.map((s) => s.at)];
  const index = active + 1;
  const { ref, handlers } = useScrub({
    onMove: (f) => {
      const at = from + f * span;
      setCursor(Math.abs(at) < 0.35 ? null : at);
    },
    onLeave: () => setCursor(null),
    onStep: (d) => {
      const next = marks[Math.min(marks.length - 1, Math.max(0, index + d))];
      setCursor(next === 0 ? null : next);
    },
    onEdge: (e) => setCursor(e === "start" ? null : marks[marks.length - 1]),
  });

  /* القائمةُ تتبع الزمن: ما بلغه المؤشّرُ يُجلب إلى رأسها، داخل صندوقها وحده */
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const ol = list.current;
    if (!ol || ol.scrollHeight <= ol.clientHeight + 1) return;
    const row = active < 0 ? null : ol.children[active] as HTMLElement | undefined;
    ol.scrollTo({ top: row ? Math.max(0, row.offsetTop - ol.clientHeight / 3) : 0, behavior: "smooth" });
  }, [active]);

  const say = pastDay !== null
    ? entries.length > 0 ? `${entries[0].title}: دخل ${entries.map((e) => formatRiyalsDisplay(e.amountMinor)).join("، ")}` : "لم يدخل شيء في هذا اليوم"
    : stop ? `${stop.title}: ${stop.afterMinor === null ? "الرصيد غير معروف" : `يبقى ${formatRiyalsDisplay(stop.afterMinor)} على الأقل`}`
    : known ? `الآن ${formatRiyalsDisplay(view.balanceMinor ?? 0)}` : "الرصيد غير معروف";

  /* درجاتُ الرصيد: مستوٍ حتى يومه ثمّ ينزل بقدر ما يخرج */
  const y = (v: number) => topPct(scale, v) * 10;
  let line = "";
  if (view.balanceMinor !== null) {
    line = `M${x(0) * 10} ${y(view.balanceMinor)}`;
    for (const s of stops) if (s.afterMinor !== null) line += `H${x(s.at) * 10}V${y(s.afterMinor)}`;
    line += "H1000";
  }
  const zero = topPct(scale, 0);

  const top = (
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3">
        <div className="min-w-0">
          <H className="text-xs font-bold text-muted">
            {pastDay !== null
              ? entries[0]?.title ?? "قبل اليوم"
              : stop ? <T s="{0}: يبقى على الأقل" a={[<bdi key="0">{stop.title}</bdi>]} />
              : view.asOf ? <T s="في البنك الآن · كشف {0}" a={[<bdi key="0">{view.asOf}</bdi>]} /> : "في البنك الآن"}
          </H>
          <p className={`mt-1 font-bold leading-none tracking-tight ${tall ? "text-(length:--fs-hero)" : "text-[2.25rem] sm:text-[2.75rem]"} ${shownMinor !== null && shownMinor < 0 ? "text-danger" : ""}`} aria-live="off">
            {pastDay !== null ? (
              <span className="text-xl leading-tight sm:text-2xl">
                {entries.length === 0 ? <span className="text-muted">لم يدخل شيء</span> : <><T s="دخل {0}" a={[<Money key="0" minor={entries[0].amountMinor} />]} />{entries.slice(1, 4).map((e) => <span key={e.id}> و<Money minor={e.amountMinor} /></span>)}{entries.length > 4 && <span className="text-sm text-muted"> وغيرها</span>}</>}
              </span>
            ) : shownMinor === null ? <span className="text-2xl text-muted">غير معروف</span> : <RollingMoney minor={shownMinor} />}
          </p>
        </div>
        <div className="max-w-md text-sm leading-relaxed text-ink-soft">{answer}</div>
      </div>
  );
  return (
    <div className="@container min-w-0">
      {center ? <Hero label="في البنك الآن" minor={view.balanceMinor}>{top}</Hero> : top}

      <div className={`mt-5 grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-5 ${withList ? "@min-[52rem]:grid-cols-[minmax(0,1fr)_19rem]" : ""}`}>
        <div className="min-w-0">
          <div className="flex gap-2">
            <div className="relative w-8 shrink-0 text-[11px] text-muted" aria-hidden>
              {past.length > 0 && inScale.ticks.slice(1).map((v) => <span key={v} className="nums absolute start-0 -translate-y-1/2 whitespace-nowrap" style={{ top: `${100 - (v / inScale.hi) * 42}%` }}>{axisLabel("money", v, inScale.hi)}</span>)}
            </div>
            <div
              ref={ref}
              {...handlers}
              role="slider"
              tabIndex={0}
              aria-label="خط الزمن: الرصيد بعد كل مستحق"
              aria-valuemin={0}
              aria-valuemax={stops.length}
              aria-valuenow={index}
              aria-valuetext={say}
              className={`relative min-w-0 flex-1 cursor-ew-resize touch-pan-y select-none ${tall ? "h-60 sm:h-80" : "h-52 sm:h-60"}`}
            >
              {/* القادمُ وحده على محور الرصيد — والماضي مقياسُه عن يمينه */}
              {scale.ticks.map((v) => <span key={v} className="absolute end-0 border-t border-chart-grid" style={{ top: `${topPct(scale, v)}%`, insetInlineStart: `${x(0)}%` }} aria-hidden />)}
              <span className="absolute inset-x-0 bottom-0 border-t border-line-strong" aria-hidden />
              {view.ticks.map((k) => <span key={k.at} className="absolute bottom-0 h-1.5 border-s border-line-strong" style={{ insetInlineStart: `${x(k.at)}%` }} aria-hidden />)}

              {past.map((e) => (
                <span
                  key={e.id}
                  className="absolute bottom-0"
                  style={{ insetInlineStart: `calc(${x(e.at - 0.36)}% + ${(e.slot / e.slots) * 72}% / ${span})`, width: `max(2px, calc(${72 / e.slots}% / ${span} - 1px))`, height: `${(e.amountMinor / inScale.hi) * 42}%` }}
                  aria-hidden
                >
                  <span className={`grow-y block h-full rounded-t-[3px] transition-colors duration-150 ${pastDay === e.at ? "bg-ok" : "bg-ok/45"}`} style={{ "--i": Math.max(0, e.at - from) } as React.CSSProperties} />
                </span>
              ))}

              {known && (
                <div className="draw absolute inset-0" aria-hidden>
                  <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" className="h-full w-full overflow-visible rtl:-scale-x-100">
                    <path d={`${line}V${zero * 10}H${x(0) * 10}Z`} fill="var(--accent)" opacity={0.12} />
                    <path d={line} fill="none" stroke="var(--accent)" strokeWidth={2.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                    {stops.map((s, i) => {
                      const before = i === 0 ? view.balanceMinor : stops[i - 1].afterMinor;
                      if (s.afterMinor === null || before === null || s.outMinor <= 0) return null;
                      return <path key={s.key} d={`M${x(s.at) * 10} ${y(before)}V${y(s.afterMinor)}`} stroke={s.afterMinor < 0 ? "var(--danger)" : "var(--warn)"} strokeWidth={i === active ? 6 : 4} strokeLinecap="round" vectorEffect="non-scaling-stroke" />;
                    })}
                  </svg>
                </div>
              )}
              {zero < 99.5 && <span className="absolute end-0 border-t border-dashed border-danger/60" style={{ top: `${zero}%`, insetInlineStart: `${x(0)}%` }} aria-hidden />}

              <span className="absolute inset-y-0 border-s border-ink/60" style={{ insetInlineStart: `${x(0)}%` }} aria-hidden />
              <Head pct={x(cursor === null ? 0 : pastDay ?? Math.min(to, Math.max(from, t)))}>
                <span className="absolute inset-y-0 start-0 w-[2px] translate-x-1/2 rounded-full bg-ink ltr:-translate-x-1/2" />
                <span className="absolute -top-1.5 start-0 h-3 w-3 translate-x-1/2 rounded-full bg-ink ltr:-translate-x-1/2" />
                {pastDay === null && shownMinor !== null && <span className="absolute start-0 h-3.5 w-3.5 -translate-y-1/2 translate-x-1/2 rounded-full border-[3px] border-surface bg-accent ltr:-translate-x-1/2" style={{ top: `${topPct(scale, shownMinor)}%` }} />}
              </Head>
            </div>
            <div className="relative w-12 shrink-0 text-end text-[11px] text-muted" aria-hidden>
              {scale.ticks.map((v) => <span key={v} className="nums absolute end-0 -translate-y-1/2 whitespace-nowrap" style={{ top: `${topPct(scale, v)}%` }}>{axisLabel("money", v, scale.hi)}</span>)}
            </div>
          </div>
          <div className="relative ms-10 me-14 mt-2 h-9 text-[11px] text-muted" aria-hidden>
            {view.ticks.map((k) => (
              <span key={k.at} className="absolute top-0 whitespace-nowrap text-center" style={{ insetInlineStart: `${x(k.at)}%`, transform: `translateX(calc(var(--flow, -1) * ${k.at === to ? "-100%" : k.at === from ? "0%" : "-50%"}))` }}>
                <span className={`block ${k.at === 0 ? "font-bold text-ink" : "nums"}`}>{k.label}</span>
                {k.month && <span className="block font-bold text-ink-soft">{k.month}</span>}
              </span>
            ))}
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
            {past.length > 0 && <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-1.5 rounded-t-[2px] bg-ok/60" aria-hidden /> دخل البنك، كل عمود حركة</span>}
            {known && <span className="inline-flex items-center gap-1.5"><span className="h-[3px] w-4 rounded-full bg-accent" aria-hidden /> الرصيد، حداً أدنى بلا ما سيدخل</span>}
            {stops.length > 0 && <span className="inline-flex items-center gap-1.5"><span className="h-3 w-1 rounded-full bg-warn" aria-hidden /> ما يخرج في يومه</span>}
          </p>
        </div>

        {withList && <div className="flex min-w-0 flex-col">
          {stops.length === 0 ? (
            <p className="text-sm text-muted"><T s="لا مبالغ معروفة ستخرج حتى {0}." a={[view.endTitle]} /></p>
          ) : (
            <ol ref={list} className={`relative -mx-2 overflow-y-auto overscroll-contain ${tall ? "max-h-88" : "max-h-72"}`} aria-label="ما سيخرج بأيامه">
              {stops.map((s, i) => (
                <li
                  key={s.key}
                  onPointerEnter={(e) => { if (e.pointerType === "mouse") setCursor(s.at); }}
                  onPointerLeave={(e) => { if (e.pointerType === "mouse") setCursor(null); }}
                  className={`relative rounded-lg px-2 py-2.5 transition-[opacity,background-color] duration-200 ${i === active ? "bg-hover" : future && i < active ? "opacity-55" : ""}`}
                >
                  <p className="flex items-baseline justify-between gap-3 text-[11px] text-muted">
                    <button type="button" onClick={() => setCursor(s.at)} className="relative font-bold after:absolute after:-inset-2 hover:text-accent"><bdi>{s.title}</bdi></button>
                    {s.flag && <span className={`inline-flex items-center gap-1 font-bold ${s.flag === "short" ? "text-danger" : "text-accent"}`}>{s.flag === "short" && <CircleAlert className="h-3 w-3" strokeWidth={2.25} aria-hidden />}{s.flag === "short" ? "هنا ينقص" : "أضيق يوم"}</span>}
                  </p>
                  {s.items.map((it) => (
                    <p key={it.id} className="mt-1 flex items-baseline justify-between gap-3 text-[13px] leading-snug">
                      {it.href ? <Link href={it.href} className="relative min-w-0 wrap-anywhere after:absolute after:-inset-y-1.5 after:inset-x-0 hover:text-accent hover:underline hover:underline-offset-4">{it.label}</Link> : <span className="min-w-0 wrap-anywhere">{it.label}</span>}
                      <span className="shrink-0 font-bold">{it.amountMinor === null ? <span className="text-xs text-warn">غير معروف</span> : <Money minor={it.amountMinor} />}</span>
                    </p>
                  ))}
                </li>
              ))}
            </ol>
          )}
          {href && (
            <Link href={href} className="mt-auto inline-flex min-h-11 items-center gap-1 pt-2 text-xs font-bold text-accent hover:underline hover:underline-offset-4 sm:min-h-0">
              <T s="النقد القادم يوماً بيوم {0}" a={[<ArrowLeft key="0" className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />]} />
            </Link>
          )}
        </div>}
      </div>
    </div>
  );
}
