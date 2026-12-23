import { redirect } from "next/navigation";
import { CalendarRange } from "lucide-react";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { PageShell } from "@/components/page-shell";
import { DataTable, EmptyState, Fold, LinkButton, LinkTabs, NoAccess, Section, type Column } from "@/components/ui";
import { formatDay, formatRange, todayInRiyadh } from "@/lib/riyadh-time";
import {
  HABIT_MIN_DAYS_PER_WEEK, HABIT_MIN_WEEKS, HABIT_WEEKS, WEEKDAY_LABEL, unitsText, weekdayOf, type ItemHabit,
} from "@/lib/sales/weekday-habit";
import { loadWeekdayHabit } from "@/services/weekday-habit.service";
import { T } from "@/components/i18n/t";

export const dynamic = "force-dynamic";

/** كم صنفاً يُعرض — الأكثرُ بيعاً أوّلاً؛ والباقي يُقال عددُه. */
const SHOWN = 40;

/**
 * عادةُ البيع — كم يُباع عادةً من كلّ صنفٍ في كلّ يومٍ من الأسبوع (`lib/sales/weekday-habit.ts`).
 * وسيطُ ما بيع فعلاً بأدناه وأعلاه؛ **لا تنبّؤ** ولا خطٌّ إلى المستقبل.
 */
export default async function HabitPage({
  searchParams,
}: {
  searchParams: Promise<{ day?: string }>;
}) {
  const { day: dayParam } = await searchParams;
  /* اليومُ بتوقيت الرياض افتراضاً — «ماذا أحضّر اليوم؟»؛ وغيرُه بضغطة يبقى في العنوان */
  const today = weekdayOf(todayInRiyadh());
  const dayNum = Number(dayParam);
  const day = Number.isInteger(dayNum) && dayNum >= 0 && dayNum <= 6 && dayParam !== undefined && dayParam !== "" ? dayNum : today;
  const user = await currentUser();
  if (!user) redirect("/login?from=/inventory/habit");
  if (!can(user.role, "inventory:view")) {
    return (
      <PageShell user={user} title="نمط البيع">
        <NoAccess what="الجرد" />
      </PageShell>
    );
  }

  const h = await loadWeekdayHabit();
  const canImport = can(user.role, "inventory:count");

  const columns: readonly Column<ItemHabit>[] = [
    { key: "item", header: "الصنف", primary: true, cell: (i) => <><span className="break-words font-bold">{i.itemName}</span>{i.since && <span className="block text-[11px] font-normal text-muted"><T s="جديد، يُباع منذ {0}" a={[formatDay(i.since)]} /></span>}</> },
    ...WEEKDAY_LABEL.map((label, wd): Column<ItemHabit> => ({
      key: `d${wd}`,
      header: wd === today ? `${label} (اليوم)` : label,
      numeric: true,
      cell: (i) => {
        const s = i.byWeekday[wd];
        if (s.medianMilli === null || s.minMilli === null || s.maxMilli === null) return <span className="text-[11px] text-muted">غير معروف</span>;
        /* أعلى أيّام الصنف يُعلَّم — يومُ الذروة هو ما يُحضَّر له */
        const peak = Math.max(...i.byWeekday.map((x) => x.medianMilli ?? -1));
        const isPeak = s.medianMilli === peak && s.medianMilli > 0;
        return (
          <span className={`block ${wd === day ? "rounded-md bg-accent-soft/70 px-1.5 py-0.5" : ""}`}>
            <span className={`nums block font-bold ${isPeak ? "text-accent" : ""}`}>{unitsText(s.medianMilli)}{isPeak && <span className="sr-only"> (أعلى أيامه)</span>}</span>
            <span className="nums block text-[11px] font-normal text-muted" dir="ltr">{unitsText(s.minMilli)}–{unitsText(s.maxMilli)}</span>
          </span>
        );
      },
    })),
  ];

  return (
    <PageShell
      user={user}
      width="wide"
      title="نمط البيع"
      intro="كم يُباع عادةً من كل صنف في كل يوم من أيام الأسبوع. الرقم الكبير هو الوسيط لما بيع فعلاً، وتحته أقل كمية وأكثرها. هذا نمط بيع وليس توقعاً، ويفيدك في التحضير والطلب."
    >
      {!h.ready ? (
        <EmptyState
          icon={CalendarRange}
          title={`لا يمكن تحديد نمط البيع بعد: ${h.usableWeeks.length} من ${HABIT_MIN_WEEKS} أسابيع`}
          hint={`يلزم ${HABIT_MIN_WEEKS} أسابيع على الأقل من آخر ${HABIT_WEEKS} (${formatRange(h.windowStart, h.windowEnd)})، في كل منها ${HABIT_MIN_DAYS_PER_WEEK} أيام بمبيعات مستوردة. ${h.droppedWeeks.length > 0 ? `${h.droppedWeeks.length} منها ناقصة الأيام أو بلا ملف.` : ""}`}
          action={canImport ? <LinkButton href="/inventory/import" variant="primary" size="sm">استورد مبيعات فودكس</LinkButton> : undefined}
        />
      ) : (
        <>
          {/*
            ── الجوابُ أوّلاً: ما يُباع عادةً في هذا اليوم ──

            كان الجدولُ سبعةَ أعمدة يُبحث فيها عن عمود اليوم. فصار اليومُ
            قائمةً مرتّبةً بما يُباع منه، والأيّامُ الأخرى بضغطة.
          */}
          <Section
            title={day === today ? `ما يُباع عادةً اليوم (${WEEKDAY_LABEL[day]})` : `ما يُباع عادةً يوم ${WEEKDAY_LABEL[day]}`}
            className="mt-0!"
            hint="الوسيط لما بيع فعلاً في هذا اليوم، وبجانبه أقل كمية وأكثرها. للتحضير والطلب، لا وعداً بما سيُباع."
          >
            <LinkTabs
              label="اليوم"
              items={WEEKDAY_LABEL.map((label, wd) => ({
                href: wd === today ? "/inventory/habit" : `/inventory/habit?day=${wd}`,
                label: wd === today ? `${label} · اليوم` : label,
                active: wd === day,
              }))}
            />
            {(() => {
              const top = h.items
                .filter((i) => (i.byWeekday[day].medianMilli ?? 0) > 0)
                .sort((a, b) => (b.byWeekday[day].medianMilli ?? 0) - (a.byWeekday[day].medianMilli ?? 0))
                .slice(0, 12);
              return top.length === 0 ? (
                <p className="mt-3 text-sm text-muted">لا صنف يُباع عادةً في هذا اليوم.</p>
              ) : (
                <ol className="mt-3 grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {top.map((i) => {
                    const s = i.byWeekday[day];
                    return (
                      <li key={i.itemId} className="flex items-baseline gap-3 rounded-xl border border-line bg-raised px-3.5 py-2.5 shadow-raised">
                        <span className="min-w-0 flex-1 break-words text-sm font-bold">{i.itemName}{i.since && <span className="block text-[11px] font-normal text-muted"><T s="جديد، يُباع منذ {0}" a={[formatDay(i.since)]} /></span>}</span>
                        <span className="text-end">
                          <span className="nums block text-base font-bold">{unitsText(s.medianMilli!)}</span>
                          {s.minMilli !== null && s.maxMilli !== null && (
                            <span className="nums block text-[11px] text-muted" dir="ltr">{unitsText(s.minMilli)}–{unitsText(s.maxMilli)}</span>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ol>
              );
            })()}
            {h.stopped.length > 0 && (
              <p className="mt-3 text-[11px] leading-relaxed text-muted"><T s="لم يُبَع منها شيء في آخر أسبوعين فلم تُحسب: {0}." a={[h.stopped.slice(0, 8).join("، ") + (h.stopped.length > 8 ? "…" : "")]} /></p>
            )}
          </Section>

          {/* جوابُ الصفحة اليومُ أعلاه؛ والأسبوعُ كلُّه (١٤ شاشة على الجوّال) مرجعٌ يُفتح بضغطة */}
          <Fold className="mt-8" summary={<T s="الأسبوع كله: {0} صنفاً يوماً بيوم" a={[Math.min(SHOWN, h.items.length)]} />} aside={<span className="text-[11px] font-normal text-muted">{formatRange(h.windowStart, h.windowEnd)}</span>}>
            <p className="text-xs leading-relaxed text-ink-soft">
              <T s="مبني على {0} أسابيع. تُحسب أسطر المنتجات فقط، دون الإضافات والمبيعات الملغاة والمرتجعة. اليوم الذي لا توجد فيه أي عملية بيع في الملف لا يدخل الحساب، لأنه يوم إغلاق أو بياناته ناقصة. أما اليوم الذي بيعت فيه أصناف أخرى ولم يُبع فيه هذا الصنف فيُحسب صفراً حقيقياً.{1}" a={[h.usableWeeks.length, h.droppedWeeks.length > 0 && ` استُبعد ${h.droppedWeeks.length} من أسابيع الفترة لنقص أيامها.`]} />
            </p>
            <div className="mt-4">
              <DataTable columns={columns} rows={h.items.slice(0, SHOWN)} keyOf={(i) => i.itemId} searchOf={(i) => i.itemName} />
            </div>
            {h.items.length > SHOWN && (
              <p className="mt-3 text-[11px] text-muted"><T s="يعرض أكثر {0} صنفاً مبيعاً من أصل {1}." a={[SHOWN, h.items.length]} /></p>
            )}
          </Fold>
        </>
      )}
    </PageShell>
  );
}
