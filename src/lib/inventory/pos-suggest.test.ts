import { describe, expect, it } from "vitest";
import { suggestProduct } from "./pos-suggest";

const products = [
  { id: "1", name: "Iced latte" },
  { id: "2", name: "Latte" },
  { id: "3", name: "Hot V60 Colombia" },
  { id: "4", name: "Hot V60 Colombia decaf" },
  { id: "5", name: "كيكة الأناناس" },
];

describe("suggestProduct", () => {
  it("يطابق الاسمَ بعد التطبيع: الحالة والمسافات والرموز والهمزات", () => {
    expect(suggestProduct("  ICED-Latte ", products)?.id).toBe("1");
    expect(suggestProduct("كيكه الاناناس", products)?.id).toBe("5");
  });

  it("الاحتواءُ بالكلمات يُقترح إن انفرد", () => {
    expect(suggestProduct("Hot V60 Colombia decaf 250g", products)?.id).toBe("4");
  });

  it("لا يُخمّن حين يتعدّد المحتمل أو ينعدم", () => {
    expect(suggestProduct("Hot V60", products)).toBeNull();
    expect(suggestProduct("Banana bread", products)).toBeNull();
    expect(suggestProduct("   ", products)).toBeNull();
  });
});
