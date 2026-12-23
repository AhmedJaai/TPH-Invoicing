import { describe, expect, it } from "vitest";
import { DESIGNS, comparesDesigns, parseDesign } from "./design-version";

describe("نسخ التصميم", () => {
  it("لا يُقبل إلّا ما نعرفه، وبلا اختيارٍ الشكلُ الحاليّ", () => {
    expect(DESIGNS.map((d) => parseDesign(d.id))).toEqual(["a", "b", "c", "d", "e"]);
    for (const bad of [undefined, null, "", "f", "A", "<script>"]) expect(parseDesign(bad)).toBeNull();
  });

  it("شريطُ المقارنة لا يُرسَم فوق صفحات الموقع الحيّ", () => {
    expect(comparesDesigns({ VERCEL_ENV: "production" })).toBe(false);
    expect(comparesDesigns({ VERCEL_ENV: "preview" })).toBe(true);
    expect(comparesDesigns({})).toBe(true);
  });
});
