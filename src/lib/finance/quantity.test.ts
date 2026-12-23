import { describe, expect, it } from "vitest";
import { readableQuantity } from "./quantity";

describe("الكمّيّة كما تُقرأ", () => {
  it("بالوحدة التي تُفهم: الألفُ جرامٍ كيلو، والعشرةُ مل ليست «٠٫٠١ لتر»", () => {
    expect(readableQuantity(5_200_000, "G")).toBe("5.2 كيلو");
    expect(readableQuantity(10_000, "L")).toBe("10 مليلتر");
    expect(readableQuantity(610_000, "L")).toBe("610 مليلتر");
    expect(readableQuantity(-250_000, "KG")).toBe("−250 جرام");
    expect(readableQuantity(1_500_000, "L")).toBe("1.5 لتر");
    expect(readableQuantity(0, "L")).toBe("0 لتر");
  });
  it("والحبّاتُ الكثيرة بلا كسر، والقليلةُ بكسرها", () => {
    expect(readableQuantity(28_226_640, "PIECE")).toBe("28,227 حبّة");
    expect(readableQuantity(810, "PIECE")).toBe("0.81 حبّة");
    expect(readableQuantity(null, "G")).toBe("غير معروف");
  });
});
