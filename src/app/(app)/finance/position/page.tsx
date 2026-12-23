import { Fragment } from "react";
import { TOTAL_ROUNDING_TOLERANCE_MINOR } from "@/lib/money";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Banknote, CalendarClock, ChevronLeft, HandCoins, Info, Landmark, Receipt } from "lucide-react";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { vatCashNote } from "@/lib/cash-outlook";
import { PageShell } from "@/components/page-shell";
import { Money } from "@/components/money";
import { MaybeMoney } from "@/components/finance-bits";
import { BarList, Callout, DataTable, KeyFigure, LinkButton, NoAccess, Section, type Column } from "@/components/ui";
import { DAY, SUPPLIER, countNoun, countNounGen } from "@/lib/arabic";
import { daysSinceRiyadh, formatDay, formatMonth, isoDay } from "@/lib/riyadh-time";
import { loadStartState } from "@/services/start.service";
import { loadFinancePosition, TILL_SMALL_MINOR, type TillRow } from "@/services/finance-position.service";
import { loadFinanceAttentionFacts, tillSignalKey } from "@/services/finance-attention.service";
import { SignalControls } from "@/components/signal-controls";
import { T } from "@/components/i18n/t";
import { CashCustodyChoice } from "@/components/cash-custody";
import { loadCashCustody } from "@/services/app-settings.service";
import { loadCashOutlook } from "@/services/cash-outlook.service";
import { loadCashNeed } from "@/services/cash-need.service";
import { CashNeedPanel } from "@/components/cash-need";

export const dynamic = "force-dynamic";

const tillColumns: Column<TillRow>[] = [
  { key: "day", header: "اليوم", primary: true, cell: (t) => <bdi>{formatDay(t.day)}</bdi> },
  { key: "who", header: "فتحه", cell: (t) => t.userName ?? "—", secondary: true },
  { key: "expected", header: "المتوقع في الدرج", numeric: true, cell: (t) => <MaybeMoney minor={t.expectedMinor} /> },
  { key: "counted", header: "المعدود", numeric: true, cell: (t) => (!t.closed ? <span className="text-[11px] text-muted">لم يُقفل</span> : <MaybeMoney minor={t.countedMinor} />) },
  {
    key: "variance", header: "الفرق", numeric: true,
    cell: (t) => {
      if (!t.closed || t.varianceMinor === null) return <span className="text-[11px] text-muted">—</span>;
      /* أُقفل بلا عدّ: المعدودُ صفرٌ والمتوقَّعُ مال — «لم يُعَدّ» لا نقص */
      if (t.countedMinor === 0 && (t.expectedMinor ?? 0) > 0) return <span className="text-[11px] font-bold text-warn">أُقفل بلا عدّ</span>;
      /* «فكّة» كانت تُقال فوق فرقٍ صفر وفوق سبعة عشر ريالاً معاً — المطابقُ يُسمّى، والصغيرُ يُرى رقمُه خافتاً */
      if (t.varianceMinor === 0) return <span className="text-[11px] text-ok">مطابق</span>;
      if (Math.abs(t.varianceMinor) < TILL_SMALL_MINOR) return <span className="text-muted"><Money minor={t.varianceMinor} signed /> <span className="text-[11px]">فكّة</span></span>;
      return <Money minor={t.varianceMinor} signed />;
    },
  },
];

/**
 * الوضعُ الآن — «كم عندي، كم عليّ، وما الذي يحلّ؟» في شاشةٍ واحدة.
 * كلُّ رقمٍ من مصدره القائم (`finance-position.service.ts`) ويفتح صفحتَه.
 */
export default async function FinancePositionPage() {
  const user = await currentUser();
  if (!user) redirect("/login?from=/finance/position");
  if (!can(user.role, "amounts:view")) {
    return <PageShell user={user} title="الوضع الآن"><NoAccess what="الوضع المالي" /></PageShell>;
  }
  const [pos, attention, start, custody, outlook] = await Promise.all([
    loadFinancePosition(), loadFinanceAttentionFacts(), loadStartState(), loadCashCustody(),
    loadCashOutlook({ canSeePayroll: can(user.role, "payroll:view") }),
  ]);
  /* النقدُ المطلوب من جدول النقد القادم نفسِه — لا حسابٌ ثانٍ لما يحلّ */
  const need = await loadCashNeed(outlook);
  const slugOf = new Map(pos.suppliers.top.map((s) => [s.supplierId, s.slug]));
  const holds = custody.value === "OWNER_HOLDS";
  const unknown = <span className="text-xl text-muted">غير معروف</span>;
  const flagged = attention.tillGaps;
  const canSilence = can(user.role, "bank:edit");
  const bankAge = pos.bank.asOf ? daysSinceRiyadh(pos.bank.asOf) : null;
  const totals = pos.suppliers.totals;
  const overdueMinor = pos.suppliers.overdue.reduce((s, o) => s + o.owedMinor, 0);
  const vatNext = pos.vat.find((v) => !v.accruing) ?? pos.vat[0] ?? null;
  const last = pos.cash.lastTill;

  return (
    <PageShell user={user} width="wide" title="الوضع الآن" intro="كم عندك، وكم عليك، وما الذي يحلّ؟ كل رقم يفتح صفحته.">
      {/* الجوابُ أوّلاً: كم في البنك، وهل يكفي ما يحلّ حتى آخر الشهر القادم — من «النقد القادم» نفسِه */}
      <div className="ui-figures grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1.5fr)_repeat(3,minmax(0,1fr))]">
        <KeyFigure
          icon={Landmark}
          label="رصيد البنك"
          period={pos.bank.asOf ? `حسب آخر كشف مسوّى، ${formatDay(pos.bank.asOf)}` : undefined}
          tone={outlook.shortfallAt ? "danger" : bankAge !== null && bankAge > 7 ? "warn" : undefined}
          value={pos.bank.balanceMinor === null ? <span className="text-xl text-muted">غير معروف</span> : <Money minor={pos.bank.balanceMinor} currency />}
          sub={pos.bank.balanceMinor === null ? "لا يوجد بعد كشف مسوّى برصيد ختامي، فلا يُعرف هل يكفي ما يحلّ."
            : <><T s="يُدفع حتى آخر الشهر القادم {0}. {1}{2}" a={[
                <strong key="0" className="text-ink"><Money minor={outlook.totalMinor} currency /></strong>,
                outlook.shortfallAt ? <strong key="1" className="text-danger"><T s="يقصر الرصيد عنه في {0}." a={[<bdi key="0">{formatDay(outlook.shortfallAt)}</bdi>]} /></strong> : "الرصيد يكفيه حسب الجدول.",
                bankAge !== null && bankAge > 7 && <Fragment key="2"> <T s="مرّ على الكشف {0}، فاستورد أحدث." a={[countNoun(bankAge, DAY)]} /></Fragment>,
              ]} /></>}
          href="/cash"
          className="sm:col-span-2 xl:col-span-1"
        />
        <KeyFigure
          icon={HandCoins}
          label="المستحق للمورّدين"
          tone={overdueMinor > 0 ? "warn" : undefined}
          value={start.has.documents ? <Money minor={totals.owedMinor} currency /> : unknown}
          sub={!start.has.documents ? "لم تُرفع فاتورة بعد، فلا يعرف النظام لمن تدين." : totals.owedSuppliers === 0 ? "كل فاتورة مسجّلة يغطيها ما دفعته." : <><T s="لـ{0}{1}{2}." a={[countNounGen(totals.owedSuppliers, SUPPLIER), overdueMinor > 0 && <Fragment key="1"><T s="، منها {0} تجاوزت ستين يوماً" a={[<strong key="0" className="text-ink"><Money minor={overdueMinor} /></strong>]} /></Fragment>, totals.creditLeftMinor >= TOTAL_ROUNDING_TOLERANCE_MINOR && <Fragment key="2"><T s=". ولك رصيد عند بعض المورّدين {0}" a={[<Money key="0" minor={totals.creditLeftMinor} />]} /></Fragment>]} /></>}
          href="/suppliers"
        />
        <KeyFigure
          icon={Receipt}
          label={vatNext ? `ضريبة ${vatNext.label}` : "ضريبة الإقرار القادم"}
          value={vatNext ? (vatNext.amountMinor === null ? unknown : <Money minor={vatNext.amountMinor} currency />) : !start.has.documents && !start.has.bank ? unknown : <span className="text-xl text-muted">لا يوجد إقرار مستحق</span>}
          sub={vatNext
            ? <><T s="ضريبة المبيعات مطروحاً منها ضريبة المشتريات، كما يحسبها الإقرار الضريبي{0}. آخر موعد {1}.{2}" a={[vatNext.accruing ? " حتى اليوم" : "", <bdi key="1">{formatDay(vatNext.deadline)}</bdi>, vatNext.amountMinor === null && " في الفترة أيام بلا كشف بنك."]} />{vatCashNote(vatNext) && ` ${vatCashNote(vatNext)}.`}</>
            : !start.has.documents && !start.has.bank ? "يُحسب من كشف البنك وفواتير الفترة، ولم يصل منهما شيء بعد."
            : "قُدّم إقرار الربع الماضي، ولا يوجد شيء في الربع الحالي بعد."}
          href="/close/vat"
        />
        <KeyFigure
          icon={Banknote}
          label={holds ? "نقد عندك لم يُودَع" : "نقد سجّله فودكس ولم يدخل البنك"}
          /* بلا مبيعاتٍ من فودكس لا يُعرف النقد — لا «0.00 منذ البداية» */
          value={pos.cash.firstDay ? <Money minor={pos.cash.totalMinor} currency /> : unknown}
          sub={!pos.cash.firstDay ? "لم تصل مبيعات من فودكس بعد." : holds
            ? <><T s="منذ {0}، ما قبضه فودكس نقداً. قلت إنه عندك ولم يُصرف ({1})، وضريبته مستحقة لأنه مبيعات." a={[<bdi key="0">{formatDay(pos.cash.firstDay)}</bdi>, <bdi key="1">{formatDay(isoDay(custody.setOn!))}</bdi>]} /></>
            : <><T s="منذ {0}. لا توجد في الكشف إيداعات نقدية، والبيانات لا تبيّن كم بقي منه." a={[<bdi key="0">{formatDay(pos.cash.firstDay)}</bdi>]} /></>}
          href="#cash"
        />
      </div>

      <div className="mt-6 grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2">
        {/* «دفعة الشهر» لمن يعتمد الدفعة وحده — كانت تفتح للمحاسب «خارج صلاحيتك» (زاحفُ الأدوار) */}
        <Section title="لمن تدين" icon={HandCoins} action={can(user.role, "payment:approve")
          ? <LinkButton href="/payments" size="sm" variant="quiet">دفعة الشهر</LinkButton>
          : <LinkButton href="/suppliers" size="sm" variant="quiet">حسابات المورّدين</LinkButton>}>
          {pos.suppliers.top.length === 0 ? (
            <p className="rounded-xl border border-line bg-raised px-4 py-3 text-xs text-muted shadow-raised">{start.has.documents ? "لا توجد مبالغ مستحقة لأي مورّد الآن." : "لم تُرفع فواتير بعد، فلا يعرف النظام لمن تدين."}</p>
          ) : (
            <BarList items={pos.suppliers.top.map((s) => ({ key: s.supplierId, label: s.name, minor: s.owedMinor, href: s.slug ? `/suppliers/${encodeURIComponent(s.slug)}` : "/suppliers" }))} />
          )}
        </Section>

        <Section title="المستحقات القادمة" icon={CalendarClock} action={<LinkButton href="/cash/calendar" size="sm" variant="quiet">تقويم الالتزامات</LinkButton>}>
          <ul className="space-y-2">
            {pos.vat.map((v) => (
              <li key={v.periodKey}>
                <Link href={`/close/vat?period=${v.periodKey}`} className="flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-raised px-4 py-3 text-sm shadow-raised hover:border-accent-line">
                  <span><T s="ضريبة {0}{1}، حتى {2}" a={[v.label, v.accruing && <span key="1" className="text-[11px] text-muted"> (تتراكم)</span>, <bdi key="2">{formatDay(v.deadline)}</bdi>]} /></span>
                  <span className="flex items-center gap-1 font-bold"><MaybeMoney minor={v.amountMinor} why="أيام بلا كشف" /><ChevronLeft className="h-4 w-4 text-muted" aria-hidden /></span>
                </Link>
              </li>
            ))}
            {pos.upcoming.map((p) => (
              <li key={`${p.category}:${p.dueMonth}`}>
                <Link href="/cash/calendar" className="flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-raised px-4 py-3 text-sm shadow-raised hover:border-accent-line">
                  <span>
                    <T s="{0}، {1}{2}" a={[p.label, <bdi key="1">{p.dueDay ? formatDay(p.dueDay) : formatMonth(p.dueMonth)}</bdi>, <span key="2" className="text-[11px] text-muted">{p.scheduled ? " (مسجّل في المصروفات المتكررة)" : " (تقدير بمبلغ آخر دفعة)"}</span>]} />
                  </span>
                  <span className="flex items-center gap-1 font-bold"><Money minor={p.estimateMinor} /><ChevronLeft className="h-4 w-4 text-muted" aria-hidden /></span>
                </Link>
              </li>
            ))}
            {pos.suppliers.overdue.slice(0, 5).map((o) => (
              <li key={o.supplierId}>
                <Link href={slugOf.get(o.supplierId) ? `/suppliers/${encodeURIComponent(slugOf.get(o.supplierId)!)}` : "/suppliers?view=owed"}
                  className="flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-xl border border-warn/30 bg-warn-bg px-4 py-3 text-sm hover:border-warn/60">
                  <span><T s="{0}: أقدم فاتورة منذ {1}" a={[<bdi key="0" dir="auto">{o.nameAr}</bdi>, countNounGen(o.oldestDays, DAY)]} /></span>
                  <span className="flex items-center gap-1 font-bold"><Money minor={o.owedMinor} /><ChevronLeft className="h-4 w-4 text-muted" aria-hidden /></span>
                </Link>
              </li>
            ))}
            {pos.vat.length === 0 && pos.upcoming.length === 0 && pos.suppliers.overdue.length === 0 && start.has.documents && (
              <li className="rounded-xl border border-line bg-raised px-4 py-3 text-xs text-muted shadow-raised">لا ضريبة معلّقة، ولا مورّد تأخر سداد مستحقاته.</li>
            )}
            {pos.vat.length === 0 && pos.upcoming.length === 0 && pos.suppliers.overdue.length === 0 && !start.has.documents && (
              <li className="rounded-xl border border-line bg-raised px-4 py-3 text-xs text-muted shadow-raised">لا يعرف النظام بعدُ ما يستحق: لم تصل فواتير ولا كشف بنك.</li>
            )}
          </ul>
        </Section>
      </div>

      <Section id="cash-need" title="النقد المطلوب للأشهر الثلاثة القادمة" icon={CalendarClock} hint="كل ما سيخرج من الحساب: المورّدون والرواتب والإيجار والمصروفات المسجّلة والضريبة. ما لم يصل بعد يُقدَّر بمتوسط الأشهر الماضية ويُسمّى تقديراً.">
        <CashNeedPanel need={need} />
      </Section>

      <Section id="cash" title="النقد والصندوق" icon={Banknote} hint="كل نقد المقهى خارج البنك: ما سجّله فودكس نقداً، وما عُدّ في الدرج عند الإقفال.">
        <Callout tone="info" icon={Info} title={holds ? "النقد عندك ولم يُصرف" : "ما نعرفه وما لا نعرفه"}>
          <T s={holds
            ? "يعرف فودكس كم دخل نقداً وكم عُدّ في الدرج عند كل إقفال، وقلت إنه عندك نقداً ولم يُصرف على المقهى. فهو ليس تكلفة غائبة عن قائمة الدخل، لكن ضريبته مستحقة: اكتبه في «نقد لم يُودَع» في الإقرار. وإن صرفت منه شيئاً فأدخله في «ما لا يظهر في الكشف».{0}{1}"
            : "يعرف فودكس كم دخل نقداً وكم عُدّ في الدرج عند كل إقفال، لكن البيانات لا تبيّن أين ذهب النقد بعد الإقفال: هل صُرف على المقهى أم سُحب. فإن كنت تدفع منه رواتب أو مشتريات فأدخلها في «ما لا يظهر في الكشف» لتدخل في قائمة الدخل.{0}{1}"} a={[last && <Fragment key="0"> <T s=" آخر عدّ: {0}، وفي الدرج {1} والمتوقع {2}." a={[<bdi key="0">{formatDay(last.day)}</bdi>, <strong key="1"><MaybeMoney minor={last.countedMinor} /></strong>, <MaybeMoney key="2" minor={last.expectedMinor} />]} /></Fragment>, <div key="1" className="mt-3"><LinkButton href="/finance/inputs" size="sm">ما لا يظهر في الكشف</LinkButton></div>]} />
          {can(user.role, "bank:edit") && <CashCustodyChoice value={custody.value} />}
        </Callout>

        {flagged.length > 0 && (
          <ul className="mt-4 space-y-2" aria-label="صناديق تحتاج مراجعتك">
            {flagged.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-warn/30 bg-warn-bg px-4 py-3">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="text-sm font-bold">
                    <T s="صندوق {0}: {1}{2}" a={[<bdi key="0">{formatDay(t.day)}</bdi>, t.uncounted ? "أُقفل بلا عدّ" : t.varianceMinor < 0 ? "المعدود أقل من المتوقع بـ " : "المعدود أكثر من المتوقع بـ ", !t.uncounted && <Money key="2" minor={Math.abs(t.varianceMinor)} />]} /></p>
                  <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">
                    <T s="{0}{1} وإن كنت تعرف السبب فاضغط «أعرف السبب» ولن يظهر التنبيه مرة أخرى." a={[t.userName && <Fragment key="0"><T s="فتحه {0}. " a={[t.userName]} /></Fragment>, t.uncounted ? <Fragment key="1"><T s="يتوقع فودكس فيه {0}، ولم يُسجَّل المبلغ المعدود." a={[<Money key="0" minor={Math.abs(t.varianceMinor)} />]} /></Fragment> : "اسأل من أقفله: هل عدّ المبلغ؟ وهل أخذ منه شيئاً دون تسجيله؟"]} /></p>
                </div>
                {canSilence && <div className="flex max-w-full shrink-0 flex-wrap items-center gap-1"><SignalControls signalKey={tillSignalKey(t.id)} dismissLabel="أعرف السبب" /></div>}
              </li>
            ))}
          </ul>
        )}

        {/* جدولُ النظام: يصير بطاقاتٍ على الجوّال — كان جدولاً يدويّاً بعرض ٣٤rem يتمرّر جانباً */}
        <div className="mt-4">
          <DataTable
            rows={[...pos.cash.months].reverse()}
            keyOf={(m) => m.month}
            columns={[
              { key: "month", header: "الشهر", primary: true, cell: (m) => <span className="font-bold">{formatMonth(m.month)}</span> },
              { key: "cash", header: "المقبوض نقداً", numeric: true, cell: (m) => <Money minor={m.cashMinor} /> },
              { key: "short", header: "نقص عند العدّ", numeric: true, cell: (m) => (m.shortMinor === 0 ? <span className="text-muted">لا شيء</span> : <Money minor={m.shortMinor} />) },
              { key: "over", header: "زيادة عند العدّ", numeric: true, cell: (m) => (m.overMinor === 0 ? <span className="text-muted">لا شيء</span> : <Money minor={m.overMinor} />) },
              { key: "uncounted", header: "أُقفل بلا عدّ", numeric: true, cell: (m) => (m.uncounted === 0 ? <span className="text-muted">لا شيء</span> : <span className="font-bold text-warn"><T s="{0} من {1}" a={[m.uncounted, m.tills]} /></span>) },
            ]}
          />
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-muted">
          النقص والزيادة لا يُلغي أحدهما الآخر: إذا زاد درج عشرين ونقص آخر عشرين فهما مشكلتان لا صفر. والصندوق الذي أُقفل ومبلغه المعدود صفر يعني أنه «لم يُعدّ»، وليس بالضرورة أن المال ضاع.
        </p>

        {/* ثلاثون صندوقاً جدولٌ يُفحص حين يُطلب لا يُمرَّر فوقه كلَّ صباح — ما يحتاجك منها فوقه */}
        <details className="group mt-6">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-bold">
            <ChevronLeft className="h-4 w-4 text-muted transition-transform duration-200 group-open:-rotate-90 motion-reduce:transition-none" aria-hidden />
            <span><T s="آخر الصناديق ({0})" a={[pos.cash.recent.length]} /></span>
          </summary>
          <div className="mt-2"><DataTable columns={tillColumns} rows={pos.cash.recent} keyOf={(t) => t.id} /></div>
        </details>
      </Section>
    </PageShell>
  );
}
