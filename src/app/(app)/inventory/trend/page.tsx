import { formatSignedRiyalsDisplay } from "@/lib/money";
import { redirect } from "next/navigation";
import Link from "next/link";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { PageShell } from "@/components/page-shell";
import { ArrowLeft, TrendingDown, TrendingUp } from "lucide-react";
import { DataTable, EmptyState, LinkButton, LinkTabs, NoAccess, Section, Stat, StatGrid, type Column } from "@/components/ui";
import { COUNT, VarianceSplit, formatWeek } from "@/components/inventory-ui";
import { PRODUCT, STOCK_COUNT, countNoun, countNounGen } from "@/lib/arabic";
import { isThin } from "@/lib/inventory/coverage";
import { Money } from "@/components/money";
import { listCounts } from "@/services/inventory.service";
import { loadProductTrends } from "@/services/inventory-trend.service";
import { judgeTrend, type ProductTrend, type TrendPoint } from "@/lib/inventory/waste-trend";
import { LossBars, PartialNote, TrendBadge, TrendSentence, TrendSpark, share } from "@/components/loss-trend";
import { formatBp } from "@/lib/inventory/equation";
import { combineSummaries } from "@/lib/inventory/variance-summary";
import { readableQuantity } from "@/lib/finance/quantity";
import { todayInRiyadh, addDays } from "@/lib/riyadh-time";
import { T } from "@/components/i18n/t";

export const dynamic = "force-dynamic";

/**
 * الاتّجاه — تحليلٌ تاريخيّ لا تنبّؤ.
 *
 * والسؤال: **أتتحسّن أم تسوء؟** لا «كم سيكون الأسبوع القادم». وقد
 * كُتب في هذا المستودع من قبل أنّ المقياس لا يقيس نفسه بنفسه؛ وهنا
 * القاعدةُ نفسها: يُعرَض ما وقع، ولا يُمدّ خطٌّ إلى المستقبل.
 */
const WINDOWS = [
  { key: "4", label: "آخر 4 أسابيع", weeks: 4 },
  { key: "8", label: "آخر 8 أسابيع", weeks: 8 },
  { key: "13", label: "آخر 3 أشهر", weeks: 13 },
  { key: "26", label: "آخر 6 أشهر", weeks: 26 },
  { key: "all", label: "كل الجرود", weeks: 520 },
];

/** تصفيةُ جدول الأصناف بحكمها. */
const SHOWS = [
  { key: "all", label: "كلها" },
  { key: "WORSENING", label: "تسوء" },
  { key: "IMPROVING", label: "تتحسّن" },
  { key: "STEADY", label: "ثابتة" },
  { key: "TOO_FEW", label: "لا يكفي للحكم" },
] as const;

export default async function InventoryTrendPage({
  searchParams,
}: {
  searchParams: Promise<{ window?: string; show?: string }>;
}) {
  const params = await searchParams;
  const user = await currentUser();
  if (!user) redirect("/login?from=/inventory/trend");
  if (!can(user.role, "inventory:view") || !can(user.role, "amounts:view")) {
    return (
      <PageShell user={user} width="wide" title="اتجاه الجرد">
        <NoAccess what="الجرد" />
      </PageShell>
    );
  }

  /* الاتجاهُ يحتاج جروداً كثيرة: الافتراضيُّ كلُّها، لا آخرُ أربعة أسابيع */
  const chosen = WINDOWS.find((w) => w.key === params.window) ?? WINDOWS[WINDOWS.length - 1];
  const show = SHOWS.find((x) => x.key === params.show)?.key ?? "all";
  const since = addDays(todayInRiyadh(), -chosen.weeks * 7);

  const all = await listCounts(80);
  const finalisedAll = all.filter((c) => c.status === "FINALISED").length;
  const inWindow = all.filter((c) => c.status === "FINALISED" && c.periodEnd >= since);
  const productTrends = await loadProductTrends(since);

  /*
    ── المقاديرُ تُجمَع، لا الصافي ──

    نقصُ أسبوعٍ لا تُطفئه زيادةُ أسبوعٍ آخر. فالمؤشّرُ الأوّل هو النقص،
    ويليه حجمُ الفروق، والصافي يُذكَر ثانويّاً ولا يقود.
  */
  const total = combineSummaries(inWindow.map((c) => c.summary));
  const counted = inWindow.length;
  const thinCounts = inWindow.filter((c) => isThin(c.coverage)).length;
  /* متوسّطُ ما دخل الحسابَ من المبيعات — «٠ من ١٣ مكتملة» كانت حالَ كلّ جرد فلا تقول شيئاً */
  const covered = inWindow.flatMap((c) => (c.coverage.unitsCoveredBp === null ? [] : [c.coverage.unitsCoveredBp]));
  const coveredBp = covered.length === 0 ? null : Math.round(covered.reduce((s, x) => s + x, 0) / covered.length);

  const chrono = [...inWindow].reverse();

  /* حكمُ المقهى كلِّه: نسبةُ نقص كلّ جردٍ من استهلاكه، بالقاعدة نفسها التي تحكم كلَّ صنف */
  const overallPoints: TrendPoint[] = chrono.map((c) => ({
    countId: c.id, periodEnd: c.periodEnd, shortageBp: c.summary.linesMeasured === 0 ? null : c.summary.shortageRateBp,
    shortageMilli: 0, shortageCostMinor: c.summary.shortageCostMinor, recordedWasteMilli: 0,
    partial: isThin(c.coverage),
  }));
  const overall = judgeTrend(overallPoints);
  const shown = show === "all" ? productTrends : productTrends.filter((t) => t.judgement.verdict === show);
  const countOf = (v: string) => (v === "all" ? productTrends.length : productTrends.filter((t) => t.judgement.verdict === v).length);
  const tabHref = (w: string, sh: string) => `/inventory/trend?window=${w}${sh === "all" ? "" : `&show=${sh}`}`;
  /* ما يسوء بالاسم، الأغلى نقصاً أوّلاً — «يسوء» بلا أسماء لا يُعمَل به */
  const worsening = productTrends
    .filter((t) => t.judgement.verdict === "WORSENING")
    .sort((a, b) => (b.totalShortageCostMinor ?? -1) - (a.totalShortageCostMinor ?? -1));
  const improving = productTrends.filter((t) => t.judgement.verdict === "IMPROVING");

  return (
    <PageShell
      user={user}
      width="wide"
      title="اتجاه الجرد"
      intro="هل يتحسن الجرد أم يسوء؟ تحليل لما حدث فعلاً، بلا توقعات."
    >
      {/* المدّةُ لا تُختار قبل أن يوجد ما يُحلَّل */}
      {finalisedAll > 0 && (
        <LinkTabs
          label="مدة التحليل"
          items={WINDOWS.map((w) => ({ href: tabHref(w.key, show), label: w.label, active: w.key === chosen.key }))}
        />
      )}

      {inWindow.length === 0 ? (
        <div className={finalisedAll > 0 ? "mt-6" : ""}>
          <EmptyState
            icon={TrendingUp}
            title={finalisedAll === 0 ? "لا يوجد جرد مقفل بعد، والاتجاه يحتاج إلى جردين." : "لا يوجد جرد مقفل في هذه المدة."}
            hint={finalisedAll === 0
              ? "لا يُعرف الاتجاه من نقطة واحدة. أقفل جردين أسبوعيين لترى هنا هل يتحسن النقص أم يسوء، ولا يُرسم خط لما لم يحدث بعد."
              : `في السجل ${countNoun(finalisedAll, COUNT)} مقفلة خارج هذه المدة. وسّع المدة لتراها.`}
            action={finalisedAll === 0
              ? <LinkButton href="/inventory" variant="primary" size="sm">إلى الجرد الحالي</LinkButton>
              : <LinkButton href="/inventory/trend?window=26" variant="primary" size="sm">آخر 6 أشهر</LinkButton>}
          />
        </div>
      ) : (
        <>
          {/*
            ── الجوابُ أوّلاً: أيتحسّن أم يسوء، وما الذي يسوء بأسمائه ──

            كان الحكمُ في القسم الثاني تحت ستّة أرقام، وأسماءُ ما يسوء في
            جدولٍ بعده. فصار رأسَ الصفحة: الحكمُ بجملته، ثمّ أغلى ما يسوء
            وكلٌّ يفتح صنفه.
          */}
          <section aria-labelledby="verdict-title" className="ui-lead mt-6 rounded-2xl border border-line bg-raised p-5 shadow-raised sm:p-6">
            <div className="flex flex-wrap items-center gap-2">
              <TrendBadge verdict={overall.verdict} />
              <span className="text-xs text-muted">
                <T s="{0} في {1}" a={[countNoun(counted, COUNT), formatWeek(chrono[0].periodStart, chrono[chrono.length - 1].periodEnd)]} />
              </span>
            </div>
            <h2 id="verdict-title" className="mt-2 text-lg font-bold leading-relaxed sm:text-xl">
              <TrendSentence j={overall} subject="الفاقد في المقهى" />
            </h2>
            <PartialNote points={overallPoints} />
            {(worsening.length > 0 || improving.length > 0) && (
              <div className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                {worsening.length > 0 && (
                  <div className="min-w-0">
                    <h3 className="flex items-center gap-1.5 text-[13px] font-bold text-danger">
                      <TrendingUp className="h-4 w-4" strokeWidth={2} aria-hidden />
                      <span><T s="يسوء في {0}، أغلاها نقصاً أولاً" a={[countNounGen(worsening.length, PRODUCT)]} /></span>
                    </h3>
                    <ul className="mt-2 divide-y divide-line-soft rounded-xl border border-line">
                      {worsening.slice(0, 4).map((t) => (
                        <li key={t.productId}>
                          <Link href={`/inventory/items/${t.productId}`} className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5 transition-colors hover:bg-hover">
                            <span className="min-w-0 flex-1 basis-full break-words text-sm font-bold sm:basis-0">{t.productName}</span>
                            <span className="nums text-xs text-ink-soft">
                              {t.judgement.earlierBp !== null && t.judgement.recentBp !== null
                                ? `${share(t.judgement.earlierBp)} ← ${share(t.judgement.recentBp)}`
                                : "—"}
                            </span>
                            <span className="ms-auto w-24 text-end text-xs sm:ms-0">
                              {t.totalShortageCostMinor === null
                                ? <span className="text-muted">كلفة غير معروفة</span>
                                : <Money minor={t.totalShortageCostMinor} tone="danger" />}
                            </span>
                            <ArrowLeft className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} aria-hidden />
                          </Link>
                        </li>
                      ))}
                    </ul>
                    {worsening.length > 4 && (
                      <Link href={`${tabHref(chosen.key, "WORSENING")}#products`} className="mt-2 inline-flex min-h-11 items-center text-xs font-bold text-accent hover:underline sm:min-h-0">
                        <span><T s="كل ما يسوء ({0})" a={[<span key="0" className="nums">{worsening.length}</span>]} /></span>
                      </Link>
                    )}
                  </div>
                )}
                {improving.length > 0 && (
                  <div className="min-w-0">
                    <h3 className="flex items-center gap-1.5 text-[13px] font-bold text-ok">
                      <TrendingDown className="h-4 w-4" strokeWidth={2} aria-hidden />
                      <T s="يتحسّن في {0}" a={[countNounGen(improving.length, PRODUCT)]} />
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-ink-soft">
                      {improving.slice(0, 6).map((t) => t.productName).join(" · ")}
                      {improving.length > 6 ? "…" : ""}
                    </p>
                    <Link href={`${tabHref(chosen.key, "IMPROVING")}#products`} className="mt-1 inline-flex min-h-11 items-center text-xs font-bold text-accent hover:underline sm:min-h-0">
                      اعرضها
                    </Link>
                  </div>
                )}
              </div>
            )}
          </section>

          <div className="mt-8">
            <VarianceSplit
              shortage={total.shortageCostMinor}
              overage={total.overageCostMinor}
              linesShort={total.linesShort}
              linesOver={total.linesOver}
              showAmounts
              across="times"
              measured={total.linesMeasured > 0}
              foot={
                <StatGrid>
                  <Stat
                    label="النقص من تكلفة الاستهلاك"
                    value={total.shortageRateBp === null ? "غير محسوبة" : formatBp(-total.shortageRateBp)}
                    sub={total.consumptionCostComplete ? "نسبة المفقود مما كان يُفترض أن يُصرف" : "محسوبة على ما عُرفت تكلفته فقط"}
                  />
                  <Stat
                    label="حجم الفروق"
                    minor={total.absoluteCostMinor}
                    sub={`النقص والزيادة معاً · الصافي ${formatSignedRiyalsDisplay(total.netCostMinor)}`}
                  />
                  <Stat label="الجرود في المدة" value={countNoun(counted, COUNT)} sub={`من ${formatWeek(chrono[0].periodStart, chrono[chrono.length - 1].periodEnd)}`} />
                  <Stat
                    label="ما دخل من المبيعات في الحساب"
                    value={coveredBp === null ? "غير معروف" : formatBp(coveredBp).replace("+", "")}
                    tone={thinCounts > 0 ? "warn" : undefined}
                    sub={thinCounts > 0 ? `ناقص في ${countNounGen(thinCounts, STOCK_COUNT)}، ففرقها أقل من الحقيقي` : "يكفي لقراءة الفرق في كل الجرود"}
                  />
                </StatGrid>
              }
            />
          </div>

          <Section title="نقص المقهى جرداً جرداً" hint="نقصُ كلّ جردٍ من استهلاكه المتوقَّع، والحكمُ أعلاه بمقارنة نصف الجرود الأوّل بنصفها الأخير.">
            <LossBars points={overallPoints} label="نقص المقهى من استهلاكه المتوقع، جرداً جرداً" />
          </Section>

          <Section
            id="products"
            title="فاقد كل صنف عبر الجرود"
            count={shown.length}
            hint="كلُّ صنفٍ قيس فرقُه في جردٍ مقفل، ويسوء أوّلاً. وما نقص في كلّ جردٍ خللٌ في الطريقة (وصفةٌ أو كمّيّة أو ميزان) يمكن إصلاحُه، والنقصُ مرّةً واحدة حادثة. الهدرُ المسجَّل مخصومٌ من المتوقَّع أصلاً فيُعرض بجانب النقص ولا يُجمع إليه. افتح صنفاً ليظهر رسمُه جرداً جرداً."
          >
            <LinkTabs
              label="تصفية الأصناف بحكمها"
              items={SHOWS.map((x) => ({ href: tabHref(chosen.key, x.key), label: `${x.label} (${countOf(x.key)})`, active: x.key === show }))}
            />
            <div className="mt-3">
              <DataTable
                columns={productColumns}
                rows={shown}
                keyOf={(r) => r.productId}
                hrefOf={(r) => `/inventory/items/${r.productId}`}
                empty={<EmptyState compact icon={TrendingUp} title="لا أصناف بهذا الحكم في هذه المدة." />}
              />
            </div>
          </Section>

          <p className="mt-6 rounded-xl border border-line bg-sunken/60 px-4 py-3 text-[11px] leading-relaxed text-ink-soft">
            <T s="الهدر المسجّل مخصوم من هذه الأرقام أصلاً، فما تراه هنا هو {0} فقط. وكلما سجّلت الهدر أكثر صار هذا الرقم أدق في التعبير عما لا نعرف سببه." a={[<strong key="0">الفرق غير المفسَّر</strong>]} /></p>
        </>
      )}
    </PageShell>
  );
}

const productColumns: readonly Column<ProductTrend>[] = [
  {
    key: "name", header: "الصنف", primary: true,
    /* المتكرّرُ خللٌ في الطريقة (وصفةٌ أو ميزان)، والمرّةُ الواحدة حادثة — كان له جدولٌ ثانٍ بالأصناف نفسها */
    cell: (r) => {
      const measured = r.points.filter((p) => p.shortageBp !== null);
      const short = measured.filter((p) => p.shortageBp! > 0).length;
      return (
        <span className="block min-w-0">
          <span className="break-words font-bold">{r.productName}</span>
          {measured.length > 0 && (
            <span className={`mt-0.5 block text-[11px] ${short === measured.length && short >= 3 ? "font-bold text-danger" : "font-normal text-muted"}`}>
              <T s="نقص في {0} من {1}" a={[<span key="0" className="nums">{short}</span>, <span key="1" className="nums">{measured.length}</span>]} />
            </span>
          )}
        </span>
      );
    },
  },
  { key: "verdict", header: "الاتجاه", cell: (r) => <TrendBadge verdict={r.judgement.verdict} /> },
  { key: "spark", header: "جرداً جرداً", secondary: true, cell: (r) => <TrendSpark points={r.points} verdict={r.judgement.verdict} /> },
  {
    /* ليس `numeric`: عمودُ الرقم يُكتب من اليسار، فكان «من ← إلى» يُقرأ معكوساً والصنفُ الذي يسوء كأنّه يتحسّن */
    key: "move", header: "من ← إلى",
    cell: (r) => r.judgement.earlierBp === null || r.judgement.recentBp === null
      ? <span className="text-muted">—</span>
      : <span className="whitespace-nowrap text-ink-soft"><span className="nums">{share(r.judgement.earlierBp)}</span> ← <span className="nums">{share(r.judgement.recentBp)}</span></span>,
  },
  { key: "avg", header: "متوسط النقص", numeric: true, secondary: true, cell: (r) => <span className="nums text-muted">{r.averageBp === null ? "—" : share(r.averageBp)}</span> },
  { key: "last", header: "آخر جرد", numeric: true, cell: (r) => <span className="nums">{r.lastBp === null ? "—" : share(r.lastBp)}</span> },
  { key: "qty", header: "النقص بالكمية", numeric: true, secondary: true, cell: (r) => <span className="nums">{r.totalShortageMilli === 0 ? "—" : readableQuantity(r.totalShortageMilli, r.baseUnit)}</span> },
  {
    key: "cost", header: "كلفة النقص", numeric: true,
    cell: (r) => r.totalShortageCostMinor === null ? <span className="text-[11px] text-muted">غير معروفة</span> : <Money minor={r.totalShortageCostMinor} tone={r.totalShortageCostMinor > 0 ? "danger" : undefined} />,
  },
  { key: "waste", header: "هدرٌ مسجَّل", numeric: true, secondary: true, cell: (r) => <span className="nums text-muted">{r.totalRecordedWasteMilli === 0 ? "—" : readableQuantity(r.totalRecordedWasteMilli, r.baseUnit)}</span> },
];
