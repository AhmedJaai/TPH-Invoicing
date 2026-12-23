import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sameFigures } from "@/lib/ops/figures-agree";

/**
 * «كم طلباً؟» قاعدةٌ واحدة (`customer-order.ts`) — والشاشاتُ كانت أربعاً تعدّه بأربع: مشروباتُ الموظّفين
 * تدخل في «المبيعات» وتخرج من «النموّ»، فيختلف العددُ ومتوسّطُ الطلب معه.
 */
describe("عددُ الطلبات من مصدرٍ واحد", () => {
  it("لا خدمةَ تعدّ طلباتِ فودكس بشرطٍ كتبته هي", () => {
    const dir = join(process.cwd(), "src/services");
    const own = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.includes(".test.") && f !== "customer-order.ts")
      .filter((f) => /count\(distinct o\.id\) filter \(where (?![^)]*(discount|status = 5|method_type = 5))/.test(readFileSync(join(dir, f), "utf8")));
    expect(own).toEqual([]);
  });

  it("«غير معروف» في شاشةٍ ورقمٌ في أخرى اختلاف", () => {
    expect(sameFigures({ figure: "x", views: { a: 1, b: 1 } })).toBe(true);
    expect(sameFigures({ figure: "x", views: { a: 1, b: null } })).toBe(false);
    expect(sameFigures({ figure: "x", views: { a: null, b: null } })).toBe(true);
  });
});
