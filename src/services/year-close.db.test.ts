import { describe, expect, it } from "vitest";
import { HEAVY_TEST_TIMEOUT } from "@/test/db";
import { loadPnlSeries } from "./profit.service";
import { loadYearClose, loadYearEndNow } from "./year-close.service";

describe("إقفالُ السنة من القاعدة", () => {
  it("يُقرأ بلا سقوط، وربحُ أشهره هو ربحُ صفحاتها نفسُه", async () => {
    const [v, series] = await Promise.all([loadYearClose(), loadPnlSeries()]);
    if (!v) return expect(series.every((s) => s.pnl.revenueMinor === null)).toBe(true);
    expect(v.steps.map((s) => s.id)).toEqual(["count", "foodics-count", "till", "bank", "statements", "months", "vat"]);
    for (const m of v.months) {
      const p = series.find((s) => s.month === m.month)?.pnl;
      expect(m.profitMinor === null ? null : m.profitMinor - m.ownerMinor).toBe(p?.profitMinor ?? null);
      expect(m.opexMinor + m.ownerMinor).toBe(p?.opexMinor);
    }
  }, HEAVY_TEST_TIMEOUT);

  it("سنةٌ لا بيانات لها تُردّ إلى الموجودة، وخارجَ الموسم لا تنبيه", async () => {
    const v = await loadYearClose(2019);
    if (v) expect(v.years).toContain(v.year);
    expect(await loadYearEndNow("2026-07-01")).toBeNull();
  }, HEAVY_TEST_TIMEOUT);
});
