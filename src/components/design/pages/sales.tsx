import Link from "next/link";
import { T } from "@/components/i18n/t";
import { Money } from "@/components/money";
import { Delta } from "@/components/ui";
import type { DesignVersion } from "@/lib/design-version";
import { MonthScrub, type ScrubDay } from "../month-scrub";
import { FactCell, FactRow, type Fact } from "./facts";

export interface SalesProps {
  design: DesignVersion;
  monthTabs: React.ReactNode;
  totalLabel: string;
  totalMinor: number | null;
  totalDelta: number | null;
  /** بماذا يُقارَن: الشهرُ كلُّه، أو حتى أمس بالأيّام نفسها */
  deltaNote: string;
  netMinor: number | null;
  netHref: string;
  days: readonly ScrubDay[];
  facts: readonly Fact[];
  whenSold: React.ReactNode;
  methods: React.ReactNode;
  risen: React.ReactNode;
  fallen: React.ReactNode;
  leaks: React.ReactNode;
  items: React.ReactNode;
}

/** «المبيعات»: الشهرُ وأيّامُه في رسمٍ واحد يُسحب، ثمّ متى يُباع، ثمّ ما تغيّر. */
export function SalesDesign(p: SalesProps) {
  const under = (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {p.totalDelta !== null && <><Delta pct={p.totalDelta} favourable={p.totalDelta >= 0} /><span>{p.deltaNote}</span></>}
      {p.netMinor !== null && <span><T s="بدون الضريبة {0}" a={[<Link key="0" href={p.netHref} className="relative font-bold text-ink after:absolute after:-inset-2 hover:text-accent"><Money minor={p.netMinor} /></Link>]} /></span>}
    </p>
  );
  const movers = <div className="grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-10 lg:grid-cols-2 [&>.ui-section]:mt-0!">{p.risen}{p.fallen}</div>;

  if (p.design === "a") {
    return (
      <div>
        {p.monthTabs}
        <div className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1fr)_13rem]">
          <MonthScrub days={p.days} totalMinor={p.totalMinor} totalLabel={p.totalLabel} big className="h-56">{under}</MonthScrub>
          <dl className="grid grid-cols-2 content-between gap-6 lg:grid-cols-1">{p.facts.map((f) => <FactCell key={f.label} f={f} />)}</dl>
        </div>
        {p.whenSold}
        <div className="mt-11">{movers}</div>
        {p.methods}{p.leaks}{p.items}
      </div>
    );
  }
  if (p.design === "c") {
    return (
      <div>
        {p.monthTabs}
        <section className="mt-5 rounded-[26px] bg-(--field) p-5 sm:p-8">
          <MonthScrub days={p.days} totalMinor={p.totalMinor} totalLabel={p.totalLabel} big className="h-64 sm:h-72">{under}</MonthScrub>
          <FactRow facts={p.facts} className="mt-8" />
        </section>
        {p.whenSold}
        <div className="mt-10">{movers}</div>
        {p.methods}{p.leaks}{p.items}
      </div>
    );
  }
  if (p.design === "e") {
    return (
      <div>
        {p.monthTabs}
        <section className="isle-open mt-8">
          <MonthScrub days={p.days} totalMinor={p.totalMinor} totalLabel={p.totalLabel} big center className="h-52 sm:h-60">{under}</MonthScrub>
        </section>
        <div className="isle-facts mt-10">{p.facts.map((f) => <dl key={f.label} className="isle-card isle-plain"><FactCell f={f} /></dl>)}</div>
        {p.whenSold}
        <div className="mt-10">{movers}</div>
        {p.methods}{p.leaks}{p.items}
      </div>
    );
  }
  return (
    <div>
      {p.monthTabs}
      <div className="bench mt-4">
        <section className="bench-panel lg:col-span-9">
          <MonthScrub days={p.days} totalMinor={p.totalMinor} totalLabel={p.totalLabel} big className="h-56 xl:h-64">{under}</MonthScrub>
        </section>
        <div className="grid min-w-0 grid-cols-2 gap-3.5 lg:col-span-3 lg:grid-cols-1">
          {p.facts.map((f, i) => <dl key={f.label} className={`bench-panel justify-center p-5! ${i === 2 ? "max-lg:col-span-2" : ""} [&>div]:border-0 [&>div]:ps-0`}><FactCell f={f} /></dl>)}
        </div>
        <div className="min-w-0 lg:col-span-12">{p.whenSold}</div>
        <div className="mt-6 min-w-0 lg:col-span-12">{movers}</div>
        <div className="min-w-0 lg:col-span-12">{p.methods}{p.leaks}{p.items}</div>
      </div>
    </div>
  );
}
