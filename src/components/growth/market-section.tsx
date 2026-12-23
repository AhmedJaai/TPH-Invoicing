import { ColumnChart, type ChartPoint } from "@/components/column-chart";
import { T } from "@/components/i18n/t";
import { Money } from "@/components/money";
import { Badge, Delta, Section } from "@/components/ui";
import { DAY, countNoun } from "@/lib/arabic";
import { pct } from "@/lib/growth/words";
import { FLAT_BP, type MarketRow, type SeasonWeek } from "@/lib/market/compare";
import { marketVerdict, sinceBestLine } from "@/lib/market/words";
import { formatRiyalsDisplay } from "@/lib/money";
import { formatDay, formatRange } from "@/lib/riyadh-time";
import type { MarketView } from "@/services/market.service";

/**
 * «أنت والسوق» — أنزلت المبيعات مع الناس كلِّهم أم وحدها، وماذا يفعل السوقُ في الأسابيع القادمة.
 *
 * المقهى لم يُكمل سنة فلا يعرف مواسمَه من نفسه؛ وإنفاقُ المملكة في المطاعم والمقاهي منشورٌ بأسابيعه نفسها.
 * والرسمُ نصيبُ المقهى من كلّ مليون: يرتفع وينخفض السوقُ بالرواتب والمواسم فيختفي أثرُه منه، ويبقى ما هو من عند المقهى.
 */
function sharePoints(rows: readonly MarketRow[]): ChartPoint[] {
  return rows.map((r, i) => ({
    key: r.weekStart,
    label: `${Number(r.weekStart.slice(8))}/${Number(r.weekStart.slice(5, 7))}`,
    title: formatRange(r.weekStart, r.weekEnd),
    values: [r.perMillionMinor],
    strong: i >= rows.length - 4,
    extra: [
      { label: "مبيعات المقهى", value: formatRiyalsDisplay(r.cafeMinor) },
      { label: "إنفاق السوق بالمليون", value: Math.round(r.marketMinor / 100_000_000).toLocaleString("en-US") },
    ],
  }));
}

function ahead(w: SeasonWeek): string {
  if (Math.abs(w.bp) < FLAT_BP) return "قريب من المعتاد";
  return w.bp > 0 ? `أعلى بـ${pct(w.bp)}` : `أقل بـ${pct(w.bp)}`;
}

function Figure({ label, bp, children }: { label: string; bp: number | null; children?: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-bold leading-relaxed text-muted">{label}</dt>
      <dd className="mt-1 text-[15px] font-bold sm:text-base">{bp === null ? "غير معروف" : <Delta pct={bp / 100} favourable={bp === 0 ? null : bp > 0} />}</dd>
      {children && <dd className="mt-0.5 text-[11px] leading-relaxed text-muted">{children}</dd>}
    </div>
  );
}

export function MarketSection({ view: m, sourceUrl }: { view: MarketView; sourceUrl: string }) {
  const c = m.compare;
  const since = c && sinceBestLine(c);
  return (
    <Section id="market" title="أنت والسوق" hint="السوق هنا إنفاق الناس بالبطاقات في كل مطاعم المملكة ومقاهيها، كما ينشره البنك المركزي كل أسبوع. لا يوجد رقم منشور لمقاهي جدة وحدها.">
      <div className="rounded-2xl border border-line bg-raised p-4 shadow-raised sm:p-6">
        {c ? (
          <>
            <p className="max-w-3xl text-pretty text-[15px] font-bold leading-relaxed">{marketVerdict(c)}</p>
            {since && <p className="mt-1 text-[13px] leading-relaxed text-ink-soft">{since}</p>}
            <dl className="mt-5 grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-3">
              <Figure label="مبيعات المقهى" bp={c.cafeBp}>
                <T s="آخر أربعة أسابيع، {0}، عن الأربعة قبلها" a={[formatRange(c.from, c.to)]} />
              </Figure>
              <Figure label="المطاعم والمقاهي في المملكة" bp={c.marketBp}>
                <T s="لو سار المقهى مع السوق لتغيّرت مبيعاته {0}، والباقي من عنده {1}" a={[<bdi key="0" dir="ltr"><Money minor={c.marketEffectMinor} signed /></bdi>, <bdi key="1" dir="ltr"><Money minor={c.ownEffectMinor} signed /></bdi>]} />
              </Figure>
              <Figure label="كل ما دُفع بالبطاقات في جدة" bp={c.cityBp}>كل الأنشطة، لا المقاهي وحدها</Figure>
            </dl>
            <div className="mt-6">
              <ColumnChart unit="money" label="ما وصل المقهى من كل مليون ريال صُرفت في مطاعم المملكة ومقاهيها" series={[{ name: "من كل مليون ريال" }]} points={sharePoints(c.rows)} height={170} framed={false} />
            </div>
          </>
        ) : (
          <p className="text-[13px] leading-relaxed text-ink-soft"><T s="لا تكفي الأسابيع المنشورة للمقارنة بعد. آخر ما نُشر حتى {0}." a={[formatDay(m.lastWeekEnd)]} /></p>
        )}
        {(m.ahead.length > 0 || m.ramadan) && (
          <div className="mt-6 border-t border-line-soft pt-4">
            <h3 className="text-xs font-bold text-muted">ماذا فعل السوق في هذه الأسابيع من العام الماضي</h3>
            <ul className="mt-2 grid grid-cols-1 gap-x-8 sm:grid-cols-2">
              {m.ahead.map((w) => (
                <li key={w.weekStart} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-line-soft py-2.5 text-[13px]">
                  <span className="min-w-0">{formatRange(w.weekStart, w.weekEnd)}{w.payday && <> <Badge>نزول الرواتب</Badge></>}</span>
                  <span className={`font-bold ${w.bp >= FLAT_BP ? "text-ok" : w.bp <= -FLAT_BP ? "text-danger" : "text-ink-soft"}`}>{ahead(w)}</span>
                </li>
              ))}
            </ul>
            {m.ramadan && (
              <p className="mt-3 text-[13px] leading-relaxed text-ink-soft">
                <T
                  s="رمضان نحو {0}، بعد {1}. في أول أسبوعين كاملين من رمضان الماضي كان إنفاق المطاعم والمقاهي {2} من الأسابيع الأربعة قبله. فخطّط له من الآن: الساعات والطلب والموظفون."
                  a={[<strong key="0" className="text-ink">{formatDay(m.ramadan.startsOn)}</strong>, countNoun(m.ramadan.inDays, DAY), <strong key="2" className="text-ink">{m.ramadan.bp < 0 ? `أقل بـ${pct(m.ramadan.bp)}` : `أعلى بـ${pct(m.ramadan.bp)}`}</strong>]}
                />
              </p>
            )}
          </div>
        )}
        <p className="mt-4 text-[11px] leading-relaxed text-muted">
          <T s="المصدر: {0}، ويصدر كل ثلاثاء. آخر أسبوع قُرئ ينتهي في {1}. وما سيحدث هذا العام لا يعرفه أحد." a={[<a key="0" href={sourceUrl} target="_blank" rel="noreferrer" className="font-bold text-accent underline underline-offset-4">تقرير نقاط البيع من البنك المركزي</a>, formatDay(m.lastWeekEnd)]} />
        </p>
      </div>
    </Section>
  );
}
