import type { AttendanceKind } from "@/db/schema";
import { EMPLOYEE, countNounGen } from "@/lib/arabic";
import { EARLY_GRACE_MINUTES } from "./calc";
import { shiftOn, type BaseShift, type DayShift, type ShiftRule } from "./attendance";

/**
 * لوحُ يومٍ واحد — من كان مفترضاً أن يداوم فيه، ومن حضر، ومن لم يسجّل. قاعدةٌ واحدة تقرأها
 * صفحةُ الحضور وبطاقةُ الصفحة الأولى، فلا يقول أحدُهما «ثلاثةٌ لم يسجّلوا» والآخرُ «اثنان».
 */

export interface BoardEmployee extends BaseShift {
  id: string;
  name: string;
  kind: "MONTHLY" | "PART_TIME";
  hiredOn: string;
  leftOn: string | null;
  lateGraceMinutes: number;
  hasCheckinLink: boolean;
  /** يسجّل حضوراً (123) — وإلّا لا يظهر في اللوح أبداً. */
  tracksAttendance: boolean;
  shiftRules: ShiftRule[];
}

export interface BoardCheckin {
  id: string;
  employeeId: string;
  kind: "IN" | "OUT";
  review: "ACCEPTED" | "REJECTED" | null;
}

export interface BoardAttendance {
  employeeId: string;
  day: string;
  kind: AttendanceKind;
  minutes: number | null;
  source: string;
}

export type BoardState =
  /** سجّل حضوره. */
  | "IN"
  /** يومُ عمله وبدأ دوامُه ولم يسجّل — ومعه رابط. */
  | "MISSING"
  /** لم يبدأ دوامُه بعد (اليوم وحده). */
  | "NOT_STARTED"
  /** سُجّل غائباً أو في إجازة. */
  | "ABSENT"
  | "LEAVE"
  /** لا رابطَ حضور له — لم يُطلب منه التسجيل، فلا يُقال «لم يسجّل». */
  | "NO_LINK"
  /** يومُ راحته (أو جزئيٌّ بلا دوامٍ فيه) وجاء مع ذلك أو سُجّل له شيء. */
  | "EXTRA";

export interface BoardRow<E extends BoardEmployee, C extends BoardCheckin> {
  employee: E;
  ins: C[];
  outs: C[];
  /** ما فوق السماح وحده — ما في السماح لا يُعرض حالاً. */
  status: { kind: AttendanceKind; minutes: number | null; source: string }[];
  shift: DayShift;
  /** مفترضٌ أن يداوم في هذا اليوم. */
  scheduled: boolean;
  /** يومُ عملٍ يُحكم فيه بالغياب (الشهريُّ وحده — الجزئيُّ يُدفع بساعاته). */
  workday: boolean;
  /** بدأ دوامُه (أو مضى اليوم) — قبلها لا يُقال «لم يسجّل». */
  started: boolean;
  state: BoardState;
}

export interface DayBoard<E extends BoardEmployee, C extends BoardCheckin> {
  day: string;
  /** من يُفترض أن يداوم، ومن جاء أو سُجّل له شيءٌ وإن لم يكن يومَه — بترتيب الدوام. */
  rows: BoardRow<E, C>[];
  /** في راحةٍ أو بلا دوامٍ في هذا اليوم، ولا شيء له فيه — يُذكرون سطراً لا صفوفاً. */
  resting: E[];
  /** في إجازةٍ مسجّلة يومَها — ليس مفترضاً أن يداوم، فسطرٌ لا صفّ. */
  onLeave: E[];
  counts: { scheduled: number; in: number; missing: number; notStarted: number; absent: number; leave: number; noLink: number; late: number };
}

/** موظّفٌ في المقهى يومَها: باشر قبلها ولم يخرج قبلها. */
export function employedOn(e: { hiredOn: string; leftOn: string | null }, day: string): boolean {
  return e.hiredOn <= day && (e.leftOn === null || e.leftOn >= day);
}

/**
 * مفترضٌ أن يداوم؟ الشهريُّ: كلُّ يومٍ ليس راحته. والجزئيُّ: ما كُتب له فيه وقتُ دوام —
 * بلا وقتٍ لا يُعرف أيأتي، فلا يُعدّ غائباً ولا يُعرض في قائمة اليوم حتى يسجّل.
 */
export function scheduledOn(kind: "MONTHLY" | "PART_TIME", shift: DayShift): boolean {
  if (shift.off) return false;
  return kind === "MONTHLY" || shift.start !== null;
}

/**
 * `clock` الساعةُ الآن بتوقيت الرياض «HH:MM» إن كان اليومُ اليومَ، وإلّا «24:00» (يومٌ مضى).
 * بلا وقت دوامٍ لا يُعرف أبدأ اليوم: لا يُحكم فيه على من لا وقتَ له حتى ينقضي.
 */
export function buildDayBoard<E extends BoardEmployee, C extends BoardCheckin>(input: {
  day: string;
  today: string;
  clock: string;
  employees: readonly E[];
  checkins: readonly C[];
  attendance: readonly BoardAttendance[];
}): DayBoard<E, C> {
  const { day, today, clock } = input;
  const rows: BoardRow<E, C>[] = [];
  const resting: E[] = [];
  const onLeave: E[] = [];
  for (const employee of input.employees) {
    if (!employedOn(employee, day)) continue;
    const mine = input.checkins.filter((c) => c.employeeId === employee.id && c.review !== "REJECTED");
    const status = input.attendance
      .filter((a) => a.employeeId === employee.id && a.day === day)
      .filter((a) => !(a.kind === "LATE" && (a.minutes ?? 0) <= employee.lateGraceMinutes) && !(a.kind === "EARLY" && (a.minutes ?? 0) <= EARLY_GRACE_MINUTES))
      .map((a) => ({ kind: a.kind, minutes: a.minutes, source: a.source }));
    const shift = shiftOn(day, employee, employee.shiftRules);
    const scheduled = scheduledOn(employee.kind, shift);
    const ins = mine.filter((c) => c.kind === "IN");
    const outs = mine.filter((c) => c.kind === "OUT");
    const active = ins.length > 0 || outs.length > 0;
    /* لا يسجّل حضوراً (وقتُه غيرُ ثابت): لا صفَّ ولا سطر */
    if (!employee.tracksAttendance) continue;
    /* الإجازةُ يومٌ ليس مفترضاً أن يداوم فيه — إلّا إن جاء فيُعرض ليُرى */
    if (!active && status.some((s) => s.kind === "LEAVE")) {
      onLeave.push(employee);
      continue;
    }
    if (!scheduled && !active && status.length === 0) {
      resting.push(employee);
      continue;
    }
    const start = shift.off ? null : shift.start;
    const started = start ? start <= clock : day !== today;
    const workday = employee.kind === "MONTHLY" && scheduled;
    const state: BoardState = status.some((s) => s.kind === "ABSENT") ? "ABSENT"
      : status.some((s) => s.kind === "LEAVE") ? "LEAVE"
      : ins.length > 0 ? "IN"
      : !scheduled ? "EXTRA"
      : !employee.hasCheckinLink ? "NO_LINK"
      : !started ? "NOT_STARTED"
      : "MISSING";
    rows.push({ employee, ins, outs, status, shift, scheduled, workday, started, state });
  }
  /* بترتيب بداية الدوام — من يبدأ أوّلاً أوّلاً، ومن لا وقتَ له ومن ليس يومَه آخراً */
  const key = (r: BoardRow<E, C>) => (r.scheduled ? 0 : 1) * 1e4 + (r.shift.off || !r.shift.start ? 9999 : Number(r.shift.start.replace(":", "")));
  rows.sort((a, b) => key(a) - key(b) || a.employee.name.localeCompare(b.employee.name, "ar"));
  const count = (s: BoardState) => rows.filter((r) => r.state === s).length;
  return {
    day, rows, resting, onLeave,
    counts: {
      scheduled: rows.filter((r) => r.scheduled).length,
      in: count("IN"), missing: count("MISSING"), notStarted: count("NOT_STARTED"),
      absent: count("ABSENT"), leave: onLeave.length, noLink: count("NO_LINK"),
      late: rows.filter((r) => r.status.some((s) => s.kind === "LATE")).length,
    },
  };
}

/** «حضر ٣ من ٥ موظفين» — وبلا أحد «لم يحضر أحد بعد من ٥ موظفين»، لا «حضر لا موظفين». */
export function presentLine(present: number, scheduled: number, ongoing = true): string {
  const of = countNounGen(scheduled, EMPLOYEE);
  if (present === 0) return `لم يحضر أحد${ongoing ? " بعد" : ""} من ${of}`;
  return present >= scheduled ? `حضر الجميع (${of})` : `حضر ${present} من ${of}`;
}
