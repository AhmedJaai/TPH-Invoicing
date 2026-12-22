import { describe, expect, it } from "vitest";
import { DESIGNS, designsAllowed, parseDesign } from "./design-version";

describe("نسخ التصميم", () => {
  it("لا يُقبل إلّا ما نعرفه، وبلا اختيارٍ الشكلُ الحاليّ", () => {
    expect(DESIGNS.map((d) => parseDesign(d.id))).toEqual(["a", "b", "c", "d", "e"]);
    for (const bad of [undefined, null, "", "f", "A", "<script>"]) expect(parseDesign(bad)).toBeNull();
  });

  it("لا تُعرض في الإنتاج مهما كُتب في الكعكة", () => {
    expect(designsAllowed({ VERCEL_ENV: "production" })).toBe(false);
    expect(designsAllowed({ VERCEL_ENV: "preview" })).toBe(true);
    expect(designsAllowed({})).toBe(true);
  });
});
