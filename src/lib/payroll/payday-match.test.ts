import { describe, expect, it } from "vitest";
import { inPaydayWindow, paydayProposals, type PaydayTransfer } from "./payday-match";

const owner = (id: string, day: string, freeMinor: number): PaydayTransfer => ({ id, day, freeMinor, viaOwner: true, suggestion: null });
const p = (employeeId: string, remainingMinor: number) => ({ employeeId, name: employeeId, remainingMinor });
const nov = { month: "2026-11", people: [p("أ", 4_500_00), p("ب", 3_522_04), p("ج", 2_916_67), p("د", 3_526_90), p("هـ", 2_040_00), p("و", 1_200_00)] };

describe("paydayProposals — تحويلُ المالك يومَ الراتب", () => {
  it("المجموعُ بالهللة وحلُّه واحد: تحويلا ٢٧ نوفمبر لأصحابهما", () => {
    const got = paydayProposals([owner("t1", "2026-11-27", 12_005_61), owner("t2", "2026-11-27", 4_500_00), owner("t3", "2026-11-26", 1_500_00)], [nov]);
    expect(got.map((g) => [g.txId, g.month, g.parts.map((x) => x.employeeId)])).toEqual([
      ["t1", "2026-11", ["ب", "ج", "د", "هـ"]],
      ["t2", "2026-11", ["أ"]],
    ]);
    /* المقسومُ هو الحوالة */
    for (const g of got) expect(g.parts.reduce((s, x) => s + x.amountMinor, 0)).toBe(g.amountMinor);
  });

  it("راتبان متساويان: لا يُعرف لأيّهما، فلا يُقترح — إلّا أن يخرج الآخرُ من الحساب", () => {
    const two = { month: "2026-12", people: [p("أ", 3_500_00), p("ب", 3_500_00), p("ج", 1_700_00)] };
    expect(paydayProposals([owner("t", "2026-12-27", 3_500_00)], [two])).toEqual([]);
    /* حوالةٌ باسم «أ» في الكشف لم تُربط بعد */
    const own: PaydayTransfer = { id: "s", day: "2026-12-27", freeMinor: 3_500_00, viaOwner: false, suggestion: { employeeId: "أ", month: "2026-12" } };
    expect(paydayProposals([owner("t", "2026-12-27", 3_500_00), own], [two]).map((g) => g.parts[0].employeeId)).toEqual(["ب"]);
    /* وتحويلٌ حُسم يحسم ما بعده */
    expect(paydayProposals([owner("t", "2026-12-27", 1_700_00), owner("u", "2026-12-28", 7_000_00)], [two]).map((g) => g.txId)).toEqual(["u", "t"]);
  });

  it("لا يُقترح في غير أيّام الصرف، ولا ما نقص هللةً، ولا بلا مسيّرٍ لشهره", () => {
    expect(paydayProposals([owner("t", "2026-11-15", 4_500_00)], [nov])).toEqual([]);
    expect(paydayProposals([owner("t", "2026-11-27", 4_499_99)], [nov])).toEqual([]);
    expect(paydayProposals([owner("t", "2026-11-27", 4_500_00)], [])).toEqual([]);
    /* أوّلُ الشهر يُصرف فيه الماضي */
    expect(paydayProposals([owner("t", "2026-12-02", 4_500_00)], [nov])).toHaveLength(1);
  });

  it("نافذةُ الصرف من الرابع والعشرين إلى الخامس", () => {
    expect(["2026-12-23", "2026-12-24", "2026-12-31", "2027-01-05", "2027-01-06"].map(inPaydayWindow)).toEqual([false, true, true, true, false]);
  });
});
