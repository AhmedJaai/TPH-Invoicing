import { redirect } from "next/navigation";
import { CalendarRange, Clock, Flame, Moon, Scale } from "lucide-react";
import { HourWorthMap } from "@/components/hour-worth-map";
import { T } from "@/components/i18n/t";
import { Money } from "@/components/money";
import { PageShell } from "@/components/page-shell";
import { Callout, Card, DataTable, EmptyState, KeyFigure, LinkButton, NoAccess, Section, type Column } from "@/components/ui";
import { countNoun, EMPLOYEE } from "@/lib/arabic";
import { formatShare } from "@/lib/finance/format";
import { hourOf, ordersPerStaffHour, type HourWorth, type Stretch } from "@/lib/finance/hour-worth";
import { hourLabel } from "@/lib/finance/sales-heatmap";
import { can } from "@/lib/permissions";
import { formatRange } from "@/lib/riyadh-time";
import { WEEKDAY_LABEL } from "@/lib/sales/weekday-habit";
import { currentUser } from "@/lib/session";
import { loadHourWorth } from "@/services/hour-worth.service";

export const dynamic = "force-dynamic";
const TITLE = "الساعات";
const SHOWN = 4;

const when = (s: Stretch) => `${WEEKDAY_LABEL[s.weekday]} من ${hourLabel(hourOf(s.fromSlot))} إلى ${hourLabel(hourOf(s.toSlot))}`;
const load = (s: Stretch) => (ordersPerStaffHour(s) ?? 0).toFixed(1);

type Row = HourWorth["rows"][number];
const late = (r: Row) => r.cells.filter((c) => c.slot >= 24);
const sum = (cells: Row["cells"], f: (c: Row["cells"][number]) => number) => cells.reduce((t, c) => t + f(c), 0);

/**
 * «الساعات» — أيُّ وقتٍ يدفع أجرَ من يعمل فيه، وأين يُنقل موظّفٌ من هدوءٍ إلى زحام (`lib/finance/hour-worth.ts`).
 * يقرأ رواتبَ الموظّفين فهو لمن يراها وحده.
 */
export default async function HoursPage() {
  const user = await currentUser();
  if (!user) redirect("/login?from=/finance/hours");
  if (!can(user.role, "payroll:view")) return <PageShell user={user} title={TITLE}><NoAccess what="الرواتب" /></PageShell>;
  const v = await loadHourWorth();
  if (!v) {
    return (
      <PageShell user={user} title={TITLE} intro="أي ساعة من ساعات الفتح تدفع أجر من يعمل فيها.">
        <EmptyState icon={Clock} title="لا يُعرف بعد" hint="يحتاج إلى مبيعات من فودكس، وإلى وقت دوام كل موظف وراتبه." action={<LinkButton href="/payroll/employees#shifts" size="sm">اكتب أوقات الدوام</LinkButton>} />
      </PageShell>
    );
  }
  const w = v.worth;
  const lateTotal = w.rows.reduce((s, r) => s + sum(late(r), (c) => c.leftMinor), 0);
  const lateDays = w.rows.filter((r) => sum(late(r), (c) => c.leftMinor) < 0);
  const busiest = w.busy[0];
  const quietest = w.quiet[0];

  const columns: Column<Row>[] = [
    { key: "day", header: "يوم الأسبوع", primary: true, cell: (r) => WEEKDAY_LABEL[r.weekday] },
    { key: "kept", header: "يبقى من مبيعاته", numeric: true, cell: (r) => <Money minor={r.keptMinor} /> },
    { key: "wage", header: "أجور من يعمل", numeric: true, cell: (r) => <Money minor={r.wageMinor} /> },
    { key: "late", header: "منها بعد 12 ليلاً", numeric: true, cell: (r) => <Money minor={sum(late(r), (c) => c.leftMinor)} signed /> },
    { key: "left", header: "يبقى بعد الأجور", numeric: true, headline: true, cell: (r) => <Money minor={r.leftMinor} /> },
  ];

  return (
    <PageShell user={user} width="wide" title={TITLE} intro="ما يبقى من مبيعات كل ساعة بعد مكوّناتها وأجر من يعمل فيها، في أسبوع معتاد.">
      <div className="ui-figures grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <KeyFigure icon={Scale} label="ساعات لا تدفع أجرها" tone={w.weak.length > 0 ? "warn" : "ok"}
          value={w.weak.length === 0 ? "لا شيء" : <span className="text-xl leading-snug sm:text-2xl">{when(w.weak[0])}</span>}
          sub={w.weak.length === 0
            ? "كل وقت مفتوح يبقى منه شيء بعد أجر من يعمل فيه."
            : <T s="يبقى من مبيعاتها {0} وأجر من فيها {1}. {2}" a={[<Money key="0" minor={w.weak[0].keptMinor} />, <Money key="1" minor={w.weak[0].wageMinor} />, w.weak.length > 1 ? `ومثلها: ${w.weak.slice(1, SHOWN).map(when).join("، ")}.` : "وما عداها يدفع أجره."]} />} />
        <KeyFigure icon={Moon} label="بعد 12 ليلاً، في الأسبوع" tone={lateTotal < 0 ? "warn" : undefined} value={<Money minor={lateTotal} currency signed />}
          sub={lateDays.length === 0 ? "يبقى بعد أجر من يعمل، وكل ليلة منها تدفع أجرها." : `يبقى بعد أجر من يعمل. ولا تدفع أجرها: ${lateDays.map((r) => WEEKDAY_LABEL[r.weekday]).join("، ")}.`} />
        {busiest && quietest && (
          <KeyFigure icon={Flame} label="بين أزحم وقت وأهدئه" value={<span className="nums"><T s="{0} مقابل {1}" a={[load(busiest), load(quietest)]} /></span>}
            sub={<T s="طلبات الموظف الواحد في الساعة: {0}، مقابل {1} وفيه أكثر من موظف." a={[<strong key="0" className="text-ink">{when(busiest)}</strong>, <strong key="1" className="text-ink">{when(quietest)}</strong>]} />} />
        )}
      </div>

      <Section title="الأسبوع ساعة بساعة" icon={CalendarRange} hint="اللون يشتد كلما بقي من الساعة أكثر بعد أجر من يعمل فيها، والأحمر ساعة لا تدفع أجرها. وفي «طلبات الموظف» يشتد حيث يزدحم العمل على من فيه.">
        <HourWorthMap worth={w} />
      </Section>

      <div className="mt-10 grid grid-cols-[minmax(0,1fr)] gap-x-6 gap-y-10 lg:grid-cols-2">
        <Section title="أزحم وقت في كل يوم" icon={Flame} hint="ساعتان متصلتان يحمل فيهما الموظف أكثر الطلبات. هنا يتأخر الطلب ويذهب الزبون.">
          <LoadList items={w.busy.slice(0, SHOWN)} />
        </Section>
        <Section title="أهدأ وقت وفيه أكثر من موظف" icon={Clock} hint="من هذه الأوقات تنقل موظفاً إلى وقت أزحم. لا يظهر هنا وقت فيه موظف واحد لأنه لازم ليُفتح المقهى.">
          <LoadList items={w.quiet.slice(0, SHOWN)} />
        </Section>
      </div>

      <Section title="يوماً بيوم" icon={CalendarRange} hint="مجموع ساعات اليوم. وما بعد 12 ليلاً يُحسب من اليوم الذي قبله، كما في فودكس.">
        <DataTable columns={columns} rows={w.rows} keyOf={(r) => String(r.weekday)} />
      </Section>

      <Callout tone="info" className="mt-6" title="قبل أن تغلق ساعة أو تنقل موظفاً">
        <ul className="list-disc space-y-1 ps-4">
          <li>الأجر مدفوع على أي حال. إغلاق ساعة لا يوفّر راتباً إلا إن نقلت من فيها إلى وقت أزحم أو قصّرت دوامه.</li>
          <li><T s="من كل ريال يدفعه الزبون يبقى {0} بعد الضريبة والمكوّنات ورسوم الشبكة. والإيجار خارج الحساب لأنه يُدفع فُتح المقهى أو أُغلق." a={[formatShare(v.keepOfPaidBp)]} /></li>
          <li><T s="المبيعات متوسط {0}، والدوام كما هو في الجدول اليوم." a={[<bdi key="0">{formatRange(v.from, v.to)}</bdi>]} />{v.offSchedule > 0 && <> <T s="و{0} بلا وقت في الجدول، أجرهم {1} في الأسبوع لا يُحمَل على ساعة." a={[countNoun(v.offSchedule, EMPLOYEE), <Money key="1" minor={w.offScheduleMinor} />]} /></>}</li>
        </ul>
        <p className="mt-3 flex flex-wrap gap-2"><LinkButton href="/payroll/employees#shifts" size="sm">غيّر الدوام</LinkButton><LinkButton href="/finance/growth#experiments" size="sm" variant="quiet">سجّل التغيير تجربة</LinkButton></p>
      </Callout>
    </PageShell>
  );
}

function LoadList({ items }: { items: readonly Stretch[] }) {
  if (items.length === 0) return <p className="text-xs text-muted">لا وقت كهذا في الجدول.</p>;
  return (
    <Card padded={false}>
      <ul className="divide-y divide-line-soft">
        {items.map((s) => (
          <li key={`${s.weekday}:${s.fromSlot}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-4 py-2.5 text-[13px]">
            <span className="font-bold">{when(s)}</span>
            <span className="text-ink-soft"><T s="{0} طلب لكل موظف في الساعة، و{1}" a={[<strong key="0" className="nums text-ink">{load(s)}</strong>, countNoun(Math.round(s.staffMinutes / 120), EMPLOYEE)]} /></span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
