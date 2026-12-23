import { describe, expect, it } from "vitest";
import { gapWords, judgeUse, lastCountAgainstUsual, learnUse, realMilli, usualDose, type UseStep } from "./real-use";

/** أسابيعُ بيعُها كيلو في الوصفة، والخارجُ منها بنسبةٍ معروفة. */
const weeks = (...ratios: number[]): UseStep[] => ratios.map((r, i) => ({
  from: `2026-11-${String(1 + i).padStart(2, "0")}`, to: `2026-11-${String(7 + i).padStart(2, "0")}`, days: 7, leftMilli: r * 1_000_000, recipeMilli: 1_000_000,
}));

describe("ما يخرج فعلاً مقابل الوصفة — من الجرود", () => {
  it("ثلاثةُ جرودٍ متقاربة تكفي، والوسيطُ لا يحرّكه أسبوعٌ شاذّ", () => {
    expect(learnUse(weeks(1.3, 1.28))).toBeNull();
    expect(learnUse(weeks(1.3, 1.28, 1.32))).toEqual({ factorBp: 13_000, counts: 3, agreeing: 3, lowBp: 12_800, highBp: 13_200 });
    /* فاتورةٌ دخلت بعد يومها: أسبوعٌ ثلاثةُ أضعاف والذي يليه سالب */
    expect(learnUse(weeks(1.3, 1.28, 3, -0.4, 1.32, 1.3, 1.29))).toMatchObject({ factorBp: 13_000, agreeing: 5 });
  });
  it("جرودٌ متفرّقة لا يُبنى عليها معامِل — يبقى رقمُ الوصفة", () => {
    expect(learnUse(weeks(0.4, 1, 1.9, 2.6, 0.7))).toBeNull();
    expect(realMilli(500, null)).toBe(500);
    expect(realMilli(500, { factorBp: 13_000 })).toBe(650);
  });
  it("عدٌّ بعد يومين أو بعد شهرٍ لا يقيس عادة، وما لم يُبع فيه شيءٌ كذلك", () => {
    const bad = weeks(1.3, 1.3, 1.3).map((s, i) => ({ ...s, days: [2, 30, 7][i], recipeMilli: i === 2 ? 0 : s.recipeMilli }));
    expect(learnUse([...bad, ...weeks(1.1, 1.1)])).toBeNull();
  });
  it("الجردُ الأخير يُقاس على ما قبله لا على نفسه، وما وقع في المعتاد ليس زيادة", () => {
    expect(lastCountAgainstUsual(weeks(1.3, 1.26, 1.34, 1.33))).toMatchObject({ counts: 3, beyondMilli: 0 });
    expect(lastCountAgainstUsual(weeks(1.3, 1.26, 1.34, 1.7))).toMatchObject({ leftMilli: 1_700_000, usualMilli: 1_300_000, beyondMilli: 400_000 });
    expect(lastCountAgainstUsual(weeks(1.3, 1.7))).toBeNull();
  });
  it("الحكمُ والكلام: عشرةٌ بالمئة موافقة، والضعفُ وصفةٌ بعيدة", () => {
    expect([10_000, 11_007, 11_300, 8_100, 15_000, 6_600, 47_619].map((factorBp) => judgeUse({ factorBp })))
      .toEqual(["MATCHES", "MATCHES", "DOSE", "DOSE", "RECIPE_OFF", "RECIPE_OFF", "RECIPE_OFF"]);
    expect([10_000, 11_300, 8_100, 47_619].map(gapWords)).toEqual([
      "يخرج منه عادة ما تقوله الوصفة", "يخرج منه عادة 13٪ أكثر من الوصفة", "يخرج منه عادة 19٪ أقل من الوصفة", "يخرج منه عادة 4.8 أضعاف ما في الوصفة",
    ]);
  });
  it("الجرعةُ أكثرُ كمّيّةٍ تتكرّر — والتعادلُ للأصغر", () => {
    expect(usualDose([18_000, 18_000, 36_000])).toBe(18_000);
    expect(usualDose([36_000, 18_000])).toBe(18_000);
    expect(usualDose([])).toBeNull();
  });
});
