import { describe, expect, it } from "vitest";
import { groupSameLines } from "./invoice-lines-view";

const line = (id: string, description: string, unit = 2100, qty: string | null = "1.000") =>
  ({ id, description, qty, unitPriceMinor: unit, lineTotalMinor: unit, discountMinor: 0 });

describe("سطورٌ متطابقة تُعرض سطراً", () => {
  it("سبعةَ عشر سطراً صارت واحداً بمجموعها، وما حولها في موضعه", () => {
    const lines = [line("a", "خفّاق"), ...Array.from({ length: 17 }, (_, i) => line(`f${i}`, "فلتر 02")), line("z", "حليب")];
    const out = groupSameLines(lines);
    expect(out.map((g) => [g.line.id, g.count, g.totalMinor])).toEqual([["a", 1, 2100], ["f0", 17, 35_700], ["z", 1, 2100]]);
    expect(out.reduce((s, g) => s + g.totalMinor, 0)).toBe(lines.reduce((s, l) => s + l.lineTotalMinor, 0));
  });

  it("سطران متطابقان يبقيان ظاهرين: قد يكونان قراءةً مكرَّرة", () => {
    expect(groupSameLines([line("a", "حليب"), line("b", "حليب")])).toHaveLength(2);
  });

  it("اختلف السعرُ أو الكمّيّةُ أو غابت؟ لا يُجمع", () => {
    const lines = [line("a", "فلتر"), line("b", "فلتر"), line("c", "فلتر", 1600), line("d", "فلتر", 2100, "2.000"), line("e", "فلتر", 2100, null)];
    expect(groupSameLines(lines)).toHaveLength(5);
  });
});
