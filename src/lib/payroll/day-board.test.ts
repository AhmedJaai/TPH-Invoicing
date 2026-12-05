import { describe, expect, it } from "vitest";
import { buildDayBoard, type BoardEmployee } from "./day-board";

/* ٢٠٢٦-١٢-٠٥ سبت (٦)، و٢٠٢٦-١٢-٠٤ جمعة (٥) */
const SAT = "2026-12-05";
const FRI = "2026-12-04";
const emp = (id: string, over: Partial<BoardEmployee> = {}): BoardEmployee => ({
  id, name: id, kind: "MONTHLY", hiredOn: "2026-01-01", leftOn: null, lateGraceMinutes: 5, hasCheckinLink: true, tracksAttendance: true,
  shiftStart: "16:00", shiftMinutes: 480, daysOff: "5", shiftRules: [], ...over,
});
const board = (employees: BoardEmployee[], over: { day?: string; clock?: string; checkins?: { id: string; employeeId: string; kind: "IN" | "OUT"; review: null }[]; attendance?: { employeeId: string; day: string; kind: "LATE" | "EARLY" | "ABSENT" | "LEAVE"; minutes: number | null; source: string }[] } = {}) =>
  buildDayBoard({ day: over.day ?? SAT, today: SAT, clock: over.clock ?? "18:00", employees, checkins: over.checkins ?? [], attendance: over.attendance ?? [] });

describe("لوحُ اليوم: من يُفترض أن يداوم وحده", () => {
  it("من يومُه راحتُه لا يُعرض صفّاً بل في سطر الراحة", () => {
    const b = board([emp("a"), emp("b", { daysOff: "6" })]);
    expect(b.rows.map((r) => r.employee.id)).toEqual(["a"]);
    expect(b.resting.map((e) => e.id)).toEqual(["b"]);
    expect(b.counts.scheduled).toBe(1);
  });
  it("يومٌ بعينه يجعل الراحةَ دواماً، أو الدوامَ راحة", () => {
    const b = board([
      emp("a", { shiftRules: [{ id: "r", weekday: null, day: SAT, shiftStart: null, shiftMinutes: null, off: true }] }),
      emp("b", { daysOff: "6", shiftRules: [{ id: "r", weekday: null, day: SAT, shiftStart: "10:00", shiftMinutes: 300, off: false }] }),
    ]);
    expect(b.rows.map((r) => r.employee.id)).toEqual(["b"]);
    expect(b.resting.map((e) => e.id)).toEqual(["a"]);
  });
  it("جاء في يوم راحته: يُعرض «ليس يومه» ولا يُعدّ من المفترَضين", () => {
    const b = board([emp("a", { daysOff: "6" })], { checkins: [{ id: "c", employeeId: "a", kind: "IN", review: null }] });
    expect(b.rows[0].state).toBe("IN");
    expect(b.rows[0].scheduled).toBe(false);
    expect(b.counts).toMatchObject({ scheduled: 0, in: 1 });
  });
  it("الجزئيُّ بلا وقتٍ في اليوم لا يُفترض حضورُه — وإن سجّل ظهر", () => {
    const pt = emp("p", { kind: "PART_TIME", shiftStart: null, daysOff: "" });
    expect(board([pt]).resting).toHaveLength(1);
    const came = board([pt], { checkins: [{ id: "c", employeeId: "p", kind: "IN", review: null }] });
    expect(came.rows[0].state).toBe("IN");
  });
  it("لم يبدأ دوامُه بعد لا يُقال «لم يسجّل»، وبعد بدئه يُقال", () => {
    expect(board([emp("a")], { clock: "15:00" }).rows[0].state).toBe("NOT_STARTED");
    expect(board([emp("a")], { clock: "16:30" }).rows[0].state).toBe("MISSING");
    expect(board([emp("a", { hasCheckinLink: false })]).rows[0].state).toBe("NO_LINK");
  });
  it("من خرج أو لم يباشر بعدُ لا يظهر أصلاً", () => {
    const b = board([emp("a", { leftOn: FRI }), emp("b", { hiredOn: "2026-12-10" })]);
    expect(b.rows).toHaveLength(0);
    expect(b.resting).toHaveLength(0);
  });
  it("التأخيرُ في السماح لا يُعرض، وما فوقه يُعدّ", () => {
    const att = (minutes: number) => [{ employeeId: "a", day: SAT, kind: "LATE" as const, minutes, source: "CHECKIN" }];
    const ins = [{ id: "c", employeeId: "a", kind: "IN" as const, review: null }];
    expect(board([emp("a")], { checkins: ins, attendance: att(4) }).counts.late).toBe(0);
    expect(board([emp("a")], { checkins: ins, attendance: att(12) }).counts.late).toBe(1);
  });
  it("من لا يسجّل حضوراً لا يظهر صفّاً ولا سطراً، وإن سجّل", () => {
    const b = board([emp("a", { tracksAttendance: false }), emp("b", { tracksAttendance: false, daysOff: "6" })], { checkins: [{ id: "c", employeeId: "a", kind: "IN", review: null }] });
    expect(b.rows).toHaveLength(0);
    expect(b.resting).toHaveLength(0);
  });
  it("من في إجازته ليس مفترضاً أن يداوم: سطرُ الإجازة لا صفّ", () => {
    const b = board([emp("a"), emp("b")], { attendance: [{ employeeId: "b", day: SAT, kind: "LEAVE", minutes: null, source: "MANUAL" }] });
    expect(b.rows.map((r) => r.employee.id)).toEqual(["a"]);
    expect(b.onLeave.map((e) => e.id)).toEqual(["b"]);
    expect(b.counts).toMatchObject({ scheduled: 1, leave: 1 });
  });
  it("بترتيب بداية الدوام", () => {
    const b = board([emp("z", { shiftStart: "16:00" }), emp("y", { shiftStart: "07:00" })]);
    expect(b.rows.map((r) => r.employee.id)).toEqual(["y", "z"]);
  });
});

describe("سطرُ الحضور", () => {
  it("لا «حضر لا موظفين»", async () => {
    const { presentLine } = await import("./day-board");
    expect(presentLine(0, 9)).toBe("لم يحضر أحد بعد من 9 موظفين");
    expect(presentLine(3, 5)).toBe("حضر 3 من 5 موظفين");
    expect(presentLine(2, 2)).toContain("حضر الجميع");
  });
});
