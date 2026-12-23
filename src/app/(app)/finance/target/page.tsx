import { redirect } from "next/navigation";
import { CalendarDays, CalendarRange, FlaskConical, Goal, Info, Receipt, Store, TrendingUp } from "lucide-react";
import { CourseBar, Rough } from "@/components/course-bar";
import { CourseCalendar } from "@/components/course-calendar";
import { CourseChart } from "@/components/course-chart";
import { MonthTabs } from "@/components/finance-bits";
import { T } from "@/components/i18n/t";
import { Money } from "@/components/money";
import { PageShell } from "@/components/page-shell";
import { Badge, Callout, Card, DataTable, EmptyState, KeyFigure, LinkButton, Meter, NoAccess, Section, type Column } from "@/components/ui";
import { WhatIf } from "@/components/what-if";
import { countNoun, DAY } from "@/lib/arabic";
import { courseHeadline, courseMood, coverShift, daysLeft, monthPassed, shiftWords } from "@/lib/finance/course-words";
import { formatShare } from "@/lib/finance/format";
import type { MonthCourse } from "@/lib/finance/month-course";
import { can } from "@/lib/permissions";
import { currentMonthRiyadh, formatMonth, formatRange, formatWeekday } from "@/lib/riyadh-time";
import { currentUser } from "@/lib/session";
import { loadCourseView } from "@/services/month-course.service";
import { loadRevenue } from "@/services/profit.service";

export const dynamic = "force-dynamic";

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const TITLE = "هدف البيع";

const monthColumns: Column<MonthCourse>[] = [
  { key: "month", header: "الشهر", primary: true, cell: (c) => formatMonth(c.month) },
  { key: "covered", header: "غطّى مصاريفه", cell: (c) => (c.covered ? <>{c.covered.estimated && "نحو "}{formatWeekday(c.covered.day)}</> : <span className="font-bold text-danger">لم يغطِّها</span>) },
  { key: "need", header: "يلزم في اليوم", numeric: true, cell: (c) => <Money minor={c.needPerDayMinor} /> },
  { key: "sold", header: "بيع في اليوم", numeric: true, cell: (c) => {
    const done = c.days.filter((d) => d.paidMinor !== null && !d.partial);
    return <Money minor={Math.round(done.reduce((s, d) => s + (d.paidMinor ?? 0), 0) / Math.max(1, done.length))} />;
  } },
  { key: "cushion", header: "فوق الحد", numeric: true, cell: (c) => <span className={(c.cushionBp ?? 0) < 0 ? "font-bold text-danger" : ""}>{formatShare(c.cushionBp)}</span> },
  { key: "profit", header: "الربح قبل تحويلاتك", numeric: true, headline: true, cell: (c) => (c.ended ? <Money minor={c.landing.expectedMinor} /> : <>نحو <Rough minor={c.landing.expectedMinor} /></>) },
];

/**
 * هدفُ البيع — «كم يلزم أن أبيع ليغطّي المقهى مصاريفَه؟ وأين نحن من الشهر؟ وماذا لو تغيّر شيء؟»
 * (`lib/finance/month-course.ts`). قراءةٌ فوق قائمة الدخل: لا يُنشئ قيداً ولا يغيّر رقماً.
 */
export default async function TargetPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const user = await currentUser();
  if (!user) redirect("/login?from=/finance/target");
  if (!can(user.role, "amounts:view")) return <PageShell user={user} title={TITLE}><NoAccess what="هدف البيع" /></PageShell>;

  const q = await searchParams;
  const months = [...(await loadRevenue()).keys()].sort().reverse();
  const month = q.month && MONTH_RE.test(q.month) && months.includes(q.month) ? q.month : months[0] ?? currentMonthRiyadh();
  const view = months.length > 0 ? await loadCourseView(month) : null;
  if (!view) {
    return (
      <PageShell user={user} title={TITLE} intro="كم يلزم أن يبيع المقهى كل يوم ليغطّي مصاريفه.">
        {months.length > 0 && <MonthTabs base="/finance/target" months={months} active={month} />}
        <div className="mt-5"><EmptyState icon={Goal} title="لا يُعرف الهدف بعد" hint="يحتاج إلى مبيعات من فودكس، وإلى شهر واحد مكتمل فيه جرد لتُعرف كلفة ما يُباع." action={<LinkButton href="/finance" size="sm">افتح الربح</LinkButton>} /></div>
      </PageShell>
    );
  }

  const { course: c, base } = view;
  const mood = courseMood(c);
  const today = c.days.find((d) => d.partial);
  const before = view.months.find((m) => m.month < c.month);
  const shift = coverShift(c, before);
  const left = daysLeft(c);
  const estimates = c.costs.filter((x) => x.kind === "ESTIMATE");

  return (
    <PageShell user={user} width="wide" title={TITLE} intro="كم يلزم أن يبيع المقهى ليغطّي مصاريفه، وأين يقف الشهر الآن، وماذا يحدث لو تغيّر شيء.">
      <MonthTabs base="/finance/target" months={months} active={month} />

      <Card className="ui-lead mt-5" tone={mood === "bad" ? "danger" : undefined}>
        <h2 className={`text-lg font-bold leading-snug sm:text-xl ${mood === "bad" ? "text-danger" : mood === "tight" ? "text-warn" : ""}`}>{courseHeadline(c)}</h2>
        <p className="mb-4 mt-1.5 max-w-3xl text-[13px] leading-relaxed text-ink-soft">
          {shift !== null && before && <>{shiftWords(shift, before)}. </>}
          {c.ownerMinor > 0 && (c.coveredWithOwner
            ? <T s={c.coveredWithOwner.estimated ? "وتحويلاتك لحسابك ({0}) تُغطّى نحو يوم {1}. " : "وتحويلاتك لحسابك ({0}) غُطّيت يوم {1}. "} a={[<Money key="0" minor={c.ownerMinor} />, formatWeekday(c.coveredWithOwner.day)]} />
            : <T s="وتحويلاتك لحسابك ({0}) أكبر مما يبقى بعد المصاريف. " a={[<Money key="0" minor={c.ownerMinor} />]} />)}
          <T s="يبقى من كل ريال {0} بعد المكوّنات ورسوم الشبكة." a={[formatShare(c.keepBp)]} />
        </p>
        <CourseBar course={c} />
      </Card>
      {c.unread && (
        <Callout tone="warn" className="mt-4" title={`لم تصل من فودكس مبيعات ${countNoun(c.unread.days, DAY)}`} action={<LinkButton href="/money/foodics" size="sm">اقرأها من فودكس</LinkButton>}>
          <T s="{0}. حُسبت هنا بمعتاد أيامها، فالحكم على الشهر تقدير حتى تُقرأ." a={[<bdi key="0">{formatRange(c.unread.from, c.unread.to)}</bdi>]} />
        </Callout>
      )}

      <div className="ui-figures mt-4 grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {today ? (
          <KeyFigure icon={Goal} label="يلزم اليوم" value={<Money minor={today.needMinor} currency />}
            sub={today.expectedMinor !== null ? <T s="نصيب {0} من مصاريف المقهى. ومعتاد مثله {1}." a={[formatWeekday(today.day).split(" ")[0], <Money key="1" minor={today.expectedMinor} />]} /> : undefined}>
            <Meter value={today.paidMinor ?? 0} max={today.needMinor} tone={(today.paidMinor ?? 0) >= today.needMinor ? "ok" : "accent"} label="ما بيع من نصيب اليوم" />
            <p className="mt-2 text-xs text-ink-soft">
              {(today.paidMinor ?? 0) >= today.needMinor
                ? <T s="بيع {0}، واليوم غطّى نصيبه." a={[<strong key="0" className="text-ink"><Money minor={today.paidMinor ?? 0} /></strong>]} />
                : <T s="بيع {0}، وبقي {1}." a={[<strong key="0" className="text-ink"><Money minor={today.paidMinor ?? 0} /></strong>, <strong key="1" className="text-ink"><Money minor={today.needMinor - (today.paidMinor ?? 0)} /></strong>]} />}
            </p>
          </KeyFigure>
        ) : (
          <KeyFigure icon={Goal} label="كان يلزم في اليوم" value={<Money minor={c.needPerDayMinor} currency />} sub="متوسط ما يغطّي مصاريف المقهى، شاملاً الضريبة." />
        )}
        <KeyFigure icon={TrendingUp} tone={c.landing.expectedMinor < 0 ? "danger" : undefined} label={c.ended ? "ربح الشهر قبل تحويلاتك" : monthPassed(c) ? "ربح الشهر تقديراً" : "يتّجه الشهر إلى"}
          value={c.ended ? <Money minor={c.landing.expectedMinor} currency signed /> : <Rough minor={c.landing.expectedMinor} />}
          sub={c.ended ? undefined : <>
            {monthPassed(c) ? "ربح قبل تحويلاتك، والأيام التي لم تُقرأ بمعتادها." : <T s="ربح قبل تحويلاتك، إن بقيت الأيام الـ{0} الباقية كمعتادها." a={[left]} />}
            {c.landing.lowMinor !== null && c.landing.highMinor !== null && <> <T s="والمدى من {0} إلى {1}." a={[<Rough key="0" minor={c.landing.lowMinor} />, <Rough key="1" minor={c.landing.highMinor} />]} /></>}
          </>}>
          {c.ownerMinor > 0 && <p className="text-xs text-ink-soft"><T s="وبعد تحويلاتك {0}" a={[<strong key="0" className={c.landingAfterOwner.expectedMinor < 0 ? "text-danger" : "text-ink"}>{c.ended ? <Money minor={c.landingAfterOwner.expectedMinor} signed /> : <Rough minor={c.landingAfterOwner.expectedMinor} />}</strong>]} /></p>}
        </KeyFigure>
        <KeyFigure icon={Store} tone={(c.cushionBp ?? 0) < 0 ? "danger" : undefined} label={(c.cushionBp ?? 0) < 0 ? "ينقص عن الحد" : "فوق حد الخسارة"} value={<span className="nums">{formatShare(c.cushionBp === null ? null : Math.abs(c.cushionBp))}</span>}
          sub={(c.cushionBp ?? 0) < 0
            ? <T s="يلزم {0} في اليوم وسطياً ليغطّي المقهى مصاريفه." a={[<Money key="0" minor={c.needPerDayMinor} />]} />
            : <T s="لو نزلت المبيعات بأكثر من هذا القدر خسر المقهى. حدّه {0} في اليوم وسطياً{1}." a={[<Money key="0" minor={c.needPerDayMinor} />, c.ownerMinor > 0 && <T key="1" s="، و{0} ليغطّي تحويلاتك أيضاً" a={[<Money key="0" minor={c.needWithOwnerPerDayMinor} />]} />]} />} />
      </div>

      <Section title="كيف غطّى الشهر مصاريفه" icon={CalendarRange} hint="الخط المتصل ما حدث. والمتقطع معتاد الأيام الباقية: متوسط آخر أربعة أيام من يوم الأسبوع نفسه. والظل حوله خطأ هذه الطريقة حين جُرّبت على الشهرين الماضيين، ويقع الواقع داخله في أربع مرات من كل خمس.">
        <CourseChart course={c} />
      </Section>

      <div className="mt-10 grid grid-cols-[minmax(0,1fr)] gap-x-6 gap-y-10 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <Section title="يوماً بيوم" icon={CalendarDays} hint="كل يوم بما بيع فيه، ولونه يقول هل حمل نصيبه. ونصيب الخميس أكبر من نصيب الأحد لأنه يبيع أكثر.">
          <CourseCalendar course={c} />
        </Section>
        <Section title="من أين جاء الهدف" icon={Receipt} hint="مصاريف الشهر كله التي لا تتغير بعدد الأكواب. المكوّنات ورسوم الشبكة خارجها لأنها تُطرح من كل بيعة.">
          <Card padded={false}>
            <ul className="divide-y divide-line-soft">
              {[...c.costs].sort((a, b) => b.amountMinor - a.amountMinor).map((x) => (
                <li key={x.id} className="flex items-baseline justify-between gap-4 px-4 py-2.5 text-[13px]">
                  <span className="min-w-0"><bdi dir="auto">{x.label}</bdi>{x.kind !== "KNOWN" && <span className="ms-2 inline-block"><Badge tone={x.kind === "DUE" ? "muted" : "warn"}>{x.kind === "DUE" ? "لم يُدفع بعد" : "تقدير"}</Badge></span>}</span>
                  <Money minor={x.amountMinor} />
                </li>
              ))}
              <li className="flex items-baseline justify-between gap-4 bg-sunken/60 px-4 py-2.5 text-[13px] font-bold"><span>مصاريف المقهى للشهر كله</span><Money minor={c.fixedMinor} /></li>
              <li className="flex items-baseline justify-between gap-4 px-4 py-2.5 text-[13px]"><span>ما يلزم بيعه لتغطيتها، شاملاً الضريبة</span><strong><Money minor={c.needMonthMinor} /></strong></li>
            </ul>
          </Card>
          {estimates.length > 0 && <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-muted"><Info className="mt-0.5 h-3 w-3 shrink-0" strokeWidth={2} aria-hidden />ما كُتب عليه «تقدير» لم تصل فاتورته بعد، فحُسب بمتوسط آخر ثلاثة أشهر.</p>}
        </Section>
      </div>

      <Section title="ماذا لو؟" icon={FlaskConical} hint="حرّك المقابض لترى أثرها على ربح شهر كهذا. هذا حساب لا توقع: كم زبوناً تخسره لو رفعت السعر تقديرك أنت. ولا يُحفظ شيء.">
        <WhatIf base={base} />
      </Section>

      <Section title="شهراً بشهر" icon={CalendarRange} hint="متى غطّى كل شهر مصاريفه، وكم كان فوق حد الخسارة. كلما تأخر اليوم ضاق الهامش.">
        <DataTable columns={monthColumns} rows={view.months} keyOf={(m) => m.month} hrefOf={(m) => `/finance/target?month=${m.month}`} />
      </Section>
    </PageShell>
  );
}
