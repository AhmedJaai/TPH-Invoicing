import type { PnlLine } from "@/lib/finance/pnl";
import { hasStream, type DesignVersion } from "@/lib/design-version";
import { ProfitFall } from "../profit-fall";
import { ProfitFlow, type FlowPart } from "../profit-flow";
import { Hero } from "../island/hero";
import { Swap } from "../island/lazy";
import { RollingMoney } from "../rolling-money";

export interface ProfitProps {
  design: DesignVersion;
  monthTabs: React.ReactNode;
  notices: React.ReactNode;
  course: React.ReactNode;
  label: string;
  profitMinor: number | null;
  tone: "ok" | "warn" | "danger" | undefined;
  sub: React.ReactNode;
  /** «هل طُرحت الرواتب؟» — سطرٌ تحت الجواب. */
  salaries: React.ReactNode;
  /** «الربح بعد كل ما عليك» — `null` حين لا يبقى ما يُطرح. */
  after: React.ReactNode;
  spark: React.ReactNode;
  gaps: React.ReactNode;
  lines: readonly PnlLine[];
  hrefs: Record<string, string | null>;
  revenueMinor: number | null;
  shares: Record<string, string | null>;
  bridge: React.ReactNode;
  below: React.ReactNode;
}

function Answer({ p, hero }: { p: ProfitProps; hero: boolean }) {
  return (
    <div className="min-w-0">
      <p className="text-xs font-bold text-muted">{p.label}</p>
      <p className={`mt-2 font-bold leading-none tracking-tight ${hero ? "text-(length:--fs-hero)" : "text-[2.25rem] sm:text-[2.75rem]"} ${p.tone === "danger" ? "text-danger" : ""}`}>
        {p.profitMinor === null ? <span className="text-2xl text-muted">غير معروف</span> : <RollingMoney minor={p.profitMinor} />}
      </p>
      <p className="mt-3 max-w-prose text-sm leading-relaxed text-ink-soft">{p.sub}</p>
      {p.salaries && <div className="mt-2">{p.salaries}</div>}
    </div>
  );
}

function flowParts(p: ProfitProps): FlowPart[] {
  const cost = p.lines.filter((l) => l.id === "cogs" || (l.id.startsWith("op-") && l.kind === "item"));
  return [
    ...(p.profitMinor !== null && p.profitMinor !== 0 ? [{
      id: "profit", label: p.lines.find((l) => l.id === "profit")?.label ?? "الربح", amountMinor: p.profitMinor,
      kind: p.profitMinor > 0 ? "profit" as const : "loss" as const, href: p.hrefs.profit ?? null, share: p.shares.profit ?? null,
    }] : []),
    ...cost.flatMap((l) => (l.amountMinor === null || l.amountMinor <= 0 ? [] : [{ id: l.id, label: l.label, amountMinor: l.amountMinor, kind: "cost" as const, href: p.hrefs[l.id] ?? null, share: p.shares[l.id] ?? null }])),
  ];
}

/** «الربح»: الجوابُ رقماً، ثمّ أين ذهب كلُّ ريال — شلّالاً في أ وب، ومجرىً يتفرّع في ج ود. */
export function ProfitDesign(p: ProfitProps) {
  const fall = <ProfitFall lines={p.lines} hrefOf={(id) => p.hrefs[id] ?? null} />;
  const flow = hasStream(p.design) && p.revenueMinor !== null && p.revenueMinor > 0
    ? <ProfitFlow revenueMinor={p.revenueMinor} parts={flowParts(p)} unknown={p.lines.filter((l) => l.amountMinor === null).length} />
    : null;

  if (p.design === "a") {
    return (
      <div>
        {p.monthTabs}{p.notices}
        <div className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <Answer p={p} hero />
          <div className="min-w-0">{p.spark}</div>
        </div>
        {p.gaps && <div className="mt-6 border-t border-(--rule) pt-5">{p.gaps}</div>}
        {p.course && <div className="mt-8">{p.course}</div>}
        {p.after && <div className="mt-8 max-w-3xl">{p.after}</div>}
        <h2 className="mt-11 font-(family-name:--font-display) text-xl font-bold">قائمة الدخل</h2>
        <div className="mt-3 border-t-[1.5px] border-(--rule-strong)">{fall}</div>
        {p.bridge && <div className="mt-11">{p.bridge}</div>}
        {p.below}
      </div>
    );
  }
  if (p.design === "c") {
    return (
      <div>
        {p.monthTabs}{p.notices}
        <section className="mt-5 rounded-[26px] bg-(--field) p-5 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-x-10 gap-y-5"><Answer p={p} hero />{p.gaps && <div className="max-w-md">{p.gaps}</div>}</div>
          {flow ? <div className="mt-8">{flow}</div> : null}
        </section>
        {p.course && <div className="mt-3">{p.course}</div>}
        <div className="mt-10 grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-10 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
          <section className="min-w-0"><h2 className="mb-2 text-lg font-bold">قائمة الدخل</h2>{fall}</section>
          <div className="min-w-0 space-y-3">{p.after}{p.bridge}<section className="rounded-[22px] bg-(--field) p-5">{p.spark}</section></div>
        </div>
        {p.below}
      </div>
    );
  }
  if (p.design === "e") {
    return (
      <div>
        {p.monthTabs}{p.notices}
        <div className="isle-open mt-8"><Hero label={p.label} minor={p.profitMinor}><Answer p={p} hero /></Hero>{p.spark && <div className="mx-auto mt-7 max-w-xl">{p.spark}</div>}</div>
        <Swap
          label="أين ذهب كل ريال"
          className="mt-10"
          panes={[
            ...(flow ? [{ id: "flow", label: "أين ذهب كل ريال", node: flow }] : []),
            { id: "fall", label: "قائمة الدخل", node: <div className="isle-card isle-plain">{fall}</div> },
          ]}
        />
        {p.course && <div className="mt-10">{p.course}</div>}
        <div className="mx-auto mt-10 max-w-4xl space-y-5">{p.after}{p.gaps && <section className="isle-card isle-plain">{p.gaps}</section>}{p.bridge}</div>
        {p.below}
      </div>
    );
  }
  return (
    <div>
      {p.monthTabs}{p.notices}
      <div className="bench mt-4">
        <section className="bench-panel lg:col-span-8">
          {flow ? <><h2 className="mb-5 text-sm font-bold">أين ذهب كل ريال من الإيراد</h2>{flow}</> : <><h2 className="mb-2 text-sm font-bold">قائمة الدخل</h2>{fall}</>}
        </section>
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3.5 max-lg:order-first lg:col-span-4">
          <section className="bench-panel"><Answer p={p} hero={false} /><div className="mt-4">{p.spark}</div></section>
          {p.gaps && <section className="bench-panel">{p.gaps}</section>}
          {p.after}
          {p.bridge}
        </div>
        {p.course && <div className="min-w-0 lg:col-span-12">{p.course}</div>}
        {flow && <section className="bench-panel lg:col-span-12"><h2 className="mb-2 text-sm font-bold">قائمة الدخل</h2>{fall}</section>}
      </div>
      {p.below}
    </div>
  );
}
