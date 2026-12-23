/**
 * مسيّرُ الرواتب — حسابُ الشهر لكلّ موظّف، وحاسبةُ التأخير والغياب.
 *
 *   الراتب (أو أجرُ الأسابيع للجزئيّ) + الإضافات − الخصومات = المستحقّ
 *   المستحقّ − السلف نقداً − ما رُبط من حوالات = الباقي للتحويل
 *
 * القاعدة: **الراتبُ المجهول ليس صفراً**. موظّفٌ لم يُكتب راتبُه لشهرٍ فمستحقُّه «غير معروف»
 * ولا يدخل مجموعاً يُقال إنّه كامل.
 *
 * أجرُ الوقت غير المعمول: الدقيقة = الراتب ÷ (٣٠ يوماً × دقائق الدوام)، واليومُ = الراتب ÷ ٣٠،
 * والقسمةُ في الآخر مرّةً واحدة. والسماحُ عتبة: تأخيرٌ في حدوده لا يُحسب، وما فوقه يُحسب كلُّه.
 * وجزاءاتُ المخالفات فوق ذلك من لائحة تنظيم العمل (`saudi-rules.ts`).
 *
 * نقيّ: المالُ هللاتٌ صحيحة، والوقتُ دقائقُ صحيحة.
 */
import type { AttendanceKind, LeaveType, PayrollAdjustmentKind, PayrollLinkPurpose } from "@/db/schema";
import { addDays, isoDay } from "@/lib/riyadh-time";
import { DAY, countNoun } from "@/lib/arabic";

export const DAYS_PER_MONTH = 30;

/** سماحُ الانصراف المبكّر بالدقائق — ما دونه وعنده لا يُحسب (أحمد، ٢٧ نوفمبر ٢٠٢٦). */
export const EARLY_GRACE_MINUTES = 10;

export const ADJUSTMENT_LABEL: Record<PayrollAdjustmentKind, string> = {
  DEDUCTION: "خصم بموافقته الخطية",
  FINE: "تعويض ضرر أو مخالفة بلدية بخطئه",
  ADVANCE: "سلفة نقداً على راتب الشهر",
  LOAN_REPAYMENT: "قسط سلفة",
  BONUS: "مكافأة",
  OVERTIME: "عمل إضافي",
  ALLOWANCE: "بدل",
  LOAN_GIVEN: "سلفة نقداً تُسدَّد على أشهر",
  PAID_OUTSIDE: "دُفع له خارج الكشف",
};

export const ADJUSTMENT_HINT: Record<PayrollAdjustmentKind, string> = {
  DEDUCTION: "نظام العمل (م 92) لا يجيز الحسم لحقٍّ خاص إلا بموافقة العامل الخطية. والجزاءات التأديبية تُسجَّل من «مخالفة من اللائحة»",
  FINE: "ما أتلفه أو مخالفة بلدية وقعت على المقهى بخطئه. لا يزيد ما يُحسم لها على أجر خمسة أيام في الشهر (م 91)",
  ADVANCE: "أخذه مقدماً نقداً من راتب هذا الشهر. إن حوّلته بالبنك فاربط الحوالة بغرض «سلفة على الراتب» بدلاً منه",
  LOAN_REPAYMENT: "قسطٌ يُخصم من راتب الشهر سداداً لسلفة سابقة، ولا يزيد على 10٪ من الراتب (م 92)",
  BONUS: "مبلغٌ يُضاف فوق الراتب",
  OVERTIME: "ساعاتٌ زائدة على الدوام",
  ALLOWANCE: "بدل سكن أو مواصلات أو غيره",
  LOAN_GIVEN: "سلفة أعطيته إياها نقداً ويسددها أقساطاً. لا تنقص راتب هذا الشهر، وتدخل رصيد سلفه",
  PAID_OUTSIDE: "راتب دفعته نقداً أو من حسابك ولا حوالة له في كشف البنك. يُحسب مما دُفع له، ولا يظهر في قائمة الدخل لأن مصدره غير معروف. إن عرفت الحوالة فوزّعها بدلاً منه",
};

export const ADDITIONS: ReadonlySet<PayrollAdjustmentKind> = new Set(["BONUS", "OVERTIME", "ALLOWANCE"]);
export const DEDUCTIONS: ReadonlySet<PayrollAdjustmentKind> = new Set(["DEDUCTION", "FINE", "LOAN_REPAYMENT"]);
export const ADJUSTMENT_KINDS: readonly PayrollAdjustmentKind[] = ["DEDUCTION", "FINE", "ADVANCE", "LOAN_REPAYMENT", "BONUS", "OVERTIME", "ALLOWANCE", "LOAN_GIVEN", "PAID_OUTSIDE"];

export function isAdjustmentKind(v: unknown): v is PayrollAdjustmentKind {
  return typeof v === "string" && ADJUSTMENT_KINDS.some((k) => k === v);
}

export const PURPOSE_LABEL: Record<PayrollLinkPurpose, string> = {
  SALARY: "راتب",
  ADVANCE: "سلفة على راتب الشهر",
  LOAN: "سلفة تُسدَّد أقساطاً",
  INVOICE: "لسداد فاتورة مورّد",
  EXPENSE: "مصروف للمقهى دفعه عنك",
  PERSONAL: "شخصي، لا شأن للمقهى به",
};

export const PURPOSE_HINT: Record<PayrollLinkPurpose, string> = {
  SALARY: "يُحسب مما حُوّل له من راتب الشهر، ويظهر في الرواتب في قائمة الدخل",
  ADVANCE: "يُحسب مما حُوّل له من راتب الشهر نفسه",
  LOAN: "يدخل رصيد سلفه ويُسدَّد بأقساط تُخصم من رواتبه القادمة",
  INVOICE: "حوّلته له ليدفع فاتورة مورّد مسجّلة في النظام. تخرج من مصروفات قائمة الدخل لأنها محسوبة في المشتريات",
  EXPENSE: "دفع به شيئاً للمقهى بلا فاتورة مسجّلة (مشتريات صغيرة، صيانة). يظهر في «مصروفات أخرى»",
  PERSONAL: "مالٌ شخصي منك له. يظهر في «تحويل لحساب المالك»",
};

export const PURPOSES: readonly PayrollLinkPurpose[] = ["SALARY", "ADVANCE", "LOAN", "INVOICE", "EXPENSE", "PERSONAL"];

export function isPurpose(v: unknown): v is PayrollLinkPurpose {
  return typeof v === "string" && PURPOSES.some((k) => k === v);
}

/** ما يُحسب من الحوالات مدفوعاً من راتب الشهر. */
export const PAYS_SALARY: ReadonlySet<PayrollLinkPurpose> = new Set(["SALARY", "ADVANCE"]);

/** قسمةٌ صحيحة تُقرَّب إلى الأقرب (النصفُ إلى الأعلى) — للموجب. */
export function divRound(numerator: number, denominator: number): number {
  if (denominator <= 0) throw new RangeError("المقام صفر");
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

/** الراتبُ النافذ في شهر: آخرُ تغييرٍ بدأ فيه أو قبله. `null` إن لم يُكتب راتبٌ قبله. */
export function rateFor(rates: readonly { fromMonth: string; amountMinor: number }[], month: string): number | null {
  let best: { fromMonth: string; amountMinor: number } | null = null;
  for (const r of rates) {
    if (r.fromMonth <= month && (!best || r.fromMonth > best.fromMonth)) best = r;
  }
  return best?.amountMinor ?? null;
}

/** يعمل في الشهر: باشر قبل آخره ولم يخرج قبل أوّله. */
export function activeIn(e: { hiredOn: string; leftOn: string | null }, month: string): boolean {
  return e.hiredOn.slice(0, 7) <= month && (e.leftOn === null || month <= e.leftOn.slice(0, 7));
}

function daysOfMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * آخرُ راتبٍ لمن ترك العمل بدورة الصرف لا بالتقويم (أحمد، ٢٧ نوفمبر ٢٠٢٦): راتبُ يوم ٢٧ يغطّي حتى
 * ٢٧ منه، فآخرُ راتبٍ من ٢٨ الشهر السابق إلى اليوم الذي قبل خروجه، بأجر اليوم (الراتب ÷ ٣٠).
 * الوليد خرج ٣ نوفمبر: من ٢٨ أكتوبر إلى ٢ نوفمبر = ٦ أيّام = ٧٠٠ من ٣٬٥٠٠ — ما حوّله أحمد. وكان
 * يُحسب له ١–٣ نوفمبر (٣٥٠) فيُقال «حُوّل زيادة».
 * ومَن ترك قبل نوفمبر أُدخل من جدول أحمد مدفوعاً كما دُفع، فيبقى على حسابه القديم.
 */
export const CYCLE_LEAVERS_FROM = "2026-11-01";
const LAST_COVERED_DAY = 27;

/**
 * أوّلُ راتبٍ بدورة الصرف كذلك (أحمد، ٢٠ ديسمبر ٢٠٢٦، عن منصور: «إلى يوم ٢٧ مو الشهر كامل»): من
 * المباشرة إلى ٢٧ بأجر اليوم (÷ ٣٠)، وما بعده في راتب الشهر التالي. وكان يُحسب حتى آخر الشهر بالتقويم
 * ثمّ يبدأ آخرُ راتبٍ من ٢٨، فتُدفع ٢٨–٣٠ مرّتين (عدنان: ٣٥٠). لمن باشر منذ ديسمبر وحده؛ مَن قبله
 * دُفع له كما حُسب يومَها.
 */
export const CYCLE_JOINERS_FROM = "2026-12-01";

/** أيّامُ ما بين يومين بهما — صفرٌ إن سبق الآخرُ الأوّل. */
function spanDays(from: string, to: string): number {
  return to < from ? 0 : Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

/** أيّامُ الشهر الذي وقعت المباشرةُ في دورته (من ٢٨ السابق إلى ٢٧)، أو بعد ٢٧ منه. */
function joinerDays(e: { hiredOn: string; leftOn: string | null }, month: string, leavingNow: boolean): WorkedDays {
  const payday = `${month}-${LAST_COVERED_DAY}`;
  const lastDay = leavingNow ? addDays(e.leftOn!, -1) : payday;
  const inCycle = Math.min(DAYS_PER_MONTH, spanDays(e.hiredOn, lastDay < payday ? lastDay : payday));
  const afterPayday = `${month}-${LAST_COVERED_DAY + 1}`;
  const after = spanDays(e.hiredOn > afterPayday ? e.hiredOn : afterPayday, lastDay);
  const worked = inCycle + after;
  return { worked, of: DAYS_PER_MONTH, range: worked > 0 ? { from: e.hiredOn, to: lastDay } : undefined, ...(leavingNow ? {} : { first: true }) };
}

/** أيّامُ الراتب؛ `range` أوّلُها وآخرُها حين يُحسب بدورة الصرف، و`first` أوّلُ راتبٍ لا آخرُه. */
export interface WorkedDays {
  worked: number;
  of: number;
  range?: { from: string; to: string };
  first?: boolean;
}

/**
 * أيّامُ عمله في الشهر من أيّامه: مَن باشر في ١٥ أكتوبر عمل ١٧ يوماً من ٣١. ومَن باشر منذ ديسمبر ٢٠٢٦
 * فأوّلُ راتبه بأيّام دورته من ٣٠ (`CYCLE_JOINERS_FROM`).
 * ومَن ترك العمل منذ نوفمبر ٢٠٢٦ فآخرُ شهرٍ بأيّام دورته من ٣٠ (`CYCLE_LEAVERS_FROM`)، و`range` أوّلُها
 * وآخرُها. `null` لا يعمل فيه.
 */
export function workedDays(e: { hiredOn: string; leftOn: string | null }, month: string): WorkedDays | null {
  if (!activeIn(e, month)) return null;
  const of = daysOfMonth(month);
  const leavingNow = e.leftOn !== null && e.leftOn.slice(0, 7) === month;
  const [y, m] = month.split("-").map(Number);
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  if (e.hiredOn >= CYCLE_JOINERS_FROM && e.hiredOn > `${prev}-${LAST_COVERED_DAY + 1}`) return joinerDays(e, month, leavingNow);
  if (leavingNow && e.leftOn! >= CYCLE_LEAVERS_FROM) {
    const d = Number(e.leftOn!.slice(8, 10));
    /* الدورةُ تبدأ ٢٨ السابق، أو ٢٨ هذا الشهر إن خرج بعد صرف راتبه — وإن باشر بعدها فمن مباشرته */
    const cycleStart = d > LAST_COVERED_DAY ? `${month}-${LAST_COVERED_DAY + 1}` : `${prev}-${LAST_COVERED_DAY + 1}`;
    /* باشر بعد بداية الدورة: شهرُ مباشرته دُفع حتى آخره بالتقويم، فلا يُعدّ ما فيه مرّتين */
    const from = e.hiredOn <= cycleStart ? cycleStart : e.hiredOn.slice(0, 7) === month ? e.hiredOn : `${month}-01`;
    const lastDay = d === 1 ? `${prev}-${String(daysOfMonth(prev)).padStart(2, "0")}` : `${month}-${String(d - 1).padStart(2, "0")}`;
    const span = lastDay < from ? 0 : Math.round((Date.parse(`${lastDay}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
    /* خرج بعد ٢٧: راتبُ الشهر كاملاً (صُرف يومَه) وفوقه أيّامُ ما بعده */
    const worked = d > LAST_COVERED_DAY && e.hiredOn.slice(0, 7) < month ? DAYS_PER_MONTH + span : span;
    return { worked, of: DAYS_PER_MONTH, range: span > 0 ? { from, to: lastDay } : undefined };
  }
  const from = e.hiredOn.slice(0, 7) === month ? Number(e.hiredOn.slice(8, 10)) : 1;
  const to = leavingNow ? Number(e.leftOn!.slice(8, 10)) : of;
  return { worked: Math.max(0, to - from + 1), of };
}

/**
 * أيّامُ الحضور التي تُحسب من راتب الشهر: فترةُ الخصم، وتقف عند آخر يومٍ يُدفع أجرُه لمن ترك العمل.
 *
 * خرج موظّفٌ في ٦ ديسمبر ٢٠٢٦ وعليه غيابُ يوم ٧ كُتب قبل أن يُكتب خروجُه: فخُصم منه أجرُ يومٍ لا
 * يُدفع له أصلاً (١١٦٫٦٧). ومَن خرج بعد ٢٦ تمتدّ فترتُه إلى آخر أيّامه — فغيابُها لا يضيع. وشهرٌ بعد
 * خروجه لا أيّامَ فيه.
 */
export function attendanceWindow(leftOn: string | null, month: string, period: { from: string; to: string }): { from: string; to: string } {
  if (!leftOn || leftOn.slice(0, 7) > month) return period;
  if (leftOn.slice(0, 7) < month) return { from: period.from, to: addDays(period.from, -1) };
  return { from: period.from, to: leftOn >= CYCLE_LEAVERS_FROM ? addDays(leftOn, -1) : leftOn };
}

/** راتبُ الشهر بأيّامه — كاملٌ إن عمل الشهرَ كلَّه، وفوقه أيّامٌ بعد يوم الصرف لمن خرج بعده. */
export function proratedSalary(salaryMinor: number | null, days: { worked: number; of: number } | null): number | null {
  if (salaryMinor === null || days === null) return salaryMinor === null ? null : 0;
  return days.worked === days.of ? salaryMinor : divRound(salaryMinor * days.worked, days.of);
}

export interface LatePolicy {
  shiftMinutes: number;
  graceMinutes: number;
}

export function absenceDeductionMinor(salaryMinor: number | null, days: number): number | null {
  if (days === 0) return 0;
  if (salaryMinor === null) return null;
  return divRound(salaryMinor * days, DAYS_PER_MONTH);
}

/** قيمةُ دقيقة التأخير وقيمةُ اليوم — للعرض في الحاسبة. */
export function unitValues(salaryMinor: number, shiftMinutes: number): { minuteMinor: number; hourMinor: number; dayMinor: number } {
  return {
    minuteMinor: divRound(salaryMinor, DAYS_PER_MONTH * shiftMinutes),
    hourMinor: divRound(salaryMinor * 60, DAYS_PER_MONTH * shiftMinutes),
    dayMinor: divRound(salaryMinor, DAYS_PER_MONTH),
  };
}

/** أجرُ أسبوعٍ من ساعاته وأجرِ الساعة. */
export function hoursPayMinor(minutes: number, hourlyMinor: number): number {
  return divRound(minutes * hourlyMinor, 60);
}

/**
 * «٧» · «7.5» · «٧:٣٠» → دقائق صحيحة، أو `null`. لا عددَ عشريّاً في الطريق:
 * الكسرُ يُقرأ نصّاً (منزلتان على الأكثر).
 */
export function parseHours(input: string): number | null {
  const s = input.trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٫,]/g, ".");
  let m = /^(\d{1,3}):([0-5]\d)$/.exec(s);
  if (m) {
    const total = Number(m[1]) * 60 + Number(m[2]);
    return total > 0 ? total : null;
  }
  m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const frac = m[2] ? divRound(Number(m[2].padEnd(2, "0")) * 60, 100) : 0;
  const total = Number(m[1]) * 60 + frac;
  return total > 0 ? total : null;
}

/** «٨ ساعات» · «ساعتان» · «7:30 ساعة» — طولُ دوامٍ أو عملٍ كما يُقرأ. */
export function hoursLabel(minutes: number): string {
  if (minutes % 60 !== 0) return `${formatMinutes(minutes)} ساعة`;
  const h = minutes / 60;
  if (h === 1) return "ساعة واحدة";
  if (h === 2) return "ساعتان";
  return h <= 10 ? `${h} ساعات` : `${h} ساعة`;
}

/** «7:30» من دقائق. */
export function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}` : `${h}:${String(m).padStart(2, "0")}`;
}

/* ─────────────── الأسابيع: من الأحد إلى السبت، والأسبوعُ لشهر سبته ─────────────── */

function utc(day: string): Date {
  return new Date(`${day}T00:00:00Z`);
}

/* الأيّامُ هنا تقويميّةٌ بلا ساعة — يومُ UTC هو اليومُ نفسُه */
const iso = isoDay;

/** أحدُ الأسبوع الذي يقع فيه اليوم. */
export function weekStartOf(day: string): string {
  const d = utc(day);
  d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  return iso(d);
}

export function weekEndOf(weekStart: string): string {
  const d = utc(weekStart);
  d.setUTCDate(d.getUTCDate() + 6);
  return iso(d);
}

/** الأسبوعُ يُدفَع بعد آخره، فيُحسَب لشهر سبته. */
export function weekMonth(weekStart: string): string {
  return weekEndOf(weekStart).slice(0, 7);
}

/** آحادُ الأسابيع التي تنتهي في الشهر. */
export function weeksOfMonth(month: string): string[] {
  const out: string[] = [];
  let start = weekStartOf(`${month}-01`);
  for (let i = 0; i < 7; i++) {
    if (weekMonth(start) === month) out.push(start);
    else if (weekMonth(start) > month) break;
    const d = utc(start);
    d.setUTCDate(d.getUTCDate() + 7);
    start = iso(d);
  }
  return out;
}

/* ─────────────── الحوالات ─────────────── */

/** رقمُ المستفيد كما يكتبه البنك في وصف الحوالة: «… BEN ID:1000000018». */
export function beneficiaryIdOf(...texts: (string | null | undefined)[]): string | null {
  for (const t of texts) {
    const m = t ? /BEN\s*ID\s*:?\s*(\d{4,20})/i.exec(t) : null;
    if (m) return m[1];
  }
  return null;
}

/** اسمُ المستفيد من وصف الحوالة — ما قبل «BEN ID». */
export function beneficiaryNameOf(beneficiary: string | null | undefined, description: string | null | undefined): string | null {
  const b = beneficiary?.trim();
  if (b) return b;
  const m = description ? /^(.*?)\s*BEN\s*ID/i.exec(description) : null;
  return m?.[1].trim() || null;
}

/**
 * عن أيّ شهرٍ دُفعت الحوالة؟ الرواتبُ تُحوَّل آخرَ الشهر (٢٧–٣١) أو أوّلَ الذي بعده.
 * فما وقع في الأيّام العشرة الأولى يُقترح للشهر السابق. اقتراحٌ يغيّره صاحبُه.
 */
export function suggestedPayMonth(day: string): string {
  const month = day.slice(0, 7);
  if (Number(day.slice(8, 10)) > 10) return month;
  const [y, m] = month.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/* ─────────────── الشهر ─────────────── */

export interface PayslipInput {
  kind: "MONTHLY" | "PART_TIME";
  /** للشهريّ: راتبُ الشهر النافذ (`null` لم يُكتب) — للجزئيّ يُهمَل. */
  salaryMinor: number | null;
  /** أيّامُ عمله من أيّام الشهر — مباشرةٌ أو خروجٌ في منتصفه. `null` يعمل الشهرَ كلَّه. */
  days: WorkedDays | null;
  /** للجزئيّ: أجورُ أسابيع الشهر. */
  weeksMinor: readonly number[];
  policy: LatePolicy;
  adjustments: readonly { kind: PayrollAdjustmentKind; amountMinor: number }[];
  /** `waivedAt`: أُعفي منه كلُّه (120) — يبقى في السجلّ ولا يُحسم منه شيء. */
  attendance: readonly { kind: AttendanceKind; minutes: number | null; leaveType?: LeaveType | null; waivedAt?: Date | null }[];
  /** جزاءاتُ لائحة تنظيم العمل بعد حدودها (`saudi-rules.ts` · `monthViolations`). */
  penalties?: { chargedMinor: number; droppedMinor: number; warnings: number };
  /** ما رُبط من حوالات بغرض «راتب» أو «سلفة على الراتب» لهذا الشهر. */
  paidMinor: number;
}

export interface Payslip {
  /** ما دُفع خارج الكشف (داخلٌ في `paidMinor`). */
  paidOutsideMinor: number;
  /** راتبُ الشهر كاملاً كما كُتب — للعرض. */
  fullSalaryMinor: number | null;
  /** الراتبُ بأيّامه، أو مجموعُ الأسابيع للجزئيّ. `null` لم يُعرف. */
  baseMinor: number | null;
  days: WorkedDays | null;
  additionsMinor: number;
  /** خصمٌ بموافقته ومخالفةٌ بخطئه وقسطُ سلفة كما كُتبت. */
  manualDeductionsMinor: number;
  /** دقائقُ التأخير فوق السماح، والانصرافُ المبكّر. */
  lateMinutes: number;
  earlyMinutes: number;
  /** أجرُ دقائق التأخير والانصراف — ليس جزاءً، بل أجرُ وقتٍ لم يُعمل. */
  lateMinor: number | null;
  absentDays: number;
  leaveDays: number;
  /** منها بلا أجر — داخلةٌ في `absenceMinor` (109). */
  unpaidLeaveDays: number;
  /** أجرُ أيّام الغياب. */
  absenceMinor: number | null;
  /** جزاءاتُ اللائحة المحسومة، وما زاد على حدّها فلم يُحسم، وعددُ الإنذارات. */
  penaltiesMinor: number;
  penaltiesDroppedMinor: number;
  warnings: number;
  /** ما زاد على نصف الأجر (م ٩٢) فلم يُحسم. */
  overHalfMinor: number;
  /** كلُّ ما يُنقص الراتب (بلا السلف). */
  deductionsMinor: number | null;
  /** الراتب + الإضافات − الخصومات. */
  earnedMinor: number | null;
  advancesMinor: number;
  /** المستحقّ − السلف نقداً: ما يجب أن يُحوَّل له عن الشهر كلّه. */
  dueMinor: number | null;
  paidMinor: number;
  /** الباقي للتحويل. سالبُه: حُوِّل أكثر من المستحقّ. */
  remainingMinor: number | null;
}

const sumOf = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0);

export function payslip(input: PayslipInput): Payslip {
  const monthly = input.kind === "MONTHLY";
  const baseMinor = monthly ? proratedSalary(input.salaryMinor, input.days ?? { worked: 1, of: 1 }) : sumOf(input.weeksMinor);
  const pick = (pred: (k: PayrollAdjustmentKind) => boolean) =>
    sumOf(input.adjustments.filter((a) => pred(a.kind)).map((a) => a.amountMinor));
  const additionsMinor = pick((k) => ADDITIONS.has(k));
  const manualDeductionsMinor = pick((k) => DEDUCTIONS.has(k));
  const advancesMinor = pick((k) => k === "ADVANCE");
  const paidOutsideMinor = pick((k) => k === "PAID_OUTSIDE");
  const paidMinor = input.paidMinor + paidOutsideMinor;
  /* المُعفى منه كلُّه لا يُحسم (120) */
  const att = input.attendance.filter((a) => !a.waivedAt);
  /* السماحُ عتبة: ما دونه لا يُحسب أصلاً، وما فوقه يُحسب كلُّه (اللائحةُ تعدّ التأخير من أوّل دقيقة) */
  const lateMinutes = sumOf(att.filter((a) => a.kind === "LATE" && (a.minutes ?? 0) > input.policy.graceMinutes).map((a) => a.minutes ?? 0));
  /* والانصرافُ المبكّر بعشر دقائق في السماح (`EARLY_GRACE_MINUTES`) */
  const earlyMinutes = sumOf(att.filter((a) => a.kind === "EARLY" && (a.minutes ?? 0) > EARLY_GRACE_MINUTES).map((a) => a.minutes ?? 0));
  const absentDays = att.filter((a) => a.kind === "ABSENT").length;
  const leaveDays = att.filter((a) => a.kind === "LEAVE").length;
  /* الإجازةُ بلا أجر يُخصم أجرُ يومها كالغياب، ولا جزاءَ عليها (109) */
  const unpaidLeaveDays = att.filter((a) => a.kind === "LEAVE" && a.leaveType === "UNPAID").length;
  /* أجرُ الوقت الذي لم يُعمل يُقاس على راتب الشهر كاملاً — والجزئيُّ يُدفع بساعاته فلا يُحسم عليه */
  const rate = monthly ? input.salaryMinor : 0;
  const lateMinor = !monthly || lateMinutes + earlyMinutes === 0 ? 0
    : rate === null ? null : divRound(rate * (lateMinutes + earlyMinutes), DAYS_PER_MONTH * input.policy.shiftMinutes);
  const absenceRaw = monthly ? absenceDeductionMinor(rate, absentDays + unpaidLeaveDays) : 0;
  /*
    أجرُ الوقت غير المعمول لا يزيد على أجر أيّامه: الغيابُ يُقاس بثلاثين يوماً والأساسُ بأيّام الشهر
    الفعليّة، فمن غاب أكتوبرَ كلَّه (٣١ يوماً) كان يخرج له «−١٠٠» على راتب ٣٬٠٠٠. فيُقصّ الغيابُ إلى ما
    بقي من الأساس بعد التأخير — والجزاءاتُ والخصمُ اليدويّ بابٌ آخر يحدّه نصفُ الأجر.
  */
  const absenceMinor = absenceRaw === null || baseMinor === null || lateMinor === null
    ? absenceRaw
    : Math.min(absenceRaw, Math.max(0, baseMinor - lateMinor));
  const pen = monthly ? input.penalties ?? { chargedMinor: 0, droppedMinor: 0, warnings: 0 } : { chargedMinor: 0, droppedMinor: 0, warnings: 0 };
  /* م ٩٢/٢: الحسمُ كلُّه لا يزيد على نصف الأجر — وأجرُ الوقت غير المعمول ليس حسماً من أجرٍ استُحقّ */
  const halfCap = rate ? divRound(rate, 2) : null;
  const charges = manualDeductionsMinor + pen.chargedMinor;
  const overHalfMinor = halfCap !== null && charges > halfCap ? charges - halfCap : 0;
  const deductionsMinor = lateMinor === null || absenceMinor === null ? null : charges - overHalfMinor + lateMinor + absenceMinor;
  const earnedMinor = baseMinor === null || deductionsMinor === null ? null : baseMinor + additionsMinor - deductionsMinor;
  const dueMinor = earnedMinor === null ? null : earnedMinor - advancesMinor;
  return {
    fullSalaryMinor: monthly ? input.salaryMinor : null,
    baseMinor, days: monthly ? input.days : null, additionsMinor, manualDeductionsMinor,
    lateMinutes, earlyMinutes, lateMinor, absentDays, leaveDays, unpaidLeaveDays, absenceMinor,
    penaltiesMinor: pen.chargedMinor, penaltiesDroppedMinor: pen.droppedMinor, warnings: pen.warnings, overHalfMinor,
    deductionsMinor, earnedMinor, advancesMinor, dueMinor,
    paidMinor, paidOutsideMinor,
    remainingMinor: dueMinor === null ? null : dueMinor - paidMinor,
  };
}

/** مجموعُ المسيّر — وما لم يُعرف يُعدّ ويُقال، ولا يُجمع صفراً. */
export function payrollTotals(slips: readonly Payslip[]): { dueMinor: number; paidMinor: number; remainingMinor: number; overpaidMinor: number; unknown: number } {
  let dueMinor = 0, paidMinor = 0, remainingMinor = 0, overpaidMinor = 0, unknown = 0;
  for (const s of slips) {
    paidMinor += s.paidMinor;
    if (s.dueMinor === null || s.remainingMinor === null) { unknown++; continue; }
    dueMinor += s.dueMinor;
    if (s.remainingMinor > 0) remainingMinor += s.remainingMinor;
    else overpaidMinor -= s.remainingMinor;
  }
  return { dueMinor, paidMinor, remainingMinor, overpaidMinor, unknown };
}

/* ─────────────── السلف ─────────────── */

/** رصيدُ السلف: ما أُعطي (حوالةً أو نقداً) − ما سُدّد أقساطاً. */
export function loanBalance(input: { loanLinksMinor: number; loanGivenMinor: number; repaidMinor: number }): number {
  return input.loanLinksMinor + input.loanGivenMinor - input.repaidMinor;
}

/* ─────────────── مكافأة نهاية الخدمة (نظام العمل، المادّتان ٨٤ و٨٥) ─────────────── */

const FIVE_YEARS_DAYS = 5 * 365;

/**
 * نصفُ أجر شهرٍ عن كلّ سنةٍ من الخمس الأولى، وأجرُ شهرٍ عن كلّ سنةٍ بعدها، وأجزاءُ السنة
 * بنسبتها. وفي الاستقالة: لا شيءَ قبل سنتين، وثلثُها إلى خمس، وثلثاها إلى عشر، وكاملةٌ بعدها.
 * تقديرٌ للعلم لا حكمٌ نظاميّ — يُبنى على آخر راتب.
 */
export function endOfService(salaryMinor: number, serviceDays: number): { fullMinor: number; resignationMinor: number; years: number } {
  const d = Math.max(0, serviceDays);
  const fullMinor = divRound(salaryMinor * (Math.min(d, FIVE_YEARS_DAYS) + 2 * Math.max(0, d - FIVE_YEARS_DAYS)), 2 * 365);
  const years = d / 365;
  const resignationMinor = years < 2 ? 0 : years < 5 ? divRound(fullMinor, 3) : years < 10 ? divRound(fullMinor * 2, 3) : fullMinor;
  return { fullMinor, resignationMinor, years: Math.floor(years) };
}

/* ─────────────── رصيدُ الإجازة السنويّة ─────────────── */

/**
 * رصيدُ الإجازة السنويّة — تقديرٌ بنظام العمل (م ١٠٩): واحدٌ وعشرون يوماً عن كلّ سنة، وثلاثون
 * بعد خمس سنواتٍ متّصلة، تُستحقّ بقدر ما مضى من الخدمة يوماً بيوم. والمأخوذُ كلُّ يومٍ سُجّل «إجازة».
 *
 * بالأجزاء من الألف من اليوم (عددٌ صحيح) ثمّ يُعرض بمنزلةٍ — و**قيمةُ الرصيد** بأجر اليوم (الراتب ÷ ٣٠)
 * هللاتٍ: ما يُستحقّ له إن ترك العمل اليوم ورصيدُه قائم، أو ما عليه إن أخذ أكثر ممّا استحقّ.
 *
 * كان المسيّرُ يعرف الإجازةَ أيّاماً لا يُخصم عنها، ولا يقول كم بقي — فيُسأل الموظّفُ أو يُخمَّن.
 */
export const ANNUAL_LEAVE_DAYS = 21;
export const ANNUAL_LEAVE_DAYS_AFTER_FIVE = 30;

export interface LeaveBalance {
  /** المستحقّ منذ المباشرة — بأجزاء الألف من اليوم. */
  accruedMilliDays: number;
  takenDays: number;
  /** المتبقّي — سالبٌ: أخذ أكثر ممّا استحقّ. */
  balanceMilliDays: number;
  /** الحدُّ السنويّ الآن: ٢١ أو ٣٠. */
  perYear: number;
  /** قيمةُ المتبقّي بأجر اليوم — `null` بلا راتبٍ معروف. */
  valueMinor: number | null;
}

export function leaveBalance(serviceDays: number, takenDays: number, salaryMinor: number | null): LeaveBalance {
  const d = Math.max(0, serviceDays);
  const firstFive = Math.min(d, FIVE_YEARS_DAYS);
  const after = Math.max(0, d - FIVE_YEARS_DAYS);
  const accruedMilliDays = Math.floor((firstFive * ANNUAL_LEAVE_DAYS * 1000) / 365) + Math.floor((after * ANNUAL_LEAVE_DAYS_AFTER_FIVE * 1000) / 365);
  const balanceMilliDays = accruedMilliDays - Math.max(0, takenDays) * 1000;
  return {
    accruedMilliDays,
    takenDays: Math.max(0, takenDays),
    balanceMilliDays,
    perYear: d > FIVE_YEARS_DAYS ? ANNUAL_LEAVE_DAYS_AFTER_FIVE : ANNUAL_LEAVE_DAYS,
    /* أجرُ اليوم الراتبُ ÷ ٣٠، والرصيدُ بالألف — تقريبٌ واحد */
    valueMinor: salaryMinor === null ? null : divRound(salaryMinor * balanceMilliDays, 30 * 1000),
  };
}

/** «١٢٫٤ يوماً» — منزلةٌ واحدة، والسالبُ بإشارته. */
export function formatLeaveDays(milliDays: number): string {
  const tenths = Math.round(milliDays / 100);
  const sign = tenths < 0 ? "−" : "";
  const abs = Math.abs(tenths);
  return `${sign}${Math.floor(abs / 10)}${abs % 10 ? `.${abs % 10}` : ""}`;
}

/* ─────────────── أثرُ الربط في قائمة الدخل ─────────────── */

export type ReclassTarget = "SALARY" | "OTHER" | "PERSONAL" | "EXCLUDED";

/**
 * إلى أين يذهب جزءُ الحوالة في قائمة الدخل بغرضه — `null` يبقى حيث هو.
 * الراتبُ والسلفُ رواتب، والمصروفُ «أخرى»، والشخصيُّ تحويلٌ للمالك، وسدادُ الفاتورة يخرج
 * (محسوبٌ في المشتريات حين قُيِّدت الفاتورة).
 */
export function reclassTarget(txCategory: "SALARY" | "PERSONAL", purpose: PayrollLinkPurpose): ReclassTarget | null {
  const target: ReclassTarget = purpose === "SALARY" || purpose === "ADVANCE" || purpose === "LOAN" ? "SALARY"
    : purpose === "EXPENSE" ? "OTHER" : purpose === "PERSONAL" ? "PERSONAL" : "EXCLUDED";
  return target === txCategory ? null : target;
}

export interface TransferPart { to: ReclassTarget; amountMinor: number }

/**
 * حوالةٌ واحدة مقسومةٌ على أبوابها: ما وُزّع منها على موظّفين بأغراضه، وما بقي في بابها. المجموعُ مبلغُ
 * الحوالة دائماً. القاعدةُ نفسُها التي تنقل بها قائمةُ الدخل (`reclassTarget`) — فلا تقول شاشةٌ «راتب»
 * وأخرى «أخذتَه لنفسك» عن المال نفسِه.
 */
export function transferParts(txCategory: "SALARY" | "PERSONAL", amountMinor: number, links: readonly { purpose: PayrollLinkPurpose; amountMinor: number }[]): TransferPart[] {
  const moved = new Map<ReclassTarget, number>();
  for (const l of links) {
    const to = reclassTarget(txCategory, l.purpose);
    if (to) moved.set(to, (moved.get(to) ?? 0) + l.amountMinor);
  }
  const parts = [...moved].map(([to, minor]) => ({ to, amountMinor: minor }));
  const left = amountMinor - parts.reduce((s, p) => s + p.amountMinor, 0);
  return left > 0 ? [{ to: txCategory, amountMinor: left }, ...parts] : parts;
}

/**
 * اسمُ سطر «أجر الأيّام التي لم تُعمل» في القسيمة — الغيابُ والإجازةُ بلا أجر في `absenceMinor` معاً.
 *
 * كانت القسيمة لا تذكر إلّا الغياب، فإجازةُ موظّفٍ بلا أجر (٢٣ نوفمبر ٢٠٢٦) خُصم أجرُها ولم يظهر
 * سطرُه: راتبٌ ٢٬٨٠٠ ومستحقٌّ ٢٬١٤٦٫٦٧ بلا سبب. `null` إن لم يكن يومٌ منهما.
 */
export function absenceLineLabel(s: { absentDays: number; unpaidLeaveDays: number }): string | null {
  const parts = [
    s.absentDays > 0 ? `غياب ${countNoun(s.absentDays, DAY)}` : null,
    s.unpaidLeaveDays > 0 ? `إجازة بلا أجر ${countNoun(s.unpaidLeaveDays, DAY)}` : null,
  ].filter((p): p is string => p !== null);
  if (parts.length === 0) return null;
  const title = s.absentDays > 0 && s.unpaidLeaveDays > 0 ? "أجر أيام الغياب والإجازة بلا أجر"
    : s.absentDays > 0 ? "أجر أيام الغياب" : "أجر أيام الإجازة بلا أجر";
  /* نوعٌ واحد: العنوانُ يسمّيه فيكفي العدد */
  const detail = parts.length === 2 ? parts.join("، ") : countNoun(s.absentDays + s.unpaidLeaveDays, DAY);
  return `${title} (${detail})`;
}
