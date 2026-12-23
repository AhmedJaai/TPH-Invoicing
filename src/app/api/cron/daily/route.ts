/**
 * التشغيلُ المجدول اليوميّ — ٠٥:٣٠ بتوقيت الرياض: لقطةُ أرقام اليوم (`daily_figures`)،
 * ثمّ فحصا الصباح: أرقامُ الأشهر المقفلة كما خُتمت (`month-seal.service.ts`)، ورصيدُ
 * القراءة الذكيّة عند المزوّد. وما وجداه صفٌّ في `daily_checks` تقرؤه «يحتاج قرارك».
 *
 * مرّةً في يوم الرياض: التشغيلُ الثاني (احتياطُ GitHub أو تشغيلٌ بيد) لا يغيّر اللقطة،
 * ويعيد الفحصين (قراءةٌ وصفٌّ جديد). بسرّ `CRON_SECRET` وحده وباسم المالك.
 * وإشعارُ الصباح عملٌ وحده في العاشرة (`/api/cron/brief`).
 */
import { cronGuard, cronRefused, dailyCronJob, runCron } from "@/services/cron.service";
import { writeDailyFigures, type DayFigures } from "@/services/daily-figures.service";
import { loadBalanceTotals } from "@/services/supplier-balance.service";
import { loadCashPosition } from "@/services/briefing.service";
import { workCount } from "@/lib/work";
import { snapshotDay } from "@/lib/cron";
import { withDeadline } from "@/lib/ai/deadline";
import { runSealCheck } from "@/services/month-seal.service";
import { checkCountJumps, checkUnitCosts } from "@/services/daily-checks.service";
import { refreshBudgetFindings } from "@/services/budget.service";
import { checkAiBalance } from "@/services/daily-checks.service";
import { foodicsConfigured } from "@/lib/foodics/client";
import { fetchFoodicsCatalog } from "@/services/foodics-sync.service";
import { importParsedCatalog } from "@/services/catalog-import.service";
import { todayInRiyadh } from "@/lib/riyadh-time";
import { refreshStaleReadings } from "@/services/finance-reading.service";
import { db } from "@/db";
import { syncMarketWeeks } from "@/services/market.service";
import { refreshLedgerGaps } from "@/services/statement-reconcile.service";

export const runtime = "nodejs";
export const maxDuration = 300;

/** الأرقامُ الآن من مصادرها الواحدة — «يحتاج قرارك» كما يعدّه الشريطُ للمالك. */
async function gatherDayFigures(): Promise<DayFigures> {
  const [balances, attention, cash] = await Promise.all([loadBalanceTotals(), workCount("OWNER"), loadCashPosition()]);
  return { owedMinor: balances.totals.owedMinor, attentionCount: attention, cashMinor: cash.balanceMinor, cashAsOf: cash.asOf };
}

export async function POST(request: Request) {
  let actorId: string;
  try {
    /* تقرأ المبالغ وتكتب لقطتها وفحوصها وحدها — لا مالَ ولا قرار */
    actorId = (await cronGuard(request, "amounts:view")).id;
  } catch (e) {
    const refused = cronRefused(e, "cron/daily");
    if (refused) return refused;
    throw e;
  }
  return runCron("daily", request, () => dailyCronJob({
    day: () => snapshotDay(),
    gather: gatherDayFigures,
    write: writeDailyFigures,
    checkSeals: () => runSealCheck(actorId),
    /* نداءُ المزوّد تحت موعدٍ معلَن — والمجهولُ يُحفظ مجهولاً */
    checkAiBalance: () => withDeadline(12_000, () => checkAiBalance()),
    /* يقرأ بنودَ الفواتير كلَّها — صباحاً لا مع كلّ صفحة */
    checkUnitCosts: () => withDeadline(60_000, () => checkUnitCosts()),
    checkCountJumps: () => withDeadline(60_000, () => checkCountJumps()),
    checkBudgets: () => withDeadline(60_000, () => refreshBudgetFindings()),
    /* وصفاتُ فودكس كلَّ صباح (أحمد، ٢٤ نوفمبر ٢٠٢٦: «الوصفات المفروض يسحبها كل يوم») — تسري من اليوم، والماضي لا يُمسّ */
    refreshCatalog: foodicsConfigured()
      ? () => withDeadline(45_000, async () => (await importParsedCatalog(await fetchFoodicsCatalog(), { effectiveFrom: todayInRiyadh(), actorId, dryRun: false })).recipes)
      : undefined,
    refreshGaps: () => withDeadline(40_000, () => db.transaction((t) => refreshLedgerGaps(t))),
    /* تقريرُ البنك المركزيّ كلَّ أسبوع، والماضي يُستدرك بعضُه كلَّ صباح */
    refreshMarket: () => withDeadline(55_000, () => syncMarketWeeks()),
    /* القراءةُ الذكيّة لا تبقى على أرقامٍ قديمة — شهران على الأكثر، كلٌّ تحت موعده */
    refreshReadings: () => withDeadline(90_000, () => refreshStaleReadings(actorId, 2)),
  }));
}
