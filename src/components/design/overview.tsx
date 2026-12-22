import { Suspense } from "react";
import Link from "next/link";
import { T } from "@/components/i18n/t";
import { Money } from "@/components/money";
import { Meter } from "@/components/ui";
import { SectionBoundary } from "@/components/ui-client";
import { CHECK, DOCUMENT, INVOICE, ITEM, SUPPLIER, countNoun, countNounGen } from "@/lib/arabic";
import { previousMonth } from "@/lib/filing";
import { entryHref, visibleAreas, visibleChildren, type NavArea } from "@/lib/nav";
import { presentLine } from "@/lib/payroll/day-board";
import { can, type Role } from "@/lib/permissions";
import { currentMonthRiyadh, formatDay, formatMonth, todayInRiyadh } from "@/lib/riyadh-time";
import { inboxCount, workCount } from "@/lib/work";
import { loadCashPosition, loadCloseProgress } from "@/services/briefing.service";
import { listCounts } from "@/services/inventory.service";
import { loadPaymentRun } from "@/services/payment-run.service";
import { loadDayBoard } from "@/services/payroll.service";
import { loadPnlSeries } from "@/services/profit.service";
import { loadPulseOnce } from "@/services/pulse.service";
import { loadBalanceTotals } from "@/services/supplier-balance.service";
import { Stage } from "./context";
import { SalesCurve, SalesToday } from "./home/pieces";

/**
 * خريطةُ المساحات: كلُّ لوحٍ رقمُ مساحته من الحساب نفسِه الذي تعرضه صفحتُها، وينمو حتى يصيرها.
 * وكلٌّ يصل وحده — مساحةٌ بطيئة لا تؤخّر جارتها، وما تعذّر يُقال تعذّرُه.
 */
export function OverviewMap({ role }: { role: Role }) {
  return (
    <ul className="settle grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {visibleAreas(role).map((a) => {
        const href = entryHref(role, a);
        const wide = a.href === "/";
        const tabs = visibleChildren(role, a).filter((c) => c.href !== href);
        return (
          <li key={a.href} className={`min-w-0 ${wide ? "sm:col-span-2" : ""}`}>
            <Stage to={href}>
              <article className="overview-tile relative flex h-full min-h-44 flex-col rounded-[22px] bg-(--field) p-5 transition-colors hover:bg-raised">
                <h2 className="text-[13px] font-bold"><Link href={href} className="after:absolute after:inset-0 after:rounded-[22px]">{a.label}</Link></h2>
                <div className="mt-3 min-w-0 flex-1">
                  <SectionBoundary what={a.label}>
                    <Suspense fallback={<div aria-busy="true"><span className="skeleton block h-8 w-32 rounded-lg" /><span className="skeleton mt-3 block h-3.5 w-40 max-w-full rounded" /></div>}>
                      <State area={a} role={role} />
                    </Suspense>
                  </SectionBoundary>
                </div>
                {tabs.length > 0 && !wide && (
                  <p className="relative z-10 mt-4 flex flex-wrap gap-x-3 text-xs text-muted">
                    {tabs.slice(0, 3).map((t) => <Link key={t.href} href={t.href} className="relative after:absolute after:-inset-x-1.5 after:-inset-y-2.5 hover:text-ink hover:underline hover:underline-offset-4">{t.label}</Link>)}
                  </p>
                )}
              </article>
            </Stage>
          </li>
        );
      })}
    </ul>
  );
}

function Say({ value, sub, word = false }: { value: React.ReactNode; sub: React.ReactNode; word?: boolean }) {
  return (
    <>
      <p className={`font-bold leading-tight tracking-tight ${word ? "text-lg" : "text-(length:--fs-figure)"}`}>{value}</p>
      <p className="mt-1.5 text-xs leading-relaxed text-ink-soft">{sub}</p>
    </>
  );
}

/** حالُ المساحة الآن — من خدمتها. ومساحةٌ بلا رقمٍ يخصّ هذا الدور تقول سؤالَها. */
async function State({ area, role }: { area: NavArea; role: Role }) {
  const sees = can(role, "amounts:view");
  switch (area.href) {
    case "/": {
      const pulse = await loadPulseOnce();
      return (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
          <SalesToday pulse={pulse} size="panel" />
          {pulse && <SalesCurve pulse={pulse} className="h-32" />}
        </div>
      );
    }
    case "/attention": {
      if (!can(role, "reports:view")) break;
      const n = await workCount(role);
      return n === 0 ? <Say word value="لا شيء ينتظر" sub="كل ما يعرفه النظام سليم." /> : <Say value={<span className="nums">{n}</span>} sub={`${countNoun(n, ITEM)} بانتظار قرارك`} />;
    }
    case "/documents": {
      const n = await inboxCount();
      return n === 0 ? <Say word value="لا مستند ينتظر" sub="كل ما وصل روجع." /> : <Say value={<span className="nums">{n}</span>} sub={`${countNoun(n, DOCUMENT)} تنتظر المراجعة`} />;
    }
    case "/finance/sales": {
      const y = (await loadPulseOnce())?.lastDay;
      return y ? <Say value={<Money minor={y.paidMinor} />} sub={`مبيعات ${formatDay(y.day)}`} /> : <Say word value="غير معروف" sub="لم تُقرأ مبيعات أمس من فودكس بعد." />;
    }
    case "/finance": {
      const v = (await loadPnlSeries()).find((s) => s.month < currentMonthRiyadh());
      if (!v) return <Say word value="غير معروف" sub="لا شهر مكتمل بعد." />;
      return <Say word={v.pnl.profitMinor === null} value={v.pnl.profitMinor === null ? "غير معروف" : <Money minor={v.pnl.profitMinor} />} sub={`${v.pnl.profitLabel} · ${formatMonth(v.month)}`} />;
    }
    case "/suppliers": {
      if (!sees) break;
      const { totals } = await loadBalanceTotals();
      return totals.owedMinor === 0
        ? <Say word value="لا شيء مستحق" sub="لا يوجد على المقهى أي مبلغ الآن." />
        : <Say value={<Money minor={totals.owedMinor} />} sub={`عليك لـ${countNounGen(totals.owedSuppliers, SUPPLIER)} عن ${countNounGen(totals.openInvoiceCount, INVOICE)}`} />;
    }
    case "/payments": {
      const month = previousMonth(currentMonthRiyadh());
      const run = await loadPaymentRun(month);
      return run.readyTotalMinor > 0
        ? <Say value={<Money minor={run.readyTotalMinor} />} sub={`دفعة ${formatMonth(month)} جاهزة لـ${countNounGen(run.ready.length, SUPPLIER)}`} />
        : <Say word value="لا شيء جاهز للتحويل" sub={`دفعة ${formatMonth(month)}`} />;
    }
    case "/bank": {
      const cash = await loadCashPosition();
      return <Say word={cash.balanceMinor === null} value={cash.balanceMinor === null ? "غير معروف" : <Money minor={cash.balanceMinor} />} sub={cash.asOf ? `في الكشف حتى ${formatDay(String(cash.asOf).slice(0, 10))}` : "لا كشف فيه رصيد بعد."} />;
    }
    case "/close": {
      const last = await loadCloseProgress(previousMonth(currentMonthRiyadh()));
      const p = last.closed ? await loadCloseProgress(currentMonthRiyadh()) : last;
      return (
        <>
          <Say word value={formatMonth(p.month)} sub={p.closed ? "أُقفل" : <T s="اجتاز {0} من {1}" a={[<span key="0" className="nums">{p.passed}</span>, countNounGen(p.total, CHECK)]} />} />
          <div className="mt-3"><Meter value={p.closed ? p.total : p.passed} max={p.total} tone={p.closed ? "ok" : "accent"} label="تقدّم الإقفال" /></div>
        </>
      );
    }
    case "/inventory": {
      const c = (await listCounts(1))[0];
      if (!c) return <Say word value="لا جرد بعد" sub={area.question} />;
      return <Say word value={c.status === "FINALISED" ? "آخر جرد مقفل" : <T s="عُدّ {0} من {1}" a={[<span key="0" className="nums">{c.itemsCounted}</span>, <span key="1" className="nums">{c.itemsInScope}</span>]} />} sub={`الجرد حتى ${formatDay(c.periodEnd)}`} />;
    }
    case "/payroll": {
      if (!can(role, "payroll:view")) break;
      const { counts } = await loadDayBoard(todayInRiyadh());
      return <Say word value={counts.scheduled === 0 ? "لا أحد في دوامه اليوم" : presentLine(counts.in, counts.scheduled)} sub="حضور اليوم" />;
    }
  }
  return <p className="text-sm leading-relaxed text-ink-soft">{area.question}</p>;
}
