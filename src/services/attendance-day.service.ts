/**
 * يومُ الحضور — يُشتقّ منه التأخيرُ والانصرافُ المبكّر، ويُسأل الموظّفُ عمّا نسيه.
 *
 * بابٌ واحد (`settleDay`) لكلّ من يغيّر يوماً: تسجيلٌ جديد، وحكمُ المالك في تسجيل، وتغييرُ دوام، وقولُ
 * الموظّف بعد وقته. القاعدةُ في `lib/payroll/day-reading.ts`، وكلمةُ المالك فوقها دائماً: ما كتبه بيده
 * أو ألغاه أو أعفاه لا يُمسّ، ويومُ الغياب والإجازة لا يُشتقّ فيه شيء.
 */
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { attendanceCheckins, auditLogs, employees, payrollAttendance, type CheckinVerdict } from "@/db/schema";
import { checkinCounts, derivesFromCheckins, OUT_PAIRS_WITHIN_MS, type DayShift } from "@/lib/payroll/attendance";
import { askable, readDay, saidInstant, type DayMark, type DayReading } from "@/lib/payroll/day-reading";
import type { Conn } from "./types";

type EmployeeRow = Pick<typeof employees.$inferSelect, "id" | "kind" | "tracksAttendance">;

export const toMark = (c: { kind: "IN" | "OUT"; at: Date; verdict: CheckinVerdict; review: "ACCEPTED" | "REJECTED" | null }): DayMark => ({
  kind: c.kind, at: c.at, review: c.review, said: c.verdict === "SAID",
});

export interface DayChange {
  id: string;
  day: string;
  kind: "LATE" | "EARLY";
  /** صفرٌ: لم يكن. */
  from: number;
  /** صفرٌ: أُلغي. */
  to: number;
}

/**
 * يقرأ اليومَ من تسجيلاته ويكتب ما يخالف المكتوب. ومرّتين = مرّة.
 * `lowerOnly`: يومٌ صُرف راتبُه — يُخفَّف عليه إن ظهر خطأ، ولا يُزاد.
 */
export async function settleDay(t: Conn, emp: EmployeeRow, day: string, shift: DayShift, { lowerOnly = false }: { lowerOnly?: boolean } = {}): Promise<{ reading: DayReading; changes: DayChange[] }> {
  const marks = await t.select().from(attendanceCheckins).where(and(eq(attendanceCheckins.employeeId, emp.id), eq(attendanceCheckins.day, day)));
  const rows = await t.select().from(payrollAttendance).where(and(eq(payrollAttendance.employeeId, emp.id), eq(payrollAttendance.day, day)));
  const reading = readDay(day, shift, marks.map(toMark));
  const changes: DayChange[] = [];
  if (!checkinCounts(day, emp.id)) return { reading, changes };
  const live = rows.filter((r) => r.voidedAt === null);
  if (live.some((r) => r.kind === "ABSENT" || r.kind === "LEAVE")) return { reading, changes };
  const voided = rows.filter((r) => r.voidedAt !== null).map((r) => r.id);
  const cleared = new Set(voided.length === 0 ? [] : (await t.select({ id: auditLogs.entityId }).from(auditLogs)
    .where(and(eq(auditLogs.action, "PAYROLL_ATTENDANCE_CLEARED"), inArray(auditLogs.entityId, voided)))).map((r) => r.id));
  const counts = derivesFromCheckins(emp);
  for (const kind of ["LATE", "EARLY"] as const) {
    const now = live.find((r) => r.kind === kind);
    if (now && (now.source === "MANUAL" || now.waivedAt !== null)) continue;
    /* ألغاه المالكُ في يومه: لا يعود من تسجيلٍ بعده */
    if (!now && rows.some((r) => r.kind === kind && cleared.has(r.id))) continue;
    const to = !counts ? 0 : kind === "LATE" ? reading.lateMinutes : reading.earlyMinutes;
    const from = now?.minutes ?? 0;
    if (from === to || (lowerOnly && to > from)) continue;
    if (now && to > 0) await t.update(payrollAttendance).set({ minutes: to }).where(eq(payrollAttendance.id, now.id));
    else if (now) await t.update(payrollAttendance).set({ voidedAt: new Date() }).where(eq(payrollAttendance.id, now.id));
    const [added] = now ? [now] : await t.insert(payrollAttendance).values({ employeeId: emp.id, day, kind, minutes: to, source: "CHECKIN", note: "من تسجيل الحضور" }).returning({ id: payrollAttendance.id });
    changes.push({ id: added.id, day, kind, from, to });
  }
  return { reading, changes };
}

/** يومٌ نقص تسجيلُه أو جاء في غير وقته. */
export interface AttendanceGap {
  employeeId: string;
  day: string;
  /** `OUT` لم يسجّل انصرافه · `IN` لم يسجّل حضوره · `SHIFT` جاء بعد نهاية دوامه المكتوب. */
  what: "OUT" | "IN" | "SHIFT";
  arrivedAt: Date | null;
  leftAt: Date | null;
  shift: DayShift;
}

/**
 * الأيّامُ الناقصة بين يومين. ويومٌ كتب فيه المالكُ كلمتَه (تأخيراً بيده أو غياباً أو إجازة، أو ألغى
 * تأخيرَه) لا يُسأل عن حضوره. وقولٌ ينتظر الحكمَ يخرج من هنا: مكانُه «تسجيلات تحتاج حكمك».
 */
export async function loadAttendanceGaps(input: {
  people: readonly { id: string; shiftFor: (day: string) => DayShift }[];
  fromDay: string;
  toDay: string;
  now: Date;
}, conn: Conn): Promise<AttendanceGap[]> {
  const ids = input.people.map((p) => p.id);
  if (ids.length === 0 || input.fromDay > input.toDay) return [];
  const [marks, rows] = await Promise.all([
    conn.select().from(attendanceCheckins).where(and(inArray(attendanceCheckins.employeeId, ids), gte(attendanceCheckins.day, input.fromDay), lte(attendanceCheckins.day, input.toDay))).orderBy(asc(attendanceCheckins.at)),
    conn.select({ employeeId: payrollAttendance.employeeId, day: payrollAttendance.day, kind: payrollAttendance.kind, voidedAt: payrollAttendance.voidedAt }).from(payrollAttendance)
      .where(and(inArray(payrollAttendance.employeeId, ids), gte(payrollAttendance.day, input.fromDay), lte(payrollAttendance.day, input.toDay))),
  ]);
  const out: AttendanceGap[] = [];
  for (const p of input.people) {
    const mine = marks.filter((m) => m.employeeId === p.id);
    for (const day of new Set(mine.map((m) => m.day))) {
      const shift = p.shiftFor(day);
      const list = mine.filter((m) => m.day === day);
      const reading = readDay(day, shift, list.map(toMark));
      const written = rows.filter((r) => r.employeeId === p.id && r.day === day);
      if (written.some((r) => r.voidedAt === null && (r.kind === "ABSENT" || r.kind === "LEAVE"))) continue;
      const gap = { employeeId: p.id, day, arrivedAt: reading.arrivedAt, leftAt: reading.leftAt, shift };
      if (reading.otherShift) out.push({ ...gap, what: "SHIFT" });
      const what = askable(reading, day, shift, input.now);
      if (what === null) continue;
      if (what === "IN" && (written.some((r) => r.kind === "LATE") || list.some((m) => m.verdict === "SAID" && m.kind === "IN" && m.review === null))) continue;
      out.push({ ...gap, what });
    }
  }
  return out.sort((a, b) => b.day.localeCompare(a.day));
}

export class SaidRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SaidRefused";
  }
}

/**
 * «انصرفتُ ٤:٠٠ م» أو «حضرتُ ٤:٠٠ م» — يُكتب في يومه بوقته، موسوماً أنّه قولُه. والخادمُ يعيد اشتقاقَ
 * النقص: لا يُقال وقتٌ لِما سُجّل، ولا وقتٌ لم يأتِ، ولا حضورٌ بعد أن شهد جوالُه أنّه حضر.
 */
export async function writeSaid(t: Conn, input: { emp: EmployeeRow; day: string; kind: "IN" | "OUT"; clock: string; shift: DayShift; now: Date; lowerOnly: boolean }): Promise<{ id: string; at: Date; reading: DayReading; changes: DayChange[] }> {
  const marks = await t.select().from(attendanceCheckins).where(and(eq(attendanceCheckins.employeeId, input.emp.id), eq(attendanceCheckins.day, input.day)));
  const before = readDay(input.day, input.shift, marks.map(toMark));
  if (marks.some((m) => m.verdict === "SAID" && m.kind === input.kind && m.review === null)) throw new SaidRefused("وصل جوابك من قبل.");
  if (askable(before, input.day, input.shift, input.now) !== input.kind) throw new SaidRefused(input.kind === "OUT" ? "انصرافك لهذا اليوم مسجّل." : "حضورك لهذا اليوم مسجّل.");
  const at = saidInstant(input.day, input.shift, input.clock, input.kind === "OUT" ? before.arrivedAt : null);
  if (!at) throw new SaidRefused("اكتب الوقت.");
  if (at > input.now) throw new SaidRefused("هذا الوقت لم يأتِ بعد. راجعه.");
  if (input.kind === "OUT" && before.arrivedAt && at.getTime() - before.arrivedAt.getTime() >= OUT_PAIRS_WITHIN_MS) throw new SaidRefused("هذا الوقت قبل حضورك. راجعه.");
  const seen = marks.filter((m) => m.verdict !== "SAID" && m.review !== "REJECTED").map((m) => m.at.getTime());
  if (input.kind === "IN" && at.getTime() > Math.min(...seen)) throw new SaidRefused("هذا الوقت بعد أول تسجيل لك في ذلك اليوم. راجعه.");
  const [row] = await t.insert(attendanceCheckins).values({ employeeId: input.emp.id, kind: input.kind, at, day: input.day, verdict: "SAID", saidAt: input.now }).returning({ id: attendanceCheckins.id });
  const { reading, changes } = await settleDay(t, input.emp, input.day, input.shift, { lowerOnly: input.lowerOnly });
  return { id: row.id, at, reading, changes };
}
