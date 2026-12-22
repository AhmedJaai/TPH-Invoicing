"use client";

import { useState } from "react";
import { Clock } from "lucide-react";
import { T } from "@/components/i18n/t";
import { Money } from "@/components/money";
import { hourLabel } from "@/lib/finance/sales-heatmap";
import { hourOf, ordersPerStaffHour, type HourCell, type HourWorth } from "@/lib/finance/hour-worth";
import { WEEKDAY_LABEL } from "@/lib/sales/weekday-habit";
import { countNoun, countNounGen, EMPLOYEE, ORDER } from "@/lib/arabic";
import { formatWholeRiyals } from "@/lib/money";

type Mode = "LEFT" | "LOAD";
const STEPS = [0, 18, 34, 54, 76, 100];
const level = (v: number, max: number) => (v <= 0 || max <= 0 ? 0 : Math.max(1, Math.ceil((v / max) * 5)));
const tint = (l: number, color: string) => (l === 0 ? undefined : { background: `color-mix(in oklab, var(${color}) ${STEPS[l]}%, var(--sunken))` });
const staffOf = (c: HourCell) => Math.round(c.staffMinutes / 60);

/**
 * خريطةُ الأسبوع بما يبقى لا بما يُباع: الزيتونُ يشتدّ مع ما يزيد عن أجر من يعمل، والأحمرُ ساعةٌ لا تدفع أجرَها.
 * وبضغطةٍ تصير «طلبات الموظف»: أين يُحمَل على من فيه، وأين يقف بلا عمل. والرقمُ في السطر فوقها لا في اللون وحده.
 */
export function HourWorthMap({ worth: w }: { worth: HourWorth }) {
  const [mode, setMode] = useState<Mode>("LEFT");
  const [at, setAt] = useState<{ weekday: number; slot: number } | null>(null);
  const cells = w.rows.flatMap((r) => r.cells);
  const picked = at ? cells.find((c) => c.weekday === at.weekday && c.slot === at.slot) : undefined;
  const maxLeft = Math.max(...cells.map((c) => c.leftMinor), 1);
  const maxLoad = Math.max(...cells.map((c) => ordersPerStaffHour(c) ?? 0), 1);

  return (
    <div className="rounded-2xl border border-line bg-raised p-4 shadow-raised">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="flex min-h-11 min-w-0 flex-1 basis-64 flex-wrap items-center gap-x-2 gap-y-1 text-[13px]" aria-live="polite">
          <Clock className="h-4 w-4 shrink-0 text-accent" strokeWidth={2} aria-hidden />
          {picked ? (
            <>
              <span className="font-bold"><T s="{0} الساعة {1}" a={[WEEKDAY_LABEL[picked.weekday], hourLabel(hourOf(picked.slot))]} /></span>
              <span className="text-ink-soft">
                {picked.ordersCenti > 0 ? `نحو ${countNounGen(Math.max(1, Math.round(picked.ordersCenti / 100)), ORDER)}` : "لا طلبات"}
                {" · "}{staffOf(picked) > 0 ? countNoun(staffOf(picked), EMPLOYEE) : "بلا موظف في الجدول"}
                {" · "}<T s="يبقى منها {0} وأجر من فيها {1}" a={[<strong key="0"><Money minor={picked.keptMinor} /></strong>, <strong key="1"><Money minor={picked.wageMinor} /></strong>]} />
              </span>
            </>
          ) : <span className="text-muted">المس ساعة لترى طلباتها ومن يعمل فيها وما يبقى منها.</span>}
        </p>
        <span role="group" aria-label="ما تعرضه الخريطة" className="inline-flex rounded-xl border border-line bg-sunken/70 p-1">
          {([["LEFT", "ما يبقى"], ["LOAD", "طلبات الموظف"]] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)}
              className={`min-h-11 rounded-lg sm:min-h-9 px-3 text-xs font-bold transition-colors ${mode === value ? "bg-raised text-ink shadow-raised" : "text-muted hover:text-ink"}`}>{label}</button>
          ))}
        </span>
      </div>
      <div className="-mx-1 overflow-x-auto px-1 py-1" onMouseLeave={() => setAt(null)}>
        <div className="grid min-w-[19rem] gap-[2px] sm:gap-[3px]" style={{ gridTemplateColumns: `3.25rem repeat(${w.slots.length}, minmax(0, 1fr))` }}>
          <span />
          {w.slots.map((s, i) => <span key={s} className="text-center text-[9px] leading-4 text-muted">{i % 2 === 0 ? hourLabel(hourOf(s)) : ""}</span>)}
          {w.rows.map((r) => (
            <div key={r.weekday} className="contents">
              <span className="flex items-center text-[11px] font-medium text-ink-soft">{WEEKDAY_LABEL[r.weekday]}</span>
              {r.cells.map((c) => {
                const load = ordersPerStaffHour(c);
                const losing = mode === "LEFT" && c.leftMinor < 0;
                const style = mode === "LOAD" ? tint(level(load ?? 0, maxLoad), "--accent")
                  : losing ? tint(4, "--danger") : tint(level(c.leftMinor, maxLeft), "--accent");
                const on = at?.weekday === c.weekday && at.slot === c.slot;
                return (
                  <button
                    key={c.slot} type="button" style={style}
                    onMouseEnter={() => setAt({ weekday: c.weekday, slot: c.slot })} onFocus={() => setAt({ weekday: c.weekday, slot: c.slot })} onClick={() => setAt({ weekday: c.weekday, slot: c.slot })}
                    className={`h-7 rounded-[4px] outline-none sm:h-8 ${style ? "" : "bg-sunken"} ${on ? "ring-2 ring-ink" : "focus-visible:ring-2 focus-visible:ring-accent"}`}
                    aria-label={`${WEEKDAY_LABEL[c.weekday]} ${hourLabel(hourOf(c.slot))}: ${mode === "LOAD" ? `${(load ?? 0).toFixed(1)} طلب لكل موظف` : `يبقى ${formatWholeRiyals(c.leftMinor)} ريال بعد الأجور`}`}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          {STEPS.slice(1).map((s, i) => <span key={s} className="h-2.5 w-3.5 rounded-[2px]" style={tint(i + 1, "--accent")} aria-hidden />)}
          {mode === "LOAD" ? "طلبات أكثر على كل موظف" : "يبقى منها أكثر بعد أجر من يعمل"}
        </span>
        {mode === "LEFT" && <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-3.5 rounded-[2px]" style={tint(4, "--danger")} aria-hidden />لا تدفع أجر من يعمل فيها</span>}
      </p>
    </div>
  );
}
