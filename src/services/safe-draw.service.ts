/** «كم أستطيع أن أسحب بأمان؟» — من «النقد القادم» وخطّة الأشهر الثلاثة نفسيهما (`lib/finance/safe-draw.ts`). */
import { safeDraw, type SafeDraw } from "@/lib/finance/safe-draw";
import { todayInRiyadh } from "@/lib/riyadh-time";
import { loadCashNeed } from "./cash-need.service";
import { loadCashOutlook } from "./cash-outlook.service";

export interface SafeDrawView extends SafeDraw {
  /** ما يحوّله لنفسه عادةً في الشهر — داخلٌ في المبلغ لا فوقه. */
  usualDrawMinor: number | null;
}

export async function loadSafeDraw(): Promise<SafeDrawView> {
  const outlook = await loadCashOutlook({ withVat: true, canSeePayroll: true });
  return safeDrawFrom(outlook, await loadCashNeed(outlook));
}

/** لمن قرأهما قبلها (المستشار) — الجوابُ نفسُه بلا قراءةٍ ثانية. */
export function safeDrawFrom(outlook: Awaited<ReturnType<typeof loadCashOutlook>>, need: Awaited<ReturnType<typeof loadCashNeed>>): SafeDrawView {
  return {
    ...safeDraw({
      today: todayInRiyadh(), balanceMinor: need.balanceMinor, balanceAsOf: need.balanceAsOf,
      floorMinor: outlook.floorMinor, plan: need.plan, depositsLowMinor: need.averages.depositsLowMinor,
    }),
    usualDrawMinor: need.averages.ownerDrawsPerMonthMinor,
  };
}
