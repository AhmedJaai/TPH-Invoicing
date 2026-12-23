import { describe, expect, it } from "vitest";
import { and, eq, isNull, sql } from "drizzle-orm";
import { appSettings, attendanceCheckins, employeeRates, employees, payrollAdjustments, payrollAttendance, users } from "@/db/schema";
import { addDays, todayInRiyadh } from "@/lib/riyadh-time";
import { deductionMonthOf, deductionPeriod } from "@/lib/payroll/period";
import { caught, withRollback } from "@/test/db";
import { SaidRefused } from "./attendance-day.service";
import {
  addSettlement, loadOvertime, loadPayrollAttentionFacts, loadUnreviewedCheckins, myGaps, PayrollRefused, recordCheckin, resettle, reviewCheckin, sayMissing, type CheckinEmployee,
} from "./payroll.service";
import type { Tx } from "./types";

/**
 * يومُ الحضور من التسجيل إلى الخصم — ما وقع في ديسمبر ٢٠٢٦ وألغاه المالكُ بيده يُعاد هنا بالخدمات
 * نفسها، ومعه ما يجب أن يبقى: كلمةُ المالك، والتأخيرُ الصحيح، ويومٌ صُرف راتبُه.
 */
const TODAY = todayInRiyadh();
/* يومٌ من فترة الخصم الجارية مضى، ومعه الذي بعده */
const period = deductionPeriod(deductionMonthOf(TODAY));
const at = (day: string, clock: string) => new Date(`${day}T${clock}:00+03:00`);
const NET = "203.0.113.7";

async function setup(tx: Tx, over: Partial<typeof employees.$inferInsert> = {}) {
  const [u] = await tx.insert(users).values({ email: `t-${Date.now()}-${Math.random()}@test.local` }).returning({ id: users.id });
  await tx.insert(appSettings).values({ key: "attendance.network", value: NET }).onConflictDoUpdate({ target: appSettings.key, set: { value: NET } });
  const [e] = await tx.insert(employees).values({ name: "موظف", kind: "MONTHLY", hiredOn: "2026-05-01", shiftStart: "16:00", shiftMinutes: 360, daysOff: "", ...over }).returning();
  const tap = (kind: "IN" | "OUT", now: Date, here = true) => recordCheckin({ employee: { id: e.id }, kind, position: null, ip: here ? NET : "198.51.100.1", userAgent: null }, now, tx);
  const live = async () => (await tx.select({ day: payrollAttendance.day, kind: payrollAttendance.kind, minutes: payrollAttendance.minutes }).from(payrollAttendance)
    .where(and(eq(payrollAttendance.employeeId, e.id), isNull(payrollAttendance.voidedAt))).orderBy(payrollAttendance.day, payrollAttendance.kind));
  const asEmployee: CheckinEmployee = { ...e, receivesInvoices: false, invoicesSince: null, shiftRules: [], plans: [] };
  return { me: u.id, id: e.id, tap, live, asEmployee };
}

/* يومان متتاليان داخل فترة الخصم وقبل اليوم — في أوّل الفترة يُقاس بالفترة نفسها */
const D = addDays(TODAY, -3) >= period.from ? addDays(TODAY, -3) : period.from;
const next = addDays(D, 1);
const roomy = addDays(TODAY, -3) >= period.from;

describe("recordCheckin — الخصمُ الخاطئ لا يُكتب", { timeout: 90_000 }, () => {
  it("نسي حضورَه فسجّل الاثنين حين انصرف: لا تأخير، ويُسأل، وقولُه ينتظر المالك ثمّ يُحسب به", () => withRollback(async (tx) => {
    const { me, id, tap, live, asEmployee } = await setup(tx);
    await tap("IN", at(D, "22:00"));
    const out = await tap("OUT", at(D, "22:01"));
    expect([out.forgotIn, out.earlyMinutes]).toEqual([true, 0]);
    expect(await live()).toEqual([]);

    const now = at(D, "22:02");
    expect((await myGaps(asEmployee, now, tx)).map((g) => [g.day, g.what])).toEqual([[D, "IN"]]);
    /* لا وقتَ بعد أن شهد جوالُه، ولا انصرافَ لِما سُجّل */
    expect(await caught(sayMissing({ employee: { id }, day: D, kind: "OUT", clock: "22:00" }, now, tx))).toBeInstanceOf(SaidRefused);
    const said = await sayMissing({ employee: { id }, day: D, kind: "IN", clock: "16:20" }, now, tx);
    expect([said.waits, said.at]).toEqual([true, at(D, "16:20")]);
    expect(await live()).toEqual([]);
    expect(await myGaps(asEmployee, now, tx)).toEqual([]);
    expect(await caught(sayMissing({ employee: { id }, day: D, kind: "IN", clock: "16:00" }, now, tx))).toBeInstanceOf(SaidRefused);
    expect((await loadUnreviewedCheckins(tx)).some((c) => c.id === said.id)).toBe(true);

    await reviewCheckin(said.id, "ACCEPTED", me, false, tx);
    expect(await live()).toEqual([{ day: D, kind: "LATE", minutes: 20 }]);
    /* وإن رُدّ حُكم بما سجّله جوالُه */
    await reviewCheckin(said.id, "REJECTED", me, false, tx);
    expect(await live()).toEqual([{ day: D, kind: "LATE", minutes: 360 }]);
  }));

  it("سجّل بلا شبكة المقهى ثمّ عليها بعد دقائق: الثاني يشهد للأوّل ولا يُسأل عنه المالك", () => withRollback(async (tx) => {
    const { id, tap, live } = await setup(tx);
    const first = await tap("IN", at(D, "15:55"), false);
    expect((await loadUnreviewedCheckins(tx)).some((c) => c.id === first.id)).toBe(true);
    /* بلا شبكةٍ ثانيةً: تكرارٌ لا يُكتب */
    expect((await tap("IN", at(D, "15:58"), false)).repeat).toBe("ALREADY_IN");
    const second = await tap("IN", at(D, "16:03"));
    expect([second.duplicate, second.confirmed]).toEqual([false, at(D, "15:55")]);
    expect((await loadUnreviewedCheckins(tx)).filter((c) => c.employeeId === id)).toEqual([]);
    expect(await live()).toEqual([]);
    expect((await tap("IN", at(D, "16:10"))).repeat).toBe("ALREADY_IN");
  }));

  it("دوامُ الليل: «حضور» قبل نهايته بدقيقتين ليس حضورَ اليوم الجديد", () => withRollback(async (tx) => {
    const { tap, live } = await setup(tx, { shiftStart: "18:00", shiftMinutes: 540 });
    await tap("IN", at(D, "18:00"));
    expect((await tap("IN", at(next, "02:58"))).repeat).toBe("ALREADY_IN");
    const out = await tap("OUT", at(next, "02:59"));
    expect([out.day, out.earlyMinutes]).toEqual([D, 1]);
    expect(await live()).toEqual([{ day: D, kind: "EARLY", minutes: 1 }]);
  }));

  it("جاء أبكر وانصرف أبكر وأتمّ ساعاته: لا خصم — والتأخيرُ الصحيح يبقى", () => withRollback(async (tx) => {
    const { tap, live } = await setup(tx);
    await tap("IN", at(D, "15:30"));
    expect(await tap("OUT", at(D, "21:30"))).toMatchObject({ completed: true, earlyMinutes: 30 });
    expect(await live()).toEqual([]);
    await tap("IN", at(next, "16:25"));
    expect(await tap("OUT", at(next, "21:20"))).toMatchObject({ completed: false, earlyMinutes: 40 });
    expect(await live()).toEqual([{ day: next, kind: "EARLY", minutes: 40 }, { day: next, kind: "LATE", minutes: 25 }].sort((a, b) => a.kind.localeCompare(b.kind)));
  }));
});

describe("sayMissing — «متى انصرفت؟»", { timeout: 90_000 }, () => {
  it("في نهاية دوامه: لا خصم ولا عملٌ إضافيّ. وقبلها: يُحسب عليه كما لو سجّله", () => withRollback(async (tx) => {
    const { id, tap, live, asEmployee } = await setup(tx);
    await tap("IN", at(D, "16:00"));
    expect(await myGaps(asEmployee, at(D, "23:30"), tx)).toEqual([]);
    const morning = at(next, "10:00");
    expect((await myGaps(asEmployee, morning, tx)).map((g) => g.what)).toEqual(["OUT"]);
    expect(await caught(sayMissing({ employee: { id }, day: D, kind: "OUT", clock: "15:00" }, morning, tx))).toBeInstanceOf(SaidRefused);
    await sayMissing({ employee: { id }, day: D, kind: "OUT", clock: "23:30" }, morning, tx);
    expect(await live()).toEqual([]);
    expect((await loadOvertime(id, deductionMonthOf(D), tx))?.days.filter((d) => d.day === D && d.status === "SUGGESTED") ?? []).toEqual([]);
    expect(await myGaps(asEmployee, morning, tx)).toEqual([]);

    if (!roomy) return;
    await tap("IN", at(next, "16:00"));
    await sayMissing({ employee: { id }, day: next, kind: "OUT", clock: "21:00" }, at(addDays(next, 1), "10:00"), tx);
    expect(await live()).toEqual([{ day: next, kind: "EARLY", minutes: 60 }]);
  }));

  it("يومٌ مضى عليه أكثر من أسبوع لا يُكتب، والقاعدةُ ترفض قولاً بلا وقتِ قوله", () => withRollback(async (tx) => {
    const { id } = await setup(tx);
    const old = addDays(TODAY, -9);
    await tx.insert(attendanceCheckins).values({ employeeId: id, kind: "IN", at: at(old, "16:00"), day: old, verdict: "IN_PLACE" });
    expect(await caught(sayMissing({ employee: { id }, day: old, kind: "OUT", clock: "22:00" }, new Date(), tx))).toBeInstanceOf(SaidRefused);
    const bad = await caught(tx.transaction((s) => s.insert(attendanceCheckins).values({ employeeId: id, kind: "OUT", at: at(old, "22:00"), day: old, verdict: "SAID" })));
    expect(String((bad as { cause?: unknown }).cause ?? bad)).toContain("attendance_checkins_said_check");
  }));
});

describe("resettle — كلمةُ المالك فوق التسجيل", { timeout: 90_000 }, () => {
  it("ما ألغاه لا يعود، وما كتبه يبقى، ومرّتين = مرّة", () => withRollback(async (tx) => {
    const { me, id, tap, live } = await setup(tx);
    await tap("IN", at(D, "16:30"));
    const [row] = await tx.select().from(payrollAttendance).where(eq(payrollAttendance.employeeId, id));
    expect(row.minutes).toBe(30);
    await tx.update(payrollAttendance).set({ voidedAt: new Date() }).where(eq(payrollAttendance.id, row.id));
    await tx.execute(sql`insert into audit_logs (id, action, entity_type, entity_id, actor_id) values (${`a-${row.id}`}, 'PAYROLL_ATTENDANCE_CLEARED', 'payroll_attendance', ${row.id}, ${me})`);
    await tap("OUT", at(D, "22:00"));
    expect(await live()).toEqual([]);
    expect(await resettle(tx, id, period.from, me)).toEqual({ late: 0, early: 0, recalculated: 0 });

    await tx.insert(attendanceCheckins).values({ employeeId: id, kind: "IN", at: at(next, "16:30"), day: next, verdict: "IN_PLACE" });
    expect(await resettle(tx, id, period.from, me)).toEqual({ late: 1, early: 0, recalculated: 0 });
    expect(await resettle(tx, id, period.from, me)).toEqual({ late: 0, early: 0, recalculated: 0 });
    expect(await live()).toEqual([{ day: next, kind: "LATE", minutes: 30 }]);
  }));

  it("يومٌ صُرف راتبُه: ردُّ تسجيلٍ فيه يُسقط ما حُسب منه ولا يزيد عليه", () => withRollback(async (tx) => {
    const { me, id, live } = await setup(tx);
    const paid = addDays(period.from, -4);
    const rows = await tx.insert(attendanceCheckins).values([
      { employeeId: id, kind: "IN", at: at(paid, "16:15"), day: paid, verdict: "NO_LOCATION" },
      { employeeId: id, kind: "IN", at: at(paid, "17:00"), day: paid, verdict: "IN_PLACE" },
    ]).returning({ id: attendanceCheckins.id });
    await tx.insert(payrollAttendance).values({ employeeId: id, day: paid, kind: "LATE", minutes: 15, source: "CHECKIN" });
    await reviewCheckin(rows[0].id, "REJECTED", me, false, tx);
    expect(await live()).toEqual([{ day: paid, kind: "LATE", minutes: 15 }]);
    await reviewCheckin(rows[1].id, "REJECTED", me, false, tx);
    expect(await live()).toEqual([]);
  }));
});

describe("addSettlement — تصفيةُ من ترك العمل", { timeout: 90_000 }, () => {
  it("يُضاف رصيدُ إجازته مرّةً بمبلغٍ يحسبه الخادم، ويظهر في «يحتاج قرارك» من يوم خروجه", () => withRollback(async (tx) => {
    const leftOn = addDays(TODAY, -2);
    const { me, id } = await setup(tx, { hiredOn: addDays(TODAY, -34), leftOn });
    await tx.insert(employeeRates).values({ employeeId: id, fromMonth: addDays(TODAY, -34).slice(0, 7), amountMinor: 3_500_00, createdById: me });
    const month = leftOn.slice(0, 7);
    expect(await addSettlement({ employeeId: id, part: "LEAVE" }, me, tx)).toEqual({ amountMinor: 221_43, month });
    expect(await caught(addSettlement({ employeeId: id, part: "LEAVE" }, me, tx))).toBeInstanceOf(PayrollRefused);
    expect(await caught(addSettlement({ employeeId: id, part: "EOS_RESIGNED" }, me, tx))).toBeInstanceOf(PayrollRefused);
    const [adj] = await tx.select().from(payrollAdjustments).where(eq(payrollAdjustments.employeeId, id));
    expect([adj.kind, adj.month, adj.amountMinor]).toEqual(["ALLOWANCE", month, 221_43]);
    const facts = await loadPayrollAttentionFacts(TODAY, tx);
    /* إمّا هنا، أو في «رواتب الشهر» حين يُسأل عن شهره نفسه */
    if (facts.owed?.month === month) expect(facts.leavers.some((l) => l.id === id)).toBe(false);
    else expect(facts.leavers.find((l) => l.id === id)?.remainingMinor).toBeGreaterThan(221_43);
  }));

  it("من لم يترك العمل لا يُصفّى", () => withRollback(async (tx) => {
    const { me, id } = await setup(tx);
    expect(await caught(addSettlement({ employeeId: id, part: "LEAVE" }, me, tx))).toBeInstanceOf(PayrollRefused);
  }));
});
