import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarCheck, CalendarRange, CheckCircle2, CircleAlert, CircleDashed, Clock3, Landmark, PackageCheck, Percent, Truck, Wallet } from "lucide-react";
import { MaybeMoney } from "@/components/finance-bits";
import { T } from "@/components/i18n/t";
import { Money } from "@/components/money";
import { PageShell } from "@/components/page-shell";
import { Badge, Card, DataTable, EmptyState, KeyFigure, LinkButton, NoAccess, Section, type Column } from "@/components/ui";
import { countNounGen, SUPPLIER } from "@/lib/arabic";
import { untilWords, type StepState, type YearMonth, type YearStep } from "@/lib/finance/year-close";
import { can } from "@/lib/permissions";
import { formatDay, formatMonth, todayInRiyadh } from "@/lib/riyadh-time";
import { currentUser } from "@/lib/session";
import { loadYearClose } from "@/services/year-close.service";

export const dynamic = "force-dynamic";
const TITLE = "إقفال السنة";

const STEP_ICON: Record<StepState, typeof Clock3> = { DONE: CheckCircle2, NOW: CircleAlert, LATER: CircleDashed, LATE: CircleAlert };
const STEP_TONE: Record<StepState, string> = { DONE: "text-ok", NOW: "text-warn", LATER: "text-muted", LATE: "text-danger" };

const monthColumns: Column<YearMonth>[] = [
  { key: "month", header: "الشهر", primary: true, cell: (m) => <>{formatMonth(m.month)}{!m.closed && <span className="ms-2 inline-block"><Badge tone="warn">{m.open ? "حتى اليوم" : "لم يُقفل"}</Badge></span>}{m.gap && <span className="block max-w-64 text-[11px] font-normal text-muted">{m.gap}</span>}</> },
  { key: "revenue", header: "الإيراد بلا ضريبة", numeric: true, cell: (m) => <MaybeMoney minor={m.revenueMinor} /> },
  { key: "cogs", header: "تكلفة ما بيع", numeric: true, cell: (m) => <MaybeMoney minor={m.cogsMinor} /> },
  { key: "opex", header: "مصاريف المقهى", numeric: true, cell: (m) => <Money minor={m.opexMinor} /> },
  { key: "profit", header: "الربح قبل تحويلاتك", numeric: true, headline: true, cell: (m) => <MaybeMoney minor={m.profitMinor} /> },
  { key: "owner", header: "تحويلاتك لحسابك", numeric: true, cell: (m) => <Money minor={m.ownerMinor} /> },
  { key: "after", header: "الباقي بعدها", numeric: true, cell: (m) => <MaybeMoney minor={m.profitMinor === null ? null : m.profitMinor - m.ownerMinor} /> },
];

/**
 * إقفالُ السنة — ما يُعمل ليلةَ آخر السنة وبعدها بمواعيده، وكم كانت السنة، وبمَ تبدأ التي بعدها
 * (`lib/finance/year-close.ts`). قراءةٌ فوق الدفاتر: لا يُنشئ قيداً ولا يغيّر رقماً.
 */
export default async function YearClosePage({ searchParams }: { searchParams: Promise<{ y?: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/login?from=/close/year");
  if (!can(user.role, "month:close")) return <PageShell user={user} title={TITLE}><NoAccess what="إقفال السنة" /></PageShell>;

  const q = await searchParams;
  const v = await loadYearClose(q.y && /^20\d{2}$/.test(q.y) ? Number(q.y) : undefined);
  if (!v) {
    return (
      <PageShell user={user} title={TITLE}>
        <EmptyState icon={CalendarCheck} title="لا توجد سنة فيها مبيعات بعد" hint="تظهر هنا أرقام السنة حين تُقرأ مبيعاتها من فودكس." action={<LinkButton href="/money/foodics" size="sm">افتح فودكس</LinkButton>} />
      </PageShell>
    );
  }
  const today = todayInRiyadh();
  const t = v.totals;
  const b = v.balances;
  const first = v.months[v.months.length - 1].month;
  const left = v.steps.filter((s) => s.state !== "DONE").length;

  return (
    <PageShell user={user} width="wide" title={`${TITLE} ${v.year}`} intro="ما تعمله ليلة آخر السنة وبعدها، وكم كانت سنتك، وبماذا تبدأ السنة الجديدة."
      actions={v.years.length > 1 ? <span className="flex flex-wrap gap-2">{v.years.map((y) => <LinkButton key={y} href={`/close/year?y=${y}`} size="sm" variant={y === v.year ? "primary" : "quiet"}>{y}</LinkButton>)}</span> : undefined}>
      <div className="ui-figures grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <KeyFigure icon={CalendarRange} label={v.over ? "ربح السنة قبل تحويلاتك" : "ربح السنة حتى اليوم، قبل تحويلاتك"} tone={t.profitMinor < 0 ? "danger" : undefined}
          value={<Money minor={t.profitMinor} currency signed />}
          sub={<T s="بعد الرواتب وكل مصاريف المقهى، من إيراد {0} بلا ضريبة، {1}." a={[<Money key="0" minor={t.revenueMinor} />, `${formatMonth(first)} إلى ${formatMonth(v.months[0].month)}`]} />} />
        <KeyFigure icon={Wallet} label="ما أخذته منها" value={<Money minor={t.ownerMinor + b.dividendMinor} currency />}
          sub={<>
            {b.dividendMinor > 0 ? <T s="تحويلات لحسابك {0}، وتوزيع أرباح {1}." a={[<Money key="0" minor={t.ownerMinor} />, <Money key="1" minor={b.dividendMinor} />]} /> : "تحويلاتك لحسابك كما هي في كشف البنك."}
            {b.dividendLeftMinor > 0 && <span className="block"><T s="وباقي التوزيع {0} لم يظهر في كشف البنك بعد." a={[<Money key="0" minor={b.dividendLeftMinor} />]} /></span>}
          </>} />
        <KeyFigure icon={Landmark} label="بقي بعد تحويلاتك" tone={t.afterOwnerMinor < 0 ? "danger" : undefined} value={<Money minor={t.afterOwnerMinor} currency signed />}
          sub={t.unknown.length > 0 ? <T s="بلا {0}، لأن إيراده أو تكلفته غير معروفة." a={[t.unknown.map(formatMonth).join("، ")]} /> : "بعد كل مصاريف المقهى وقبل توزيع الأرباح."} />
      </div>

      <Section title="ما يلزم لإقفالها" icon={CalendarCheck} count={left || undefined} hint="حال كل خطوة من الدفاتر نفسها، فلا تحتاج أن تعلّم عليها. وتظهر الخطوة في «يحتاج قرارك» حين يحين يومها.">
        <Card padded={false}>
          <ol className="divide-y divide-line-soft">{v.steps.map((s) => <Step key={s.id} s={s} today={today} />)}</ol>
        </Card>
      </Section>

      <Section title="السنة شهراً بشهر" icon={CalendarRange} hint="الأرقام من قائمة دخل كل شهر. اضغط الشهر لترى ما كوّنه.">
        <DataTable columns={monthColumns} rows={v.months} keyOf={(m) => m.month} hrefOf={(m) => `/finance?month=${m.month}`} />
        <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-3 rounded-2xl border border-line bg-raised px-4 py-3 text-[13px] shadow-raised sm:grid-cols-3 lg:grid-cols-6">
          {([["الإيراد", t.revenueMinor], ["تكلفة ما بيع", t.cogsMinor], ["مصاريف المقهى", t.opexMinor], ["الربح قبل تحويلاتك", t.profitMinor], ["تحويلاتك", t.ownerMinor], ["الباقي بعدها", t.afterOwnerMinor]] as const).map(([label, minor]) => (
            <div key={label} className="min-w-0"><dt className="text-[11px] font-bold text-muted">{label}</dt><dd className="mt-0.5 font-bold"><Money minor={minor} /></dd></div>
          ))}
        </dl>
        {!first.endsWith("-01") && <p className="mt-2 text-[11px] text-ink-soft"><T s="تبدأ من {0}، أول شهر قُرئت مبيعاته. ما بيع قبله ليس في هذه الأرقام، فأخبر محاسبك به." a={[formatMonth(first)]} /></p>}
        {t.unknown.length > 0 && <p className="mt-2 text-[11px] text-ink-soft"><T s="المجموع بلا {0}: لا يُعرف إيراده أو تكلفته، فلا يُحسب صفراً." a={[t.unknown.map(formatMonth).join("، ")]} /></p>}
      </Section>

      <div className="mt-10 grid grid-cols-[minmax(0,1fr)] gap-x-6 gap-y-10 lg:grid-cols-2">
        <Section title={v.over ? `ما بدأت به سنة ${v.year + 1}` : `ما ستبدأ به سنة ${v.year + 1}`} icon={PackageCheck} hint={v.over ? "أرصدة آخر يوم في السنة. وما لم يصل كشفه أو جرده بعد فبتاريخه المكتوب تحته." : "أرصدة اليوم. تثبت على آخر يوم في السنة بعد أن تنتهي."}>
          <Card padded={false}>
            <ul className="divide-y divide-line-soft text-[13px]">
              <Row icon={Truck} href="/suppliers?view=owed" label="عليك للمورّدين" sub={b.owedSuppliers > 0 ? `عند ${countNounGen(b.owedSuppliers, SUPPLIER)}` : null} minor={b.owedMinor} />
              {b.creditMinor > 0 && <Row icon={Truck} href="/suppliers" label="لك عند المورّدين" sub="دفعته ولم تصل فاتورته" minor={b.creditMinor} />}
              <Row icon={PackageCheck} href="/finance/stock" label="المخزون بسعر شرائه" sub={b.stockDay ? `بجرد ${formatDay(b.stockDay)}` : "لا جرد يُعرف منه"} minor={b.stockMinor} />
              <Row icon={Landmark} href="/bank" label="رصيد البنك" sub={b.bankDay ? `في ${formatDay(b.bankDay)}` : "لا كشف يُعرف منه"} minor={b.bankMinor} />
            </ul>
          </Card>
        </Section>
        <Section title="ضريبة السنة" icon={Percent} hint="كما سجّلت تقديمها للهيئة ربعاً بربع.">
          <Card padded={false}>
            <ul className="divide-y divide-line-soft text-[13px]">
              {v.vat.map((x) => (
                <li key={x.label}>
                  <Link href={`/close/vat?period=${x.quarter.year}-Q${x.quarter.quarter}`} className="flex min-h-11 items-center justify-between gap-4 px-4 py-2.5 hover:bg-sunken/60">
                    <span className="min-w-0"><span className="font-bold">{x.label}</span><span className="block text-[11px] text-muted">{x.filing ? `قُدّم ${formatDay(x.filing.filedOn)}` : "لم يُسجَّل تقديمه"}</span></span>
                    {x.filing ? <Money minor={x.filing.netMinor} /> : <span className="text-[12px] text-muted">—</span>}
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
          <p className="mt-2 text-[11px] leading-relaxed text-muted">الزكاة يحسبها محاسبك من هذه الأرقام ومن رأس المال، ولا يحسبها النظام.</p>
        </Section>
      </div>
    </PageShell>
  );
}

function Step({ s, today }: { s: YearStep; today: string }) {
  const Icon = STEP_ICON[s.state];
  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-2 px-4 py-3">
      <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${STEP_TONE[s.state]}`} strokeWidth={2} aria-hidden />
      <div className="min-w-0 flex-1 basis-56">
        <p className={`text-[13px] font-bold ${s.state === "DONE" ? "text-ink-soft" : ""}`}>{s.title}</p>
        {s.state !== "DONE" && <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">{s.why}</p>}
        {s.found && <p className="mt-0.5 text-[11px] text-muted"><bdi>{s.found}</bdi></p>}
      </div>
      <div className="flex items-center gap-3">
        <span className={`text-xs font-bold ${STEP_TONE[s.state]}`}>
          {s.state === "DONE" ? "تمّ" : s.state === "LATE" ? <T s="فات موعده {0}" a={[formatDay(s.by)]} /> : s.state === "LATER" ? untilWords(today, s.from) : <T s="حتى {0}" a={[formatDay(s.by)]} />}
        </span>
        {(s.state === "NOW" || s.state === "LATE") && <LinkButton href={s.href} size="sm">{s.action}</LinkButton>}
      </div>
    </li>
  );
}

function Row({ icon: Icon, href, label, sub, minor }: { icon: typeof Truck; href: string; label: string; sub: string | null; minor: number | null }) {
  return (
    <li>
      <Link href={href} className="flex min-h-11 items-center gap-3 px-4 py-2.5 hover:bg-sunken/60">
        <Icon className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} aria-hidden />
        <span className="min-w-0 flex-1"><span className="font-bold">{label}</span>{sub && <span className="block text-[11px] text-muted">{sub}</span>}</span>
        <MaybeMoney minor={minor} />
      </Link>
    </li>
  );
}
