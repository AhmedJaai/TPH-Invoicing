import { AgeingBar } from "@/components/supplier-intel";
import type { DesignVersion } from "@/lib/design-version";
import { AgeAxis, type AgePoint } from "../age-axis";
import { OwedBars } from "../owed-bars";
import { Hero } from "../island/hero";
import { Swap } from "../island/lazy";
import { RollingMoney } from "../rolling-money";
import { FactCell, FactRow, type Fact } from "./facts";

export interface SuppliersProps {
  design: DesignVersion;
  /** `null` حين لا يرى الدورُ المبالغ أو لا يعرف النظامُ شيئاً بعد. */
  owed: { totalMinor: number; sub: React.ReactNode; buckets: readonly [number, number, number, number] } | null;
  points: readonly AgePoint[];
  facts: readonly Fact[];
  /** ما يُقال بدل الأرقام حين لا تُعرف. */
  unknown: React.ReactNode;
  calm: React.ReactNode;
  leverage: React.ReactNode;
  notices: React.ReactNode;
  list: React.ReactNode;
  analysis: React.ReactNode;
}

/** «المورّدون»: كم عليّ ومنذ متى — أعماراً في أ وب، ومحورَ عمرٍ في ج ود — ثمّ القائمة. */
export function SuppliersDesign(p: SuppliersProps) {
  if (!p.owed) return <>{p.unknown}{p.notices}{p.list}{p.analysis}</>;
  const total = (hero: boolean) => (
    <div className="min-w-0">
      <p className="text-xs font-bold text-muted">عليك للمورّدين</p>
      <p className={`mt-2 font-bold leading-none tracking-tight ${hero ? "text-(length:--fs-hero)" : "text-[2.25rem] sm:text-[2.75rem]"}`}><RollingMoney minor={p.owed!.totalMinor} /></p>
      <p className="mt-3 max-w-prose text-sm text-ink-soft">{p.owed!.sub}</p>
    </div>
  );
  const ages = <AgeingBar buckets={p.owed.buckets} />;

  if (p.design === "a") {
    return (
      <div>
        <div className="grid grid-cols-[minmax(0,1fr)] items-end gap-x-14 gap-y-7 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          {total(true)}
          <div className="min-w-0 pb-1">{ages}</div>
        </div>
        {p.facts.length > 0 && <FactRow facts={p.facts} className="mt-8 border-t border-(--rule) pt-6" />}
        {p.calm}{p.leverage}{p.notices}{p.list}{p.analysis}
      </div>
    );
  }
  if (p.design === "c") {
    return (
      <div>
        <section className="rounded-[26px] bg-(--field) p-5 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-x-12 gap-y-6">
            {total(true)}
            {p.facts.length > 0 && <FactRow facts={p.facts} className="w-full lg:w-auto lg:min-w-96" />}
          </div>
          <div className="mt-8"><AgeAxis points={p.points} className="h-56 sm:h-64" /></div>
          <div className="mt-7">{ages}</div>
        </section>
        {p.calm}{p.leverage}{p.notices}{p.list}{p.analysis}
      </div>
    );
  }
  if (p.design === "e") {
    return (
      <div>
        <div className="isle-open"><Hero label="عليك للمورّدين" minor={p.owed.totalMinor}>{total(true)}</Hero></div>
        <Swap
          label="كيف توزّع ما عليك"
          className="mt-9"
          panes={[
            { id: "age", label: "منذ متى", node: <><AgeAxis points={p.points} className="h-56 sm:h-64" /><div className="mt-7">{ages}</div></> },
            { id: "who", label: "لمن بأكثر", node: <div className="mx-auto max-w-4xl"><OwedBars points={p.points} /></div> },
          ]}
        />
        {p.facts.length > 0 && <div className="isle-facts mt-10">{p.facts.map((f) => <dl key={f.label} className="isle-card isle-plain"><FactCell f={f} /></dl>)}</div>}
        {p.calm}{p.leverage}{p.notices}{p.list}{p.analysis}
      </div>
    );
  }
  const axis = p.design === "d";
  const byAge = { id: "age", label: "منذ متى", node: <AgeAxis points={p.points} className="h-56" /> };
  const byWho = { id: "who", label: "لمن بأكثر", node: <OwedBars points={p.points} /> };
  return (
    <div>
      <div className="bench">
        <section className="bench-panel lg:col-span-8">
          <Swap label="كيف توزّع ما عليك" panes={axis ? [byAge, byWho] : [byWho, byAge]} />
        </section>
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3.5 lg:col-span-4">
          <section className="bench-panel">{total(false)}<div className="mt-5">{ages}</div></section>
          {p.facts.map((f) => <dl key={f.label} className="bench-panel p-5! [&>div]:border-0 [&>div]:ps-0"><FactCell f={f} /></dl>)}
        </div>
      </div>
      {p.calm}{p.leverage}{p.notices}{p.list}{p.analysis}
    </div>
  );
}
