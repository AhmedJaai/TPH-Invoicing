import { Sparkline, Badge, type Tone } from "./ui";
import { ColumnChart } from "./column-chart";
import { MAX_WEEK_BP, MIN_MEASURED_WEEKS, type TrendJudgement, type TrendPoint, type TrendVerdict } from "@/lib/inventory/waste-trend";
import { T } from "@/components/i18n/t";
import { STOCK_COUNT, countNounGen } from "@/lib/arabic";

/**
 * رسمُ الفاقد عبر الجرود وحكمُه — نقصُ الصنف نسبةً من استهلاكه المتوقَّع، جرداً جرداً (`waste-trend.ts`).
 * أعمدةٌ حقيقيّة لا خطٌّ يُمدّ: أسبوعٌ لم يُقَس فرقُه خانةٌ مقطّعةٌ «—» لا عمودٌ بصفر.
 */

export const VERDICT_LABEL: Record<TrendVerdict, string> = {
  IMPROVING: "يتحسّن",
  WORSENING: "يسوء",
  STEADY: "ثابت",
  TOO_FEW: "لا يكفي للحكم",
};
export const VERDICT_TONE: Record<TrendVerdict, Tone> = { IMPROVING: "ok", WORSENING: "danger", STEADY: "muted", TOO_FEW: "muted" };

/** النسبةُ بالنقطة الأساس نصّاً مَعزولاً: «٪» حرفٌ عربيّ يقلب الإشارة والرقم بلا عزل (`formatBp`). */
export function share(bp: number): string {
  return `⁦${(Math.round(bp / 10) / 10).toFixed(1)}٪⁩`;
}

/** «24/10» — يومُ نهاية الأسبوع بلا سنةٍ ولا اسمِ شهر: عنوانُ عمود. */
function shortDay(day: string): string {
  return `${Number(day.slice(8, 10))}/${Number(day.slice(5, 7))}`;
}

export function TrendBadge({ verdict }: { verdict: TrendVerdict }) {
  return <Badge tone={VERDICT_TONE[verdict]} dot={verdict !== "TOO_FEW"}>{VERDICT_LABEL[verdict]}</Badge>;
}

export function LossBars({ points, label }: { points: readonly TrendPoint[]; label: string }) {
  /* فوق المئة بالمئة يُقصّ العمودُ (والأرجحُ أنّ العدّ خاطئ) — ورقمُه الحقيقيّ في التلميح */
  return (
    <div>
      <ColumnChart
        unit="bp"
        label={label}
        series={[{ name: "النقص من الاستهلاك المتوقَّع" }]}
        height={170}
        points={points.map((p) => ({
          key: p.countId,
          label: shortDay(p.periodEnd),
          title: `جرد أسبوع ينتهي ${shortDay(p.periodEnd)}`,
          values: [p.shortageBp === null ? null : Math.min(MAX_WEEK_BP, p.shortageBp)],
          faded: p.partial,
          note: p.shortageBp === null ? "لم يُحسب فرقه في هذا الجرد" : p.partial ? "لم يدخل كل ما بيع في حسابه" : p.shortageBp > MAX_WEEK_BP ? "فوق المئة بالمئة، والأرجح أن العدّ خاطئ" : undefined,
          extra: p.shortageBp !== null && p.shortageBp > MAX_WEEK_BP ? [{ label: "النقص الفعلي", value: share(p.shortageBp) }] : undefined,
        }))}
      />
      <p className="mt-2 text-[11px] leading-relaxed text-muted">
        نقص كل جرد مقفل من استهلاكه المتوقع، بتاريخ نهاية أسبوعه. الزيادة لا تُعدّ فاقداً.
        {points.some((p) => p.partial) && " العمود الباهت المخطط ينقصه بعض مبيعاته."}
        {points.some((p) => p.shortageBp === null) && " والخانة المقطّعة جرد لم يُحسب فرقه."}
      </p>
    </div>
  );
}

/** الحكمُ جملةً بأرقامه — لا «يتحسّن» وحدها. */
export function TrendSentence({ j, subject }: { j: TrendJudgement; subject: string }) {
  if (j.verdict === "TOO_FEW" || j.earlierBp === null || j.recentBp === null) {
    return (
      <T s="لا يكفي للحكم على {0}: قيس فرقه في {1} فقط، ويلزم {2} على الأقل." a={[subject, <span key="1" className="nums">{j.measured}</span>, <span key="2" className="nums">{MIN_MEASURED_WEEKS}</span>]} />
    );
  }
  const lead = j.verdict === "IMPROVING" ? "يتحسن" : j.verdict === "WORSENING" ? "يسوء" : "ثابت تقريباً";
  return (
    <T s="{0} {1}: متوسط نقصه {2} من الاستهلاك المتوقع في النصف الأول من الجرود، و{3} في النصف الأخير." a={[subject, lead, <strong key="2">{share(j.earlierBp)}</strong>, <strong key="3">{share(j.recentBp)}</strong>]} />
  );
}

export function TrendSpark({ points, verdict }: { points: readonly TrendPoint[]; verdict: TrendVerdict }) {
  const spark = Sparkline({ values: points.map((p) => p.shortageBp), tone: VERDICT_TONE[verdict] === "muted" ? "accent" : VERDICT_TONE[verdict], label: "نقص الصنف جرداً جرداً" });
  return spark ?? <span className="text-muted">—</span>;
}

/** تنبيهُ الجزئيّ فوق الحكم — يُقال كم جرداً منها جزئيّ، فلا يُبنى حكمٌ على ما فيه نقص دون علم. */
export function PartialNote({ points }: { points: readonly TrendPoint[] }) {
  const partial = points.filter((p) => p.partial).length;
  if (partial === 0) return null;
  return (
    <p className="mt-2 text-[11px] leading-relaxed text-warn">
      <T s="مبيعات {0} لم تدخل الحساب كاملة، فنقصها أقل من الحقيقي، والحكم أعلاه يشملها." a={[<span key="0" className="font-bold">{countNounGen(partial, STOCK_COUNT)}</span>]} />
    </p>
  );
}
