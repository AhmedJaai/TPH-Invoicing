import { describe, expect, it } from "vitest";
import {
  attendanceWindow, endOfService, loanBalance, proratedSalary, workedDays,
  absenceDeductionMinor, beneficiaryIdOf, beneficiaryNameOf, divRound, hoursPayMinor, parseHours,
  payrollTotals, payslip, rateFor, suggestedPayMonth, unitValues, weekMonth, weekStartOf, weeksOfMonth,
  type PayslipInput,
} from "./calc";

const policy = { shiftMinutes: 480, graceMinutes: 0 };
const base: PayslipInput = {
  kind: "MONTHLY", salaryMinor: 300_000, days: null, weeksMinor: [], policy,
  adjustments: [], attendance: [], paidMinor: 0,
};
const late = (...m: number[]) => m.map((minutes) => ({ kind: "LATE" as const, minutes }));

describe("rateFor — الراتب يتغيّر بشهرٍ يبدأ منه", () => {
  const rates = [{ fromMonth: "2026-05", amountMinor: 300_000 }, { fromMonth: "2026-09", amountMinor: 350_000 }];
  it("مايو إلى أغسطس ٣٠٠٠، ومن سبتمبر ٣٥٠٠", () => {
    expect(rateFor(rates, "2026-05")).toBe(300_000);
    expect(rateFor(rates, "2026-08")).toBe(300_000);
    expect(rateFor(rates, "2026-09")).toBe(350_000);
    expect(rateFor(rates, "2026-12")).toBe(350_000);
  });
  it("قبل أوّل راتبٍ مكتوب: غير معروف لا صفر", () => {
    expect(rateFor(rates, "2026-04")).toBeNull();
    expect(rateFor([], "2026-05")).toBeNull();
  });
});

describe("أجر الوقت غير المعمول", () => {
  it("قيم الدقيقة والساعة واليوم من راتب ٣٠٠٠ ودوام ثماني ساعات", () => {
    expect(unitValues(300_000, 480)).toEqual({ minuteMinor: 21, hourMinor: 1_250, dayMinor: 10_000 });
  });
  it("الغياب: يومٌ = الراتب ÷ ٣٠", () => {
    expect(absenceDeductionMinor(300_000, 2)).toBe(20_000);
    expect(absenceDeductionMinor(null, 1)).toBeNull();
  });
});

describe("payslip — كم لازم أحوّل", () => {
  it("راتب + مكافأة − خصم − مخالفة − تأخير − سلفة − ما حُوِّل", () => {
    const s = payslip({
      ...base,
      adjustments: [
        { kind: "BONUS", amountMinor: 20_000 },
        { kind: "DEDUCTION", amountMinor: 5_000 },
        { kind: "FINE", amountMinor: 10_000 },
        { kind: "ADVANCE", amountMinor: 50_000 },
      ],
      attendance: late(60),
      paidMinor: 100_000,
    });
    expect(s.earnedMinor).toBe(300_000 + 20_000 - 5_000 - 10_000 - 1_250);
    expect(s.dueMinor).toBe(s.earnedMinor! - 50_000);
    expect(s.remainingMinor).toBe(s.dueMinor! - 100_000);
  });
  it("من غاب الشهرَ كلَّه لا يخرج له سالب: الغيابُ لا يزيد على أجر أيّامه", () => {
    const attendance = Array.from({ length: 31 }, (_, i) => ({ kind: "ABSENT" as const, day: `2026-10-${String(i + 1).padStart(2, "0")}`, minutes: null }));
    const s = payslip({ ...base, days: { worked: 31, of: 31 }, attendance });
    expect(s.absenceMinor).toBe(300_000);
    expect(s.earnedMinor).toBe(0);
  });
  it("راتبٌ غير مكتوب: المستحقّ والباقي غير معروفين، وما حُوِّل يبقى معروفاً", () => {
    const s = payslip({ ...base, salaryMinor: null, paidMinor: 70_000 });
    expect(s.dueMinor).toBeNull();
    expect(s.remainingMinor).toBeNull();
    expect(s.paidMinor).toBe(70_000);
  });
  it("الجزئيّ: مجموعُ أسابيعه، ولا خصمَ تأخيرٍ عليه", () => {
    const s = payslip({ ...base, kind: "PART_TIME", salaryMinor: null, weeksMinor: [40_000, 35_000], attendance: late(30), paidMinor: 40_000 });
    expect(s.baseMinor).toBe(75_000);
    expect(s.lateMinor).toBe(0);
    expect(s.remainingMinor).toBe(35_000);
  });
  it("المجموع لا يعدّ المجهول صفراً، ولا يطرح الزائد من باقي غيره", () => {
    const t = payrollTotals([
      payslip({ ...base, paidMinor: 400_000 }),
      payslip({ ...base, paidMinor: 100_000 }),
      payslip({ ...base, salaryMinor: null }),
    ]);
    expect(t).toEqual({ dueMinor: 600_000, paidMinor: 500_000, remainingMinor: 200_000, overpaidMinor: 100_000, unknown: 1 });
  });
  it("قسطُ السلفة ينقص الراتب، وسلفةُ الأقساط النقديّة لا تمسّه", () => {
    const s = payslip({ ...base, adjustments: [{ kind: "LOAN_REPAYMENT", amountMinor: 50_000 }, { kind: "LOAN_GIVEN", amountMinor: 200_000 }] });
    expect(s.dueMinor).toBe(250_000);
    expect(loanBalance({ loanLinksMinor: 100_000, loanGivenMinor: 200_000, repaidMinor: 50_000 })).toBe(250_000);
  });
  it("السماح عتبة: ما دونه لا يُحسب وما فوقه يُحسب كله، والانصراف بلا سماح، والإجازة لا تُخصم", () => {
    const s = payslip({ ...base, policy: { shiftMinutes: 480, graceMinutes: 15 }, attendance: [
      { kind: "LATE", minutes: 10 }, { kind: "LATE", minutes: 20 }, { kind: "EARLY", minutes: 60 }, { kind: "LEAVE", minutes: null }, { kind: "ABSENT", minutes: null },
    ] });
    expect(s.lateMinutes).toBe(20);
    expect(s.lateMinor).toBe(divRound(300_000 * 80, 30 * 480));
    expect(s.earlyMinutes).toBe(60);
    expect(s.leaveDays).toBe(1);
    expect(s.absenceMinor).toBe(10_000);
  });
  it("مَن باشر منتصف الشهر يأخذ أيّامه، والخصمُ على راتبه الكامل", () => {
    const days = workedDays({ hiredOn: "2026-10-15", leftOn: null }, "2026-10");
    expect(days).toEqual({ worked: 17, of: 31 });
    const s = payslip({ ...base, days, attendance: late(60) });
    expect(s.baseMinor).toBe(divRound(300_000 * 17, 31));
    expect(s.lateMinor).toBe(1_250);
    expect(workedDays({ hiredOn: "2026-05-14", leftOn: "2026-09-10" }, "2026-09")).toEqual({ worked: 10, of: 30 });
    expect(workedDays({ hiredOn: "2026-05-14", leftOn: "2026-09-10" }, "2026-10")).toBeNull();
  });
  it("الانصرافُ المبكّر بعشر دقائق في السماح، وما فوقها يُحسب كلُّه", () => {
    expect(payslip({ ...base, attendance: [{ kind: "EARLY", minutes: 10 }] }).earlyMinutes).toBe(0);
    expect(payslip({ ...base, attendance: [{ kind: "EARLY", minutes: 10 }] }).lateMinor).toBe(0);
    expect(payslip({ ...base, attendance: [{ kind: "EARLY", minutes: 11 }] }).earlyMinutes).toBe(11);
  });
  it("الإعفاءُ الكامل (120): التأخيرُ يبقى ولا يُحسم منه شيء", () => {
    const waived = payslip({ ...base, attendance: [{ kind: "LATE", minutes: 60, waivedAt: new Date() }, { kind: "LATE", minutes: 30 }] });
    const only30 = payslip({ ...base, attendance: [{ kind: "LATE", minutes: 30 }] });
    expect(waived.lateMinutes).toBe(30);
    expect(waived.lateMinor).toBe(only30.lateMinor);
    expect(payslip({ ...base, attendance: [{ kind: "ABSENT", minutes: null, waivedAt: new Date() }] }).absenceMinor).toBe(0);
  });
  it("آخرُ راتبٍ بدورة الصرف: الوليد خرج ٣ نوفمبر ← من ٢٨ أكتوبر إلى ٢ نوفمبر، ٧٠٠ من ٣٬٥٠٠", () => {
    const days = workedDays({ hiredOn: "2026-05-01", leftOn: "2026-11-03" }, "2026-11");
    expect(days).toEqual({ worked: 6, of: 30, range: { from: "2026-10-28", to: "2026-11-02" } });
    expect(proratedSalary(350_000, days)).toBe(70_000);
    /* خرج بعد صرف راتب الشهر: راتبُه كاملاً وأيّامُ ما بعد ٢٧ */
    expect(workedDays({ hiredOn: "2026-05-01", leftOn: "2026-11-30" }, "2026-11")).toEqual({ worked: 32, of: 30, range: { from: "2026-11-28", to: "2026-11-29" } });
    expect(proratedSalary(300_000, { worked: 32, of: 30 })).toBe(320_000);
    /* خرج يوم ٢٨: لا يومَ بعد الصرف */
    expect(workedDays({ hiredOn: "2026-05-01", leftOn: "2026-12-28" }, "2026-12")).toEqual({ worked: 30, of: 30, range: undefined });
    /* خرج أوّلَ الشهر: من ٢٨ السابق إلى آخره */
    expect(workedDays({ hiredOn: "2026-05-01", leftOn: "2026-12-01" }, "2026-12")).toMatchObject({ worked: 3, range: { from: "2026-11-28", to: "2026-11-30" } });
    /* باشر ٣٠ نوفمبر (دُفع له في نوفمبر يومُه) وخرج ٥ ديسمبر: ١–٤ ديسمبر وحدها */
    expect(workedDays({ hiredOn: "2026-11-30", leftOn: "2026-12-05" }, "2026-12")).toMatchObject({ worked: 4, range: { from: "2026-12-01", to: "2026-12-04" } });
    expect(workedDays({ hiredOn: "2026-12-02", leftOn: "2026-12-05" }, "2026-12")).toMatchObject({ worked: 3, range: { from: "2026-12-02", to: "2026-12-04" } });
    /* من خرج قبل نوفمبر على حسابه القديم */
    expect(workedDays({ hiredOn: "2026-05-01", leftOn: "2026-08-28" }, "2026-08")).toEqual({ worked: 28, of: 31 });
  });
  it("أوّلُ راتبٍ بدورة الصرف: باشر ١٢ ديسمبر ← حتى ٢٧، ١٦ يوماً = ١٬٦٠٠ من ٣٬٠٠٠، ثمّ يناير كاملاً", () => {
    const e = { hiredOn: "2026-12-12", leftOn: null };
    const days = workedDays(e, "2026-12");
    expect(days).toEqual({ worked: 16, of: 30, range: { from: "2026-12-12", to: "2026-12-27" }, first: true });
    expect(proratedSalary(300_000, days)).toBe(160_000);
    expect(proratedSalary(300_000, workedDays(e, "2027-01"))).toBe(300_000);
    /* قبل ديسمبر كما دُفع */
    expect(workedDays({ hiredOn: "2026-11-30", leftOn: null }, "2026-11")).toEqual({ worked: 1, of: 30 });
    expect(proratedSalary(300_000, workedDays({ hiredOn: "2026-11-30", leftOn: null }, "2026-12"))).toBe(300_000);
  });
  it("باشر بعد يوم الصرف: لا شيءَ في شهره، وأيّامُه في راتب الشهر التالي", () => {
    const e = { hiredOn: "2027-01-30", leftOn: null };
    expect(workedDays(e, "2027-01")).toMatchObject({ worked: 0 });
    expect(proratedSalary(300_000, workedDays(e, "2027-01"))).toBe(0);
    expect(workedDays(e, "2027-02")).toMatchObject({ worked: 29, range: { from: "2027-01-30", to: "2027-02-27" } });
    expect(proratedSalary(300_000, workedDays(e, "2027-03"))).toBe(300_000);
    /* لا يزيد أوّلُ راتبٍ على راتب الشهر */
    expect(proratedSalary(300_000, workedDays({ hiredOn: "2026-12-29", leftOn: null }, "2027-01"))).toBe(300_000);
  });
  it("باشر وخرج: كلُّ يومٍ يُدفع مرّةً واحدة", () => {
    const total = (hiredOn: string, leftOn: string, months: string[]) =>
      months.reduce((s, m) => s + (workedDays({ hiredOn, leftOn }, m)?.worked ?? 0), 0);
    /* مثلُ عدنان بعد القاعدة: ٤ إلى ٢٧ ثمّ ٢٨ إلى ٥ — ٣٠ و٣١ لا تتكرّران */
    expect(total("2027-01-04", "2027-02-06", ["2027-01", "2027-02"])).toBe(33);
    expect(total("2026-12-12", "2026-12-30", ["2026-12"])).toBe(18);
    expect(total("2026-12-29", "2026-12-31", ["2026-12"])).toBe(2);
    expect(total("2026-12-29", "2027-01-05", ["2026-12", "2027-01"])).toBe(7);
    expect(total("2027-01-30", "2027-02-01", ["2027-01", "2027-02"])).toBe(2);
    /* خرج في الشهر نفسه: آخرُ راتبٍ لا أوّلُه */
    expect(workedDays({ hiredOn: "2026-12-12", leftOn: "2026-12-30" }, "2026-12")?.first).toBeUndefined();
  });
  it("مكافأة نهاية الخدمة", () => {
    expect(endOfService(300_000, 365).fullMinor).toBe(150_000);
    expect(endOfService(300_000, 365).resignationMinor).toBe(0);
    expect(endOfService(300_000, 3 * 365).resignationMinor).toBe(divRound(450_000, 3));
    expect(endOfService(300_000, 6 * 365).fullMinor).toBe(5 * 150_000 + 300_000);
  });
});

describe("الساعات والأسابيع", () => {
  it("يقرأ الساعات نصّاً", () => {
    expect(parseHours("7")).toBe(420);
    expect(parseHours("7.5")).toBe(450);
    expect(parseHours("٧٫٢٥")).toBe(435);
    expect(parseHours("7:30")).toBe(450);
    expect(parseHours("0")).toBeNull();
    expect(parseHours("abc")).toBeNull();
  });
  it("أجرُ الأسبوع من الساعات", () => {
    expect(hoursPayMinor(450, 2_000)).toBe(15_000);
  });
  it("الأسبوع من الأحد إلى السبت، ولشهر سبته", () => {
    expect(weekStartOf("2026-10-23")).toBe("2026-10-18");
    expect(weekMonth("2026-09-27")).toBe("2026-10");
    expect(weeksOfMonth("2026-10")).toEqual(["2026-09-27", "2026-10-04", "2026-10-11", "2026-10-18", "2026-10-25"]);
  });
});

describe("الحوالات", () => {
  it("رقم المستفيد واسمه من الوصف", () => {
    expect(beneficiaryIdOf(null, "سعيد محمد علي باسالم BEN ID:1000000018")).toBe("1000000018");
    expect(beneficiaryIdOf("حوالة بلا رقم")).toBeNull();
    expect(beneficiaryNameOf("", "فهد ماجد بن فهد كيكي BEN ID:1000000048")).toBe("فهد ماجد بن فهد كيكي");
  });
  it("حوالةُ أوّل الشهر لراتب الشهر السابق", () => {
    expect(suggestedPayMonth("2026-09-27")).toBe("2026-09");
    expect(suggestedPayMonth("2026-07-06")).toBe("2026-06");
    expect(suggestedPayMonth("2026-01-03")).toBe("2025-12");
  });
});

describe("transferParts — الحوالة بأبوابها ومجموعُها مبلغُها", () => {
  it("تحويلُ المالك الموزَّع كلُّه رواتبُ لا مالٌ أخذه، والجزئيُّ يبقى منه الباقي", async () => {
    const { transferParts } = await import("./calc");
    expect(transferParts("PERSONAL", 12_005_61, [{ purpose: "SALARY", amountMinor: 3_526_90 }, { purpose: "ADVANCE", amountMinor: 8_478_71 }]))
      .toEqual([{ to: "SALARY", amountMinor: 12_005_61 }]);
    expect(transferParts("PERSONAL", 4_455_00, [{ purpose: "SALARY", amountMinor: 3_770_00 }]))
      .toEqual([{ to: "PERSONAL", amountMinor: 685_00 }, { to: "SALARY", amountMinor: 3_770_00 }]);
    expect(transferParts("PERSONAL", 1_000_00, [])).toEqual([{ to: "PERSONAL", amountMinor: 1_000_00 }]);
  });

  it("وما قيل عنه «شخصي» يبقى له، وما سُدّد به غيرُ الراتب يذهب إلى بابه", async () => {
    const { transferParts } = await import("./calc");
    expect(transferParts("PERSONAL", 900_00, [{ purpose: "PERSONAL", amountMinor: 900_00 }])).toEqual([{ to: "PERSONAL", amountMinor: 900_00 }]);
    expect(transferParts("SALARY", 1_000_00, [{ purpose: "SALARY", amountMinor: 600_00 }, { purpose: "INVOICE", amountMinor: 300_00 }, { purpose: "EXPENSE", amountMinor: 100_00 }]))
      .toEqual([{ to: "SALARY", amountMinor: 600_00 }, { to: "EXCLUDED", amountMinor: 300_00 }, { to: "OTHER", amountMinor: 100_00 }]);
  });
});

describe("reclassTarget — أثر الغرض في قائمة الدخل", () => {
  it("تحويلُ المالك لراتبٍ يصير راتباً، وحوالةُ الراتب لفاتورةٍ تخرج", async () => {
    const { reclassTarget } = await import("./calc");
    expect(reclassTarget("PERSONAL", "SALARY")).toBe("SALARY");
    expect(reclassTarget("SALARY", "SALARY")).toBeNull();
    expect(reclassTarget("SALARY", "INVOICE")).toBe("EXCLUDED");
    expect(reclassTarget("SALARY", "EXPENSE")).toBe("OTHER");
    expect(reclassTarget("SALARY", "PERSONAL")).toBe("PERSONAL");
    expect(reclassTarget("PERSONAL", "PERSONAL")).toBeNull();
    expect(reclassTarget("PERSONAL", "LOAN")).toBe("SALARY");
  });
});

describe("جزاءات اللائحة وحد نصف الأجر في المسيّر", () => {
  it("الجزاء المحسوم يُطرح، وما زاد على نصف الأجر لا يُحسم", () => {
    const s = payslip({ ...base, penalties: { chargedMinor: 50_000, droppedMinor: 10_000, warnings: 1 }, adjustments: [{ kind: "DEDUCTION", amountMinor: 120_000 }] });
    expect(s.penaltiesMinor).toBe(50_000);
    expect(s.overHalfMinor).toBe(20_000);
    expect(s.deductionsMinor).toBe(150_000);
    expect(s.dueMinor).toBe(150_000);
  });
});

describe("ما دُفع خارج الكشف", () => {
  it("يُحسب مما دُفع له ولا ينقص المستحق", () => {
    const s = payslip({ ...base, adjustments: [{ kind: "PAID_OUTSIDE", amountMinor: 128_400 }], paidMinor: 100_000 });
    expect(s.dueMinor).toBe(300_000);
    expect(s.paidMinor).toBe(228_400);
    expect(s.paidOutsideMinor).toBe(128_400);
    expect(s.remainingMinor).toBe(71_600);
  });
});

describe("طولُ الدوام كما يُقرأ", () => {
  it("بالعدد الصحيح والكسر", async () => {
    const { hoursLabel } = await import("./calc");
    expect(hoursLabel(60)).toBe("ساعة واحدة");
    expect(hoursLabel(120)).toBe("ساعتان");
    expect(hoursLabel(480)).toBe("8 ساعات");
    expect(hoursLabel(720)).toBe("12 ساعة");
    expect(hoursLabel(450)).toBe("7:30 ساعة");
  });
});

describe("رصيد الإجازة السنويّة (م ١٠٩)", () => {
  it("سنةٌ كاملة = ٢١ يوماً، ونصفُها ١٠٫٥", async () => {
    const { leaveBalance, formatLeaveDays } = await import("./calc");
    expect(leaveBalance(365, 0, null).accruedMilliDays).toBe(21_000);
    expect(formatLeaveDays(leaveBalance(365 / 2 + 0.5, 0, null).accruedMilliDays)).toBe("10.5");
  });

  it("بعد خمس سنوات ٣٠ يوماً عن كلّ سنة", async () => {
    const { leaveBalance } = await import("./calc");
    const b = leaveBalance(6 * 365, 0, null);
    expect(b.accruedMilliDays).toBe(5 * 21_000 + 30_000);
    expect(b.perYear).toBe(30);
  });

  it("المأخوذُ يُطرح، والقيمةُ بأجر اليوم (الراتب ÷ ٣٠)", async () => {
    const { leaveBalance } = await import("./calc");
    const b = leaveBalance(365, 6, 3000_00);
    expect(b.balanceMilliDays).toBe(15_000);
    expect(b.valueMinor).toBe(1500_00);
  });

  it("من أخذ أكثر ممّا استحقّ رصيدُه سالب، وبلا راتبٍ قيمتُه غير معروفة", async () => {
    const { leaveBalance, formatLeaveDays } = await import("./calc");
    const b = leaveBalance(30, 5, null);
    expect(b.balanceMilliDays).toBeLessThan(0);
    expect(formatLeaveDays(b.balanceMilliDays)).toBe("−3.3");
    expect(b.valueMinor).toBeNull();
  });
});

describe("نوع الإجازة (109)", () => {
  it("بلا أجر يُخصم أجرُ يومها، والسنويّةُ والمرضيّةُ لا", () => {
    const leave = (leaveType: "ANNUAL" | "SICK" | "UNPAID") => ({ kind: "LEAVE" as const, minutes: null, leaveType });
    const s = payslip({ ...base, attendance: [leave("UNPAID"), leave("UNPAID"), leave("SICK"), leave("ANNUAL")] });
    expect(s.leaveDays).toBe(4);
    expect(s.unpaidLeaveDays).toBe(2);
    /* ٣٠٠٠ ÷ ٣٠ × ٢ = ٢٠٠ */
    expect(s.absenceMinor).toBe(20_000);
    expect(payslip({ ...base, attendance: [leave("SICK"), leave("ANNUAL")] }).absenceMinor).toBe(0);
  });

  it("الإجازةُ القديمة بلا نوع سنويّة — لا يُخصم عنها", () => {
    expect(payslip({ ...base, attendance: [{ kind: "LEAVE", minutes: null }] }).absenceMinor).toBe(0);
  });
});


describe("سطر الأيام التي لم تُعمل", () => {
  it("يسمّي الإجازة بلا أجر — كانت تُخصم ولا يظهر لها سطر", async () => {
    const { absenceLineLabel } = await import("./calc");
    expect(absenceLineLabel({ absentDays: 0, unpaidLeaveDays: 0 })).toBeNull();
    expect(absenceLineLabel({ absentDays: 0, unpaidLeaveDays: 7 })).toBe("أجر أيام الإجازة بلا أجر (7 أيّام)");
    expect(absenceLineLabel({ absentDays: 2, unpaidLeaveDays: 0 })).toMatch(/^أجر أيام الغياب \([^،]+\)$/);
    expect(absenceLineLabel({ absentDays: 1, unpaidLeaveDays: 3 })).toMatch(/^أجر أيام الغياب والإجازة بلا أجر \(غياب .+، إجازة بلا أجر .+\)$/);
  });
});

describe("attendanceWindow — لا يُخصم يومٌ لا يُدفع", () => {
  const dec = { from: "2026-11-27", to: "2026-12-26" };
  it("من يعمل: الفترةُ كاملة. ومن خرج: إلى اليوم الذي قبل خروجه، ولو بعد ٢٦", () => {
    expect(attendanceWindow(null, "2026-12", dec)).toEqual(dec);
    expect(attendanceWindow("2027-01-03", "2026-12", dec)).toEqual(dec);
    expect(attendanceWindow("2026-12-06", "2026-12", dec)).toEqual({ from: "2026-11-27", to: "2026-12-05" });
    expect(attendanceWindow("2026-12-30", "2026-12", dec)).toEqual({ from: "2026-11-27", to: "2026-12-29" });
  });
  it("وشهرٌ بعد خروجه لا يومَ فيه", () => {
    const w = attendanceWindow("2026-11-28", "2026-12", dec);
    expect(w.to < w.from).toBe(true);
  });
  it("ومن خرج قبل نوفمبر ٢٠٢٦ يُدفع له يومُ خروجه، فيُحسب", () => {
    expect(attendanceWindow("2026-10-10", "2026-10", { from: "2026-09-27", to: "2026-10-26" }).to).toBe("2026-10-10");
  });
});
