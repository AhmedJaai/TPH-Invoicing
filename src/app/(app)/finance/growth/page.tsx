import { redirect } from "next/navigation";
import { FlaskConical, Layers, Receipt, ShoppingBag, Timer, TrendingUp } from "lucide-react";
import { ColumnChart } from "@/components/column-chart";
import { ExperimentCard, NoticedCard } from "@/components/growth/experiment-card";
import { ExperimentForm } from "@/components/growth/experiment-form";
import { MarketSection } from "@/components/growth/market-section";
import { TrendHeadline, Versus, weekPoints } from "@/components/growth/trend-card";
import { WhereGrid } from "@/components/growth/where-grid";
import { T } from "@/components/i18n/t";
import { Money } from "@/components/money";
import { PageShell } from "@/components/page-shell";
import { Badge, DataTable, EmptyState, KeyFigure, LinkButton, NoAccess, Section, StatGrid, type Column } from "@/components/ui";
import { countNounGen, type NounForms } from "@/lib/arabic";
import { formatUnits } from "@/lib/finance/format";
import { formatDuration } from "@/lib/finance/performance";
import { DAYPARTS, changeBp } from "@/lib/growth/cube";
import { mainSegments, ticketOf, type Trend, type Window } from "@/lib/growth/trend";
import { waitSentence } from "@/lib/growth/wait";
import { causeOf, latestLine, whereOf } from "@/lib/growth/words";
import { can } from "@/lib/permissions";
import { formatDay } from "@/lib/riyadh-time";
import { currentUser } from "@/lib/session";
import { loadGrowth, type ItemMove, type NewItem } from "@/services/growth.service";
import { MARKET_SOURCE_URL, loadMarketOnce } from "@/services/market.service";

export const dynamic = "force-dynamic";

const TIME: NounForms = { one: "وقت واحد", two: "وقتان", few: "أوقات", many: "وقتاً" };

/** خمسةُ أصنافٍ في سطورٍ متجاورة: الاسمُ، وما بِيع بدل ما كان، والفرقُ بالريال. */
function Moves({ title, items }: { title: string; items: readonly ItemMove[] }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-raised shadow-raised">
      <h3 className="border-b border-line px-4 py-2.5 text-xs font-bold text-muted sm:px-5">{title}</h3>
      <ul>
        {items.map((i) => (
          <li key={i.key} className="flex items-center justify-between gap-4 border-b border-line-soft px-4 py-2.5 last:border-b-0 sm:px-5">
            <span className="min-w-0">
              <span className="block break-words text-[13px] font-bold leading-snug">{i.name}</span>
              <span className="mt-0.5 block text-[11px] text-muted"><T s="بِيع {0} بدل {1}" a={[<span key="0" className="nums">{formatUnits(i.nowMilli)}</span>, <span key="1" className="nums">{formatUnits(i.beforeMilli)}</span>]} /></span>
            </span>
            <bdi dir="ltr" className={`shrink-0 text-[13px] font-bold ${i.deltaMinor < 0 ? "text-danger" : "text-ok"}`}>{i.deltaMinor > 0 && <span className="nums">+</span>}<Money minor={i.deltaMinor} /></bdi>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** «يثبت أم يخفت؟» — آخرُ أسبوعين مقابل أوّل أسبوعين. */
function fate(i: NewItem) {
  if (i.lastWeeklyMilli === null) return <Badge tone="info">ما زال في أسابيعه الأولى</Badge>;
  if (i.lastWeeklyMilli === 0) return i.sinceMilli > 0 ? <Badge tone="info">غاب ثم عاد هذا الأسبوع</Badge> : <Badge>توقف بيعه</Badge>;
  const bp = changeBp(i.lastWeeklyMilli, i.firstWeeklyMilli) ?? 0;
  if (bp <= -5_000) return <Badge tone="danger">يخفت</Badge>;
  return bp >= 2_000 ? <Badge tone="ok">يكبر</Badge> : <Badge>ثابت</Badge>;
}

const newColumns: Column<NewItem>[] = [
  { key: "name", header: "الصنف", primary: true, cell: (i) => <span className="break-words font-bold">{i.name}</span> },
  { key: "since", header: "أول بيع", meta: true, cell: (i) => formatDay(i.firstDay) },
  { key: "fate", header: "الحال", meta: true, cell: fate },
  { key: "total", header: "بِيع منه", numeric: true, cell: (i) => <span className="nums">{formatUnits(i.totalMilli)}</span> },
  { key: "sales", header: "المبيعات", numeric: true, cell: (i) => <Money minor={i.totalMinor} /> },
  { key: "weekly", header: "في الأسبوع", numeric: true, cell: (i) => (i.lastWeeklyMilli === null
    ? <span className="nums font-bold">{formatUnits(i.firstWeeklyMilli)}</span>
    : <><span className="nums font-bold">{formatUnits(i.lastWeeklyMilli)}</span> <span className="text-[11px] text-muted"><T s="بدأ بـ{0}" a={[<span key="0" className="nums">{formatUnits(i.firstWeeklyMilli)}</span>]} /></span></>) },
];

const perDay = (w: Window) => (w.openDays > 0 ? Math.round(w.orders / w.openDays) : 0);
const pct = (now: number | null, before: number | null) => (now === null || before === null ? null : ((changeBp(now, before) ?? 0) / 100));

/** أكبرُ موضعٍ نقص — تُفتح به تجربةٌ مملوءةُ الوقت. */
function worstScope(t: Trend) {
  const s = t.deltaMinor < 0 ? mainSegments(t)[0] : undefined;
  const part = s && DAYPARTS.find((p) => p.id === s.daypart);
  if (!s || !part) return undefined;
  const rest = [0, 1, 2, 3, 4, 5, 6].filter((d) => !t.peakWeekdays.includes(d));
  return { label: s.label, scope: { weekdays: s.peak ? [...t.peakWeekdays] : rest, hourFrom: part.from, hourTo: part.to % 24 } };
}

/**
 * النموّ — «هل أبيع أكثر أم أقلّ؟ أين ذهب الفرق؟ وهل نفع ما جرّبته؟».
 *
 * كلُّ شاشةٍ كانت تقارن بالأسبوع الماضي، فأسبوعٌ أقلُّ من سابقه بقليل لا يُقال، وعشرةٌ منها شهرٌ
 * ضائع. فهنا أربعةُ أسابيع بأربعة، وأفضلُ ما بلغه المقهى شاهداً، والفرقُ موزّعٌ على أوقاته كلِّها،
 * ثمّ ما غُيّر وأثرُه. قراءةٌ فوق طلبات فودكس: لا قيدَ يُنشأ ولا سببَ يُخترع.
 */
export default async function GrowthPage() {
  const user = await currentUser();
  if (!user) redirect("/login?from=/finance/growth");
  if (!can(user.role, "amounts:view")) {
    return <PageShell user={user} title="النموّ"><NoAccess what="تحليل المبيعات" /></PageShell>;
  }
  const [g, market] = await Promise.all([loadGrowth(), loadMarketOnce()]);
  if (!g) {
    return (
      <PageShell user={user} title="النموّ" intro="هل تبيع أكثر أم أقل، وأين الفرق، وهل نفع ما جرّبته.">
        <EmptyState icon={TrendingUp} title="لا تكفي المبيعات المقروءة للمقارنة بعد." hint="تحتاج المقارنة إلى ثمانية أسابيع كاملة من طلبات فودكس." action={<LinkButton href="/finance/sales" size="sm">افتح المبيعات</LinkButton>} />
      </PageShell>
    );
  }

  const { trend: t, vitals: v } = g;
  const canEdit = can(user.role, "growth:edit");
  const cause = causeOf(t);
  const latest = latestLine(t);
  const where = whereOf(t);
  const main = mainSegments(t).length;
  const slower = waitSentence(t, g.wait);
  const worst = worstScope(t);
  const isBest = t.best.from === t.now.from;
  const ticket = { now: ticketOf(t.now), before: ticketOf(t.before), best: ticketOf(t.best) };

  return (
    <PageShell user={user} title="النموّ" intro="هل تبيع أكثر أم أقل، وأين الفرق، وهل نفع ما جرّبته.">
      <section aria-label="حال المبيعات" className="ui-lead rounded-2xl border border-line bg-raised p-4 shadow-raised sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-x-10 gap-y-5">
          <div className="min-w-0 max-w-xl flex-1 basis-72">
            <TrendHeadline trend={t} />
            {latest && <p className="mt-3 text-[13px] font-bold leading-relaxed">{latest}</p>}
            {cause && <p className="mt-3 text-[13px] leading-relaxed text-ink-soft">{cause}</p>}
          </div>
          <dl className="grid flex-1 basis-80 grid-cols-1 gap-x-8 gap-y-4 @container sm:grid-cols-2">
            <Versus label="عن الأسابيع الأربعة قبلها" minor={t.deltaMinor} bp={t.deltaBp} window={t.before} />
            {!isBest && <Versus label="عن أفضل أربعة أسابيع" minor={t.vsBestMinor} bp={t.vsBestBp} window={t.best} />}
          </dl>
        </div>
        <div className="mt-6">
          <ColumnChart unit="money" label="مبيعات كل أسبوع" series={[{ name: "ما دفعه الزبائن" }]} points={weekPoints(t.weeks)} height={190} framed={false} />
        </div>
      </section>

      <Section
        title={t.deltaMinor < 0 ? "أين نقصت" : t.deltaMinor > 0 ? "أين زادت" : "أوقات اليوم"}
        hint="كل خانة هي الفرق بين آخر أربعة أسابيع والأربعة التي قبلها، ومجموع الخانات هو الفرق المكتوب أعلى الصفحة."
      >
        {where && (
          <p className="mb-3 text-[13px] leading-relaxed text-ink-soft">
            <T s="معظم الفرق في {0}: {1}." a={[countNounGen(main, TIME), where]} />
          </p>
        )}
        <WhereGrid trend={t} />
        {slower && <p className="mt-3 text-[13px] leading-relaxed text-ink-soft">{slower}</p>}
        <p className="mt-3 text-xs leading-relaxed text-muted">الأرقام تقول أين ومتى، ولا تقول لماذا.</p>
      </Section>

      {market && <MarketSection view={market} sourceUrl={MARKET_SOURCE_URL} />}

      <Section
        id="experiments"
        title="ما جرّبته، وهل نفع"
        hint="يُقارن الوقت نفسه قبل التغيير وبعده، ثم يُطرح ما جرى لباقي المقهى، ثم يُقارن الفرق بالتذبذب المعتاد. والأرقام مبيعات لا ربح: تكلفة المواد وساعات الموظفين ليست منها، وبعض الزبائن ربما انتقل من ساعة إلى أخرى."
        action={canEdit ? <ExperimentForm label="سجّل تجربة" size="sm" variant={worst ? "secondary" : "primary"} /> : undefined}
      >
        {worst && canEdit && g.experiments.every((e) => e.decision !== null || e.endedOn !== null) && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent-line bg-accent-soft/60 px-4 py-3.5 sm:px-5">
            <p className="min-w-0 flex-1 basis-64 text-[13px] leading-relaxed">
              <T s="أكبر نقص في {0}. غيّر شيئاً واحداً في هذا الوقت، وسجّله اليوم، ويقول لك النظام بعد أسبوعين هل نفع." a={[<strong key="0">{worst.label}</strong>]} />
            </p>
            <ExperimentForm label="جرّب في هذا الوقت" size="sm" initial={worst.scope} />
          </div>
        )}
        {g.experiments.length + g.noticed.length === 0 ? (
          <EmptyState compact icon={FlaskConical} title="لم تُسجَّل تجربة بعد." hint="عرض، أو صنف، أو ساعات جديدة: سجّل ما غيّرته ومتى، ويقيس النظام أثره على المبيعات." />
        ) : (
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-3">
            {g.noticed.map((n) => <NoticedCard key={`${n.startedOn}:${n.scope.weekdays.join()}:${n.scope.hourFrom}`} n={n} canEdit={canEdit} />)}
            {g.experiments.map((e) => <ExperimentCard key={e.id} e={e} canEdit={canEdit} />)}
          </ul>
        )}
      </Section>

      <Section title="كيف يطلب الزبائن" hint="آخر أربعة أسابيع، والنسبة عن الأربعة التي قبلها.">
        <StatGrid>
          <KeyFigure icon={ShoppingBag} label="الطلبات في اليوم" value={<span className="nums">{perDay(t.now)}</span>} delta={pct(perDay(t.now), perDay(t.before))} sub={<T s="كانت {0}، وفي أفضل أربعة أسابيع {1}" a={[<span key="0" className="nums">{perDay(t.before)}</span>, <span key="1" className="nums">{perDay(t.best)}</span>]} />} />
          <KeyFigure icon={Receipt} label="متوسط الطلب" value={ticket.now === null ? "غير معروف" : <Money minor={ticket.now} />} delta={pct(ticket.now, ticket.before)} sub={ticket.before !== null && ticket.best !== null ? <T s="كان {0}، وفي أفضل أربعة أسابيع {1}" a={[<Money key="0" minor={ticket.before} />, <Money key="1" minor={ticket.best} />]} /> : undefined} />
          <KeyFigure icon={Layers} label="الأصناف في الطلب" value={<Items milli={v.now.itemsPerOrderMilli} />} delta={pct(v.now.itemsPerOrderMilli, v.before.itemsPerOrderMilli)} sub={<T s="كانت {0}، وفي أفضل أربعة أسابيع {1}" a={[<Items key="0" milli={v.before.itemsPerOrderMilli} />, <Items key="1" milli={v.best.itemsPerOrderMilli} />]} />} />
          <KeyFigure icon={Timer} label="انتظار أبطأ الطلبات" value={<Wait sec={v.now.slowTenthSec} />} delta={pct(v.now.slowTenthSec, v.before.slowTenthSec)} tone={v.now.slowTenthSec !== null && v.before.slowTenthSec !== null && v.now.slowTenthSec > v.before.slowTenthSec * 1.15 ? "warn" : undefined} sub={<><T s="طلب من كل عشرة ينتظر أكثر من هذا. كان {0}، وفي أفضل أربعة أسابيع {1}" a={[<Wait key="0" sec={v.before.slowTenthSec} />, <Wait key="1" sec={v.best.slowTenthSec} />]} />{g.wait.worst && <> · <T s="أكثر ما زاد في وقت {0}: من {1} إلى {2}" a={[g.wait.worst.label, <Wait key="1" sec={g.wait.worst.beforeSec} />, <Wait key="2" sec={g.wait.worst.nowSec} />]} /></>}</>} href="/finance/performance#speed" />
        </StatGrid>
      </Section>

      {g.newItems.length > 0 && (
        <Section title="الأصناف الجديدة" count={g.newItems.length} hint="ما بِيع لأول مرة في آخر عشرة أسابيع. المبيعات بأسعار القائمة قبل الخصم.">
          <DataTable columns={newColumns} rows={g.newItems} keyOf={(i) => i.key} />
        </Section>
      )}

      {g.fell.length + g.rose.length > 0 && (
        <Section title="أكثر الأصناف تغيّراً" hint="آخر أربعة أسابيع مقابل الأربعة التي قبلها، بأسعار القائمة قبل الخصم.">
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
            {g.fell.length > 0 && <Moves title="أكثر ما نقص" items={g.fell} />}
            {g.rose.length > 0 && <Moves title="أكثر ما زاد" items={g.rose} />}
          </div>
        </Section>
      )}
    </PageShell>
  );
}

/** «1.85» — خانتان تكفيان. */
function Items({ milli }: { milli: number | null }) {
  return milli === null ? <>غير معروف</> : <span className="nums">{formatUnits(Math.round(milli / 10) * 10)}</span>;
}

function Wait({ sec }: { sec: number | null }) {
  return sec === null ? <>غير معروف</> : <span className="whitespace-nowrap">{formatDuration(sec)}</span>;
}
