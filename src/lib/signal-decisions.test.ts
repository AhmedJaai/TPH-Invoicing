import { describe, expect, it } from "vitest";
import { addDays } from "./riyadh-time";
import { DISMISSED, isSilenced, priceDecisionCovers, priceRiseKey, signalPrefix, silencedKeys, snoozeDay, snoozedUntil, statementGapKey, vatRiskKey } from "./signal-decisions";

describe("signal-decisions", () => {
  it("المفتاح يقبل ببادئته المعروفة وحدها", () => {
    expect(signalPrefix("pos-missing:2026-07-20")).toBe("pos-missing");
    expect(signalPrefix("recurring-rose:NAME:شركة:2026-08-07")).toBe("recurring-rose");
    expect(signalPrefix("double-paid:abc")).toBeNull();
    expect(signalPrefix("pos-missing")).toBeNull();
    expect(signalPrefix("pos-missing: 2026")).toBeNull();
  });

  it("المسكت صامت دائماً، والمؤجّل حتى يومه داخلاً ثمّ يعود", () => {
    expect(isSilenced(DISMISSED, "2030-01-01")).toBe(true);
    const snooze = snoozedUntil("2026-08-10");
    expect(snoozeDay(snooze)).toBe("2026-08-10");
    expect(isSilenced(snooze, "2026-08-09")).toBe(true);
    expect(isSilenced(snooze, "2026-08-10")).toBe(true);
    expect(isSilenced(snooze, "2026-08-11")).toBe(false);
  });

  it("قرار لا يفهم لا يسكت شيئاً", () => {
    expect(isSilenced("CLAIMED", "2026-08-10")).toBe(false);
    expect(isSilenced("SNOOZED:قريباً", "2026-08-10")).toBe(false);
    expect(isSilenced(null, "2026-08-10")).toBe(false);
  });

  it("المفاتيح الصامتة تجمع من الصفوف بتاريخ اليوم", () => {
    const keys = silencedKeys(
      [
        { key: "a:1", decision: DISMISSED },
        { key: "a:2", decision: snoozedUntil("2026-08-01") },
        { key: "a:3", decision: snoozedUntil("2026-09-01") },
      ],
      "2026-08-15",
    );
    expect([...keys].sort()).toEqual(["a:1", "a:3"]);
  });

  it("addDays يعبر الشهر والسنة", () => {
    expect(addDays("2026-12-30", 7)).toBe("2027-01-06");
  });
});

describe("مفتاحا «علمت» لارتفاع السعر وفرق الكشف", () => {
  it("يقبلهما مسارُ القرار، ولا مسافة فيهما مع وصفٍ عربيّ", () => {
    const k = priceRiseKey("3a04d2fa-9bba-43e3-a96b-04f39648169f", "حليب كامل الدسم 1.75 لتر", 27_30);
    expect(signalPrefix(k)).toBe("price-rise");
    expect(signalPrefix(statementGapKey("Hungry Man", "2026-06-05", 80_00, 0))).toBe("statement-gap");
  });

  it("السعرُ الأعلى ثانيةً والفرقُ المتغيّر مفتاحٌ آخر — فيعود السؤال", () => {
    expect(priceRiseKey("s", "حليب", 27_30)).not.toBe(priceRiseKey("s", "حليب", 30_00));
    expect(priceRiseKey("s", "حليب", 27_30)).not.toBe(priceRiseKey("s", "لبن", 27_30));
    expect(statementGapKey("x", "2026-06-05", 80_00, 0)).not.toBe(statementGapKey("x", "2026-06-05", 80_00, 80_00));
  });
});

describe("سعرٌ حُسم أمرُه لا يعود إلّا إن ارتفع ثانيةً", () => {
  const at = (minor: number, item = "علب برجر", supplier = "s1") => priceRiseKey(supplier, item, minor);
  it("نزل أو تحرّك هللاتٍ بعد القرار فهو محسوم، وما زاد ٥٪ سؤالٌ جديد", () => {
    expect(priceDecisionCovers(at(220_00), at(215_00))).toBe(true);
    expect(priceDecisionCovers(at(373_91), at(374_00))).toBe(true);
    expect(priceDecisionCovers(at(200_00), at(209_99))).toBe(true);
    expect(priceDecisionCovers(at(200_00), at(210_00))).toBe(false);
  });
  it("لا يُغطّي صنفاً آخر ولا مورّداً آخر ولا ملاحظةً من نوعٍ آخر", () => {
    expect(priceDecisionCovers(at(220_00), at(215_00, "حليب"))).toBe(false);
    expect(priceDecisionCovers(at(220_00), at(215_00, "علب برجر", "s2"))).toBe(false);
    expect(priceDecisionCovers("foodics-cost:p:22000:1", "foodics-cost:p:22000:1")).toBe(false);
  });
});

describe("«علمت» على ضريبةٍ لا تُخصم", () => {
  it("بصيغة SQL نفسها، وضريبةٌ تغيّرت مفتاحٌ آخر", () => {
    expect(vatRiskKey("faafb710-211b-4c1a-beae-34c042b5b1a1", 471_00)).toBe("vat-risk:faafb710-211b-4c1a-beae-34c042b5b1a1:47100");
    expect(signalPrefix(vatRiskKey("abc", 1))).toBe("vat-risk");
    expect(vatRiskKey("abc", 1)).not.toBe(vatRiskKey("abc", 2));
  });
});
