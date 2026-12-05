import { formatMonth } from "@/lib/riyadh-time";
import { formatSignedRiyalsDisplay } from "@/lib/money";
import type { CashFlowMonth } from "@/lib/cashflow";
import { ColumnChart } from "./column-chart";
import { shortMonth } from "./finance-bits";

/**
 * الداخل والخارج شهراً بشهر — عمودان لكلّ شهر على محورٍ واحد، والصافي في تلميح الشهر.
 *
 * محورٌ واحد لأنّ المقياسين مالٌ بالوحدة نفسها. والشهرُ الذي لم يغطّه الكشفُ كلَّه باهتٌ مخطّط
 * و«جزئي» في تلميحه: سبتمبر بثلاثة أيّامٍ صافيه سالب لا لأنّ المقهى خسر، بل لأنّ الكشف وقف.
 * واللونان من ألوان الرسم لا من ألوان الحال: الداخل والخارج ليسا حكماً.
 */
export function CashFlowChart({
  months,
  partial,
  hrefOf,
  active,
}: {
  months: readonly CashFlowMonth[];
  /** ما لم يغطّه الكشفُ كاملاً — ونصُّ ما غطّاه. */
  partial: ReadonlyMap<string, string>;
  hrefOf: (month: string) => string;
  active: string | null;
}) {
  const sorted = [...months].sort((a, b) => a.month.localeCompare(b.month));
  return (
    <ColumnChart
      unit="money"
      label="الداخل والخارج من الحساب شهراً بشهر"
      series={[{ name: "داخل" }, { name: "خارج" }]}
      active={active}
      height={200}
      points={sorted.map((m) => {
        const note = partial.get(m.month);
        return {
          key: m.month,
          label: shortMonth(m.month),
          title: formatMonth(m.month),
          values: [m.inMinor, m.outMinor],
          href: hrefOf(m.month),
          faded: Boolean(note),
          note: note ? `جزئي · ${note}` : undefined,
          extra: [{ label: "الصافي", value: formatSignedRiyalsDisplay(m.netMinor) }],
        };
      })}
    />
  );
}
