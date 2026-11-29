import { describe, expect, it } from "vitest";
import {
  CARRY_LIMIT_MINOR, carryAllowed, cashCorrectionHint, correctionTarget, correctionTotals, inputDriftSuggestion,
  manualFromGross, quarterDrift, type CorrectionLine, type QuarterFiled, type QuarterNow,
} from "./vat-correction";
import { computeVatReturn, parseVatPeriod, type VatQuarter } from "./vat-return";

const Q3 = parseVatPeriod("2026-Q3") as VatQuarter;

/* لقطةُ الربع الثالث كما قُدّم: ثمانٍ من ضريبة الرسم البنكيّ (٦٫٤٨) سقطت بخطأ `\s` */
const filed: QuarterFiled = {
  periodKey: "2026-Q3", filingId: "f-q3", filedOn: "2026-10-26",
  outputVatMinor: 6_040_212, inputVatMinor: 2_274_612,
  snapshot: {
    result: { input: { invoices: { vatMinor: 2_219_540 }, bankVat: { vatMinor: 55_072 }, selected: { vatMinor: 0 }, baseMinor: 15_000_000 } },
    invoices: [{ id: "inv-1", vatMinor: 2_219_540 }],
    txs: [{ id: "fee-old", vatMinor: 55_072, direction: "DEBIT" }, { id: "pos-1", vatMinor: 6_040_212, direction: "CREDIT" }],
  },
};

const bankFees = [{ id: "b1", vatMinor: 81 }, { id: "b2", vatMinor: 81 }, { id: "b3", vatMinor: 81 }, { id: "b4", vatMinor: 81 },
  { id: "b5", vatMinor: 81 }, { id: "b6", vatMinor: 81 }, { id: "b7", vatMinor: 81 }, { id: "b8", vatMinor: 81 }];

const now: QuarterNow = {
  outputVatMinor: 6_040_212, inputVatMinor: 2_274_612 + 648, inputBaseMinor: 15_000_000 + 4_320,
  parts: { invoicesMinor: 2_219_540, feesMinor: 55_072 + 648, selectedMinor: 0 },
  invoices: [{ id: "inv-1", vatMinor: 2_219_540 }],
  txs: [{ id: "fee-old", vatMinor: 55_072, direction: "DEBIT" }, { id: "pos-1", vatMinor: 6_040_212, direction: "CREDIT" },
    ...bankFees.map((b) => ({ ...b, direction: "DEBIT" as const, label: "ضريبة القيمة المضافة", day: "2026-08-03" }))],
};

const line = (o: Partial<CorrectionLine> & { id?: string }): CorrectionLine & { id: string } => ({
  id: "c1", sourcePeriod: "2026-Q3", targetPeriod: "2026-Q4", side: "INPUT", origin: "DRIFT", vatMinor: 648, ...o,
});

describe("الفرق: ما قُدّم مقابل حساب اليوم", () => {
  it("فرقُ المدخلات بالهللة، ودليلُه الحركاتُ الثماني التي دخلت الخصم بعد التقديم", () => {
    const d = quarterDrift(filed, now, []);
    expect(d.input).toEqual({ filedMinor: 2_274_612, nowMinor: 2_275_260, driftMinor: 648, correctedMinor: 0, residualMinor: 648 });
    expect(d.output.driftMinor).toBe(0);
    expect(d.inputBaseDriftMinor).toBe(4_320);
    expect(d.evidence.itemCount).toBe(8);
    expect(d.evidence.items.every((i) => i.kind === "tx" && i.diffMinor === 81)).toBe(true);
    expect(d.evidence.items.reduce((s, i) => s + i.diffMinor, 0)).toBe(648);
    expect(d.evidence.parts.find((p) => p.label.includes("رسوم"))).toEqual({ label: "ضريبة رسوم الشبكة والبنك", filedMinor: 55_072, nowMinor: 55_720 });
  });

  it("ما خرج من الخصم بعد التقديم يظهر سالباً بمعرّفه، وتسويةُ الشبكة (وارد) لا تُعدّ مدخلات", () => {
    const d = quarterDrift(filed, { ...now, inputVatMinor: 2_274_612 - 55_072, txs: now.txs.filter((t) => t.id !== "fee-old" && !t.id.startsWith("b")) }, []);
    expect(d.input.driftMinor).toBe(-55_072);
    expect(d.evidence.items).toEqual([{ kind: "tx", id: "fee-old", diffMinor: -55_072 }]);
  });

  it("ما صُحّح من الفرق يُطرح — وما كتبه صاحبُه بيده (نقدٌ لم يُدخَل) لا يُطرح من فرق الحساب", () => {
    const d = quarterDrift(filed, now, [line({ vatMinor: 500, targetPeriod: "2026-Q4" }), line({ id: "m", origin: "MANUAL", side: "INPUT", vatMinor: 10_000 })]);
    expect(d.input.correctedMinor).toBe(500);
    expect(d.input.residualMinor).toBe(148);
  });

  it("لقطةٌ لا تحفظ أبوابها ولا وعاءها: «غير محفوظ» لا صفر", () => {
    const d = quarterDrift({ ...filed, snapshot: {} }, now, []);
    expect(d.evidence.parts.map((p) => p.filedMinor)).toEqual([null, null, null]);
    expect(d.inputBaseDriftMinor).toBeNull();
  });
});

describe("المقترح: فرقُ المدخلات في أوّل إقرارٍ مفتوح", () => {
  it("(أ) الربع الثالث: +٦٫٤٨ مدخلاتٍ في الربع الرابع، ويُحمَل", () => {
    const s = inputDriftSuggestion(quarterDrift(filed, now, []), "2026-Q4", []);
    expect(s).toMatchObject({ source: "2026-Q3", target: "2026-Q4", side: "INPUT", vatMinor: 648, baseMinor: 4_320, replacesId: null, sourceNetAfterMinor: -648, carry: true });
    expect(s?.reason).toContain("خُصمت في الإقرار المقدَّم ناقصة");
  });

  it("بعد إقراره لا يبقى فرق — فالضغطةُ الثانية لا تجد ما تكتبه", () => {
    const live = [line({})];
    expect(inputDriftSuggestion(quarterDrift(filed, now, live), "2026-Q4", live)).toBeNull();
  });

  it("فرقٌ كبر بعد إقرار سطرٍ في الإقرار نفسه: يحلّ محلّه بالمجموع، لا سطراً ثانياً", () => {
    const live = [line({ vatMinor: 400 })];
    const s = inputDriftSuggestion(quarterDrift(filed, now, live), "2026-Q4", live);
    expect(s).toMatchObject({ vatMinor: 648, replacesId: "c1", baseMinor: 4_320 });
  });

  it("ما صُحّح في إقرارٍ قُدّم يبقى، والباقي وحده يُقترح في التالي — ووعاؤه غير معروف", () => {
    const live = [line({ vatMinor: 400, targetPeriod: "2026-Q4" })];
    const s = inputDriftSuggestion(quarterDrift(filed, now, live), "2027-Q1", live);
    expect(s).toMatchObject({ vatMinor: 248, replacesId: null, baseMinor: null, sourceNetAfterMinor: -648 });
  });

  it("خصمٌ زائد يُقترح سالباً، ويرفع المستحقّ", () => {
    const s = inputDriftSuggestion(quarterDrift(filed, { ...now, inputVatMinor: 2_274_612 - 100 }, []), "2026-Q4", []);
    expect(s).toMatchObject({ vatMinor: -100, sourceNetAfterMinor: 100 });
    expect(s?.reason).toContain("زائدة");
  });
});

describe("الحدّ: صافي تصحيح الفترة دون ٥٬٠٠٠ ريال", () => {
  it("٤٬٩٩٩٫٩٩ يُحمَل، و٥٬٠٠٠ لا — بأيّ إشارة", () => {
    expect(CARRY_LIMIT_MINOR).toBe(500_000);
    expect(carryAllowed(499_999)).toBe(true);
    expect(carryAllowed(-499_999)).toBe(true);
    expect(carryAllowed(500_000)).toBe(false);
    expect(carryAllowed(-500_000)).toBe(false);
  });

  it("الصافي لا المجموع: مخرجاتٌ ٤٬٠٠٠ ومدخلاتٌ ٣٬٠٠٠ صافيهما ١٬٠٠٠", () => {
    expect(correctionTotals([{ side: "OUTPUT", vatMinor: 400_000 }, { side: "INPUT", vatMinor: 300_000 }]))
      .toEqual({ outputVatMinor: 400_000, inputVatMinor: 300_000, netMinor: 100_000, count: 2 });
  });

  it("فرقٌ يبلغ الحدّ: يُعرض ولا يُحمَل", () => {
    const big = { ...now, inputVatMinor: 2_274_612 + 500_000 };
    expect(inputDriftSuggestion(quarterDrift(filed, big, []), "2026-Q4", [])?.carry).toBe(false);
  });

  it("نقد فودكس (ب) مع (أ): صافيهما دون الحدّ فيُحملان معاً", () => {
    const hint = cashCorrectionHint("2026-Q3", "2026-Q4",
      [{ month: "2026-07", foodicsCashMinor: 600_000 }, { month: "2026-08", foodicsCashMinor: 661_200 }, { month: "2026-09", foodicsCashMinor: 600_000 }],
      [line({})]);
    expect(hint).toMatchObject({ grossMinor: 1_861_200, vatMinor: 242_765, sourceNetAfterMinor: 242_765 - 648, carry: true });
  });
});

describe("نقد فودكس: يُعرض بدليله ولا يُكتب من نفسه", () => {
  it("لا يُقترح بعد أن سجّل صاحبُه تصحيح مخرجاتٍ للفترة", () => {
    expect(cashCorrectionHint("2026-Q3", "2026-Q4", [{ month: "2026-07", foodicsCashMinor: 1 }], [line({ side: "OUTPUT", origin: "MANUAL", vatMinor: 100 })])).toBeNull();
    expect(cashCorrectionHint("2026-Q3", "2026-Q4", [], [])).toBeNull();
  });

  it("المبلغُ الشامل يُحوَّل: الضريبة ١٥/١١٥ والوعاءُ الباقي، والنقصُ بإشارةٍ سالبة", () => {
    expect(manualFromGross(115_00, false)).toEqual({ vatMinor: 15_00, baseMinor: 100_00 });
    expect(manualFromGross(115_00, true)).toEqual({ vatMinor: -15_00, baseMinor: -100_00 });
  });
});

describe("الهدف والإقرار", () => {
  it("أوّلُ ربعٍ بعد المصدر لم يُقدَّم — والسنةُ تنقلب", () => {
    expect(correctionTarget(Q3, new Set(["2026-Q3"]))).toEqual({ kind: "quarter", year: 2026, quarter: 4 });
    expect(correctionTarget(Q3, new Set(["2026-Q3", "2026-Q4"]))).toEqual({ kind: "quarter", year: 2027, quarter: 1 });
  });

  it("التصحيحاتُ في المستحقّ: مدخلاتٌ +٦٫٤٨ تُنقصه، ومخرجاتٌ تزيده", () => {
    const base = computeVatReturn({ invoices: [], txs: [] });
    expect(base.corrections).toEqual({ outputVatMinor: 0, inputVatMinor: 0, netMinor: 0, count: 0 });
    const r = computeVatReturn({ invoices: [], txs: [], corrections: { outputVatMinor: 242_765, inputVatMinor: 648, count: 2 } });
    expect(r.netMinor).toBe(242_765 - 648);
    /* خارجَ مخرجات الفترة ومدخلاتها — لها خانتها */
    expect(r.output.vatMinor).toBe(0);
    expect(r.input.totalMinor).toBe(0);
  });
});
