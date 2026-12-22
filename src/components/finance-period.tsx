import { MonthTabs } from "./finance-bits";
import { previousMonth } from "@/lib/finance/stock-window";
import { currentMonthRiyadh } from "@/lib/riyadh-time";
import { loadRevenue } from "@/services/profit.service";

/**
 * فترةُ شاشات «المالية» — قاعدةٌ واحدة لكلّ شاشةٍ تسأل «أيُّ شهر؟»: التقرير، والتفصيل،
 * والأداء، كما في «الربح». الشهرُ في الرابط (`?month=`) فيُحفَظ ويُشارَك ويُطبَع، والأشهرُ
 * من أوّل شهرِ بيعٍ إلى الجاري (كـ`loadPnlSeries`)، والافتراضيُّ آخرُ شهرٍ انتهى — الجاري
 * ناقصٌ بطبعه، فلا يُفتح عليه تقريرٌ لم يكتمل.
 */
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export interface FinancePeriod {
  /** الأحدثُ أوّلاً. */
  months: string[];
  month: string;
  /** أهو الشهرُ الذي طلبه الرابط، أم الافتراضيّ؟ */
  chosen: boolean;
}

/** الأشهرُ من أشهرٍ معروفة (كسلسلة الربح) — لا قراءةَ ثانية حين تكون في اليد. */
export function periodOf(months: readonly string[], requested: string | undefined): FinancePeriod {
  const current = currentMonthRiyadh();
  const list = [...months];
  const fallback = list.find((m) => m < current) ?? list[0] ?? current;
  const ok = !!requested && MONTH_RE.test(requested) && list.includes(requested);
  return { months: list, month: ok ? requested! : fallback, chosen: ok };
}

/** الأشهرُ من أوّل شهرِ بيعٍ مقروء حتى الجاري — بلا حسابِ ربحٍ لكلّ شهر. */
export async function loadFinancePeriod(requested: string | undefined): Promise<FinancePeriod> {
  const revenue = await loadRevenue();
  const sorted = [...revenue.keys()].sort();
  const current = currentMonthRiyadh();
  const first = sorted[0] ?? current;
  const months: string[] = [];
  for (let m = current; m >= first; m = previousMonth(m)) months.push(m);
  return periodOf(months, requested);
}

/** ألسنةُ الأشهر — الشكلُ نفسُه في كلّ شاشة، وما بعد الشهر من الرابط يبقى (`extra`). */
export function PeriodTabs({ base, period, extra = "" }: { base: string; period: FinancePeriod; extra?: string }) {
  return (
    <div className="no-print">
      <MonthTabs base={base} months={period.months} active={period.month} extra={extra} />
    </div>
  );
}

/**
 * سطرُ قائمة الدخل → الصفوفُ التي كوّنته. الرقمُ بلا وجهةٍ لا يُفحَص.
 * (نسخةُ «الربح» نفسُها — `finance/page.tsx`؛ وما لا وجهةَ له `null`.)
 */
export function pnlLineHref(id: string, month: string): string | null {
  if (id === "revenue") return `/finance/sales?month=${month}`;
  if (id === "cogs" || id === "gross" || id === "cogs-repriced") return `/finance/rows?month=${month}&line=cogs`;
  if (id === "cogs-nonstock") return `/purchases/invoices?month=${month}`;
  if (id === "cogs-theoretical" || id === "cogs-unexplained" || id === "cogs-waste" || id === "staff-drinks") return `/finance/stock?month=${month}`;
  if (id === "opex") return `/finance/rows?month=${month}&line=opex`;
  if (id.startsWith("op-")) return `/finance/rows?month=${month}&line=opex&category=${id.slice(3)}`;
  if (id === "excluded-dividend") return "/money/owner#dividends";
  if (id === "excluded" || id === "excluded-purchases" || id === "excluded-assets") return `/finance/rows?month=${month}&line=excluded`;
  return null;
}
