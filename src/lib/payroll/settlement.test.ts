import { describe, expect, it } from "vitest";
import { settlementAmount, settlementDeadlines, settlementKey } from "./settlement";

describe("تصفيةُ من ترك العمل", () => {
  const month = { salaryMinor: 3_500_00, serviceDays: 33, annualTakenDays: 0 };
  it("رصيدُ إجازته بأجر اليوم، ومن أخذ أكثر ممّا استحقّ لا يُضاف له شيء", () => {
    expect(settlementAmount("LEAVE", month)).toEqual({ amountMinor: 221_43, note: "بدل رصيد إجازته عند ترك العمل: 1.9 يوم" });
    expect(settlementAmount("LEAVE", { ...month, annualTakenDays: 4 })).toBeNull();
  });
  it("المكافأةُ كاملةٌ إن أنهيتَ العقد، ولا شيءَ لمن استقال قبل سنتين، وثلثُها بعدها", () => {
    expect(settlementAmount("EOS_EMPLOYER", month)?.amountMinor).toBe(158_22);
    expect(settlementAmount("EOS_RESIGNED", month)).toBeNull();
    const three = { ...month, serviceDays: 3 * 365 };
    expect(settlementAmount("EOS_RESIGNED", three)?.amountMinor).toBe(1_750_00);
  });
  it("أسبوعٌ إن أنهيتَه، وأسبوعان إن استقال", () => {
    expect(settlementDeadlines("2026-12-06")).toEqual({ employer: "2026-12-13", resigned: "2026-12-20" });
    expect([settlementKey("LEAVE"), settlementKey("EOS_EMPLOYER"), settlementKey("EOS_RESIGNED")]).toEqual(["LEAVE", "EOS", "EOS"]);
  });
});
