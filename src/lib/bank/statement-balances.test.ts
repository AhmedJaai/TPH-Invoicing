import { describe, expect, it } from "vitest";
import { balanceAsOf, monthBalancesFromStatement, type BalanceRow } from "./statement-balances";

const row = (n: number, day: string, dir: "DEBIT" | "CREDIT", amount: number, balance?: number): BalanceRow => ({
  rowNumber: n, valueDate: new Date(`${day}T00:00:00Z`), direction: dir, amountMinor: amount, balanceMinor: balance,
});

describe("رصيدا الشهر من عمود الرصيد", () => {
  it("الأقدم أوّلاً: الافتتاحيّ قبل أوّل حركة والختاميّ بعد آخرها", () => {
    const r = monthBalancesFromStatement([
      row(1, "2026-08-01", "CREDIT", 1000, 11000),
      row(2, "2026-08-10", "DEBIT", 3000, 8000),
      row(3, "2026-08-31", "DEBIT", 500, 7500),
    ]);
    expect(r).toEqual([{ month: "2026-08", periodStart: "2026-08-01", periodEnd: "2026-08-31", openingMinor: 10000, closingMinor: 7500, rows: 3 }]);
  });

  it("الأحدث أوّلاً — يُعرف الاتّجاه من اتّساق السلسلة", () => {
    const r = monthBalancesFromStatement([
      row(1, "2026-08-31", "DEBIT", 500, 7500),
      row(2, "2026-08-10", "DEBIT", 3000, 8000),
      row(3, "2026-08-01", "CREDIT", 1000, 11000),
    ]);
    expect(r[0]).toMatchObject({ openingMinor: 10000, closingMinor: 7500 });
  });

  it("سلسلةٌ لا تستقيم لا تُعطي رصيداً — المجهول ليس صفراً", () => {
    expect(monthBalancesFromStatement([
      row(1, "2026-08-01", "CREDIT", 1000, 11000),
      row(2, "2026-08-10", "DEBIT", 3000, 9999),
    ])).toEqual([]);
  });

  it("وصفٌّ بلا رصيد في الشهر يُسقط الشهر كلّه", () => {
    expect(monthBalancesFromStatement([
      row(1, "2026-08-01", "CREDIT", 1000, 11000),
      row(2, "2026-08-10", "DEBIT", 3000),
      row(3, "2026-08-11", "DEBIT", 1000, 7000),
    ])).toEqual([]);
  });
});

describe("كشفٌ مقطوعٌ في منتصف الشهر", () => {
  it("فترةُ كلّ شهرٍ أيّامُ حركاته في الكشف لا الشهرُ كلّه", () => {
    const r = monthBalancesFromStatement([
      row(1, "2026-11-15", "CREDIT", 1000, 11000),
      row(2, "2026-11-30", "DEBIT", 500, 10500),
      row(3, "2026-12-03", "DEBIT", 2000, 8500),
      row(4, "2026-12-14", "CREDIT", 300, 8800),
    ]);
    expect(r).toEqual([
      { month: "2026-11", periodStart: "2026-11-15", periodEnd: "2026-11-30", openingMinor: 10000, closingMinor: 10500, rows: 2 },
      { month: "2026-12", periodStart: "2026-12-03", periodEnd: "2026-12-14", openingMinor: 10500, closingMinor: 8800, rows: 2 },
    ]);
  });
});

describe("يومُ آخر رصيدٍ معروف", () => {
  it("يومُ آخر حركةٍ في الفترة لا آخرُ الشهر — كشفٌ يقف عند ٢٢ أكتوبر لا يُقال عنه ٣١ أكتوبر", () => {
    expect(balanceAsOf("2026-10-31", "2026-10-22", "2026-10-25")).toBe("2026-10-22");
  });
  it("شهرٌ تامٌّ بلا حركاتٍ مقروءة (أُدخل رصيدُه بيد) يقف عند آخره", () => {
    expect(balanceAsOf("2026-09-30", null, "2026-10-25")).toBe("2026-09-30");
  });
  it("ولشهرٍ لم ينتهِ بلا حركة: لا يومٌ لم يأتِ — بل مجهول", () => {
    expect(balanceAsOf("2026-10-31", null, "2026-10-25")).toBeNull();
  });
  it("حركةٌ خارج الفترة لا تُصدَّق", () => {
    expect(balanceAsOf("2026-09-30", "2026-10-02", "2026-10-25")).toBe("2026-09-30");
  });
});
