import { describe, expect, it } from "vitest";
import { accrueSalaries, accruesSalaries } from "./salary-accrual";

const base = { month: "2026-12", today: "2026-12-23", remainingMinor: 31_000_00, settledMinor: 0, unknownPeople: 0 };

describe("نصيب ما مضى من رواتب الشهر", () => {
  it("اثنان وعشرون يوماً من واحدٍ وثلاثين — واليومُ الجاري لم ينقضِ بيعُه", () => {
    expect(accrueSalaries(base)).toEqual({ accruedMinor: 22_000_00, monthMinor: 31_000_00, days: 22, monthDays: 31, unknownPeople: 0 });
  });
  it("ما دُفع دخل الربحَ من بابه فلا يُعدّ مرّتين، ولا يزيد النصيبُ على الباقي", () => {
    expect(accrueSalaries({ ...base, remainingMinor: 26_000_00, settledMinor: 5_000_00 })?.accruedMinor).toBe(17_000_00);
    /* دُفع أكثرُ ممّا مضى: لا شيء يُضاف ولا يُردّ */
    expect(accrueSalaries({ ...base, remainingMinor: 1_000_00, settledMinor: 30_000_00 })?.accruedMinor).toBe(0);
    expect(accrueSalaries({ ...base, remainingMinor: 0, settledMinor: 31_000_00 })?.accruedMinor).toBe(0);
  });
  it("شهرٌ انتهى ولم تُدفع رواتبُه: كلُّها. وأوّلُ يومٍ: لا شيءَ مضى والرواتبُ معروفة", () => {
    expect(accrueSalaries({ ...base, today: "2027-01-02" })).toMatchObject({ accruedMinor: 31_000_00, days: 31 });
    expect(accrueSalaries({ ...base, today: "2026-12-01" })).toMatchObject({ accruedMinor: 0, days: 0 });
  });
  it("هللاتٌ صحيحة، ولا راتبَ مكتوبٌ يعني «لا يُعرف» لا صفراً", () => {
    expect(accrueSalaries({ ...base, remainingMinor: 23_611_14 })?.accruedMinor).toBe(16_756_29);
    expect(accrueSalaries({ ...base, remainingMinor: 0 })).toBeNull();
  });
  it("الشهرُ الجاري والذي قبله وحدهما — والأقدمُ راتبُه المتأخّر في شهر خروجه", () => {
    expect(["2026-10", "2026-11", "2026-12", "2027-01"].map((m) => accruesSalaries(m, "2026-12-23"))).toEqual([false, true, true, false]);
    expect(accruesSalaries("2026-12", "2027-01-05")).toBe(true);
  });
});
