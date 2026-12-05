import { CircleHelp } from "lucide-react";
import { Money } from "./money";
import { LinkTabs } from "./ui";
import { ColumnChart, type ChartPoint } from "./column-chart";
import { formatShare } from "@/lib/finance/format";
import { formatSignedRiyalsDisplay } from "@/lib/money";
import { formatMonth } from "@/lib/riyadh-time";
import { T } from "@/components/i18n/t";

/** ألسنةُ الأشهر — الأحدثُ أوّلاً. */
export function MonthTabs({ base, months, active, extra = "" }: { base: string; months: readonly string[]; active: string; extra?: string }) {
  return (
    <LinkTabs
      label="الشهر"
      items={months.map((m) => ({ href: `${base}?month=${m}${extra}`, label: formatMonth(m), active: m === active }))}
    />
  );
}

/** «غير معروف» وسببُه — لا صفر. */
export function Unknown({ why, className = "" }: { why?: string; className?: string }) {
  return (
    <span className={`text-[11px] text-muted ${className}`}>
      <span className="inline-flex items-center gap-1 font-bold text-ink-soft">
        <T s="{0}غير معروف" a={[<CircleHelp key="0" className="h-3 w-3" strokeWidth={2} aria-hidden />]} /></span>
      {why && <span className="block max-w-[22rem]">{why}</span>}
    </span>
  );
}

/** مبلغٌ أو «غير معروف». */
export function MaybeMoney({ minor, signed = false, why }: { minor: number | null; signed?: boolean; why?: string }) {
  return minor === null ? <Unknown why={why} /> : <Money minor={minor} signed={signed} />;
}

export interface TrendMonth {
  month: string;
  revenueMinor: number | null;
  costsMinor: number | null;
  profitMinor: number | null;
  /** اسمُ الرقم الثالث — «صافي الربح» أو «الربح قبل الإيجار». */
  profitLabel: string;
  complete: boolean;
  marginBp: number | null;
  note: string | null;
}

/**
 * الأشهرُ جنباً إلى جنب: الإيرادُ وما خرج (تكلفةٌ ومصروفات) عمودين لكلّ شهر على محورٍ واحد، والربحُ
 * وهامشُه في تلميح الشهر. كانت ثلاثةَ أشرطةٍ أفقيّة لكلّ شهر وأرقامُها في عمودٍ بعيد — ١٤٠٠ بكسل لثمانية
 * أشهر. والشهرُ الناقص (لم ينتهِ أو ينقصه بند) باهتٌ مخطّط، وسببُه في تلميحه.
 */
export function ProfitTrend({ months, active, hrefOf }: { months: readonly TrendMonth[]; active: string | null; hrefOf: (month: string) => string }) {
  const points: ChartPoint[] = [...months].sort((a, b) => a.month.localeCompare(b.month)).map((m) => ({
    key: m.month,
    label: shortMonth(m.month),
    title: formatMonth(m.month),
    values: [m.revenueMinor, m.costsMinor],
    href: hrefOf(m.month),
    faded: !m.complete,
    note: m.note ?? (m.complete ? undefined : "ينقصه بند، فليس صافياً بعد"),
    extra: [
      { label: m.profitLabel, value: m.profitMinor === null ? "غير معروف" : formatSignedRiyalsDisplay(m.profitMinor) },
      ...(m.marginBp !== null ? [{ label: "الهامش", value: formatShare(m.marginBp) }] : []),
    ],
  }));
  return (
    <ColumnChart
      points={points}
      series={[{ name: "الإيراد" }, { name: "التكلفة والمصروفات" }]}
      unit="money"
      label="الإيراد والتكلفة شهراً بشهر"
      active={active}
      height={200}
      legendExtra={<span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[3px] bg-chart-1 opacity-45 bg-[repeating-linear-gradient(135deg,transparent_0_3px,var(--raised)_3px_5px)]" />شهر ناقص</span>}
      summary={<T s="مرّر على أي شهر لترى ربحه وهامشه، واضغطه لتفتحه." />}
    />
  );
}

/** «نوفمبر» — اسمُ الشهر بلا سنته: تسميةُ عمود. */
export function shortMonth(m: string): string {
  return formatMonth(m).replace(/\s+\d{4}$/, "");
}
