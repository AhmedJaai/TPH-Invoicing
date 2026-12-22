/**
 * نصيبُ ما مضى من الشهر من رواتبه — فالربحُ بعد الرواتب كلَّ يومٍ، لا يومَ صرفها وحده.
 *
 * كان الراتبُ يدخل الربحَ حين يخرج من البنك (يوم ٢٧)، فيُقرأ الشهرُ ستّةً وعشرين يوماً «ربحاً قبل الرواتب»
 * ثمّ يهبط في يوم. وطرحُ رواتب الشهر كلِّه من بيع بعضه خسارةٌ كاذبة. فالموظّفُ يستحقّ أجرَه يوماً بيوم،
 * والربحُ يحمله كذلك (أحمد، ٢٢ ديسمبر ٢٠٢٦: «ماليا الربح مو يحسب بعد الرواتب؟»).
 *
 * والمبلغُ من المسيّر (`loadPayrollDues`) لا تقدير. وما دُفع فعلاً دخل الربحَ من بابه، فيُخصم من النصيب
 * ولا يُحسب مرّتين. دالّةٌ خالصة؛ المالُ هللات.
 */
import { daysInMonth, monthEndDay } from "../riyadh-time";
import { previousMonth } from "../filing";

export interface SalaryAccrual {
  /** ما يُضاف إلى مصروفات الشهر: نصيبُ ما مضى ناقصاً ما دُفع. */
  accruedMinor: number;
  /** رواتبُ الشهر كلُّها، المدفوعُ منها والباقي. */
  monthMinor: number;
  /** أيّامُ الشهر التي انقضت، ومجموعُ أيّامه. */
  days: number;
  monthDays: number;
  /** موظّفون بلا راتبٍ مكتوب — فالرواتبُ أكبرُ ممّا هنا بقدرهم. */
  unknownPeople: number;
}

/**
 * الشهرُ الجاري، والذي قبله ما لم يُقفل ولم تُدفع رواتبُه كلُّها بعد. والأقدمُ بما خرج من بنكه: راتبُه إن
 * تأخّر دخل شهرَ خروجه، فإضافتُه هنا تعدّه مرّتين.
 */
export function accruesSalaries(month: string, today: string): boolean {
  const current = today.slice(0, 7);
  return month === current || month === previousMonth(current);
}

/** `null` لا رواتبَ مكتوبة: يبقى الربحُ «قبل الرواتب» ولا يُكتب صفر. */
export function accrueSalaries(i: { month: string; today: string; remainingMinor: number; settledMinor: number; unknownPeople: number }): SalaryAccrual | null {
  const monthMinor = i.remainingMinor + i.settledMinor;
  if (monthMinor <= 0) return null;
  const monthDays = daysInMonth(i.month);
  /* اليومُ الجاري لم ينقضِ بيعُه — كأيّام المبيعات المنتظَرة في الشهر نفسه */
  const days = i.today > monthEndDay(i.month) ? monthDays : Math.max(0, Number(i.today.slice(8, 10)) - 1);
  const earnedMinor = Math.round((monthMinor * days) / monthDays);
  return {
    accruedMinor: Math.min(i.remainingMinor, Math.max(0, earnedMinor - i.settledMinor)),
    monthMinor, days, monthDays, unknownPeople: i.unknownPeople,
  };
}
