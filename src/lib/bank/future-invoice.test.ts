import { describe, expect, it } from "vitest";
import { searchCandidates, type MatchInput, type OpenInvoice } from "./candidates";
import { decide } from "./decision";
import { reconcile } from "./optimizer";

/**
 * فاتورةٌ بعد الدفعة بأكثر من أسبوع لا تُطابَق تلقائياً.
 *
 * دفعةُ أكتوبر بمبلغٍ مطابق من مورّدٍ معروف كانت تُسدّد فاتورةَ ديسمبر وحدها
 * (درجةٌ فوق حدّ الحسم والتاريخُ عُشرُ الوزن) — والصحيحةُ لم تُرفَع بعد.
 */
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const tx: MatchInput = {
  transactionId: "t1", valueDate: day("2026-10-10"), amountMinor: 1_150_00,
  supplierId: "s1", supplierScore: 1, references: [],
};
const inv = (id: string, iso: string, totalMinor = 1_150_00): OpenInvoice => ({
  id, supplierId: "s1", invoiceNumber: null, invoiceDate: day(iso), periodMonth: iso.slice(0, 7),
  totalMinor, outstandingMinor: totalMinor,
});
const decisionFor = (invoices: OpenInvoice[]) => {
  const { candidates } = searchCandidates(tx, invoices);
  const { assigned } = reconcile(candidates.map((candidate) => ({ transactionId: tx.transactionId, candidate })));
  expect(assigned).toHaveLength(1);
  return decide(assigned[0]);
};

describe("فاتورةٌ بعد الدفعة", () => {
  it("بشهرين: تُقترَح بسببها ولا تُحسَم", () => {
    const d = decisionFor([inv("dec", "2026-12-09")]);
    expect(d.disposition).toBe("SUGGEST");
    expect(d.reasons.join(" ")).toContain("بعد الدفعة");
  });

  it("مجموعةٌ إحداها بعد الدفعة بأكثر من أسبوع: تُقترَح", () => {
    const d = decisionFor([inv("a", "2026-10-01", 500_00), inv("b", "2026-11-20", 650_00)]);
    expect(d.disposition).toBe("SUGGEST");
    expect(d.reasons.join(" ")).toContain("بعد الدفعة");
  });

  it("بأسبوعٍ تامّ: لا يُذكَر التاريخ سبباً", () => {
    const d = decisionFor([inv("soon", "2026-10-17")]);
    expect(d.reasons.join(" ")).not.toContain("بعد الدفعة");
  });

  it("فاتورةٌ قديمة (سدادٌ متأخّر) كما كانت: تُحسَم", () => {
    const d = decisionFor([inv("old", "2026-06-12")]);
    expect(d.disposition).toBe("AUTO");
  });
});
