import Link from "next/link";
import { hasStream, type DesignVersion } from "@/lib/design-version";
import { DayRiver, type RiverDay, type RiverEntry } from "../day-river";
import { Hero } from "../island/hero";
import { RollingMoney } from "../rolling-money";

export interface BankLink { href: string; label: string; count?: number; active: boolean }
export interface BankProps {
  design: DesignVersion;
  /** الرصيدُ في آخر الكشف — `null` لا عمودَ رصيدٍ فيه. */
  balanceMinor: number | null;
  asOf: React.ReactNode;
  range: React.ReactNode;
  stale: React.ReactNode;
  river: { days: readonly RiverDay[]; entries: readonly RiverEntry[] } | null;
  alerts: React.ReactNode;
  queue: React.ReactNode;
  types: readonly BankLink[];
  months: readonly BankLink[];
  tabs: React.ReactNode;
  filters: React.ReactNode;
  table: React.ReactNode;
  importer: React.ReactNode;
}

function SideNav({ title, items }: { title: string; items: readonly BankLink[] }) {
  return (
    <nav aria-label={title}>
      <p className="px-3 text-[11px] font-bold text-muted">{title}</p>
      <ul className="mt-1">
        {items.map((i) => (
          <li key={i.href}>
            <Link href={i.href} scroll={false} aria-current={i.active ? "true" : undefined} className={`flex min-h-11 items-center justify-between gap-3 rounded-lg px-3 text-[13px] transition-colors lg:min-h-9 ${i.active ? "bg-accent-soft font-bold text-ink" : "text-ink-soft hover:bg-hover"}`}>
              <span className="truncate">{i.label}</span>{i.count !== undefined && <span className="nums text-[11px] text-muted">{i.count}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** «البنك»: ما في الحساب، وما ينتظر، ثمّ السجلّ — ومجرى الأيّام فوقه في ج ود. */
export function BankDesign(p: BankProps) {
  const balance = (hero: boolean) => (
    <div className="min-w-0">
      <p className="text-xs font-bold text-muted">الرصيد في آخر الكشف</p>
      <p className={`mt-2 font-bold leading-none tracking-tight ${hero ? "text-(length:--fs-hero)" : "text-[2.25rem] sm:text-[2.5rem]"}`}>{p.balanceMinor === null ? <span className="text-2xl text-muted">غير معروف</span> : <RollingMoney minor={p.balanceMinor} />}</p>
      <p className="mt-3 text-sm text-ink-soft">{p.asOf}</p>
      <p className="mt-0.5 text-xs text-muted">{p.range}</p>
      <Link href="/cash" className="relative mt-3 inline-block text-xs font-bold text-accent after:absolute after:-inset-3 hover:underline hover:underline-offset-4">ما يخرج منه قريباً</Link>
    </div>
  );
  const river = hasStream(p.design) && p.river ? <DayRiver days={p.river.days} entries={p.river.entries} /> : null;
  const record = (tabs: boolean) => (
    <section id="transactions" className="ui-section min-w-0 scroll-mt-24">
      <div className="ui-section-head mb-3"><h2 className="text-base font-bold">سجل الحركات</h2></div>
      {tabs && p.tabs}{p.filters}{p.table}
    </section>
  );

  if (p.design === "a") {
    return (
      <div>
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-14 gap-y-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          {balance(true)}<div className="min-w-0 lg:pt-6">{p.stale}{p.alerts}{p.queue}</div>
        </div>
        <div className="mt-11">{record(true)}</div>
        {p.importer}
      </div>
    );
  }
  if (p.design === "c") {
    return (
      <div>
        <section className="grid grid-cols-[minmax(0,1fr)] gap-x-12 gap-y-7 rounded-[26px] bg-(--field) p-5 sm:p-8 lg:grid-cols-[17rem_minmax(0,1fr)]">
          <div>{balance(false)}{p.stale}</div>{river}
        </section>
        {p.alerts}{p.queue}
        <div className="mt-10">{record(true)}</div>
        {p.importer}
      </div>
    );
  }
  if (p.design === "e") {
    return (
      <div>
        <div className="isle-open"><Hero label="الرصيد في آخر الكشف" minor={p.balanceMinor}>{balance(true)}</Hero>{p.stale}</div>
        {river && <section className="mt-9">{river}</section>}
        <div className="mt-9">{p.alerts}{p.queue}</div>
        <div className="mt-10">{record(true)}</div>
        {p.importer}
      </div>
    );
  }
  return (
    <div>
      <div className="bench">
        {river && <section className="bench-panel lg:col-span-12"><h2 className="mb-5 text-sm font-bold">الحساب يوماً بيوم</h2>{river}</section>}
        <aside className="order-first grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3.5 lg:order-none lg:col-span-3">
          <section className="bench-panel p-5!">{balance(false)}{p.stale}</section>
          {/* الإخفاءُ على الغلاف: `.bench-panel` خارجَ الطبقات فتغلب `hidden` عليها */}
          <div className="hidden lg:block"><section className="bench-panel space-y-5 px-2! py-4!"><SideNav title="نوع الحركة" items={p.types} />{p.months.length > 0 && <SideNav title="الشهر" items={p.months} />}</section></div>
        </aside>
        <div className="min-w-0 lg:col-span-9">
          {p.alerts}{p.queue}
          <div className="mt-5"><div className="lg:hidden">{p.tabs}</div>{record(false)}</div>
        </div>
      </div>
      {p.importer}
    </div>
  );
}

