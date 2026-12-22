import { describe, expect, it } from "vitest";
import { buildHourWorth, hourOf, ordersPerStaffHour, slotOf, type StaffShift } from "./hour-worth";
import type { Cell } from "@/lib/growth/cube";

/* ٦ و١٣ ديسمبر ٢٠٢٦ أحدان، و٧ اثنين */
const cell = (day: string, hour: number, orders: number, riyals: number): Cell => ({ day, hour, orders, paidMinor: riyals * 100 });
const shift = (employeeId: string, weekday: number, startHour: number, hours: number): StaffShift => ({ employeeId, weekday, startMinute: startHour * 60, minutes: hours * 60 });

describe("ساعةٌ تستحقّ", () => {
  it("ما بعد منتصف الليل من اليوم الذي قبله، والخامسةُ أوّلُ يومٍ جديد", () => {
    expect([slotOf(23), slotOf(0), slotOf(4), slotOf(5)]).toEqual([23, 24, 28, 5]);
    expect(hourOf(25)).toBe(1);
  });

  it("المتوسّطُ على أيّام ذلك اليوم كلِّها، والأجرُ موزَّعٌ على ساعات العمل", () => {
    const w = buildHourWorth({
      cells: [cell("2026-12-06", 9, 10, 200), cell("2026-12-13", 10, 4, 100)],
      shifts: [shift("a", 0, 9, 2)], pay: [{ employeeId: "a", weeklyMinor: 100_00 }], keepOfPaidBp: 5_000,
    })!;
    const nine = w.rows[0].cells.find((c) => c.slot === 9)!;
    expect(w.rows[0].days).toBe(2);
    /* مئتان في أحدٍ واحد من أحدين: مئة، يبقى نصفُها، وأجرُ الساعة نصفُ أجر الأسبوع */
    expect(nine).toMatchObject({ paidMinor: 100_00, keptMinor: 50_00, wageMinor: 50_00, leftMinor: 0, ordersCenti: 500, staffMinutes: 60 });
    expect(w.week.wageMinor).toBe(100_00);
  });

  it("وردّيةٌ تعبر منتصف الليل تبقى في يومها، ونصفُ ساعةٍ نصفُ ساعة", () => {
    const w = buildHourWorth({ cells: [cell("2026-12-06", 23, 1, 50), cell("2026-12-06", 1, 1, 50)], shifts: [{ employeeId: "a", weekday: 0, startMinute: 22 * 60 + 30, minutes: 180 }], pay: [{ employeeId: "a", weeklyMinor: 60_00 }], keepOfPaidBp: 6_000 })!;
    expect(w.rows).toHaveLength(1);
    expect(w.rows[0].cells.map((c) => [c.slot, c.staffMinutes])).toEqual([[22, 30], [23, 60], [24, 60], [25, 30]]);
    expect(w.rows[0].wageMinor).toBe(60_00);
  });

  it("الأوقاتُ الخاسرة قطعٌ متّصلة، والأكثرُ خسارةً أوّلاً — ومن لا وقتَ له في الجدول لا يُحمَل على ساعة", () => {
    const w = buildHourWorth({
      cells: [cell("2026-12-06", 12, 5, 300), cell("2026-12-07", 12, 5, 300)],
      shifts: [shift("a", 0, 7, 6), shift("a", 1, 9, 4)], pay: [{ employeeId: "a", weeklyMinor: 1_000_00 }, { employeeId: "b", weeklyMinor: 700_00 }], keepOfPaidBp: 6_000,
    })!;
    expect(w.weak.map((s) => [s.weekday, s.fromSlot, s.toSlot])).toEqual([[0, 7, 12], [1, 9, 12]]);
    expect(w.offScheduleMinor).toBe(700_00);
  });

  it("الأهدأُ لا يُعرض إلّا حيث موظّفان، والأزحمُ حيث يحمل الواحدُ أكثر", () => {
    const w = buildHourWorth({
      cells: [cell("2026-12-06", 10, 8, 100), cell("2026-12-06", 11, 8, 100), cell("2026-12-06", 12, 2, 100), cell("2026-12-06", 13, 2, 100)],
      shifts: [shift("a", 0, 10, 4), shift("b", 0, 12, 2)], pay: [], keepOfPaidBp: 6_000,
    })!;
    expect(ordersPerStaffHour(w.busy[0])).toBe(8);
    expect(w.busy[0].fromSlot).toBe(10);
    expect(w.quiet.map((s) => s.fromSlot)).toEqual([12]);
    expect(ordersPerStaffHour(w.quiet[0])).toBe(1);
  });

  it("بلا طلبٍ لا جواب", () => {
    expect(buildHourWorth({ cells: [], shifts: [], pay: [], keepOfPaidBp: 6_000 })).toBeNull();
  });
});
