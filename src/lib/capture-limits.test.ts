import { describe, expect, it } from "vitest";
import { CAPTURE_MAX_BYTES, archiveMaxBytes } from "./capture-limits";

const MB = 1024 * 1024;

describe("حدُّ الأرشفة بمصدر البايتات", () => {
  it("صورةُ فريقٍ بين ٣ و٤ ميجابايت قبلها الالتقاط تُؤرشف بمعرّفها", () => {
    const scan = Math.round(3.5 * MB);
    expect(scan).toBeLessThanOrEqual(CAPTURE_MAX_BYTES);
    expect(scan).toBeLessThanOrEqual(archiveMaxBytes("capture", 25 * MB));
  });
  it("وكلُّ ما يقبله الالتقاطُ تقبله الأرشفة", () => {
    expect(archiveMaxBytes("capture", 25 * MB)).toBeGreaterThanOrEqual(CAPTURE_MAX_BYTES);
  });
  it("والملفُّ المرفوع في الطلب يبقى ٣ ميجابايت (حدّ المنصّة)", () => {
    expect(archiveMaxBytes("inline", 25 * MB)).toBe(3 * MB);
    expect(archiveMaxBytes("staged", 25 * MB)).toBe(25 * MB);
  });
});
