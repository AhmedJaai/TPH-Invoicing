import { WhyNumber } from "@/components/why-number";
import { WhatsNew } from "@/components/whats-new";
import { ShareBrief } from "@/components/share-brief";
import { buildBrief } from "@/lib/morning-brief";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { TOTAL_ROUNDING_TOLERANCE_MINOR, formatRiyalsDisplay } from "@/lib/money";
import {
  ArrowLeft, CalendarCheck, CircleCheck, Inbox, ShoppingBasket, Sparkles, Store,
} from "lucide-react";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { PageShell } from "@/components/page-shell";
import { Money } from "@/components/money";
import { Badge, EmptyState, Kbd, KeyFigure, Meter, Section, Stepper, buttonClass } from "@/components/ui";
import { SectionBoundary } from "@/components/ui-client";
import { TaskList } from "@/components/task-list";
import { Changes } from "@/components/changes";
import { prioritize } from "@/lib/attention";
import { attentionItems, snoozedAttention } from "@/lib/work";
import { buildChanges, notable } from "@/lib/changes";
import { gatherChangeFacts } from "@/lib/changes-facts";
import { CHECK, DAY, ITEM, OTHER_ITEM, SUPPLIER, WARNING, countNoun, countNounGen, doesNotBlock } from "@/lib/arabic";
import { previousMonth } from "@/lib/filing";
import { addDays, currentMonthRiyadh, formatMonth, formatWeekday, todayInRiyadh } from "@/lib/riyadh-time";
import { sinceYesterday } from "@/lib/since-yesterday";
import { loadDayFigures } from "@/services/daily-figures.service";
import { SinceYesterdayLine } from "@/components/since-yesterday";
import { loadStartState } from "@/services/start.service";
import { loadBalanceTotals, loadOverdueBalances } from "@/services/supplier-balance.service";
import { loadPaymentRun } from "@/services/payment-run.service";
import { loadPaidRecurringThisMonth, loadRecurringInputs, loadVatDues, weekDue } from "@/services/cash-outlook.service";
import { loadPayrollDues } from "@/services/payroll-dues.service";
import type { WeekDue } from "@/lib/cash-outlook";
import { greeting, loadCashPosition, loadCloseProgress, longDate } from "@/services/briefing.service";
import { T } from "@/components/i18n/t";
import { CafePulse } from "@/components/cafe-pulse";
import { TodayAttendance, TodayAttendanceSkeleton } from "@/components/payroll/today-attendance";
import { TodayAnswers } from "./today-answers";
import { TrendCard } from "@/components/growth/trend-card";
import { moodOf } from "@/lib/growth/words";
import { loadTrendOnce } from "@/services/growth.service";
import { marketVerdict } from "@/lib/market/words";
import { loadMarketOnce } from "@/services/market.service";
import { dividendDues } from "@/lib/dividends";
import { loadDividends } from "@/services/dividend.service";
import { loadMonthCourse } from "@/services/month-course.service";
import { loadPnlSeries } from "@/services/profit.service";
import { loadStockBalance } from "@/services/stock-balance.service";
import { loadNotGoodsMinor } from "@/services/non-stock.service";
import { WHY_RISE_PCT, explainPurchases } from "@/lib/finance/purchase-why";
import { CourseCard, CourseCardSkeleton } from "@/components/course-card";
import { loadPulseOnce } from "@/services/pulse.service";
import { currentDesign } from "@/lib/design-server";
import { hasStream } from "@/lib/design-version";
import { loadStream } from "@/components/design/stream-data";
import { HomeDesign } from "@/components/design/home";

export const dynamic = "force-dynamic";

/** كم قراراً يُعرَض قبل «افتح الطابور» — ثلاثةٌ تتّسع لها الشاشةُ الأولى على الجوّال تحت جوابَي الصباح. */
const SHOWN = 3;

/**
 * اليوم — إحاطةُ الصباح.
 *
 * شاشةٌ واحدة هادئة تجيب «ماذا أحتاج أن أعرف أو أفعل اليوم؟»:
 *
 *   ١. جملةٌ تقول ما ينتظر وما هو جاهز.
 *   ٢. جوابا الصباح (`TodayAnswers`): مبيعاتُ اليوم بفرقها، والبنكُ وما يخرج هذا الأسبوع وهل يكفي.
 *   ٣. أهمُّ ثلاثة قرارات بأفعالها — والعددُ نفسُه في القشرة والطابور.
 *   ٤. ثمّ التفصيل: اليومُ ساعةً بساعة، والإقفال، وما الجديد، والمستحقّ والأسبوع والمشتريات.
 *
 * والأقسامُ البطيئة تصل بعد الصفحة في `Suspense` — فلا ينتظرها ما فوقها: الإقفال،
 * و«ما الجديد» ورقمُ المشتريات (`gatherChangeFacts` — يمشي على الفواتير والكشوف شهرين،
 * وينتظر الطابورَ نفسه). والتحيّةُ وجملةُ الحال والفعلُ الأوّل لا تنتظرها: تُبنى من
 * الطابور والدفعة وحدهما. **والأرقامُ هي هي** — الدوالُّ نفسُها، ووعدٌ واحد يُقرأ في موضعين.
 */
/** ما يُسأل عنه لعرض بنود «الجديد» — صلاحياتُ `NewsItem.needs`. */
const NEWS_CAPABILITIES = ["payment:approve", "bank:view", "document:upload", "document:view", "amounts:view", "payroll:view"] as const;

export default async function HomePage() {
  const user = await currentUser();
  if (!user) redirect("/login?from=/");

  // مدير المشتريات لا يرى المال — تُعرض له وجهته مباشرةً
  if (!can(user.role, "amounts:view")) redirect("/upload");

  const runMonth = previousMonth(currentMonthRiyadh());
  const canPay = can(user.role, "payment:approve");
  const canBank = can(user.role, "bank:view");

  /* خطُّ الزمن يُطلَب مع الصفحة لا بعدها — وإلّا انتظرت ج ود وهـ دورةً ثانية إلى القاعدة */
  const design = await currentDesign();
  const streamP = hasStream(design) ? loadStream(user.role).catch(() => null) : null;

  const attentionP = attentionItems(user.role);
  /* «ما الذي تغيّر» يجري مع الطابور لا بعده — يأخذ منه ارتفاعَ الأسعار وعداً */
  const factsP = gatherChangeFacts(attentionP.then((a) => {
    const rises = a.find((i) => i.id === "price-rises");
    return { count: rises?.count ?? 0, amountMinor: rises?.impact.amountMinor ?? 0 };
  }));
  /* «منذ صباح أمس» من لقطة أمس المحفوظة — لا إعادةُ حسابٍ لأمس */
  const yesterday = addDays(todayInRiyadh(), -1);
  /* لا ينتظره ما فوق الصفحة — ورفضُه يُلتقَط هنا كي لا يسقط بلا قارئ إن لم يُرسم قسمُه */
  factsP.catch(() => undefined);
  const [attention, balances, overdue, start, run, cash, recurring, snap, payroll, paidRecurring, vatDues, dividends] = await Promise.all([
    attentionP,
    loadBalanceTotals(),
    loadOverdueBalances(),
    loadStartState(),
    canPay || canBank ? loadPaymentRun(runMonth) : Promise.resolve(null),
    canBank ? loadCashPosition() : Promise.resolve(null),
    canPay || canBank ? loadRecurringInputs() : Promise.resolve([]),
    loadDayFigures(yesterday),
    /* الرواتبُ من المسيّر — كانت «مدفوعات هذا الأسبوع ٢٤٠» ورواتبُ الشهر تُستحقّ يوم الصرف (٢٧) */
    canPay || canBank ? loadPayrollDues([runMonth, currentMonthRiyadh()]) : Promise.resolve([]),
    /* ما دُفع من المتكرّر مبكّراً، والضريبةُ المستحقّة — كما في «النقد القادم»؛ وتعذّرُ الضريبة لا يُسقط الصفحة */
    canPay || canBank ? loadPaidRecurringThisMonth() : Promise.resolve(new Set<string>()),
    canPay || canBank ? loadVatDues().catch(() => undefined) : Promise.resolve(undefined),
    loadDividends(),
  ]);
  /* مبيعاتُ أمس في جملة الحال والإحاطة — النبضُ نفسُه الذي يُرسم تحت، مرّةً للطلب كلّه */
  const pulseForBrief = can(user.role, "amounts:view") && !start.knowsNothing ? await loadPulseOnce().catch(() => null) : null;
  const yesterdaySales = pulseForBrief?.lastDay && pulseForBrief.lastDay.paidMinor > 0 ? pulseForBrief.lastDay : undefined;
  /* «ماذا أدفع هذا الأسبوع؟» — من الدفعة نفسها والمتكرّر والرواتب، كما في «النقد القادم» */
  const week = run ? weekDue(run, recurring, payroll, { paidThisMonth: paidRecurring, vat: vatDues, dividends: dividendDues(dividends) }) : null;

  const { totals } = balances;
  const owedSince = sinceYesterday(totals.owedMinor, snap ? snap.owedMinor : undefined, yesterday);
  /* رصيدٌ مضى عليه أكثرُ من ثلاثة أيّام لا يُقال «يكفي» بلا تاريخه — ما خرج بعده لا يعرفه */
  const cashDay = cash?.asOf ? String(cash.asOf).slice(0, 10) : null;
  const cashStale = cashDay !== null && cashDay < addDays(todayInRiyadh(), -3);
  /* اللقطةُ تعدّ ما يراه المالك — ولغيره عددٌ آخر، فلا يُقارَن بها */
  const attentionSince = user.role === "OWNER" ? sinceYesterday(attention.length, snap ? snap.attentionCount : undefined, yesterday) : null;
  const oldestDays = overdue.reduce((m, r) => Math.max(m, r.oldestDays), 0);

  /* «ابدأ بالأهم» زرّاً في الرأس صار مكرَّراً: أهمُّ ثلاثة بأفعالها تحت جوابَي الصباح مباشرةً */
  /*
    «هل أبيع أكثر أم أقلّ؟» تُقال حين يكون فيها ما يُقال: نزولٌ أو صعود. والثابتةُ لا بطاقةَ لها.
    وبطاقتُها هي بندُ «sales-slide» نفسُه، فلا يُكرَّر بين الثلاثة — ويبقى في العدد وفي الطابور.
  */
  const [trend, market] = start.knowsNothing ? [null, null] : await Promise.all([loadTrendOnce().catch(() => null), loadMarketOnce().catch(() => null)]);
  /* أجّله صاحبُه أو قال «علمت» في الطابور: لا تعيده الرئيسيّة */
  const slideSnoozed = (await snoozedAttention(user.role)).some((s) => s.item.id === "sales-slide");
  const trendCard = trend && moodOf(trend) !== "calm" && !slideSnoozed ? <TrendCard trend={trend} market={market?.compare ? marketVerdict(market.compare) : null} /> : null;
  const { top } = prioritize(trendCard ? attention.filter((i) => i.id !== "sales-slide") : attention, SHOWN);

  const name = user.name && user.name !== "وضع التجربة" ? user.name.split(" ")[0] : null;
  const title = name ? `${greeting()}، ${name}` : greeting();

  /* جملةُ الحال — تُبنى من الأرقام نفسها التي تحتها، لا من نموذج */
  const summary: string[] = [];
  if (start.knowsNothing) {
    summary.push("لم يقرأ النظام أي بيانات حتى الآن. خطوتان فقط، ويعرف لمن تدين وأين ذهبت أموالك.");
  } else {
    /* مبيعاتُ أمس في بطاقة «مبيعات اليوم» تحت الرأس — والجملةُ هنا ما ينتظر وما هو جاهز */
    summary.push(attention.length === 0 ? "لا شيء يحتاج قرارك اليوم." : `${countNoun(attention.length, ITEM)} بانتظار قرارك.`);
    if (canPay && run && run.readyTotalMinor > 0) summary.push(`ودفعة ${formatMonth(runMonth)} جاهزة للتحويل (${countNoun(run.ready.length, SUPPLIER)}).`);
  }

  /* الإحاطةُ نصّاً لمن يريد إطلاعَ شريكه أو محاسبه — من الأرقام نفسها أدناه */
  const brief = start.knowsNothing ? null : (
    <ShareBrief
      text={buildBrief({
        dateLabel: longDate(),
        knowsNothing: start.knowsNothing,
        owedMinor: totals.owedMinor,
        owedSuppliers: totals.owedSuppliers,
        weekMinor: week ? week.totalMinor : null,
        balanceMinor: cash ? cash.balanceMinor : undefined,
        pending: attention.length,
        yesterdaySales,
      })}
    />
  );

  /* القطعُ التي تعرضها كلُّ نسخةٍ بترتيبها — الأرقامُ والروابطُ واحدة */
  const startCard = start.incomplete && (
    <section aria-labelledby="start-title" className="mb-8 rounded-2xl border border-accent-line bg-accent-soft/60 p-5 sm:p-6">
      <h2 id="start-title" className="flex items-center gap-2 text-base font-bold">
        <Sparkles className="h-[18px] w-[18px] text-accent" strokeWidth={2} aria-hidden />
        {start.knowsNothing ? "ابدأ من هنا" : "خطوات قليلة لتكتمل الصورة"}
      </h2>
      <p className="mb-4 mt-1 text-xs leading-relaxed text-ink-soft">
        {start.knowsNothing
          ? "لن يعرض النظام «صفراً» وهو لم يقرأ شيئاً. أكمل الخطوات بالترتيب."
          : "ما لم يُستورد بعد يظهر «غير معروف» وليس صفراً، والأرقام أدناه مبنية على ما قُرئ فقط."}
      </p>
      <Stepper
        steps={start.steps.map((s) => ({
          id: s.id,
          title: s.title,
          detail: s.done ? undefined : s.detail,
          state: s.done ? "done" : s === start.steps.find((x) => !x.done) ? "current" : "todo",
          action: s.done ? undefined : (
            <Link href={s.href} className={buttonClass(s === start.steps.find((x) => !x.done) ? "primary" : "secondary", "sm")}>
              {s.action}
            </Link>
          ),
        }))}
      />
    </section>
  );
  const owedCard = (
    <KeyFigure
      icon={Store}
      label="المستحق للمورّدين"
      href="/suppliers"
      value={<Money minor={totals.owedMinor} />}
      tone={totals.owedMinor > 0 ? "warn" : undefined}
      sub={
        totals.owedMinor === 0
          ? "لا يوجد على المقهى أي مبلغ مستحق الآن."
          : `${countNoun(totals.owedSuppliers, SUPPLIER)}${oldestDays > 0 ? ` · أقدم مبلغ مستحق منذ ${countNounGen(oldestDays, DAY)}` : ""}`
      }
    >
      {/* دون ريالٍ تقريبٌ لا رصيد يُقال في الصفحة الأولى — يبقى في قائمة المورّدين بهللاته */}
      {totals.creditLeftMinor >= TOTAL_ROUNDING_TOLERANCE_MINOR && (
        <p className="text-xs text-ink-soft"><T s="ولك عندهم رصيد {0}" a={[<Money key="0" minor={totals.creditLeftMinor} />]} /></p>
      )}
      <SinceYesterdayLine s={owedSince} kind="money" />
      {/* الرقمُ يتغيّر بقيدٍ أو سداد — وهنا يُقال بماذا، ومن فعله */}
      <WhyNumber figure="owed" auditHref={can(user.role, "audit:view") ? "/settings/audit?kind=money" : undefined} />
    </KeyFigure>
  );
  const purchasesCard = (
    <SectionBoundary what="مشتريات الشهر">
      <Suspense fallback={<FigureSkeleton />}>
        <PurchasesFigure factsP={factsP} />
      </Suspense>
    </SectionBoundary>
  );
  const closeCard = can(user.role, "month:close") && (
    <SectionBoundary what={`تقدّم إقفال ${formatMonth(runMonth)}`}>
      <Suspense fallback={<CloseCardSkeleton />}>
        <CloseCard month={runMonth} />
      </Suspense>
    </SectionBoundary>
  );
  const attendance = can(user.role, "payroll:view") && (
    <SectionBoundary what="حضور اليوم">
      <Suspense fallback={<TodayAttendanceSkeleton />}>
        <TodayAttendance />
      </Suspense>
    </SectionBoundary>
  );
  const changesList = (
    <SectionBoundary what="ما الجديد">
      <Suspense fallback={<ChangesSkeleton />}>
        <ChangesList factsP={factsP} />
      </Suspense>
    </SectionBoundary>
  );

  if (design) {
    const stream = start.knowsNothing ? null : await streamP;
    return (
      <PageShell laid
        user={user}
        width="wide"
        eyebrow={longDate()}
        title={title}
        display
        intro={summary.join(" ")}
        actions={brief ?? undefined}
      >
        {startCard}
        <HomeDesign
          design={design}
          knowsNothing={start.knowsNothing}
          pulse={pulseForBrief}
          cash={cash ? { balanceMinor: cash.balanceMinor, asOfDay: cashDay, stale: cashStale } : null}
          week={week}
          weekNote={week && week.lines.length > 0 ? weekSummary(week, runMonth) : null}
          stream={stream}
          items={top}
          total={attention.length}
          attentionSince={attentionSince}
          trend={trendCard}
          course={start.knowsNothing ? null : (
            <SectionBoundary what="مسار الشهر">
              <Suspense fallback={<CourseCardSkeleton />}>
                <MonthCourseCard bare />
              </Suspense>
            </SectionBoundary>
          )}
          owed={owedCard}
          purchases={purchasesCard}
          close={closeCard || null}
          attendance={attendance || null}
          changes={changesList}
        />
        {!start.knowsNothing && (
          <div className="mt-12"><WhatsNew allowed={NEWS_CAPABILITIES.filter((c) => can(user.role, c))} /></div>
        )}
      </PageShell>
    );
  }

  return (
    <PageShell
      user={user}
      width="wide"
      eyebrow={longDate()}
      title={title}
      display
      intro={summary.join(" ")}
      actions={
        /* على الجوّال تنزل الإحاطةُ تحت القرارات — كانت صفّاً كاملاً يدفع الجوابَ تحت الطيّ */
        brief ? <span className="hidden sm:contents">{brief}</span> : undefined
      }
    >
      {startCard}

      {/*
        الشاشةُ الأولى على الجوّال تجيب سؤالَ الصباح كلَّه: كيف يمشي البيع، وهل يكفي البنكُ لما يخرج
        هذا الأسبوع، ثمّ أهمُّ ثلاثة قرارات بفعلها. كان رصيدُ البنك بعد ثلاث شاشات، والقراراتُ بعد
        رسمِ الساعات؛ والتفصيلُ (الساعات، الإقفال، الجديد، المستحقّ) بعدها كما هو.
      */}
      {!start.knowsNothing && (
        <TodayAnswers
          pulse={pulseForBrief}
          cash={cash ? { balanceMinor: cash.balanceMinor, asOfDay: cashDay, stale: cashStale } : null}
          week={week}
          weekNote={week && week.lines.length > 0 ? weekSummary(week, runMonth) : null}
        />
      )}
      {/* «هل يربح هذا الشهر؟» — يصل بعد الصفحة ولا يؤخّرها */}
      {!start.knowsNothing && (
        <SectionBoundary what="مسار الشهر">
          <Suspense fallback={<CourseCardSkeleton className="mt-3 sm:mt-4" />}>
            <MonthCourseCard />
          </Suspense>
        </SectionBoundary>
      )}
      {trendCard}

      {/* ── ما ينتظر قرارك: أهمُّ ثلاثة بفعلها، والباقي في الطابور ── */}
      <Section
        title="أهم ما ينتظر قرارك"
        icon={Inbox}
        count={attention.length > 0 ? attention.length : undefined}
        className={start.knowsNothing ? "mt-0!" : "mt-6! sm:mt-8!"}
        action={
          attention.length > 0 ? (
            <Link href="/attention" className="inline-flex min-h-11 items-center gap-1 text-xs font-bold text-accent hover:underline hover:underline-offset-4 sm:min-h-0">
              <T s="القائمة كاملة {0}" a={[<ArrowLeft key="0" className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />]} /></Link>
          ) : undefined
        }
      >
        {attentionSince && !start.knowsNothing && <div className="-mt-1 mb-2"><SinceYesterdayLine s={attentionSince} kind="count" quietWithoutSnapshot /></div>}
        {top.length > 0 ? (
          <>
            <TaskList items={top} />
            {attention.length > top.length && (
              <Link
                href="/attention"
                className="mt-2 flex min-h-11 items-center justify-center gap-1 rounded-xl border border-dashed border-line text-xs font-medium text-ink-soft transition-colors hover:border-accent-line hover:text-accent"
              >
                <T s="و{0} في القائمة{1}" a={[countNoun(attention.length - top.length, OTHER_ITEM), <ArrowLeft key="1" className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />]} /></Link>
            )}
            <p className="mt-3 hidden text-[11px] text-muted lg:block">
              <T s="تنقّل بين البنود بالمفتاحين {0} و{1}، وافتح البند بمفتاح {2}." a={[<Kbd key="0">J</Kbd>, <Kbd key="1">K</Kbd>, <Kbd key="2">Enter</Kbd>]} /></p>
          </>
        ) : start.knowsNothing ? (
          <EmptyState
            compact
            title="هنا يظهر ما يحتاج قرارك"
            hint="بعد أن يقرأ النظام مستنداتك وكشف البنك، ستظهر هنا الأمور التي تحتاج قرارك."
          />
        ) : (
          <div className="flex items-center gap-3 rounded-xl border border-ok/25 bg-ok-bg px-5 py-6">
            <CircleCheck className="h-6 w-6 shrink-0 text-ok" strokeWidth={2} aria-hidden />
            <div>
              <p className="text-sm font-bold text-ok">{attention.length > 0 ? "لا شيء غير المبيعات يحتاج قرارك." : "لا شيء يحتاج قرارك."}</p>
              <p className="mt-0.5 text-xs text-ink-soft">لا مبالغ دُفعت مرتين، ولا دفعات بلا مستند، ولا مستندات تنتظر المراجعة.</p>
            </div>
          </div>
        )}
      </Section>

      {brief && <div className="mt-4 flex justify-center sm:hidden">{brief}</div>}

      {!start.knowsNothing && (
        /* `handoff-items`: العمودان يصعدان إلى مكانهما بالتمرير، بفارقٍ صغير بينهما (`motion.css`) */
        <div className="handoff-items mt-10 grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-10 xl:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
          {/* اليومُ ساعةً بساعة — يصل بعد الصفحة ولا يؤخّرها */}
          <div className="min-w-0 space-y-4 sm:space-y-6">
            <SectionBoundary what="مبيعات اليوم">
              <Suspense fallback={<PulseSkeleton />}>
                <PulseCard />
              </Suspense>
            </SectionBoundary>
            {/* المستحقُّ والمشتريات تحت الساعات لا آخرَ الصفحة: كان تحتها فراغٌ بطول العمود المجاور. ومدفوعاتُ الأسبوع في بطاقة البنك أعلاه وحدها */}
            <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2 sm:gap-6">
              {owedCard}
              {purchasesCard}
            </div>
            {/* الإقفالُ هنا لا في العمود الجانبيّ: كان تحت البطاقتين فراغٌ بطول ثلاثة أقسام */}
            {closeCard}
          </div>

          <div className="space-y-10">
            {attendance}

            <Section title="ما تغيّر هذا الأسبوع" icon={Sparkles} className="mt-0!">
              {changesList}
            </Section>
          </div>
        </div>
      )}

      {/* «الجديد في النظام» آخرَ الصفحة — خبرٌ عن التطبيق لا عملٌ ينتظر، فلا يسبق القائمة */}
      {!start.knowsNothing && (
        <div className="handoff mt-10">
          <WhatsNew allowed={NEWS_CAPABILITIES.filter((c) => can(user.role, c))} />
        </div>
      )}
    </PageShell>
  );
}

type ChangeFacts = Awaited<ReturnType<typeof gatherChangeFacts>>;

/** «مشتريات الشهر» — من الحقائق نفسها التي يُبنى منها «ما الجديد»، وتصل بعد الصفحة. */
async function PurchasesFigure({ factsP }: { factsP: Promise<ChangeFacts> }) {
  const facts = await factsP;
  const pct = facts.purchasesPrevMonth > 0
    ? ((facts.purchasesThisMonth - facts.purchasesPrevMonth) / facts.purchasesPrevMonth) * 100
    : null;
  const month = currentMonthRiyadh();
  /* الارتفاعُ يُشرح في مكانه — وتعذّرُ شرحه لا يُسقط الرقم */
  const why = pct !== null && pct >= WHY_RISE_PCT && facts.thisMonthLabel === month
    ? await Promise.all([loadStockBalance(month), loadNotGoodsMinor(`${month}-01`, todayInRiyadh())])
        .then(([b, notGoods]) => explainPurchases(facts.purchasesThisMonth, b.items, notGoods)).catch(() => null)
    : null;
  return (
    <KeyFigure
      icon={ShoppingBasket}
      label="المشتريات"
      period={formatMonth(facts.thisMonthLabel)}
      href="/purchases/invoices"
      value={<Money minor={facts.purchasesThisMonth} />}
      sub={
        pct === null
          ? "محسوبة من الفواتير المسجّلة، لا من كشف البنك."
          : facts.daysElapsedInMonth === null
            ? `عن ${formatMonth(facts.prevMonthLabel)}`
            : `عن أول ${countNounGen(facts.daysElapsedInMonth, DAY)} من ${formatMonth(facts.prevMonthLabel)}`
      }
      delta={pct}
    >
      {why && (
        <p className="text-xs leading-relaxed text-ink-soft">
          {why.stockedUp && <T s="منها نحو {0} بضاعة تكفي أكثر من شهرين، أكبرها {1} ({2}). " a={[<Money key="0" minor={why.stockedUp.minor} />, <bdi key="1">{why.stockedUp.topName}</bdi>, countNoun(why.stockedUp.topDays, DAY)]} />}
          {why.notGoods !== null && <T s="ومنها {0} تجهيزات وأدوات وخدمات، وليست بضاعة تُباع." a={[<Money key="0" minor={why.notGoods} />]} />}
        </p>
      )}
    </KeyFigure>
  );
}

async function ChangesList({ factsP }: { factsP: Promise<ChangeFacts> }) {
  const changes = notable(buildChanges(await factsP)).filter((c) => c.id !== "outstanding" && c.id !== "purchases");
  return <Changes changes={changes} />;
}

/** أين يستقرّ الشهرُ الجاري (`month-course.service.ts`) — وما لا يُعرف لا بطاقةَ له. */
async function MonthCourseCard({ bare = false }: { bare?: boolean }) {
  /* السلسلةُ نفسُها التي بُني منها المسار — قراءةٌ واحدة */
  const [course, series] = await Promise.all([loadMonthCourse().catch(() => null), loadPnlSeries().catch(() => [])]);
  const view = series.find((v) => v.month === course?.month);
  return course ? <CourseCard course={course} soFarMinor={view?.pnl.profitMinor ?? null} className={bare ? "" : "mt-3 sm:mt-4"} /> : null;
}

async function PulseCard() {
  const pulse = await loadPulseOnce();
  return pulse ? <CafePulse pulse={pulse} /> : null;
}

function PulseSkeleton() {
  return (
    <div className="rounded-2xl border border-line bg-raised p-6 shadow-raised" aria-hidden>
      <div className="skeleton h-4 w-32 rounded" />
      <div className="skeleton mt-4 h-10 w-56 rounded" />
      <div className="skeleton mt-6 h-28 w-full rounded-lg" />
    </div>
  );
}

function FigureSkeleton() {
  return (
    <div aria-busy="true" className="rounded-2xl border border-line bg-raised p-5">
      <div className="skeleton h-3.5 w-24" />
      <div className="skeleton mt-5 h-8 w-32" />
      <div className="skeleton mt-4 h-3 w-40 max-w-full" />
    </div>
  );
}

function ChangesSkeleton() {
  return (
    <div aria-busy="true" className="space-y-2">
      <div className="skeleton h-14 rounded-xl" />
      <div className="skeleton h-14 rounded-xl" />
      <div className="skeleton h-14 rounded-xl" />
    </div>
  );
}

/**
 * بطاقةُ الإقفال: الشهرُ الذي ينتظر الإقفال — فإن أُقفل السابقُ فالجاري واستعدادُه الآن.
 * كانت تقول «إقفال سبتمبر · مقفل · مقفل» في آخر يومٍ من أكتوبر: خبرٌ قديم مكرّر، والسؤالُ
 * الحيّ «ما الذي ينقص أكتوبر قبل أن يُقفل غداً؟».
 */
async function CloseCard({ month: runMonth }: { month: string }) {
  const previous = await loadCloseProgress(runMonth);
  const current = currentMonthRiyadh();
  const ahead = previous.closed && runMonth < current;
  const p = ahead ? await loadCloseProgress(current) : previous;
  const month = p.month;
  /* «انتهاء الشهر» عائقُ الجاري بطبيعته لا عملٌ ينتظر — يُقال موعداً لا عائقاً */
  const blockingNow = p.report.blockers.filter((b) => b.id !== "month-ended");
  const blockers = blockingNow.length;
  const next = blockingNow[0] ?? p.report.warnings[0];
  return (
    <Section title={`إقفال ${formatMonth(month)}`} icon={CalendarCheck} className="mt-0!" hint={ahead ? `${formatMonth(runMonth)} مقفل. وهذا ما يحتاجه ${formatMonth(month)} قبل إقفاله بعد آخر يوم فيه.` : undefined}>
      <Link
        href="/close"
        className="block rounded-xl border border-line bg-raised p-4 shadow-raised transition-[border-color,box-shadow] hover:border-accent-line hover:shadow-lifted sm:p-5"
      >
        <span className="flex items-center justify-between gap-3">
          <span className="text-[13px] font-bold">
            {p.closed ? "أُقفل الشهر ولا يُكتب فيه شيء" : <T s="اجتاز {0} من {1}" a={[<span key="0" className="nums">{p.passed}</span>, countNounGen(p.total, CHECK)]} />}
          </span>
          {p.closed ? (
            <Badge tone="ok" dot>مقفل</Badge>
          ) : blockers > 0 ? (
            <Badge tone="danger" dot>{blockers === 1 ? "عائق واحد" : blockers === 2 ? "عائقان" : `${blockers} عوائق`}</Badge>
          ) : month === current ? (
            <Badge tone="accent" dot>يُقفل بعد آخر يوم</Badge>
          ) : p.report.warnings.length > 0 ? (
            /* «اجتاز ٦ من ٩» بجانب «جاهز» بلا تفسير يُقرأ تناقضاً — فالباقي يُسمّى: تنبيهاتٌ لا تمنع */
            <Badge tone="accent" dot>
              <T s="جاهز · {0} {1}" a={[countNoun(p.report.warnings.length, WARNING), doesNotBlock(p.report.warnings.length)]} />
            </Badge>
          ) : (
            <Badge tone="accent" dot>جاهز للإقفال</Badge>
          )}
        </span>
        <span className="mt-3 block">
          <Meter value={p.closed ? p.total : p.passed} max={p.total} tone={p.closed || blockers === 0 ? "ok" : "accent"} label="تقدّم الإقفال" />
        </span>
        {!p.closed && next && (
          <span className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-ink-soft">
            <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${next.state === "BLOCK" ? "bg-danger" : "bg-warn"}`} aria-hidden />
            <span><span className="font-bold text-ink">{next.label}:</span> {next.detail}</span>
          </span>
        )}
      </Link>
    </Section>
  );
}

function CloseCardSkeleton() {
  return (
    <div aria-busy="true">
      <div className="skeleton mb-3 h-5 w-40" />
      <div className="skeleton h-32 rounded-xl" />
    </div>
  );
}

/**
 * سطرُ «هذا الأسبوع»: المتأخّرُ من الدفعة أوّلاً، ثمّ أقربُ متكرّرٍ بيومه —
 * وما لا يومَ له يُذكَر ولا يُحسب، كي لا يُقرأ الرقمُ كاملاً وهو ناقص.
 */
function weekSummary(week: WeekDue, runMonth: string): string {
  const suppliers = week.lines.filter((l) => l.kind === "SUPPLIER");
  const recurring = week.lines.filter((l) => l.kind === "RECURRING");
  const parts: string[] = [];
  if (suppliers.length > 0) parts.push(`دفعة ${formatMonth(runMonth)} متأخرة ${suppliers.length === 1 ? "لمورّد واحد" : suppliers.length === 2 ? "لمورّدين" : `لـ${countNounGen(suppliers.length, SUPPLIER)}`}`);
  if (recurring.length > 0 && recurring[0].date) {
    parts.push(`${recurring[0].label} ${formatWeekday(recurring[0].date)}${recurring.length > 1 ? ` و${countNoun(recurring.length - 1, ITEM)} آخر` : ""}`);
  }
  for (const p of week.lines.filter((l) => l.kind === "PAYROLL")) parts.push(`${p.label} ${!p.date ? "مستحقة الآن" : p.date === todayInRiyadh() ? "اليوم" : formatWeekday(p.date)}`);
  for (const v of week.lines.filter((l) => l.kind === "VAT")) parts.push(`${v.label} ${!v.date ? "متأخرة" : v.date === todayInRiyadh() ? "اليوم" : formatWeekday(v.date)}`);
  if (week.vatUnknown > 0) parts.push(`وضريبة ${week.vatUnknown === 1 ? "إقرار" : countNoun(week.vatUnknown, ITEM)} مستحقة لا يُعرف مبلغها بعد`);
  for (const d of week.lines.filter((l) => l.kind === "DIVIDEND")) parts.push(d.label);
  if (week.dividendUndatedMinor > 0) parts.push(`وما بقي من توزيع الأرباح ${formatRiyalsDisplay(week.dividendUndatedMinor)} بلا موعد، ولم يُحسب`);
  if (week.undated > 0) parts.push(`و${countNoun(week.undated, ITEM)} مصروف متكرر بلا يوم محدد`);
  return parts.length > 0 ? parts.join(" · ") : "لا دفعات متأخرة ولا رواتب ولا ضريبة ولا مصروفات متكررة مستحقة خلال الأيام السبعة القادمة.";
}
