import { describe, expect, it } from "vitest";
import { matchSuppliersByText, parseQuestion, resolveAskedSupplier } from "./ask";

const NOW = "2026-10";

describe("سؤال بالكلمات", () => {
  it("«كم دفعت للمراعي في سبتمبر؟»", () => {
    expect(parseQuestion("كم دفعت للمراعي في سبتمبر؟", NOW)).toEqual({ kind: "PAID", month: "2026-09", nameText: "المراعي" });
  });

  it("الشراء والمستحقّ بكلماتهما", () => {
    expect(parseQuestion("كم اشتريت من بيكوف هذا الشهر", NOW)).toEqual({ kind: "BOUGHT", month: "2026-10", nameText: "بيكوف" });
    expect(parseQuestion("كم عليّ للمراعي", NOW)).toEqual({ kind: "OWED", month: null, nameText: "المراعي" });
  });

  it("شهر بلا سنة هو آخر مرّة مرّ، وبسنته كما كتب", () => {
    expect(parseQuestion("كم دفعت لبيكوف في ديسمبر", NOW)?.month).toBe("2025-12");
    expect(parseQuestion("كم دفعت لبيكوف في مارس ٢٠٢٥", NOW)?.month).toBe("2025-03");
    expect(parseQuestion("كم دفعت لبيكوف الشهر الماضي", NOW)?.month).toBe("2026-09");
    expect(parseQuestion("كم دفعت لبيكوف 2026-07", NOW)?.month).toBe("2026-07");
  });

  it("حرف الجرّ لا ينزع من اسم يبدأ به", () => {
    expect(parseQuestion("كم دفعت لبيكوف", NOW)?.nameText).toBe("لبيكوف");
    expect(parseQuestion("كم دفعت للكوب الذهبي", NOW)?.nameText).toBe("الكوب الذهبي");
  });

  it("«كم بعت click ph في نوفمبر؟» — الصنفُ باسمه، وبلا اسمٍ المقهى كلُّه", () => {
    expect(parseQuestion("كم بعت click ph في سبتمبر؟", NOW)).toEqual({ kind: "SOLD", month: "2026-09", nameText: "click ph" });
    expect(parseQuestion("كم كوب Matcha بعنا هذا الشهر", NOW)).toEqual({ kind: "SOLD", month: "2026-10", nameText: "Matcha" });
    expect(parseQuestion("كم بعت في سبتمبر", NOW)).toEqual({ kind: "SOLD", month: "2026-09", nameText: "" });
    expect(parseQuestion("كم مبيعات الشهر الماضي", NOW)).toEqual({ kind: "SOLD", month: "2026-09", nameText: "" });
    expect(parseQuestion("كم بعت", NOW)).toBeNull();
  });

  it("الأيّامُ بأسمائها: أمس وأوّلُ أمس واليوم واسمُ اليوم والأسبوع — لا تُقرأ اسمَ صنف", () => {
    /* الثلاثاء */
    const today = "2026-12-22";
    const days = (q: string) => { const r = parseQuestion(q, "2026-12", today); return r && [r.nameText, r.days?.from, r.days?.to]; };
    expect(days("كم بعت يوم الخميس الماضي")).toEqual(["", "2026-12-17", "2026-12-17"]);
    expect(days("كم بعت الثلاثاء")).toEqual(["", "2026-12-15", "2026-12-15"]);
    expect(days("كم بعت Matcha أمس؟")).toEqual(["Matcha", "2026-12-21", "2026-12-21"]);
    expect(days("كم بعنا أول أمس")).toEqual(["", "2026-12-20", "2026-12-20"]);
    expect(days("كم بعت اليوم")).toEqual(["", today, today]);
    expect(days("كم مبيعات هذا الأسبوع")).toEqual(["", "2026-12-20", today]);
    expect(days("كم بعت click ph الأسبوع الماضي")).toEqual(["click ph", "2026-12-13", "2026-12-19"]);
    expect(parseQuestion("كم بعت أمس", "2026-12", today)?.days?.label).toBe("أمس، الاثنين 21");
    /* الشهرُ يغلب، والمورّدون لا تُقرأ لهم أيّام */
    expect(days("كم بعت في نوفمبر")).toEqual(["", undefined, undefined]);
    expect(parseQuestion("كم دفعت للمراعي أمس", "2026-12", today)?.days).toBeUndefined();
  });

  it("ما ليس سؤالاً يمضي بحثاً كما كان", () => {
    expect(parseQuestion("المراعي", NOW)).toBeNull();
    expect(parseQuestion("كم", NOW)).toBeNull();
    expect(parseQuestion("كم فاتورة عندي", NOW)).toBeNull();
    expect(parseQuestion("كم دفعت في سبتمبر", NOW)).toBeNull();
  });
});

describe("أيّ مورّد يقصد", () => {
  const list = [
    { id: "a", names: ["المراعي"] },
    { id: "b", names: ["بيكوف", "Bekof"] },
    { id: "c", names: ["مراعي الجنوب"] },
  ];

  it("الاسم المطابق تماماً يغلب ما يحتويه", () => {
    expect(matchSuppliersByText(list, "المراعي").map((s) => s.id)).toEqual(["a"]);
  });

  it("الاسم المحتمل لاثنين يعيدهما — يسأل ولا يخمّن", () => {
    expect(matchSuppliersByText(list, "مراعي").map((s) => s.id)).toEqual(["a", "c"]);
  });

  it("«لبيكوف» تجد «بيكوف»؟ لا — لا ينزع حرف بالتخمين", () => {
    expect(matchSuppliersByText(list, "لبيكوف")).toEqual([]);
    expect(matchSuppliersByText(list, "بيكوف").map((s) => s.id)).toEqual(["b"]);
  });

  it("لام الجرّ تسقط حين لا يطابق الاسم بها وحده", () => {
    expect(resolveAskedSupplier(list, "لبيكوف").map((s) => s.id)).toEqual(["b"]);
    expect(resolveAskedSupplier([...list, { id: "d", names: ["لبيكوف للتجارة"] }], "لبيكوف").map((s) => s.id)).toEqual(["d"]);
  });

  it("لا أحد ← فارغ", () => {
    expect(matchSuppliersByText(list, "لافا")).toEqual([]);
  });
});
