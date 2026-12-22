"use client";

import { useEffect, useRef, useState } from "react";
import { Lock } from "lucide-react";
import { Money } from "@/components/money";
import { DoneMark } from "@/components/ui";
import { formatMonth, monthEndDay } from "@/lib/riyadh-time";
import { MOMENT_EVENT, type Moment } from "@/lib/ui-moment";

/** كم تبقى كلُّ لحظة — المطابقةُ تتكرّر فتمرّ، والإقفالُ والإقرارُ مرّةً في الشهر والربع. */
const STAY = { match: 1500, close: 3000, vat: 3000 } as const;

/**
 * لحظاتُ الإنجاز الثلاث، وكلٌّ يُري ما حدث: طرفان يلتقيان في خطٍّ واحد، وأيّامُ الشهر تُغلق يوماً بعد
 * يومٍ ثمّ تُختم، وثلاثةُ أشهرٍ تصير ربعاً واحداً. لا تحجب شيئاً ولا تنتظر ضغطة، والإشعارُ يقولها لقارئ الشاشة.
 */
export function useMoment(): { m: Moment; n: number; leaving: boolean } | null {
  const [now, setNow] = useState<{ m: Moment; n: number; leaving: boolean } | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    let out = 0;
    let gone = 0;
    function show(e: Event) {
      const m = (e as CustomEvent<Moment>).detail;
      if (!m) return;
      window.clearTimeout(out);
      window.clearTimeout(gone);
      setNow({ m, n: ++seq.current, leaving: false });
      out = window.setTimeout(() => setNow((x) => x && { ...x, leaving: true }), STAY[m.kind]);
      gone = window.setTimeout(() => setNow(null), STAY[m.kind] + 260);
    }
    window.addEventListener(MOMENT_EVENT, show);
    return () => { window.removeEventListener(MOMENT_EVENT, show); window.clearTimeout(out); window.clearTimeout(gone); };
  }, []);
  return now;
}

export function MomentView({ m }: { m: Moment }) {
  return m.kind === "match" ? <Match m={m} /> : m.kind === "close" ? <Close month={m.month} /> : <Vat period={m.period} />;
}

/** في النسخ الأربع لوحٌ يطفو وسطَ الشاشة؛ وفي «الجزيرة» تعرضها الجزيرةُ نفسها. */
export function MomentHost() {
  const now = useMoment();
  if (!now) return null;
  return (
    <div aria-hidden key={now.n} data-leaving={now.leaving || undefined} className="moment no-print pointer-events-none fixed inset-x-4 top-[30%] z-[72] flex justify-center">
      <div className="moment-card min-w-0 max-w-full rounded-[22px] bg-overlay px-7 py-6 text-ink shadow-overlay"><MomentView m={now.m} /></div>
    </div>
  );
}

function Match({ m }: { m: Extract<Moment, { kind: "match" }> }) {
  return (
    <div className="grid w-80 max-w-full grid-cols-[minmax(0,1fr)_2rem_minmax(0,1fr)] items-center gap-x-3 text-sm">
      <span className="moment-from min-w-0"><span className="block truncate text-xs text-muted">{m.from}</span><strong className="text-base"><Money minor={m.amountMinor} /></strong></span>
      <DoneMark className="h-8 w-8 text-ok" />
      <span className="moment-to min-w-0 text-end"><span className="block text-xs text-muted">لحساب</span><strong className="block truncate text-base">{m.to}</strong></span>
      <span className="moment-line col-span-3 mt-4 h-[3px] rounded-full bg-ok" />
    </div>
  );
}

function Close({ month }: { month: string }) {
  const days = Number(monthEndDay(month).slice(8, 10));
  return (
    <div className="w-88 max-w-full text-center">
      <p className="flex items-center justify-center gap-2.5 font-(family-name:--font-display) text-2xl font-bold">{formatMonth(month)}<Lock className="moment-stamp h-5 w-5 text-ok" strokeWidth={2.25} /></p>
      <div className="mt-5 flex h-9 items-stretch gap-[3px]">
        {Array.from({ length: days }, (_, i) => <span key={i} className="moment-day min-w-0 flex-1 rounded-[2px] bg-accent" style={{ "--i": i } as React.CSSProperties} />)}
      </div>
      <p className="moment-after mt-4 text-sm font-bold text-ok">أُقفل الشهر</p>
    </div>
  );
}

function Vat({ period }: { period: string }) {
  const [year, q] = period.split("-Q");
  const first = (Number(q) - 1) * 3 + 1;
  const months = [0, 1, 2].map((i) => `${year}-${String(first + i).padStart(2, "0")}`);
  return (
    <div className="w-88 max-w-full text-center">
      <div className="flex justify-center gap-2 text-xs text-muted">{months.map((m) => <span key={m} className="flex-1">{formatMonth(m).replace(/\s*\d{4}$/, "")}</span>)}</div>
      <div className="mt-2 flex h-3">{months.map((m, i) => <span key={m} className="moment-third flex-1 bg-accent first:rounded-s-full last:rounded-e-full" style={{ "--i": i - 1 } as React.CSSProperties} />)}</div>
      <p className="moment-after mt-5 flex items-center justify-center gap-2.5 text-lg font-bold"><DoneMark className="h-7 w-7 text-ok" />سُجّل تقديم الإقرار</p>
    </div>
  );
}
