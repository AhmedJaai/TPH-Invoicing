/**
 * تصفيةُ حقوق من ترك العمل — باقي راتبه، ورصيدُ إجازته (م ١١١)، ومكافأةُ نهاية الخدمة إن استُحقّت
 * (م ٨٤ و٨٥)، وموعدُها (م ٨٨): أسبوعٌ إن أنهى صاحبُ العمل العقد، وأسبوعان إن أنهاه العامل.
 *
 * خرج موظّفٌ في ٦ ديسمبر ٢٠٢٦ وبقي له راتبُ أيّامه، ولم يُذكِّر به شيءٌ قبل يوم الصرف في ٢٧.
 *
 * والرصيدُ والمكافأةُ يُضافان إلى مستحقّ آخر شهرٍ له ببندٍ يُسحب كغيره — فلا مالَ خارج المسيّر.
 */
import { addDays } from "@/lib/riyadh-time";
import { endOfService, formatLeaveDays, leaveBalance } from "./calc";

export type SettlementPart = "LEAVE" | "EOS_EMPLOYER" | "EOS_RESIGNED";

/** أوّلُ نصّ البند — به يُعرف أنّه أُضيف فلا يُضاف مرّتين. */
export const SETTLEMENT_NOTE = { LEAVE: "بدل رصيد إجازته عند ترك العمل", EOS: "مكافأة نهاية الخدمة" } as const;

export const settlementKey = (part: SettlementPart): keyof typeof SETTLEMENT_NOTE => (part === "LEAVE" ? "LEAVE" : "EOS");

/** آخرُ يومٍ للصرف: بإنهائك أنت العقدَ، وباستقالته. */
export function settlementDeadlines(leftOn: string): { employer: string; resigned: string } {
  return { employer: addDays(leftOn, 7), resigned: addDays(leftOn, 14) };
}

/** مبلغُ البند ونصُّه — `null`: لا شيء يُضاف (لا رصيد · لا مكافأة لمن استقال قبل سنتين). */
export function settlementAmount(part: SettlementPart, f: { salaryMinor: number; serviceDays: number; annualTakenDays: number }): { amountMinor: number; note: string } | null {
  if (part === "LEAVE") {
    const b = leaveBalance(f.serviceDays, f.annualTakenDays, f.salaryMinor);
    if (b.valueMinor === null || b.valueMinor <= 0) return null;
    return { amountMinor: b.valueMinor, note: `${SETTLEMENT_NOTE.LEAVE}: ${formatLeaveDays(b.balanceMilliDays)} يوم` };
  }
  const e = endOfService(f.salaryMinor, f.serviceDays);
  const amountMinor = part === "EOS_EMPLOYER" ? e.fullMinor : e.resignationMinor;
  if (amountMinor <= 0) return null;
  return { amountMinor, note: `${SETTLEMENT_NOTE.EOS}: ${part === "EOS_EMPLOYER" ? "انتهى العقد من جهة العمل" : "استقال"}` };
}
