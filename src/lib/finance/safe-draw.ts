/**
 * «كم أستطيع أن أسحب بأمان؟» — الرصيدُ ناقصاً كلَّ ما يخرج في الأشهر الثلاثة القادمة، وحدَّه الأدنى إن حدّده.
 *
 * بلا مبيعاتٍ منتظَرة: ما بقي بعد ذلك يخرج ولا يعطّل راتباً ولا إيجاراً ولا ضريبةً ولو لم يدخل ريالٌ واحد. ولا حسابَ
 * جديداً: الحاجةُ من خطّة «النقد المطلوب» (`cash-need.ts`) بصفوفها، فيُرى من أين جاء الرقم. وما جُهل فيها مبلغُه
 * يمنع الجواب: «تستطيع» فوق بندٍ مجهول وعدٌ لا نملكه.
 *
 * والزيادةُ الشهريّة **تقديرٌ يُسمّى**: إيداعُ أضعف الأشهر الثلاثة الماضية ناقصاً حاجةَ شهرٍ كامل من الخطّة. ليست من
 * صفحة التوقّع ولا تدخل الجواب. دالّةٌ خالصة؛ المالُ هللات.
 */
import type { CashNeedPlan, CashNeedRowKey } from "./cash-need";
import { daysBetween } from "../riyadh-time";
import { BALANCE_STALE_DAYS } from "../cash-answer";

export type SafeDrawBlock = "NO_BALANCE" | "STALE_BALANCE" | "UNKNOWN_NEED";

export interface SafeDraw {
  /** ما يُسحب بأمان — صفرٌ حين لا يفيض شيء، و`null` لا يُعرف (`blocked`). */
  safeMinor: number | null;
  blocked: SafeDrawBlock | null;
  /** البنودُ المجهولة التي منعت الجواب. */
  unknown: string[];
  /** ما ينقص الرصيدَ ليغطّي كلَّ شيء — حين لا يفيض. */
  shortMinor: number;
  balanceMinor: number | null;
  balanceAsOf: string | null;
  /** آخرُ شهرٍ تغطّيه الخطّة. */
  throughMonth: string;
  less: { key: CashNeedRowKey | "FLOOR"; label: string; minor: number; estimate: boolean }[];
  /** كم يزيد مع كلّ شهرٍ بإيداع أضعف الأشهر — `null` لا كشفَ يكفي، أو لا يزيد. */
  monthlyGainMinor: number | null;
}

export function safeDraw(i: {
  today: string;
  balanceMinor: number | null;
  balanceAsOf: string | null;
  floorMinor: number | null;
  plan: Pick<CashNeedPlan, "months" | "rows" | "unknown">;
  /** إيداعُ أضعف شهرٍ كاملٍ من الثلاثة الماضية. */
  depositsLowMinor: number | null;
}): SafeDraw {
  const less: SafeDraw["less"] = i.plan.rows.filter((r) => r.totalMinor > 0)
    .map((r) => ({ key: r.key, label: r.label, minor: r.totalMinor, estimate: r.cells.some((c) => c.estimate && (c.minor ?? 0) > 0) }));
  if ((i.floorMinor ?? 0) > 0) less.push({ key: "FLOOR", label: "الحد الأدنى الذي حددته", minor: i.floorMinor!, estimate: false });

  const blocked: SafeDrawBlock | null = i.balanceMinor === null ? "NO_BALANCE"
    : i.balanceAsOf === null || daysBetween(i.balanceAsOf, i.today) > BALANCE_STALE_DAYS ? "STALE_BALANCE"
    : i.plan.unknown.length > 0 ? "UNKNOWN_NEED" : null;
  const leftMinor = (i.balanceMinor ?? 0) - less.reduce((s, l) => s + l.minor, 0);

  /* الشهرُ الجاري بعضُه مضى، فالشهرُ الكامل ممّا بعده؛ وتوزيعُ الأرباح ليس حاجةَ كلِّ شهر */
  const full = i.plan.months.slice(1);
  const monthNeed = full.length === 0 ? null
    : Math.round(i.plan.rows.filter((r) => r.key !== "DIVIDEND").reduce((s, r) => s + r.cells.slice(1).reduce((t, c) => t + (c.minor ?? 0), 0), 0) / full.length);
  const gain = i.depositsLowMinor === null || monthNeed === null ? null : i.depositsLowMinor - monthNeed;

  return {
    safeMinor: blocked ? null : Math.max(0, leftMinor),
    blocked, unknown: blocked === "UNKNOWN_NEED" ? i.plan.unknown : [],
    shortMinor: blocked ? 0 : Math.max(0, -leftMinor),
    balanceMinor: i.balanceMinor, balanceAsOf: i.balanceAsOf,
    throughMonth: i.plan.months[i.plan.months.length - 1],
    less,
    monthlyGainMinor: gain !== null && gain > 0 ? gain : null,
  };
}
