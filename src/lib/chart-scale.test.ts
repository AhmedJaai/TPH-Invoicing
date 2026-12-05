import { describe, expect, it } from "vitest";
import { axisLabel, niceScale, topPct } from "./chart-scale";

describe("niceScale", () => {
  it("يبدأ من الصفر ويستدير الأعلى إلى علامةٍ تُقرأ", () => {
    /* أرباحُ أشهرٍ بالهللات: ٦٬١٦٠ إلى ٦٠٬٤١٣ ريالاً */
    const s = niceScale([616019, 2812684, 6041399]);
    expect(s.lo).toBe(0);
    expect(s.hi).toBeGreaterThanOrEqual(6041399);
    expect(s.ticks[0]).toBe(0);
    expect(s.ticks.at(-1)).toBe(s.hi);
    /* الخطوةُ متساوية */
    const steps = s.ticks.slice(1).map((t, i) => t - s.ticks[i]);
    expect(new Set(steps).size).toBe(1);
  });

  it("السالبُ يمدّ المدى تحت الصفر، والصفرُ علامةٌ فيه", () => {
    const s = niceScale([-272730, 4638675]);
    expect(s.lo).toBeLessThan(0);
    expect(s.ticks).toContain(0);
    expect(topPct(s, 0)).toBeGreaterThan(0);
    expect(topPct(s, 0)).toBeLessThan(100);
  });

  it("المجهولُ لا يُحسب صفراً ولا يُسقط الرسم", () => {
    expect(niceScale([null, null])).toEqual({ lo: 0, hi: 1, ticks: [0, 1] });
    expect(niceScale([null, 500]).hi).toBeGreaterThanOrEqual(500);
  });

  it("الخطوةُ الصحيحة لا تقع على كسر: دقائقُ ٢٫٥ تُكتب ٣ فتكذب", () => {
    const s = niceScale([6.2, 8.8], 4, true);
    expect(s.ticks.every((t) => Number.isInteger(t))).toBe(true);
    expect(s.hi).toBeGreaterThanOrEqual(8.8);
  });

  it("الأعلى في أعلى الرسم والصفرُ في أسفله حين لا سالب", () => {
    const s = niceScale([100, 400]);
    expect(topPct(s, s.hi)).toBe(0);
    expect(topPct(s, 0)).toBe(100);
  });
});

describe("axisLabel", () => {
  it("المالُ بالريال، وبالآلاف حين يبلغ المحورُ عشرة آلاف", () => {
    expect(axisLabel("money", 5_000_000, 15_000_000)).toBe("50 ألف");
    expect(axisLabel("money", 2_500_000, 15_000_000)).toBe("25 ألف");
    expect(axisLabel("money", 0, 15_000_000)).toBe("0");
    expect(axisLabel("money", 250_000, 900_000)).toBe("2,500");
  });

  it("الدقائق والنسب", () => {
    expect(axisLabel("seconds", 480, 600)).toBe("8 د");
    expect(axisLabel("bp", 2500, 5000)).toBe("25٪");
  });
});
