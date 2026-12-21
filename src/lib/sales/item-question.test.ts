import { describe, expect, it } from "vitest";
import { groupSales, matchSoldItems } from "./item-question";

const items = ["Click ph", "Matcha", "House Matcha", "Iced V60 Yemen", "Iced V60 Brazil chocolate", "كيكة التمر", "Hot Chocolate"].map((name) => ({ name }));
const names = (q: string) => matchSoldItems(items, q).map((i) => i.name);

describe("أيُّ صنفٍ يقصد", () => {
  it("برسمه أو بغيره، ملصوقاً أو مفصولاً", () => {
    expect(names("click ph")).toEqual(["Click ph"]);
    expect(names("ClickPH")).toEqual(["Click ph"]);
    expect(names("click")).toEqual(["Click ph"]);
  });
  it("الاسمُ كما هو يغلب ما يحتويه، وما يحتمل أكثرَ من واحدٍ يُسأل عنه", () => {
    expect(names("matcha")).toEqual(["Matcha"]);
    expect(names("iced v60")).toEqual(["Iced V60 Yemen", "Iced V60 Brazil chocolate"]);
    expect(names("v60 yemen")).toEqual(["Iced V60 Yemen"]);
  });
  it("خطأُ حرفٍ يُسامَح، والقصيرُ لا", () => {
    expect(names("mathca")).toEqual(["Matcha", "House Matcha"]);
    expect(names("choclate hot")).toEqual(["Hot Chocolate"]);
    expect(names("كيكه التمر")).toEqual(["كيكة التمر"]);
    expect(names("pz")).toEqual([]);
    expect(names("بيتزا")).toEqual([]);
    expect(names("؟")).toEqual([]);
  });
});

describe("تجميع البيع", () => {
  const cells = [
    { day: "2026-12-19", hour: 23, count: 2_000, minor: 3_800 },
    { day: "2026-12-19", hour: 1, count: 1_000, minor: 1_900 },
    { day: "2026-12-20", hour: 9, count: 1_000, minor: 1_900 },
  ];
  it("المجموعُ واحدٌ كيفما جُمع", () => {
    for (const g of ["total", "day", "week", "month", "weekday", "hour"] as const) {
      const rows = groupSales(cells, g);
      expect(rows.reduce((s, r) => s + r.minor, 0)).toBe(7_600);
      expect(rows.reduce((s, r) => s + r.count, 0)).toBe(4_000);
    }
  });
  it("الأسبوعُ من الأحد، والساعاتُ بترتيب يوم العمل", () => {
    expect(groupSales(cells, "week").map((r) => r.key)).toEqual(["2026-12-13", "2026-12-20"]);
    expect(groupSales(cells, "hour").map((r) => r.count)).toEqual([1_000, 2_000, 1_000]);
    expect(groupSales([], "total")).toEqual([]);
  });
});
