import { describe, expect, it } from "vitest";
import { knownName, oneSlipApart } from "./known-names";

const memory = (items: string[], known: string[] = items) => ({ invoiceNumbers: [], items, known });

describe("اسمُ الصنف كما نعرفه", () => {
  it("الكلماتُ نفسُها، ورمزُها مكرَّر أو ترتيبُها آخر", () => {
    const m = memory([], ["كلوب ساندوتش [ZFG0253] Club Sandwiches.Z2"]);
    expect(knownName("[ZFG0253] كلوب ساندوتش [ZFG0253] Club Sandwiches.Z2", m)).toBe("كلوب ساندوتش [ZFG0253] Club Sandwiches.Z2");
  });

  it("حرفان قلبهما ترميزُ الملفّ، والصنفُ تكرّر شراؤه", () => {
    const m = memory(["تشيز كيك البرتزل", "بن كولمبي مجفف Colombia Natural"]);
    expect(knownName("تشيز كيك الربتزل", m)).toBe("تشيز كيك البرتزل");
    expect(knownName("بن كولميب مجفف Colombia Natural", m)).toBe("بن كولمبي مجفف Colombia Natural");
  });

  it("واسمٌ طُبع مرّتين بإملاءين في الخانة نفسها", () => {
    const m = memory(["سيزر راب [ZFG0238] Ceasar Wrap.Z2", "[ZFG0238] سيزر راب Ceasar Wrap.Z2"]);
    expect(knownName("[ZFG0238] سيزر راب [ZFG0238] Caesar Wrap.Z2 [ZFG0238] Ceasar Wrap.Z2", m)).toBe("سيزر راب [ZFG0238] Ceasar Wrap.Z2");
  });

  it("وما قُيِّد مرّةً لا يُصحَّح إليه: قد يكون هو الخطأ", () =>
    expect(knownName("تشيز كيك البرتزل", memory([], ["تشيز كيك الربتزل"]))).toBe("تشيز كيك البرتزل"));

  it("ولا يُدمَج صنفان: حجمٌ أو رمزٌ أو كلمةٌ قصيرة أو كلمةٌ زائدة", () => {
    const m = memory(["بن كولمبي 250 جرام", "كولمبي عنب", "بلند A", "حليب كامل الدسم 1 لتر", "كاسات 8 اونز ابيض"]);
    for (const name of ["بن كولمبي 1000 جرام", "كولمبي عنبر", "بلند B", "حليب خالي الدسم 1 لتر", "كاسات 8 اونز ابيض دبل", "كاسات 12 اونز ابيض"]) {
      expect(knownName(name, m)).toBe(name);
    }
  });

  it("ولا يُختار بين محتملين", () =>
    expect(knownName("شراب كرميل", memory(["شراب كراميل", "شراب كريميل"]))).toBe("شراب كرميل"));
  it("والفارغُ يبقى فارغاً", () => expect(knownName("", memory(["بن"]))).toBe(""));
});

describe("زلّةُ حرفٍ واحدة", () => {
  it.each([["كولمبي", "كولومبي"], ["البرتزل", "الربتزل"], ["ساندوتش", "ساندوتس"]])("%s ← %s", (a, b) => expect(oneSlipApart(a, b)).toBe(true));
  it.each([["كولمبي", "برازيلي"], ["احمر", "اخضر"], ["كولمبي", "كولومبيا"]])("%s ليست %s", (a, b) => expect(oneSlipApart(a, b)).toBe(false));
});
