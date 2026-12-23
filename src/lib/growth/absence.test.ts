import { describe, expect, it } from "vitest";
import { addDays } from "@/lib/riyadh-time";
import { findAbsences, type ItemSold, type MadeForStaff, type OrderSeen } from "./absence";

/*
  مئةُ طلبٍ في كلّ يوم من العاشرة صباحاً حتى الثانية فجراً، وأوّلُ يومٍ أحد (٥ سبتمبر ٢٠٢٧).
  والقهوةُ في كلّ خامس طلب، والكيكةُ في كلّ عاشر — إلّا حيث يُقال غيرُ ذلك.
*/
const FIRST = "2027-09-05";
const PER_DAY = 100;
const START = 10 * 60;
const STEP = 9.6;
const at = (d: number, i: number) => Date.parse(`${addDays(FIRST, d)}T00:00:00+03:00`) / 1000 + Math.round((START + i * STEP) * 60);

function cafe(days: number, o: { has?: (d: number, i: number, item: "coffee" | "cake") => boolean; total?: (d: number, i: number) => number; lastDayOrders?: number } = {}) {
  const orders: OrderSeen[] = [];
  const sold: ItemSold[] = [];
  for (let d = 0; d < days; d++) for (let i = 0; i < (d === days - 1 ? o.lastDayOrders ?? PER_DAY : PER_DAY); i++) {
    const n = orders.length;
    orders.push({ at: at(d, i), day: addDays(FIRST, d), hour: Math.floor((START + i * STEP) / 60) % 24, totalMinor: o.total?.(d, i) ?? 3000 + (i % 7) * 200 });
    if (i % 5 === 0 && (o.has?.(d, i, "coffee") ?? true)) sold.push({ order: n, key: "coffee", name: "Coffee", quantityMilli: 1000 });
    if (i % 10 === 3 && (o.has?.(d, i, "cake") ?? true)) sold.push({ order: n, key: "cake", name: "Cake", quantityMilli: 2000 });
  }
  return { orders, sold };
}
const find = (c: { orders: OrderSeen[]; sold: ItemSold[] }, staff: MadeForStaff[] = []) => findAbsences(c.orders, c.sold, staff)!;

describe("ما غاب عن البيع", () => {
  it("لا يكفي ما قُرئ لمعرفة المعتاد: «لا يُعرف» لا «لم يغب شيء»", () => {
    expect(findAbsences([], [], [])).toBeNull();
    const few = cafe(5);
    expect(findAbsences(few.orders, few.sold, [])).toBeNull();
  });

  it("ما يُباع كلَّ يومٍ لا يُقال إنّه غاب", () => {
    expect(find(cafe(40))).toMatchObject({ now: [], items: [], stopped: [], endsEarly: [], missedMilli: {} });
  });

  it("صنفٌ غاب ثلاثة أيّامٍ ولم يعد: غائبٌ الآن، ومعه كم كان يُنتظر منه", () => {
    const v = find(cafe(40, { has: (d, _i, item) => item !== "cake" || d < 37 }));
    expect(v.now.map((g) => g.key)).toEqual(["cake"]);
    const [g] = v.now;
    expect(g).toMatchObject({ name: "Cake", lastDay: addDays(FIRST, 36), backAt: null, backDay: null });
    /* عشرةُ طلباتٍ في اليوم، في كلٍّ قطعتان: ستّون في ثلاثة أيّام — تقديرٌ بهامش */
    expect(g.missedMilli / 1000).toBeGreaterThan(54);
    expect(g.missedMilli / 1000).toBeLessThan(68);
    expect(v.missedMilli).toEqual({ cake: g.missedMilli });
    expect(Number.isInteger(g.missedMilli)).toBe(true);
  });

  it("وما لم يمرّ على غيابه يومُ عملٍ كامل لا يُقال: قد يعود غداً", () => {
    expect(find(cafe(40, { has: (d, _i, item) => item !== "cake" || d < 39 })).now).toEqual([]);
    expect(find(cafe(41, { has: (d, _i, item) => item !== "cake" || d < 39, lastDayOrders: 60 })).now).toHaveLength(1);
  });

  it("مشروبُ الموظّف شاهدٌ أنّه موجود، فلا يُقال غاب", () => {
    const c = cafe(40, { has: (d, _i, item) => item !== "cake" || d < 37 });
    expect(find(c, [{ at: at(37, 60), key: "cake" }, { at: at(38, 90), key: "cake" }, { at: at(39, 80), key: "cake" }]).now).toEqual([]);
    /* وصنفٌ لم يبعه المقهى لزبونٍ قطّ لا يدخل من بابه */
    expect(find(c, [{ at: at(38, 5), key: "secret" }]).items.map((i) => i.key)).toEqual(["cake"]);
  });

  it("غاب وعاد: يُحفظ بيوميه، ولا يُعدّ غائباً الآن، وما قبل النافذة لا يُحسب في «القائمة»", () => {
    const v = find(cafe(60, { has: (d, _i, item) => item !== "cake" || (d < 50 || d > 53) && (d < 20 || d > 23) }));
    expect(v.now).toEqual([]);
    expect(v.items).toHaveLength(1);
    expect(v.items[0].gaps.map((g) => [g.lastDay, g.backDay])).toEqual([[addDays(FIRST, 49), addDays(FIRST, 54)]]);
    expect(v.missedMilli.cake).toBe(v.items[0].gaps[0].missedMilli);
  });

  it("لم يُبع منذ أسبوعين: خرج من القائمة، فلا يُسأل عنه ولا يُحسب ما فاته", () => {
    const v = find(cafe(50, { has: (d, _i, item) => item !== "cake" || d < 30 }));
    expect(v.now).toEqual([]);
    expect(v.items).toEqual([]);
    expect(v.missedMilli).toEqual({});
    expect(v.stopped).toEqual([{ key: "cake", name: "Cake", lastDay: addDays(FIRST, 29) }]);
  });

  it("صنفٌ يُطلب نادراً لا يُحكم عليه من أيّامٍ قليلة", () => {
    const c = cafe(40);
    c.orders.forEach((_, n) => { if (n % 90 === 7 && n < 3500) c.sold.push({ order: n, key: "rare", name: "Rare", quantityMilli: 1000 }); });
    expect(find(c).now).toEqual([]);
  });

  it("ينتهي كلَّ خميسٍ وجمعةٍ قبل الإقفال ويعود في غده: عادةٌ تُقال بساعتها، لا غياب", () => {
    /* اليومُ ٤ خميسٌ و٥ جمعة. تنتهي القهوةُ بعد ٥٥ طلباً: السابعةُ مساءً تقريباً */
    const v = find(cafe(56, { has: (d, i, item) => item !== "coffee" || !(d % 7 === 4 || d % 7 === 5) || i < 55 }));
    expect(v.items).toEqual([]);
    expect(v.missedMilli).toEqual({});
    expect(v.endsEarly).toHaveLength(1);
    const [e] = v.endsEarly;
    expect(e).toMatchObject({ key: "coffee", weekdays: [4, 5], medianMinute: START + 50 * STEP, medianOrdersAfter: 49, effect: "SAME" });
    /* الأسبوعان الأوّلان لم يكن فيهما ما يكفي لمعرفة المعتاد */
    expect(e.nights).toBeGreaterThanOrEqual(12);
    expect(e.nights).toBeLessThanOrEqual(e.ofNights);
    expect(e.ofNights).toBe(16);
  });

  it("متوسّطُ الطلب في الغياب: أقلُّ حين ينقص فعلاً، وكالمعتاد حين لا ينقص — ولو كان البيعُ كلُّه ينزل", () => {
    const gone = (d: number) => d >= 45 && d <= 48;
    const has = (d: number, _i: number, item: string) => item !== "cake" || !gone(d);
    const noise = (d: number, i: number) => ((d * 31 + i * 17) % 11) * 100;
    const lower = find(cafe(60, { has, total: (d, i) => 3000 + noise(d, i) - (gone(d) ? 400 : 0) })).items[0];
    expect(lower.effect).toBe("LOWER");
    expect(lower.usualTicketMinor - lower.absentTicketMinor).toBeGreaterThan(300);
    const falling = find(cafe(60, { has, total: (d, i) => 4000 - d * 20 + noise(d, i) })).items[0];
    expect(falling.effect).toBe("SAME");
  });
});
