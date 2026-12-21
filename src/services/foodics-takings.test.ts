import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/*
  صرفُ الصندوق نقداً يُعدّ السداداتِ الحيّة وحدها: المردودةُ (`REVERSED`) والملغاةُ (`VOID`)
  لم يخرج بها ريال. كان الاستعلامُ يستثني المردودة وحدها فتُحسب الملغاةُ مصروفةً من الصندوق.
  الخدمةُ تقرأ `db` مباشرةً فلا تُستدعى في معاملةٍ تُلغى؛ فيُحرس النصُّ نفسه.
*/
describe("جدول النقد: السدادُ الملغى لم يخرج من الصندوق", () => {
  it("سداداتُ النقد تُستثنى منها المردودةُ والملغاةُ معاً", () => {
    const src = readFileSync("src/services/foodics-takings.service.ts", "utf8");
    expect(src).toMatch(/p\.method = 'CASH' and p\.status not in \('REVERSED', 'VOID'\)/);
    expect(src).not.toMatch(/p\.method = 'CASH' and p\.status <> 'REVERSED'/);
  });
});
