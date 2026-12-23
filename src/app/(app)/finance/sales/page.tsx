import { formatRiyalsDisplay } from "@/lib/money";
import { DAY, ORDER, countNoun, countNounGen } from "@/lib/arabic";
import { redirect } from "next/navigation";
import { CalendarDays, Clock, Flame, CreditCard, Info, ShoppingBag, TrendingDown, TrendingUp, Utensils } from "lucide-react";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { PageShell } from "@/components/page-shell";
import { Money } from "@/components/money";
import { MaybeMoney, MonthTabs, Unknown } from "@/components/finance-bits";
import { BarList, Callout, DataTable, Delta, EmptyState, KeyFigure, LinkButton, NoAccess, Section, type Column } from "@/components/ui";
import { ColumnChart } from "@/components/column-chart";
import { formatShare, formatUnits } from "@/lib/finance/format";
import { currentMonthRiyadh, formatDay, formatMonth, formatWeekday } from "@/lib/riyadh-time";
import { loadRevenue } from "@/services/profit.service";
import { loadSalesAnalysis, type ItemRow } from "@/services/sales-analysis.service";
import { T } from "@/components/i18n/t";
import { currentDesign } from "@/lib/design-server";
import { isWeekend, weekdayDate } from "@/lib/design-stream";
import { SalesDesign } from "@/components/design/pages/sales";
import { SalesHeatmap } from "@/components/sales-heatmap";
import { buildHeatmap, hourLabel } from "@/lib/finance/sales-heatmap";

export const dynamic = "force-dynamic";

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
/** أدنى مبيعاتٍ ليُقال إنّ الصنف ارتفع أو انخفض — ما دونها ضجيج. */
const MOVE_FLOOR_MINOR = 300_00;
const WEEKDAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

function pctChange(now: number, before: number | null): number | null {
  return before === null || before <= 0 ? null : ((now - before) / before) * 100;
}

const itemColumns: Column<ItemRow>[] = [
  { key: "name", header: "الصنف", primary: true, cell: (i) => i.name, sortBy: (i) => i.name },
  { key: "qty", header: "الكمية", numeric: true, cell: (i) => <span className="nums">{formatUnits(i.quantityMilli)}</span>, sortBy: (i) => i.quantityMilli },
  { key: "sales", header: "المبيعات (بالضريبة)", numeric: true, cell: (i) => <Money minor={i.salesMinor} />, sortBy: (i) => i.salesMinor },
  { key: "change", header: "عن الشهر السابق", cell: (i) => (i.previousSalesMinor === null ? <span className="text-[11px] text-muted">جديد</span> : <Delta pct={pctChange(i.comparedSalesMinor, i.previousSalesMinor)} />), sortBy: (i) => (i.previousSalesMinor === null ? null : i.comparedSalesMinor - i.previousSalesMinor), secondary: true },
  { key: "cost", header: "تكلفة الوصفة", numeric: true, cell: (i) => <MaybeMoney minor={i.costMinor} />, sortBy: (i) => i.costMinor, secondary: true },
  { key: "margin", header: "الهامش", numeric: true, cell: (i) => (i.marginBp === null ? <span className="text-[11px] text-muted">{i.shortRecipe ? "وصفته ناقصة" : "لا وصفة"}</span> : <span className={i.marginBp < 5_000 ? "font-bold text-warn" : ""}>{formatShare(i.marginBp)}</span>), sortBy: (i) => i.marginBp },
];

/**
 * المبيعات — «ماذا أبيع ومتى، وما الذي صعد وهبط، وما الذي خرج من الإيراد؟».
 * الإيرادُ إيرادُ قائمة الدخل نفسُه (`loadRevenue`)؛ وهذه الصفحةُ وجهةُ سطره هناك.
 */
export default async function FinanceSalesPage({ searchParams }: { searchParams: Promise<{ month?: string; sort?: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/login?from=/finance/sales");
  if (!can(user.role, "amounts:view")) {
    return <PageShell user={user} title="المبيعات"><NoAccess what="تحليل المبيعات" /></PageShell>;
  }
  const q = await searchParams;
  const months = [...(await loadRevenue()).keys()].sort().reverse();
  const current = currentMonthRiyadh();
  const month = q.month && MONTH_RE.test(q.month) && months.includes(q.month) ? q.month : months[0] ?? current;

  if (months.length === 0) {
    return (
      <PageShell user={user} title="المبيعات" intro="ما يُباع ومتى، من طلبات فودكس.">
        <EmptyState icon={ShoppingBag} title="لا توجد مبيعات مقروءة بعد." hint="تُقرأ المبيعات من فودكس مباشرة. زامنها من صفحة «فودكس والبنك»." action={<LinkButton href="/money/foodics" size="sm">افتح فودكس والبنك</LinkButton>} />
      </PageShell>
    );
  }

  const a = await loadSalesAnalysis(month);
  const rev = a.revenue;
  const open = month === current;
  /* شهرٌ جارٍ يُقارَن حتى الأمس بالأيّام نفسها من سابقه — لا بكلّه، ولا بيومٍ لم ينتهِ */
  const same = a.sameDays;
  const paidChange = open ? (same ? pctChange(same.paidMinor, same.previousPaidMinor) : null) : rev ? pctChange(rev.paidMinor, a.previous?.paidMinor ?? null) : null;
  const ordersChange = open ? (same ? pctChange(same.orders, same.previousOrders) : null) : rev && a.previous ? pctChange(rev.orders, a.previous.orders) : null;
  /* معدّلُ اليوم من الأيّام التي انتهت */
  const full = same ?? (rev ? { days: rev.coveredDays, orders: rev.orders } : null);
  const ordersPerDay = full && full.days > 0 ? Math.round(full.orders / full.days) : null;
  const ticket = rev && rev.orders > 0 ? Math.round(rev.paidMinor / rev.orders) : null;
  const prevTicket = a.previous && a.previous.orders > 0 ? Math.round(a.previous.paidMinor / a.previous.orders) : null;
  const heat = buildHeatmap(a.heat, new Map(a.weekdays.map((w) => [w.weekday, w.days])));
  const weekdayAvg = a.weekdays.map((w) => ({ ...w, avgMinor: w.days > 0 ? Math.round(w.paidMinor / w.days) : 0 }));
  const methodTotal = a.methods.filter((m) => m.type !== 5).reduce((s, m) => s + m.amountMinor, 0);
  const movers = a.items.filter((i) => i.previousSalesMinor !== null && Math.max(i.comparedSalesMinor, i.previousSalesMinor ?? 0) >= MOVE_FLOOR_MINOR)
    .map((i) => ({ ...i, delta: i.comparedSalesMinor - (i.previousSalesMinor ?? 0) }));
  const risers = [...movers].filter((i) => i.delta > 0).sort((x, y) => y.delta - x.delta).slice(0, 5);
  const fallers = [...movers].filter((i) => i.delta < 0).sort((x, y) => x.delta - y.delta).slice(0, 5);
  const noRecipe = a.items.filter((i) => i.costMinor === null && i.salesMinor > 0);
  const noRecipeMinor = noRecipe.reduce((s, i) => s + i.salesMinor, 0);
  const busiest = [...a.hours].sort((x, y) => y.paidMinor - x.paidMinor)[0];

  /* القطعُ التي تعرضها كلُّ نسخةٍ بترتيبها — الأرقامُ والروابطُ واحدة */
  const monthTabs = <MonthTabs base="/finance/sales" months={months} active={month} />;
  const whenSold = (
  <Section id="when" title="متى يُباع" icon={Flame} hint="الخريطة متوسط كل ساعة من كل يوم، فيُبنى عليها جدول الدوام. وتحتها مجموع كل ساعة في الشهر، ومتوسط كل يوم من أيام الأسبوع (لأن مجموع الخميس في شهر فيه أربعة أيام خميس لا يُقارن بمجموع الجمعة في شهر فيه خمس جمع).">
    {heat.peak && <SalesHeatmap view={heat} />}
    <div className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
      <ColumnChart
        unit="money"
        label="مجموع المبيعات في كل ساعة خلال الشهر"
        series={[{ name: "ما بيع في هذه الساعة" }]}
        height={150}
        summary={<span className="font-bold text-ink">بالساعة، مجموع الشهر</span>}
        points={a.hours.map((h) => ({
          key: String(h.hour),
          label: hourLabel(h.hour),
          title: `الساعة ${hourLabel(h.hour)}`,
          values: [h.paidMinor],
          extra: [{ label: "الطلبات", value: h.orders.toLocaleString("en-US") }],
        }))}
      />
      <ColumnChart
        unit="money"
        label="متوسط اليوم الواحد من كل يوم من أيام الأسبوع"
        series={[{ name: "متوسط اليوم" }]}
        height={150}
        summary={<span className="font-bold text-ink">بأيام الأسبوع، متوسط اليوم</span>}
        points={weekdayAvg.map((w) => ({
          key: String(w.weekday),
          label: WEEKDAYS[w.weekday],
          title: `${WEEKDAYS[w.weekday]} (${countNoun(w.days, DAY)})`,
          values: [w.days > 0 ? w.avgMinor : null],
          extra: [{ label: "مجموع الشهر", value: formatRiyalsDisplay(w.paidMinor) }],
        }))}
      />
    </div>
  </Section>
  );
  const methods = (
  <Section title="طرق الدفع ونوع الطلب" icon={CreditCard}>
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-2">
      <BarList
        items={a.methods.map((m) => ({
          key: m.name,
          label: m.type === 1 ? "نقد" : m.type === 5 ? "مشروبات الموظفين (House Account)" : /^mada$/i.test(m.name) ? "مدى" : m.name,
          sub: m.type === 5 ? "ليست إيراداً" : methodTotal > 0 ? formatShare(Math.round((m.amountMinor * 10_000) / methodTotal)) : undefined,
          minor: m.amountMinor,
        }))}
      />
      <BarList
        items={a.types.map((t) => ({
          key: `t${t.type}`,
          label: `طلبات ${t.label}`,
          sub: countNoun(t.orders, ORDER),
          minor: t.paidMinor,
        }))}
      />
    </div>
  </Section>
  );
  const risen = <Mover title="ما ارتفع" icon={TrendingUp} items={risers} empty="لم يرتفع أي صنف عن الشهر السابق." />;
  const fallen = <Mover title="ما انخفض" icon={TrendingDown} items={fallers} empty="لم ينخفض أي صنف عن الشهر السابق." />;
  const leaks = (
  <Section title="ما نقص من الإيراد" icon={Info} hint="وصفٌ لما حدث، وليس اتهاماً لأحد.">
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Leak label="خصومات الطلبات" minor={a.leaks.discountMinor} sub={`خصمٌ على ${countNounGen(a.leaks.discountedOrders, ORDER)}.`} />
      <Leak label="مبالغ أُعيدت للزبائن" minor={a.leaks.refundsMinor} sub={`مرتجعات: ${countNoun(a.leaks.refundOrders, ORDER)}.`} />
      <div className="rounded-2xl border border-line bg-raised p-4 shadow-raised">
        <p className="text-[11px] font-bold text-muted">طلبات ملغاة</p>
        <p className="mt-2 text-lg font-semibold"><span className="nums">{a.leaks.voidOrders}</span></p>
        <p className="mt-1 text-[11px] leading-relaxed text-muted">لم تُحضَّر ولم يُدفع ثمنها. فودكس لا يحفظ مبلغ الطلب الملغى، لذلك نعرض عددها فقط.</p>
      </div>
      <div className="rounded-2xl border border-line bg-raised p-4 shadow-raised">
        <p className="text-[11px] font-bold text-muted">مشروبات الموظفين</p>
        <p className="mt-2 text-lg font-semibold"><MaybeMoney minor={a.leaks.staffCostMinor} why="لا مبيعات مقروءة" /></p>
        <p className="mt-1 text-[11px] leading-relaxed text-muted"><T s="بتكلفتها، في {0}، وقيمتها بسعر القائمة {1}. هي استهلاك بلا إيراد، وتدخل في تكلفة المبيعات." a={[countNounGen(a.leaks.staffOrders, ORDER), <Money key="1" minor={a.leaks.staffListMinor} />]} />{a.leaks.staffUnpriced.length > 0 && <> <T s="والتكلفة لا تشمل {0}، فلا وصفة كاملة له." a={[a.leaks.staffUnpriced.join("، ")]} /></>}</p>
      </div>
    </div>
  </Section>
  );
  const itemsTable = (
  <Section title="الأصناف" icon={Utensils} count={a.items.length} action={<LinkButton href="/finance/menu" size="sm" variant="quiet">ماذا أفعل بكل صنف؟</LinkButton>} hint="المبيعات بسعر الإيصال شاملة الضريبة وقبل خصم الطلب، والهامش محسوب على السعر بدون ضريبة وبتكلفة الوصفة.">
    {noRecipe.length > 0 && (
      <Callout tone="warn" icon={Info} className="mb-3" title={`${noRecipe.length} من الأصناف المباعة تكلفتها غير معروفة`}
        action={<LinkButton href="/inventory/recipes" size="sm">الوصفات</LinkButton>}>
        <T s="مبيعاتها {0} هذا الشهر. ليست لها وصفة، أو في وصفتها مكوّن بلا تكلفة، فهامشها {1} وليس صفراً." a={[<strong key="0"><Money minor={noRecipeMinor} /></strong>, <Unknown key="1" />]} /></Callout>
    )}
    <DataTable columns={itemColumns} rows={a.items} keyOf={(i) => i.key} sort={q.sort ?? null} searchOf={(i) => i.name} />
  </Section>
  );

  const design = await currentDesign();
  if (design) {
    return (
      <PageShell laid user={user} width="wide" title="المبيعات" intro="ما يُباع ومتى، وما ارتفع وما انخفض، من طلبات فودكس.">
        <SalesDesign
          design={design}
          monthTabs={monthTabs}
          totalLabel={`ما دفعه الزبائن في ${formatMonth(month)}`}
          totalMinor={rev ? rev.paidMinor : null}
          totalDelta={rev ? paidChange : null}
          deltaNote={open ? "حتى أمس، عن الأيام نفسها من الشهر السابق." : "عن الشهر السابق."}
          netMinor={rev ? rev.paidMinor - rev.vatMinor : null}
          netHref={`/finance?month=${month}`}
          days={a.days.map((d) => ({
            day: d.day, short: String(Number(d.day.slice(8, 10))), title: weekdayDate(d.day), paidMinor: d.paidMinor,
            orders: countNoun(d.orders, ORDER), avgMinor: d.orders > 0 ? Math.round(d.paidMinor / d.orders) : null,
            weekend: isWeekend(d.day),
          }))}
          facts={[
            { label: "الطلبات", value: rev ? <span className="nums">{rev.orders.toLocaleString("en-US")}</span> : null, delta: ordersChange, sub: ordersPerDay === null ? null : `بمعدل ${countNoun(ordersPerDay, ORDER)} يومياً` },
            { label: "متوسط الطلب", value: ticket === null ? null : <Money minor={ticket} />, delta: ticket !== null ? pctChange(ticket, prevTicket) : null, sub: "شاملاً الضريبة" },
            { label: "أكثر ساعة مبيعاً", href: "#when", value: busiest ? <span className="nums">{hourLabel(busiest.hour)}</span> : null, delta: null, sub: busiest ? <T s="بيع فيها {0} في {1}" a={[<Money key="0" minor={busiest.paidMinor} />, countNounGen(busiest.orders, ORDER)]} /> : null },
          ]}
          whenSold={whenSold}
          methods={methods}
          risen={risen}
          fallen={fallen}
          leaks={leaks}
          items={itemsTable}
        />
      </PageShell>
    );
  }

  return (
    <PageShell user={user} width="wide" title="المبيعات" intro="ما يُباع ومتى، وما ارتفع وما انخفض، وما نقص من الإيراد، من طلبات فودكس.">
      {monthTabs}

      <div className="ui-figures mt-5 grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KeyFigure
          icon={ShoppingBag}
          label={`ما دفعه الزبائن في ${formatMonth(month)}`}
          delta={rev ? paidChange : undefined}
          value={rev ? <Money minor={rev.paidMinor} currency /> : <span className="text-xl text-muted">غير معروف</span>}
          sub={rev ? <><T s="شاملاً الضريبة. وبدون الضريبة {0}، وهو إيراد قائمة الدخل.{1}" a={[<strong key="0" className="text-ink"><Money minor={rev.paidMinor - rev.vatMinor} /></strong>, open && paidChange !== null && " والمقارنة حتى أمس، بالأيام نفسها من الشهر السابق."]} /></> : undefined}
          href={`/finance?month=${month}`}
        />
        <KeyFigure
          icon={Utensils}
          label="الطلبات"
          delta={ordersChange ?? undefined}
          value={rev ? <span className="nums">{rev.orders.toLocaleString("en-US")}</span> : <span className="text-xl text-muted">غير معروف</span>}
          sub={rev && ordersPerDay !== null ? (open && same ? <T s="بمعدل {0} يومياً في {1} انتهت." a={[countNoun(ordersPerDay, ORDER), countNounGen(same.days, DAY)]} /> : <T s="في {0}، بمعدل {1} يومياً." a={[countNounGen(rev.coveredDays, DAY), countNoun(ordersPerDay, ORDER)]} />) : undefined}
        />
        <KeyFigure
          icon={CreditCard}
          label="متوسط الطلب"
          delta={ticket !== null ? pctChange(ticket, prevTicket) : undefined}
          value={ticket === null ? <span className="text-xl text-muted">غير معروف</span> : <Money minor={ticket} currency />}
          sub="ما دفعه الزبائن ÷ عدد الطلبات، شاملاً الضريبة."
        />
        <KeyFigure
          icon={Clock}
          label="أكثر ساعة مبيعاً"
          value={busiest ? <span className="nums">{hourLabel(busiest.hour)}</span> : <span className="text-xl text-muted">غير معروف</span>}
          sub={busiest ? <><T s="بيع فيها {0} هذا الشهر في {1}." a={[<Money key="0" minor={busiest.paidMinor} />, countNounGen(busiest.orders, ORDER)]} /></> : undefined}
          href="#when"
        />
      </div>

      <Section title="يوماً بيوم" icon={CalendarDays} hint="ما دفعه الزبائن كل يوم شاملاً الضريبة. مرّر على أي يوم لترى طلباته ومتوسطها.">
        <ColumnChart
          unit="money"
          label="مبيعات الأيام"
          series={[{ name: "ما دفعه الزبائن" }]}
          height={170}
          points={a.days.map((d) => ({
            key: d.day,
            label: String(Number(d.day.slice(8, 10))),
            title: `${formatWeekday(d.day)} ${formatDay(d.day)}`,
            values: [d.paidMinor],
            extra: [
              { label: "الطلبات", value: d.orders.toLocaleString("en-US") },
              ...(d.orders > 0 ? [{ label: "متوسط الطلب", value: formatRiyalsDisplay(Math.round(d.paidMinor / d.orders)) }] : []),
            ],
          }))}
        />
      </Section>

      {/* «متى يُباع؟» قسمٌ واحد: الخريطةُ (اليومُ بساعاته)، وتحتها هامشاها — الساعاتُ مجموعاً والأيّامُ متوسّطاً.
          كانت ثلاثةَ أقسامٍ بعناوينها، اثنان منها قوائمُ أشرطةٍ أفقيّة تكرّر ما في الخريطة. */}
      {whenSold}

      {methods}

      <div className="mt-10 grid grid-cols-[minmax(0,1fr)] gap-x-6 gap-y-10 lg:grid-cols-2">
        {risen}
        {fallen}
      </div>

      {leaks}

      {itemsTable}
    </PageShell>
  );
}

function Mover({ title, icon, items, empty }: { title: string; icon: typeof TrendingUp; items: readonly (ItemRow & { delta: number })[]; empty: string }) {
  return (
    <Section title={title} icon={icon} hint="الفرق بالريال عن الشهر السابق، وفي الشهر الجاري حتى أمس عن الأيام نفسها منه. وتحته ما بيع من الصنف مقابل ما بيع منه حينها.">
      {items.length === 0 ? <p className="rounded-xl border border-line bg-raised px-4 py-3 text-xs text-muted shadow-raised">{empty}</p> : (
        <ul className="divide-y divide-line-soft rounded-2xl border border-line bg-raised px-4 shadow-raised">
          {items.map((i) => (
            <li key={i.key} className="py-2.5 text-[13px]">
              <span className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate" title={i.name}>{i.name}</span>
                <span className="shrink-0 font-bold"><Money minor={i.delta} signed /></span>
              </span>
              {/* الفرقُ بالريال لا يقول سببه: أكوابٌ أقلّ أم سعرٌ تغيّر؟ — الكمّيّتان تقولانه */}
              {i.previousQuantityMilli !== null && (
                <span className="mt-0.5 block text-[11px] text-muted">
                  <T s="بيع {0} مقابل {1}" a={[<span key="0" className="nums">{formatUnits(i.comparedQuantityMilli)}</span>, <span key="1" className="nums">{formatUnits(i.previousQuantityMilli)}</span>]} />
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function Leak({ label, minor, sub }: { label: string; minor: number; sub: string }) {
  return (
    <div className="rounded-2xl border border-line bg-raised p-4 shadow-raised">
      <p className="text-[11px] font-bold text-muted">{label}</p>
      <p className="mt-2 text-lg font-semibold"><Money minor={minor} /></p>
      <p className="mt-1 text-[11px] leading-relaxed text-muted">{sub}</p>
    </div>
  );
}
