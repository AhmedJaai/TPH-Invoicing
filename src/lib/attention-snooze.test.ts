import { describe, expect, it } from "vitest";
import type { AttentionItem } from "./attention";
import { aboutOf, coversNow, partitionSnoozed, snoozeKey, snoozeOptions, snoozePrefix, validSnoozeDay } from "./attention-snooze";

const item = (over: Partial<AttentionItem> = {}): AttentionItem => ({
  id: "overdue", area: "PAYMENTS", severity: "HIGH", title: "متأخّر", detail: "", action: "", href: "/suppliers",
  count: 3, amountMinor: 1_200_00, impact: { kind: "OWED", amountMinor: 1_200_00 }, evidence: [], ...over,
});

describe("تأجيل بند الطابور", () => {
  it("المؤجّل يخرج من العدّ حتى اليوم السابق ليوم عودته، ويعود في يومه", () => {
    const rows = [{ key: snoozeKey(item()), decision: "SNOOZED:2026-10-15", note: "أنتظر ردّ المورّد" }];
    const before = partitionSnoozed([item()], rows, "2026-10-14");
    expect(before.active).toEqual([]);
    expect(before.snoozed).toEqual([{ item: item(), until: "2026-10-15", note: "أنتظر ردّ المورّد" }]);
    expect(partitionSnoozed([item()], rows, "2026-10-15").active).toHaveLength(1);
    expect(partitionSnoozed([item()], rows, "2026-10-20").snoozed).toEqual([]);
  });

  it("إن تغيّر مبلغ البند أو عدده عاد قبل يومه — تأجيل ما كان لا يسكت ما استجدّ", () => {
    const rows = [{ key: snoozeKey(item()), decision: "SNOOZED:2026-10-30", note: null }];
    expect(partitionSnoozed([item({ amountMinor: 1_900_00 })], rows, "2026-10-12").active).toHaveLength(1);
    expect(partitionSnoozed([item({ count: 4 })], rows, "2026-10-12").active).toHaveLength(1);
  });

  it("البند بلا مبلغ مفتاحه لا يساوي مبلغاً صفراً", () => {
    expect(snoozeKey(item({ amountMinor: undefined }))).toBe("attn:overdue:-:3");
    expect(snoozeKey(item({ amountMinor: 0 }))).toBe("attn:overdue:0:3");
    expect(snoozeKey(item()).startsWith(snoozePrefix("overdue"))).toBe(true);
  });

  it("قرار لا يفهم نصّه لا يسكت بنداً", () => {
    const rows = [{ key: snoozeKey(item()), decision: "شيء آخر", note: null }];
    expect(partitionSnoozed([item()], rows, "2026-10-12").active).toHaveLength(1);
  });

  it("يوم التأجيل بعد اليوم وفي حدود شهر", () => {
    expect(validSnoozeDay("2026-10-12", "2026-10-12")).toBe(false);
    expect(validSnoozeDay("2026-10-13", "2026-10-12")).toBe(true);
    expect(validSnoozeDay("2026-11-12", "2026-10-12")).toBe(true);
    expect(validSnoozeDay("2026-11-13", "2026-10-12")).toBe(false);
    expect(validSnoozeDay("غداً", "2026-10-12")).toBe(false);
  });

  it("الاختيارات الجاهزة بلا يوم مكرّر", () => {
    expect(snoozeOptions("2026-10-12").map((o) => o.day)).toEqual(["2026-10-13", "2026-10-15", "2026-10-19", "2026-11-01"]);
    /* آخرُ الشهر: «غداً» و«أوّل الشهر القادم» يومٌ واحد */
    expect(snoozeOptions("2026-10-31").map((o) => o.day)).toEqual(["2026-11-01", "2026-11-03", "2026-11-07"]);
  });
});

describe("«علمت، لا تظهره» على البند كلّه", () => {
  it("يبقى خارج العدد بلا يوم عودة، ويعود إن تغيّر مبلغه أو عدده", () => {
    const rows = [{ key: snoozeKey(item()), decision: "DISMISSED", note: null }];
    expect(partitionSnoozed([item()], rows, "2027-06-01").snoozed).toEqual([{ item: item(), until: null, note: null }]);
    expect(partitionSnoozed([item({ amountMinor: 1_900_00 })], rows, "2026-10-12").active).toHaveLength(1);
    expect(partitionSnoozed([item({ count: 4 })], rows, "2026-10-12").active).toHaveLength(1);
  });
});

/* ٢٣ ديسمبر ٢٠٢٦: «علمت» على إقرار الربع الثاني كان سيُخفي إقرارَ الربع الرابع كلَّه، و«صندوق ١٧ نوفمبر» أخفى صندوقَ ١٣ ديسمبر */
describe("«علمت به» يُسكت ما كان لا ما استجدّ", () => {
  const bare = (over: Partial<AttentionItem>) => item({ amountMinor: undefined, count: 1, ...over });
  const dismissed = (was: AttentionItem) => ({ key: snoozeKey(was), decision: "DISMISSED", note: null, about: aboutOf(was), at: "2026-12-18T09:45:00Z" });
  const open = (now: AttentionItem, was: AttentionItem) => partitionSnoozed([now], [dismissed(was)], "2027-01-20").active.length === 1;

  it("إقرارُ ربعٍ لا يُسكت إقرارَ الذي بعده", () => {
    const q2 = bare({ id: "vat-return-due", about: [{ k: "2026-Q2:فات", a: null }] });
    expect(open(q2, q2)).toBe(false);
    expect(open(bare({ id: "vat-return-due", about: [{ k: "2026-Q4:قرب", a: null }] }), q2)).toBe(true);
  });

  it("صندوقٌ جديد يظهر وإن بقي العددُ واحداً، وما عولج من القديم لا يعيد الباقي", () => {
    const till = (...days: string[]) => bare({ id: "foodics-till-gap", count: days.length, evidence: days.map((d) => ({ label: `صندوق ${d}` })) });
    expect(open(till("13 ديسمبر"), till("17 نوفمبر"))).toBe(true);
    expect(open(till("13 ديسمبر"), till("17 نوفمبر", "13 ديسمبر"))).toBe(false);
    expect(open(till("13 ديسمبر", "13 ديسمبر"), till("13 ديسمبر"))).toBe(true);
  });

  it("المبلغُ إن زاد عاد، وإن نقص لم يعد", () => {
    const owed = (a: number) => item({ count: 1, amountMinor: a, evidence: [{ label: "مورّد", amountMinor: a }] });
    expect(open(owed(900_00), owed(500_00))).toBe(true);
    expect(open(owed(300_00), owed(500_00))).toBe(false);
  });

  it("ما قُصّت قائمتُه يُعرف جديدُه من عدده", () => {
    const many = (n: number) => bare({ count: n, evidence: [{ label: "أ" }, { label: "ب" }] });
    expect(open(many(9), many(8))).toBe(true);
    expect(open(many(7), many(8))).toBe(false);
  });

  it("الطابورُ يُعرف بآخر ما وصله", () => {
    const queue = (at: string, count = 2) => bare({ id: "no-lines", count, about: [{ k: "آخر ما وصل", a: Date.parse(at) }, { k: "العدد", a: count }] });
    expect(open(queue("2026-12-15T10:00:00Z", 3), queue("2026-12-15T10:00:00Z"))).toBe(true);
    expect(open(queue("2026-12-21T10:00:00Z"), queue("2026-12-15T10:00:00Z"))).toBe(true);
    expect(open(queue("2026-12-15T10:00:00Z", 1), queue("2026-12-15T10:00:00Z"))).toBe(false);
  });

  it("القرارُ القديم بلا هويّة: يُقبل بمبلغه، وبلحظته لما لا مبلغَ له، ولا يُحمل على ربعٍ آخر", () => {
    const old = (it: AttentionItem, at: string) => ({ key: snoozeKey(it), decision: "DISMISSED", note: null, about: null, at });
    const paid = item();
    expect(coversNow(old(paid, "2026-10-29T00:00:00Z"), paid)).toBe(true);
    const gap = bare({ id: "stock-gap-over", evidence: [{ label: "أغطية" }] });
    expect(coversNow(old(gap, "2026-11-01T05:30:00Z"), gap)).toBe(false);
    expect(coversNow(old(gap, "2026-12-20T14:02:00Z"), gap)).toBe(true);
    const q = bare({ id: "vat-return-due", about: [{ k: "2026-Q4:قرب", a: null }] });
    expect(coversNow(old(q, "2026-12-18T09:45:00Z"), q)).toBe(false);
    const files = bare({ id: "files-wrong-month", count: 4, about: [{ k: "آخر ما وصل", a: Date.parse("2026-09-12T00:00:00Z") }] });
    expect(coversNow(old(files, "2026-10-23T04:07:00Z"), files)).toBe(true);
    expect(coversNow(old(files, "2026-09-01T04:07:00Z"), files)).toBe(false);
    /* صندوقان أُسكتا، فعولج أحدهما: لا يعود الباقي */
    expect(coversNow(old({ ...files, count: 9 }, "2026-10-23T04:07:00Z"), files)).toBe(true);
  });
});
