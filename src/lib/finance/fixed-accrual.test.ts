import { describe, expect, it } from "vitest";
import { accrueFixed, accruesByDay, elapsedShare } from "./fixed-accrual";
import type { OpexCategory, OpexSource } from "./pnl";

const row = (category: OpexCategory, source: OpexSource, amountMinor: number) => ({ category, source, amountMinor, label: category });
const same = <R,>(r: R) => r;

describe("نصيبُ ما مضى من إيجار الشهر الجاري", () => {
  it("بأيّامه، واليومُ الجاري لم ينقضِ — والمجموعُ مع الباقي إيجارُ الشهر بالهللة", () => {
    expect(elapsedShare(31_000_00, "2026-12", "2026-12-23")).toBe(22_000_00);
    expect(elapsedShare(31_000_00, "2026-12", "2026-12-01")).toBe(0);
    const out = accrueFixed([row("RENT", "SPREAD", 8_002_71), row("SALARY", "BANK", 500_00)], "2026-12", "2026-12-23", () => null, same);
    expect(out?.rows[0].amountMinor).toBe(5_679_34);
    expect(out?.rows[1].amountMinor).toBe(500_00);
    expect(out?.accrual).toEqual({ days: 22, monthDays: 31, heldByCategory: { RENT: 2_323_37 }, heldMinor: 2_323_37 });
  });
  it("شهرٌ انتهى كاملٌ كما كان", () => {
    expect(elapsedShare(8_002_71, "2026-11", "2026-12-23")).toBe(8_002_71);
    expect(accrueFixed([row("RENT", "SPREAD", 8_002_71)], "2026-11", "2026-12-23", () => null, same)).toBeNull();
  });
  it("دفعةٌ تبدأ في وسط الشهر أو تنتهي فيه تُحسب من أيّامها هي", () => {
    const starts = { fromDay: "2026-08-10", toDay: "2027-02-09" };
    expect(elapsedShare(22_000_00, "2026-08", "2026-08-10", starts)).toBe(0);
    expect(elapsedShare(22_000_00, "2026-08", "2026-08-21", starts)).toBe(11_000_00);
    expect(elapsedShare(9_000_00, "2027-02", "2027-02-20", starts)).toBe(9_000_00);
  });
  it("المرافقُ والمدفوعُ من البنك ليسا بأيّامهما", () => {
    expect(accruesByDay("UTILITY", "SPREAD")).toBe(false);
    expect(accruesByDay("RENT", "BANK")).toBe(false);
    expect(accruesByDay("OTHER", "OFF_BOOK")).toBe(true);
  });
});
