import Link from "next/link";
import { ArrowLeft, TrendingDown, TrendingUp, Waves } from "lucide-react";
import { ColumnChart, type ChartPoint } from "@/components/column-chart";
import { Money } from "@/components/money";
import { Delta } from "@/components/ui";
import { T } from "@/components/i18n/t";
import { ORDER, countNoun, countNounGen } from "@/lib/arabic";
import { causeOf, headline, latestLine, moodOf, whereOf, type Mood } from "@/lib/growth/words";
import type { Trend, Window } from "@/lib/growth/trend";
import { formatRiyalsDisplay } from "@/lib/money";
import { formatRange } from "@/lib/riyadh-time";

/**
 * حالُ المبيعات بجملةٍ ورقمٍ وأسابيعَ تُرى — «هل أبيع أكثر أم أقلّ ممّا أقدر عليه؟».
 *
 * كانت الرئيسيّةُ تقول مبيعاتِ اليوم مقابل الأسبوع الماضي، ففات صاحبَها أنّ كلَّ أسبوعٍ أقلُّ ممّا قبله
 * بقليل. فهنا الأسابيعُ متجاورة، والأربعةُ الأخيرة بلونها، والحكمُ من `buildTrend` وحده.
 */
const MOOD: Record<Mood, { icon: typeof TrendingUp; chip: string; text: string }> = {
  bad: { icon: TrendingDown, chip: "bg-danger-bg text-danger", text: "text-danger" },
  good: { icon: TrendingUp, chip: "bg-ok-bg text-ok", text: "text-ok" },
  calm: { icon: Waves, chip: "bg-sunken text-ink-soft", text: "text-ink" },
};

export function weekPoints(weeks: readonly Window[]): ChartPoint[] {
  return weeks.map((w, i) => ({
    key: w.from,
    label: `${Number(w.from.slice(8))}/${Number(w.from.slice(5, 7))}`,
    title: formatRange(w.from, w.to),
    values: [w.openDays === 0 ? null : w.paidMinor],
    strong: i >= weeks.length - 4,
    note: w.openDays > 0 && w.openDays < 7 ? `أُغلق المقهى أو نقصت القراءة ${countNoun(7 - w.openDays, { one: "يوماً", two: "يومين", few: "أيام", many: "يوماً" })}` : undefined,
    extra: [
      { label: "الطلبات", value: w.orders.toLocaleString("en-US") },
      ...(w.orders > 0 ? [{ label: "متوسط الطلب", value: formatRiyalsDisplay(Math.round(w.paidMinor / w.orders)) }] : []),
    ],
  }));
}

export function TrendHeadline({ trend: t, level = "h2" }: { trend: Trend; level?: "h2" | "p" }) {
  const mood = MOOD[moodOf(t)];
  const Icon = mood.icon;
  const Tag = level;
  return (
    <div className="flex items-start gap-3">
      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${mood.chip}`}>
        <Icon className="h-5 w-5" strokeWidth={2} aria-hidden />
      </span>
      <div className="min-w-0">
        <Tag className={`text-pretty text-base font-bold leading-snug sm:text-lg ${mood.text}`}>{headline(t)}</Tag>
        <p className="mt-0.5 text-[11px] leading-relaxed text-muted sm:text-xs">
          <T s="آخر أربعة أسابيع، {0}" a={[formatRange(t.now.from, t.now.to)]} />
        </p>
      </div>
    </div>
  );
}

/** فرقٌ بالريال ونسبتُه عن فترةٍ بعينها — والفترةُ مكتوبةٌ بأيّامها. */
export function Versus({ label, minor, bp, window: w }: { label: string; minor: number; bp: number | null; window: Window }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-bold text-muted">{label}</dt>
      <dd className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px] font-bold sm:text-base">
        <bdi dir="ltr" className={minor < 0 ? "text-danger" : minor > 0 ? "text-ok" : ""}>{minor > 0 && <span className="nums">+</span>}<Money minor={minor} /></bdi>
        <Delta pct={bp === null ? null : bp / 100} favourable={minor === 0 ? null : minor > 0} />
      </dd>
      <dd className="mt-0.5 text-[11px] leading-relaxed text-muted">
        <T s="كان {0} {1}" a={[<Money key="0" minor={w.paidMinor} />, formatRange(w.from, w.to)]} />
      </dd>
    </div>
  );
}

/** بطاقةُ الرئيسيّة: كلُّها رابطٌ إلى «النموّ». */
/** `market` جملةُ السوق (`marketVerdict`) — أنزل الناسُ كلُّهم أم المقهى وحده؛ بلاها لا تُقال. */
export function TrendCard({ trend: t, market = null }: { trend: Trend; market?: string | null }) {
  const where = whereOf(t);
  const latest = latestLine(t);
  const cause = causeOf(t);
  return (
    <section aria-label="حال المبيعات" className="mt-3 rounded-2xl border border-line bg-raised p-4 shadow-raised sm:mt-4 sm:p-5">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:items-center">
        <div className="min-w-0">
          <TrendHeadline trend={t} />
          {/* على الجوّال الحكمُ والموضعُ والأسابيع — والمبلغان في الصفحة، فتبقى القراراتُ قريبة */}
          <p className="mt-3 hidden text-[13px] leading-relaxed text-ink-soft sm:block">
            <T
              s="دفع الزبائن {0}، بـ{1} في اليوم، مقابل {2} في الأسابيع الأربعة قبلها."
              a={[
                <strong key="0" className="text-ink"><Money minor={t.now.paidMinor} /></strong>,
                countNounGen(Math.round(t.now.orders / Math.max(1, t.now.openDays)), ORDER),
                <Money key="2" minor={t.before.paidMinor} />,
              ]}
            />
            {cause && <> {cause}</>}
          </p>
          {latest && <p className="mt-2.5 text-[13px] font-bold leading-relaxed text-ink">{latest}</p>}
          {market && <p className="mt-2.5 text-[13px] leading-relaxed text-ink-soft">{market}</p>}
          {where && (
            <p className="mt-2.5 text-[13px] leading-relaxed text-ink-soft">
              <T s="{0}: {1}." a={[<span key="0" className="font-bold text-ink">{t.deltaMinor < 0 ? "أكثر النقص" : "أكثر الزيادة"}</span>, where]} />
            </p>
          )}
          <Link href="/finance/growth" className="mt-2 inline-flex min-h-11 items-center gap-1 text-xs font-bold text-accent hover:underline hover:underline-offset-4 sm:min-h-8">
            {t.deltaMinor < 0 ? "أين نقصت، وماذا أجرّب؟" : "افتح النموّ"}
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
          </Link>
        </div>
        <ColumnChart
          unit="money"
          label="مبيعات كل أسبوع"
          series={[{ name: "ما دفعه الزبائن" }]}
          points={weekPoints(t.weeks.slice(-20))}
          height={96}
          framed={false}
          compact
        />
      </div>
    </section>
  );
}
