/**
 * الرقمُ الواحد في كلّ شاشةٍ تعرضه — يُحسب من كلّ بابٍ ويُقابَل بالهللة.
 *
 * كان عددُ الطلبات في «المبيعات» يخالف «النموّ» (طلباتُ الموظّفين تدخل في واحدٍ وتخرج من آخر)، وتكلفةُ
 * مشروباتهم «غير معروف» في شاشةٍ ورقمٌ في أخرى (٢٣ ديسمبر ٢٠٢٦) — ولم يكن شيءٌ يقابلها إلّا عينُ صاحبها.
 * تقرؤه بوّابةُ الإنتاج (`ops:gate`) واختبارُ القاعدة: شاشةٌ تعيد حسابَ رقمٍ بقاعدةٍ ثانية تسقط هنا أوّلاً.
 */
import { sameFigures, type FigureView } from "@/lib/ops/figures-agree";
import { currentMonthRiyadh, monthEndDay } from "@/lib/riyadh-time";
import { loadCashOutlook } from "./cash-outlook.service";
import { loadFinancePosition } from "./finance-position.service";
import { loadCube } from "./growth.service";
import { loadKpis } from "./performance.service";
import { loadPnl, loadPnlSeries, loadRevenue } from "./profit.service";
import { loadSalesAnalysis } from "./sales-analysis.service";
import { loadBalanceTotals } from "./supplier-balance.service";

export async function loadSharedFigures(month: string = currentMonthRiyadh()): Promise<FigureView[]> {
  const [revenue, sales, cube, pnl, series, kpis, position, balances, outlook] = await Promise.all([
    loadRevenue(), loadSalesAnalysis(month), loadCube(), loadPnl(month), loadPnlSeries(), loadKpis(),
    loadFinancePosition(), loadBalanceTotals(), loadCashOutlook(),
  ]);
  const r = revenue.get(month) ?? null;
  const inMonth = cube?.cells.filter((c) => c.day >= `${month}-01` && c.day <= monthEndDay(month)) ?? null;
  const add = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0);
  const kpi = kpis.find((k) => k.month === month);
  return [
    { figure: "طلبات الزبائن في الشهر", views: { "الربح": r?.orders ?? null, "المبيعات": add(sales.days.map((d) => d.orders)), "النمو": inMonth && add(inMonth.map((c) => c.orders)), "الأداء": kpi?.orders ?? null } },
    { figure: "ما دفعه الزبائن في الشهر", views: { "الربح": r?.paidMinor ?? null, "المبيعات": add(sales.days.map((d) => d.paidMinor)), "النمو": inMonth && add(inMonth.map((c) => c.paidMinor)) } },
    { figure: "تكلفة مشروبات الموظفين", views: { "الربح": pnl.input.cogs.staffMinor, "المبيعات": sales.leaks.staffCostMinor } },
    { figure: "ربح الشهر", views: { "الشهر وحده": pnl.pnl.profitMinor, "الأشهر معاً": series.find((v) => v.month === month)?.pnl.profitMinor ?? null } },
    { figure: "المستحق للمورّدين", views: { "الوضع الآن": position.suppliers.totals.owedMinor, "المورّدون": balances.totals.owedMinor } },
    { figure: "رصيد البنك", views: { "الوضع الآن": position.bank.balanceMinor, "النقد القادم": outlook.balanceMinor } },
  ];
}

/** ما اختلف منها — فارغةٌ: كلُّ رقمٍ واحدٌ أينما عُرض. */
export async function checkFiguresAgree(month?: string): Promise<FigureView[]> {
  return (await loadSharedFigures(month)).filter((f) => !sameFigures(f));
}
