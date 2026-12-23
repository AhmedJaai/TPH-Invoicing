import { describe, expect, it } from "vitest";
import { areaPath, smoothPath } from "./chart-path";

describe("مسار المنحنى", () => {
  const pts = [{ x: 0, y: 10 }, { x: 10, y: 0 }, { x: 20, y: 0 }, { x: 30, y: 8 }];
  it("يمرّ بأوّل النقاط وآخرها", () => {
    const d = smoothPath(pts);
    expect(d.startsWith("M0 10")).toBe(true);
    expect(d.endsWith("30 8")).toBe(true);
  });
  it("لا يتجاوز القيمَ بين نقطتين متساويتين — لا قمّةَ لم تحدث", () => {
    const ys = [...smoothPath(pts).matchAll(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g)].map((m) => Number(m[2]));
    expect(Math.min(...ys)).toBe(0);
    expect(Math.max(...ys)).toBe(10);
  });
  it("بلا نقاطٍ لا مسار", () => {
    expect(smoothPath([])).toBe("");
    expect(areaPath([], 5)).toBe("");
  });
  it("المساحةُ تُغلق على القاعدة", () => {
    expect(areaPath(pts, 40)).toMatch(/L30 40L0 40Z$/);
  });
});
