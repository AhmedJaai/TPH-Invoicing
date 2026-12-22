import { describe, expect, it } from "vitest";
import { addDays, daysBetween } from "@/lib/riyadh-time";
import { findPriceEvents, type DaySale } from "./price-change";

const LAST = "2026-10-31";
const START = "2026-07-01";
const CHANGE = "2026-09-01";
/** صنفٌ يُباع كلَّ يومٍ بكمّيّةٍ وسعرٍ يتغيّران بيومه. */
const series = (key: string, at: (day: string) => { units: number; price: number }): DaySale[] =>
  Array.from({ length: daysBetween(START, LAST) + 1 }, (_, k) => {
    const day = addDays(START, k);
    const { units, price } = at(day);
    return { key, name: key, day, quantityMilli: units * 1000, salesMinor: units * price * 100, unitMinor: price * 100 };
  });
const rest = series("باقي", () => ({ units: 100, price: 20 }));
const cost = new Map([["باقي", 3_00], ["ماتشا", 5_00], ["كاكاو", 5_00]]);
const change = (units: number) => findPriceEvents([...rest, ...series("ماتشا", (d) => (d < CHANGE ? { units: 20, price: 29 } : { units, price: 25 }))], cost, LAST);

describe("غيّرتَ السعر. هل نفع؟", () => {
  it("يُكتشف من البيع وحده بيومه وسعريه، وما يلزم لتعويضه معلوم", () => {
    const { changes, promos } = change(20);
    expect(promos).toEqual([]);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ day: CHANGE, direction: "DOWN", moves: [{ name: "ماتشا", fromMinor: 29_00, toMinor: 25_00 }], gotBp: 0, expectedMilli: 140_000 });
    /* يبقى من الواحد ٢٠٫٢٢ ثمّ ١٦٫٧٤: يلزم بيعُ نحو ٢١٪ أكثر */
    expect(changes[0].neededBp).toBeGreaterThan(2_000);
    expect(changes[0].neededBp).toBeLessThan(2_150);
  });

  it("لم يزد البيعُ فلم يعوّض، وزاد كثيراً فنفع، وزاد بقدر ما يلزم فلا يُقال شيء", () => {
    expect(change(20).changes[0].verdict).toBe("LOST");
    expect(change(34).changes[0].verdict).toBe("PAID");
    expect(change(24).changes[0].verdict).toBe("UNCLEAR");
  });

  it("زاد المقهى كلُّه فالزيادةُ ليست من السعر", () => {
    const busy = series("باقي", (d) => ({ units: d < CHANGE ? 100 : 150, price: 20 }));
    const { changes } = findPriceEvents([...busy, ...series("ماتشا", (d) => (d < CHANGE ? { units: 20, price: 29 } : { units: 30, price: 25 }))], cost, LAST);
    expect(changes[0].gotBp).toBe(0);
    expect(changes[0].verdict).toBe("LOST");
  });

  it("ما خُفّض معاً يُقاس معاً: من انتقل من صنفٍ إلى جاره لم يزد البيع", () => {
    const a = series("ماتشا", (d) => (d < CHANGE ? { units: 20, price: 29 } : { units: 30, price: 25 }));
    const b = series("كاكاو", (d) => (d < addDays(CHANGE, 2) ? { units: 20, price: 29 } : { units: 10, price: 25 }));
    const { changes } = findPriceEvents([...rest, ...a, ...b], cost, LAST);
    expect(changes).toHaveLength(1);
    expect(changes[0].moves).toHaveLength(2);
    expect(Math.abs(changes[0].gotBp)).toBeLessThan(100);
  });

  it("أيّامُ عرضٍ ثمّ عاد السعرُ عرضٌ لا تغيير، ويُقاس بأيّام أسبوعه", () => {
    const deal = (d: string) => d === "2026-09-22" || d === "2026-09-23";
    const on = (key: string) => series(key, (d) => (deal(d) ? { units: 40, price: 14 } : { units: 20, price: 20 }));
    const costs = new Map([["أ", 3_00], ["ب", 3_00], ["ج", 3_00]]);
    const { changes, promos } = findPriceEvents([...on("أ"), ...on("ب"), ...on("ج")], costs, LAST);
    expect(changes).toEqual([]);
    expect(promos).toHaveLength(1);
    expect(promos[0]).toMatchObject({ from: "2026-09-22", to: "2026-09-23", days: 2, items: 3, offBp: 3_000, actualMilli: 240_000, usualMilli: 120_000 });
  });

  it("دون أسبوعين «يُقاس الآن»، وما لا كلفةَ له لا يُقاس، والأيّامُ التي لم تكتمل لا تدخل", () => {
    const rows = [...rest, ...series("ماتشا", (d) => (d < "2026-10-25" ? { units: 20, price: 29 } : { units: 20, price: 25 }))];
    expect(findPriceEvents(rows, cost, LAST).changes[0]).toMatchObject({ verdict: "WAIT", daysLeft: 7 });
    expect(findPriceEvents(rows, new Map([["باقي", 3_00]]), LAST).changes).toEqual([]);
    expect(findPriceEvents(rows, cost, "2026-10-24").changes).toEqual([]);
  });
});
