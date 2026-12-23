import { describe, expect, it } from "vitest";
import { DayMoves, shelfAt, shelfPair, type CountPoint, type ShelfHistory } from "./shelf";

const KG = 1_000_000;
/** بنٌّ بـ١٥٠ ريالاً للكيلو. */
const valueOf = (milli: number) => Math.round((milli / KG) * 15_000);

function history(counts: CountPoint[], moves: [string, number | null][] = [], over: Partial<ShelfHistory> = {}): ShelfHistory {
  const m = new DayMoves();
  for (const [day, milli] of moves) m.add("p", day, milli);
  return { counts, seenBefore: true, firstPurchase: null, netMove: (a, b) => m.net("p", a, b), ...over };
}

describe("رفّ الصنف في يوم", () => {
  it("المعدود في يومه هو الجواب", () => {
    expect(shelfAt("2026-12-19", history([{ day: "2026-12-19", milli: 3 * KG }]), valueOf)).toMatchObject({ milli: 3 * KG, basis: "COUNTED", countDay: "2026-12-19" });
  });

  it("ما فاته العدّ يُقدَّر من عدّه السابق: ما كان + ما دخل − ما صُرف", () => {
    const h = history([{ day: "2026-12-12", milli: 3 * KG }], [["2026-12-14", 5 * KG], ["2026-12-15", -2 * KG], ["2026-12-20", -9 * KG]]);
    expect(shelfAt("2026-12-19", h, valueOf)).toMatchObject({ milli: 6 * KG, basis: "ROLLED", countDay: "2026-12-12", countedMilli: 3 * KG });
  });

  it("الوصفة لا تُنزل الرفّ تحت الصفر", () => {
    expect(shelfAt("2026-12-19", history([{ day: "2026-12-12", milli: KG }], [["2026-12-15", -4 * KG]]), valueOf)?.milli).toBe(0);
  });

  it("صنف لم يُشترَ ولم يُعدّ إلى ذلك اليوم صفرٌ بدليل، وصنف عُرف قبلها مجهولٌ لا صفر", () => {
    const born = history([{ day: "2026-12-19", milli: 9 * KG }], [["2026-12-02", 10 * KG]], { seenBefore: false, firstPurchase: "2026-12-02" });
    expect(shelfAt("2026-11-28", born, valueOf)).toMatchObject({ milli: 0, basis: "NOT_YET", countDay: null });
    expect(shelfAt("2026-12-19", born, valueOf)).toMatchObject({ milli: 9 * KG, basis: "COUNTED" });
    expect(shelfAt("2026-11-28", { ...born, seenBefore: true }, valueOf)).toBeNull();
  });

  it("عدٌّ أقدم من خمسة أسابيع أو شراءٌ لا تُعرف كميته بعده: مجهول", () => {
    expect(shelfAt("2026-12-19", history([{ day: "2026-11-13", milli: KG }]), valueOf)).toBeNull();
    expect(shelfAt("2026-12-19", history([{ day: "2026-11-14", milli: KG }]), valueOf)).not.toBeNull();
    expect(shelfAt("2026-12-19", history([{ day: "2026-12-12", milli: KG }], [["2026-12-15", null]]), valueOf)).toBeNull();
  });
});

describe("عدٌّ لا يُصدَّق", () => {
  const typo = [{ day: "2026-12-05", milli: 0.2 * KG }, { day: "2026-12-12", milli: 80 * KG }];

  it("٨٠ كيلو وهي ٨٠ جراماً: يُستبعد ويُسمّى ويُعتمد ما قبله", () => {
    expect(shelfAt("2026-12-19", history(typo, [["2026-12-08", -0.1 * KG]]), valueOf)).toMatchObject({
      milli: 0.1 * KG, basis: "ROLLED", countDay: "2026-12-05", distrusted: { day: "2026-12-12", milli: 80 * KG },
    });
  });

  it("وعدٌّ بعده يوافق القديم يعيد الثقة إليه", () => {
    expect(shelfAt("2026-12-19", history([...typo, { day: "2026-12-19", milli: 0.15 * KG }]), valueOf)).toMatchObject({ milli: 0.15 * KG, basis: "COUNTED" });
  });

  it("وعدٌّ بعده يوافق القفزة يقول إن الخطأ كان في القديم", () => {
    const h = history([...typo, { day: "2026-12-19", milli: 78 * KG }]);
    expect(shelfAt("2026-12-19", h, valueOf)).toMatchObject({ milli: 78 * KG, basis: "COUNTED", distrusted: { day: "2026-12-05", milli: 0.2 * KG } });
  });

  it("وقفزة يفسّرها شراء ليست خطأً", () => {
    expect(shelfAt("2026-12-12", history(typo, [["2026-12-10", 80 * KG]]), valueOf)).toMatchObject({ milli: 80 * KG, basis: "COUNTED", distrusted: null });
  });

  it("وأوّل عدٍّ لصنف جديد يُقاس بما اشتُري منه لا يُصدَّق وحده", () => {
    const h = history([{ day: "2026-12-12", milli: 500 * KG }], [["2026-12-10", 5 * KG]], { seenBefore: false, firstPurchase: "2026-12-10" });
    expect(shelfAt("2026-12-12", h, valueOf)).toBeNull();
  });
});

describe("حركة الأيام", () => {
  it("تُجمع في يومها، ويوم فيه مجهول يجعل مدّته مجهولة وحدها", () => {
    const m = new DayMoves();
    m.add("p", "2026-12-01", 5); m.add("p", "2026-12-01", -2); m.add("p", "2026-12-03", null); m.add("p", "2026-12-03", 7);
    expect(m.net("p", "2026-12-01", "2026-12-02")).toBe(3);
    expect(m.net("p", "2026-12-01", "2026-12-03")).toBeNull();
    expect(m.net("q", "2026-12-01", "2026-12-03")).toBe(0);
  });
});

describe("وصل ولم يُعدّ بعد", () => {
  const came = (days: string[], moves: [string, number | null][], over: Partial<ShelfHistory> = {}) =>
    history([], moves, { seenBefore: false, firstPurchase: days[0] ?? null, purchaseDays: days, ...over });

  it("شراءٌ واحد قريب بلا عدّ: ما وصل ناقصاً ما صُرف، لا كأنه بيع يوم وصوله", () => {
    const h = came(["2026-12-19"], [["2026-12-19", 3 * KG], ["2026-12-21", -KG]]);
    expect(shelfAt("2026-12-22", h, valueOf)).toMatchObject({ milli: 2 * KG, basis: "ARRIVED", countDay: null });
    expect(shelfAt("2026-12-18", h, valueOf)).toMatchObject({ milli: 0, basis: "NOT_YET" });
  });

  it("وما يتكرّر شراؤه يُستهلك وإن لم يُعدّ، وما عُرف قبل المدّة مجهول", () => {
    expect(shelfAt("2026-12-22", came(["2026-12-05", "2026-12-19"], [["2026-12-05", KG], ["2026-12-19", KG]]), valueOf)).toBeNull();
    expect(shelfAt("2026-12-22", came(["2026-12-19"], [["2026-12-19", KG]], { seenBefore: true }), valueOf)).toBeNull();
  });

  it("ومن كان على الرف أول الشهر ثم لم يُعدّ قطّ يخرج ثمنه، فلا يضيع بين شهرين", () => {
    const h = came(["2026-11-28"], [["2026-11-28", 3 * KG]]);
    const [opening, closing] = shelfPair("2026-11-30", "2027-01-10", h, valueOf, valueOf);
    expect(opening).toMatchObject({ milli: 3 * KG, basis: "ARRIVED" });
    expect(closing).toMatchObject({ milli: 0, basis: "UNCOUNTED" });
  });
});
