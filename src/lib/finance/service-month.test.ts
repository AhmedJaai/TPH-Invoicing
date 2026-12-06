import { describe, expect, it } from "vitest";
import { billAccount, pendingUtilityAccounts, suggestServiceMonths } from "./service-month";

const pay = (day: string, amountMinor: number, account = "كهرباء 4771") => ({ id: `${day}-${amountMinor}-${Math.random()}`, day, amountMinor, account });
const months = (list: ReturnType<typeof pay>[], taken?: ReadonlyMap<string, ReadonlySet<string>>) => {
  const s = suggestServiceMonths(list, taken);
  return list.map((p) => s.get(p.id)!.month);
};

describe("لأيّ شهرٍ دفعةُ المرفق", () => {
  /* عدّادُ المقهى كما دُفع (مايو–نوفمبر ٢٠٢٦) */
  const meter = [
    pay("2026-06-09", 940_14), pay("2026-07-15", 1699_39), pay("2026-07-15", 1699_39),
    pay("2026-08-10", 214_79), pay("2026-09-08", 1690_67), pay("2026-11-01", 1588_70), pay("2026-11-09", 1734_23),
  ];

  it("شهرٌ لكلّ دفعة: سبتمبر وأكتوبر دُفعا معاً في نوفمبر، والمكرَّرةُ رصيدٌ للشهر التالي", () => {
    expect(months(meter)).toEqual(["2026-05", "2026-06", "2026-07", "2026-07", "2026-08", "2026-09", "2026-10"]);
    expect([...suggestServiceMonths(meter).values()].filter((x) => x.twin)).toHaveLength(1);
  });

  it("وما نُسب من قبلُ لا يُقترَح ثانيةً، ولكلّ حسابٍ عدُّه", () => {
    const taken = new Map([["كهرباء 4771", new Set(["2026-10"])]]);
    expect(months([pay("2026-11-01", 1588_70), pay("2026-11-01", 287_50, "اتصالات")], taken)).toEqual(["2026-09", "2026-10"]);
  });

  it("الحسابُ اسمُ المرفق ورقمُ سداده من وصف البنك، وإلّا المستفيد", () => {
    expect(billAccount("Saudi Energy رقم السداد30151604771 هاتف الأهلي", "")).toBe("Saudi Energy 30151604771");
    expect(billAccount("SAUDI TELECOM CO. رقم السداد05280028829 هاتف الأهلي", "")).toBe("SAUDI TELECOM CO 05280028829");
    expect(billAccount("تحويل", "SAUDI TELECOM CO")).toBe("SAUDI TELECOM CO");
  });
});

describe("حسابٌ لم تُنسب فاتورةُ الشهر منه", () => {
  const covered = [
    { account: "كهرباء", fromMonth: "2026-09", toMonth: "2026-09" },
    { account: "كهرباء", fromMonth: "2026-10", toMonth: "2026-10" },
  ];

  it("من أوّل شهرٍ نُسب فما بعده: ما لم يُغطَّ يُسمّى", () => {
    expect(pendingUtilityAccounts("2026-11", covered)).toEqual(["كهرباء"]);
    expect(pendingUtilityAccounts("2026-10", covered)).toEqual([]);
  });
  it("وما قبل أوّل نسبةٍ لا يُسأل عنه، ومن لم ينسب شيئاً لا يُسأل", () => {
    expect(pendingUtilityAccounts("2026-08", covered)).toEqual([]);
    expect(pendingUtilityAccounts("2026-11", [])).toEqual([]);
  });
});
