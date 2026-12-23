import Link from "next/link";
import { T } from "@/components/i18n/t";
import { Money } from "@/components/money";
import { Badge } from "@/components/ui";
import { dayLabel } from "@/components/cash-answer";
import { hasStream, type DesignVersion } from "@/lib/design-version";
import type { CashAnswer } from "@/lib/cash-answer";
import type { StreamView } from "@/lib/design-stream";
import { formatDay, formatMonth } from "@/lib/riyadh-time";
import { CashVerdict } from "../cash-verdict";
import { Hero } from "../island/hero";
import { RollingMoney } from "../rolling-money";
import { TimeStream } from "../time-stream";
import { FactCell, FactRow, type Fact } from "./facts";

export interface CashProps {
  design: DesignVersion;
  answer: CashAnswer;
  stream: StreamView | null;
  confidence: { label: string; tone: "ok" | "warn" | "danger" | "muted" | "info" | "accent" };
  runway: React.ReactNode;
  dayTitle: string;
  vatToggle: React.ReactNode;
  vatNote: string | null;
  days: React.ReactNode;
  notices: React.ReactNode;
  ahead: React.ReactNode;
  whatIf: React.ReactNode;
  floor: React.ReactNode;
}

function factsOf(a: CashAnswer): Fact[] {
  const month = formatMonth(a.monthEnd.month);
  const next = formatMonth(a.horizonEnd.month);
  const money = (v: number | null) => (v === null ? null : <Money minor={v} />);
  const tone = (v: number | null) => (v !== null && v < 0 ? "danger" as const : undefined);
  return [
    { label: "أضيق يوم", value: a.tightest ? money(a.tightest.afterMinor) : a.balanceMinor === null ? null : <span className="text-base">لا يوجد</span>, tone: tone(a.tightest?.afterMinor ?? null), sub: a.tightest ? <bdi>{dayLabel(a.tightest.day)}</bdi> : undefined },
    { label: `آخر ${month}`, value: money(a.monthEnd.afterMinor), tone: tone(a.monthEnd.afterMinor), sub: "بعد كل ما هو معروف" },
    { label: `آخر ${next}`, value: money(a.horizonEnd.afterMinor), tone: tone(a.horizonEnd.afterMinor), sub: "ولم يُحسب ما يدخل" },
  ];
}

/** «النقد القادم»: هل يكفي؟ — ورقةً تُقرأ في أ، ومكتباً في ب، وخطَّ زمنٍ يُسحب في ج ود. */
export function CashDesign(p: CashProps) {
  const a = p.answer;
  const facts = factsOf(a);
  const known = (hero: boolean) => (
    <div className="min-w-0">
      <p className="text-xs font-bold text-muted">{a.balanceAsOf ? <T s="في البنك · كشف {0}" a={[<bdi key="0">{formatDay(a.balanceAsOf)}</bdi>]} /> : "في البنك"}</p>
      <p className={`mt-2 font-bold leading-none tracking-tight ${hero ? "text-(length:--fs-hero)" : "text-[2.25rem] sm:text-[2.75rem]"}`}>{a.balanceMinor === null ? <span className="text-2xl text-muted">غير معروف</span> : <RollingMoney minor={a.balanceMinor} />}</p>
    </div>
  );
  const trust = (
    <div className="flex flex-wrap items-start gap-x-3 gap-y-1.5 text-xs leading-relaxed text-ink-soft">
      <Badge tone={p.confidence.tone} dot>{p.confidence.label}</Badge>
      <ul className="min-w-0 flex-1 basis-48 space-y-0.5">{a.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
      <Link href={a.balanceMinor === null ? "/bank#import" : "/bank"} className="relative shrink-0 font-bold text-accent after:absolute after:-inset-2.5 hover:underline hover:underline-offset-4">كشف البنك</Link>
    </div>
  );
  const stream = hasStream(p.design) ? p.stream : null;
  const list = (
    <section className="ui-section min-w-0">
      <div className="ui-section-head mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-bold">{p.dayTitle}</h2>{p.vatToggle}
      </div>
      {p.vatNote && <p className="mb-3 text-xs text-muted">{p.vatNote}</p>}
      {p.days}
    </section>
  );

  if (p.design === "a") {
    return (
      <div>
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-14 gap-y-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          {known(true)}
          <div className="space-y-4 pt-1 text-base leading-relaxed"><CashVerdict a={a} />{trust}{p.runway}</div>
        </div>
        <FactRow facts={facts} className="mt-9 border-t border-(--rule) pt-6" />
        <div className="trace mt-11">{list}</div>
        {p.notices}{p.ahead}{p.whatIf}{p.floor}
      </div>
    );
  }
  if (p.design === "e") {
    return (
      <div>
        <section className="isle-open">
          {stream ? <TimeStream view={stream} answer={<CashVerdict a={a} />} href={null} tall list={false} center /> : <Hero label="في البنك" minor={a.balanceMinor}>{known(true)}<div className="mt-4 text-sm"><CashVerdict a={a} /></div></Hero>}
        </section>
        <div className="isle-facts mt-10">{facts.map((f) => <dl key={f.label} className="isle-card isle-plain"><FactCell f={f} /></dl>)}</div>
        <div className="mx-auto mt-6 max-w-3xl space-y-2">{trust}{p.runway}</div>
        <div className="mx-auto mt-10 max-w-4xl"><div className="trace">{list}</div></div>
        {p.notices}{p.ahead}{p.whatIf}{p.floor}
      </div>
    );
  }
  if (p.design === "c" && stream) {
    return (
      <div>
        <section className="rounded-[26px] bg-(--field) p-5 sm:p-8"><TimeStream view={stream} answer={<CashVerdict a={a} />} href={null} tall list={false} /></section>
        <FactRow facts={facts} className="mt-8" />
        <div className="mt-6 space-y-2">{trust}{p.runway}</div>
        <div className="trace mt-10">{list}</div>
        {p.notices}{p.ahead}{p.whatIf}{p.floor}
      </div>
    );
  }
  return (
    <div>
      <div className="bench">
        {stream && <section className="bench-panel lg:col-span-12"><TimeStream view={stream} answer={<CashVerdict a={a} />} href={null} tall list={false} /></section>}
        <div className="min-w-0 lg:col-span-8">{!stream && <section className="bench-panel mb-3.5 [&_.ui-section]:mt-0!">{known(true)}<div className="mt-5 text-base leading-relaxed"><CashVerdict a={a} /></div></section>}{list}</div>
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3.5 lg:col-span-4">
          {facts.map((f) => <dl key={f.label} className="bench-panel p-5! [&>div]:border-0 [&>div]:ps-0"><FactCell f={f} /></dl>)}
          <section className="bench-panel space-y-3 p-5!">{trust}{p.runway}</section>
        </div>
      </div>
      {p.notices}{p.ahead}{p.whatIf}{p.floor}
    </div>
  );
}
