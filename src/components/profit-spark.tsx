import { formatMonth } from "@/lib/riyadh-time";
import { formatShare } from "@/lib/finance/format";
import { ColumnChart } from "./column-chart";
import { shortMonth, type TrendMonth } from "./finance-bits";

/**
 * ربحُ الأشهر أعمدةً صغيرة داخل بطاقة الربح — «إلى أين يمشي؟» بنظرة، والشهرُ المختار بلونه كاملاً.
 * والشهرُ الذي لم ينتهِ أو ينقصه بند باهت مخطّط، والسالبُ تحت الخطّ بلون الخسارة. المرورُ على عمودٍ
 * يقول ربحه وهامشه، والضغطُ يفتح شهره.
 */
export function ProfitSpark({ months, active }: { months: readonly TrendMonth[]; active: string }) {
  const list = [...months].sort((a, b) => a.month.localeCompare(b.month)).slice(-8);
  if (list.filter((m) => m.profitMinor !== null).length < 2) return null;
  return (
    <div className="no-print">
      <ColumnChart
        compact
        framed={false}
        negativeDanger
        height={56}
        unit="money"
        label="الربح شهراً بشهر"
        series={[{ name: "الربح" }]}
        active={active}
        points={list.map((m) => ({
          key: m.month,
          label: shortMonth(m.month),
          title: formatMonth(m.month),
          values: [m.profitMinor],
          href: `/finance?month=${m.month}`,
          faded: !m.complete,
          note: m.complete ? undefined : "ليس صافياً بعد",
          extra: m.marginBp !== null ? [{ label: "الهامش", value: formatShare(m.marginBp) }] : undefined,
        }))}
      />
    </div>
  );
}
