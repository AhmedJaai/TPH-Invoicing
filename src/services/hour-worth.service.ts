/**
 * مدخلاتُ «الساعات» (`lib/finance/hour-worth.ts`): البيعُ من مكعّبه (`loadCube`)، وما يبقى من الريال من مسار
 * الشهر، والدوامُ والرواتبُ من «الموظفون» — لا حسابَ ثانياً لواحدٍ منها.
 */
import { WINDOW_DAYS, inRange } from "@/lib/growth/cube";
import { buildHourWorth, type HourWorth, type StaffPay, type StaffShift } from "@/lib/finance/hour-worth";
import { moveAdvice, type ShiftMove } from "@/lib/finance/shift-move";
import { clockMinutes, shiftOn } from "@/lib/payroll/attendance";
import { rateFor } from "@/lib/payroll/calc";
import { addDays, currentMonthRiyadh, todayInRiyadh } from "@/lib/riyadh-time";
import { weekdayOf } from "@/lib/sales/weekday-habit";
import { loadCube } from "./growth.service";
import { loadCourseView } from "./month-course.service";
import { loadEmployees } from "./payroll.service";

/** ثمانيةُ أسابيع: في كلّ خليّةٍ ثمانيةُ أيّام، فلا يحكم على ساعةٍ مساءٌ واحد. */
export const WORTH_DAYS = WINDOW_DAYS * 2;

export interface HourWorthView {
  worth: HourWorth;
  from: string;
  to: string;
  /** ما يبقى من كلّ ريالٍ يدفعه الزبون. */
  keepOfPaidBp: number;
  staff: number;
  /** موظّفون بلا وقتٍ في جدول الدوام. */
  offSchedule: number;
  /** «من أنقل؟» — نقلاتٌ تقرّب الدوامَ من الزحام، أو أنّه لا نقلةَ تنفع (`shift-move.ts`). */
  advice: { moves: (ShiftMove & { name: string })[]; bestBp: number } | null;
}

/** `null` لا يُعرف ما يكفي: لا مبيعات، أو لا شهرَ تُعرف منه كلفةُ ما يُباع، أو لا دوامَ مكتوب. */
export async function loadHourWorth(): Promise<HourWorthView | null> {
  const [cube, everyone] = await Promise.all([loadCube(), loadEmployees()]);
  if (!cube) return null;
  /* شهرٌ لم تُقرأ منه بيعةٌ بعد (أوّلُ يومٍ فيه، أو يومٌ مغلق، أو وقفت القراءة): ما يبقى من الريال من آخر شهرٍ بيع فيه */
  const lastSold = cube.cells[cube.cells.length - 1].day;
  const course = await loadCourseView(currentMonthRiyadh()) ?? await loadCourseView(lastSold.slice(0, 7));
  if (!course || course.base.salesMinor <= 0) return null;
  const today = todayInRiyadh();
  const month = currentMonthRiyadh();
  const staff = everyone.filter((e) => e.kind === "MONTHLY" && (e.leftOn === null || e.leftOn >= today) && e.hiredOn <= today);

  /* دوامُ أسبوعٍ معتاد: أيّامُ الأسبوع كما تنفذ اليوم، بلا استثناء يومٍ بعينه */
  const week = Array.from({ length: 7 }, (_, k) => addDays(today, k));
  const shifts: StaffShift[] = staff.flatMap((e) => week.flatMap((day) => {
    const s = shiftOn(day, e, e.shiftRules.filter((r) => r.day === null));
    const startMinute = s.off || !s.start ? null : clockMinutes(s.start);
    return s.off || startMinute === null ? [] : [{ employeeId: e.id, weekday: weekdayOf(day), startMinute, minutes: s.minutes }];
  }));
  if (shifts.length === 0) return null;
  const pay: StaffPay[] = staff.map((e) => ({ employeeId: e.id, weeklyMinor: Math.round(((rateFor(e.rates, month) ?? 0) * 84) / 365) }));

  const { base } = course;
  const keepOfPaidBp = Math.round((base.netMinor * base.keepBp) / base.salesMinor);
  const from = addDays(cube.lastDay, -(WORTH_DAYS - 1));
  const worth = buildHourWorth({ cells: cube.cells.filter((c) => inRange(c.day, from, cube.lastDay)), shifts, pay, keepOfPaidBp });
  const scheduled = new Set(shifts.map((s) => s.employeeId));
  if (!worth) return null;
  const demand = worth.rows.flatMap((r) => r.cells.map((c) => ({ weekday: c.weekday, slot: c.slot, ordersCenti: c.ordersCenti })));
  const nameOf = new Map(staff.map((e) => [e.id, e.name]));
  const found = moveAdvice(demand, shifts);
  const advice = found && { bestBp: found.bestBp, moves: found.moves.map((m) => ({ ...m, name: nameOf.get(m.employeeId) ?? "" })) };
  return { advice, worth, from, to: cube.lastDay, keepOfPaidBp, staff: scheduled.size, offSchedule: staff.length - scheduled.size };
}
