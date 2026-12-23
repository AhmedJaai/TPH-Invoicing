import { describe, expect, it } from "vitest";
import { formatDay } from "./riyadh-time";
import { bankPayeeKey, driveNameKey, foodicsSupplierKey, itemAbsentKey, priceRiseKey, signalPrefix, statementGapKey } from "./signal-decisions";
import {
  signalChoiceRows, signalIds, summarizeChoices, vatInvoiceChoiceRows, vatTxChoiceRows, type VatInvoiceChoiceInput, type VatTxChoiceInput,
} from "./choices";

const tx = (over: Partial<VatTxChoiceInput>): VatTxChoiceInput => ({
  id: "t1", day: "2026-08-10", label: "إيجار", direction: "DEBIT", choice: true, included: true,
  vatMinor: 150_00, blocked: null, includedByDefault: false, href: "/bank/tx/t1", ...over,
});
const inv = (over: Partial<VatInvoiceChoiceInput>): VatInvoiceChoiceInput => ({
  id: "i1", day: "2026-08-10", supplier: "غاناش", number: "A-1", choice: true, included: true,
  vatUsedMinor: 30_00, vatMinor: 30_00, machineEligible: false, href: "/purchases/invoices/i1", ...over,
});

describe("دفتر الاختيارات — إقرار الضريبة", () => {
  it("ما لم يختر لا يدخل الدفتر", () => {
    expect(vatTxChoiceRows([tx({ choice: null })], null)).toEqual([]);
    expect(vatInvoiceChoiceRows([inv({ choice: null })], null)).toEqual([]);
  });

  it("حوالة ضمّت وتحسب: تعمل، وأثرها ضريبتها، وتسحب", () => {
    const [r] = vatTxChoiceRows([tx({})], null);
    expect(r).toMatchObject({ state: "APPLIED", effectMinor: 150_00, reason: null });
    expect(r.revoke).toEqual({ url: "/api/vat-choice", needs: "month:close", body: { kind: "tx", ids: ["t1"], included: null }, label: "أعدها إلى الأصل" });
  });

  it("حوالة اختيرت ولا تحسب: «لا يطبّق الآن» بسببها ومبلغها — وأثرها صفر معلوم", () => {
    const [r] = vatTxChoiceRows([tx({ included: false, blocked: "ضريبتها محسوبة في فاتورتها" })], null);
    expect(r.state).toBe("NOT_APPLIED");
    expect(r.effectMinor).toBe(0);
    expect(r.reason).toContain("ضريبتها محسوبة في فاتورتها");
    expect(r.reason).toContain("150.00");
    expect(r.revoke).not.toBeNull();
  });

  it("ما أخرج وكان يضمّ أصلاً أثره سالب، وما لم يكن يضمّ لا أثر له بالريال", () => {
    const [byDefault] = vatTxChoiceRows([tx({ choice: false, included: false, includedByDefault: true, direction: "CREDIT" })], null);
    expect(byDefault).toMatchObject({ state: "APPLIED", effectMinor: -150_00, choice: "استبعدتها من المبيعات" });
    const [never] = vatTxChoiceRows([tx({ choice: false, included: false })], null);
    expect(never.effectMinor).toBeNull();
  });

  it("الإقرار المقدّم يقفل: يقرأ ولا يسحب", () => {
    const [r] = vatTxChoiceRows([tx({})], "إقرار الربع الثالث 2026");
    expect(r.state).toBe("LOCKED");
    expect(r.revoke).toBeNull();
    expect(r.reason).toContain("قُدّم");
  });

  it("فاتورة أقرّت وضريبتها صفر مقروء: لا تطبّق ويقال لماذا", () => {
    const [r] = vatInvoiceChoiceRows([inv({ included: false, vatMinor: 0, vatUsedMinor: 0 })], null);
    expect(r.state).toBe("NOT_APPLIED");
    expect(r.reason).toContain("صفراً");
  });

  it("فاتورة أخرجت وكانت الآلة تحسبها: أثرها سالب", () => {
    const [r] = vatInvoiceChoiceRows([inv({ choice: false, included: false, machineEligible: true })], null);
    expect(r.effectMinor).toBe(-30_00);
    expect(r.revoke?.body).toEqual({ kind: "invoice", ids: ["i1"], included: null });
  });
});

describe("خلاصة الدفتر", () => {
  it("ما لا يطبّق يرفع، والباب الفارغ لا يعرض، والأحدث أوّلاً", () => {
    const rows = [
      ...vatTxChoiceRows([
        tx({ id: "a", day: "2026-07-01" }),
        tx({ id: "b", day: "2026-09-01" }),
        tx({ id: "c", day: "2026-08-01", included: false, blocked: "ارتدّت الحوالة" }),
      ], null),
      ...vatInvoiceChoiceRows([inv({})], null),
    ];
    const s = summarizeChoices(rows);
    expect(s.total).toBe(4);
    expect(s.notApplied.map((r) => r.id)).toEqual(["vat-tx:c"]);
    expect(s.byGroup.map((g) => g.group)).toEqual(["vat-tx", "vat-invoice"]);
    expect(s.byGroup[0].rows.map((r) => r.id)).toEqual(["vat-tx:c", "vat-tx:b", "vat-tx:a"]);
  });

  it("دفتر فارغ خلاصته فارغة", () => {
    expect(summarizeChoices([])).toEqual({ total: 0, notApplied: [], byGroup: [] });
  });
});

/* كانت الصفحاتُ تقول «تجده في ما قرّرته» والدفترُ لا يعرض منها سطراً: ١٧٠ ملاحظةً بلا موضعٍ تُعاد منه */
describe("ملاحظات قلت إنك علمت بها", () => {
  const ID = "1abf49df-ecfb-4710-891c-40f11e6a0001";
  const row = (key: string, decision = "DISMISSED", note: string | null = null) => ({ key, decision, note, decidedOn: "2026-12-20" });
  const names = new Map([[ID, { name: "مورّد · 12", amountMinor: 338_30, href: `/purchases/invoices/${ID}` }], ["ZEDZd", { name: "زد", amountMinor: null, href: "/suppliers/ZEDZd" }]]);

  it("تُسمّى بما هي عنه وتُعاد من المسار الذي أخفاها", () => {
    const key = `foodics-purchase:inv-${ID}`;
    expect(signalIds(key)).toEqual([ID]);
    expect(signalChoiceRows([row(key, "DISMISSED", "نقدٌ")], names, "2026-12-23")).toEqual([expect.objectContaining({
      group: "signal", subject: "فرق بين مشتريات فودكس وفواتيرنا — مورّد · 12", choice: "علمت بها", effectMinor: 338_30, reason: "ملاحظتك: نقدٌ",
      revoke: { url: "/api/signal", needs: "bank:edit", body: { key, action: "reopen" }, label: "أظهرها من جديد" },
    })]);
  });

  it("المورّدُ في كشفه باسمه، والسعرُ بمبلغه، واليومُ بيومه", () => {
    const [gap] = signalChoiceRows([row(statementGapKey("ZEDZd", "2026-11-29", 71760, 73600))], names, "2026-12-23");
    expect(gap.subject).toBe("فرق بين كشف المورّد وسجلاتنا — زد — 29 نوفمبر 2026");
    const [price] = signalChoiceRows([row(priceRiseKey(ID, "حليب", 215_00))], names, "2026-12-23");
    expect(price.subject).toContain("عند 215");
    expect(signalChoiceRows([row("foodics-card:2026-10-07")], names, "2026-12-23")[0].subject).toContain("7 أكتوبر 2026");
  });

  it("ما مضى يومُ تأجيله، وما حُذف سجلُّه، وما ليس ملاحظةً: لا سطر له", () => {
    expect(signalChoiceRows([row(`foodics-purchase:${ID}`, "SNOOZED:2026-12-01"), row(`vat-risk:${ID.replace("1abf", "9999")}:10`), row("attn:no-lines:-:1")], names, "2026-12-23")).toEqual([]);
    expect(signalChoiceRows([row(`foodics-purchase:${ID}`, "SNOOZED:2027-01-05")], names, "2026-12-23")[0].choice).toContain("أجّلتها حتى");
  });

  it("المستفيدُ الذي ليس موظفاً يُعاد باسمه وإن كان مفتاحُه بصمة", () => {
    const key = bankPayeeKey("0011223344");
    expect(signalIds(key)).toEqual([key]);
    const [r] = signalChoiceRows([row(key)], new Map([[key, { name: "فلان", amountMinor: null, href: "/payroll/employees" }]]), "2026-12-23");
    expect(r.subject).toBe("مستفيد في الكشف ليس موظفاً — فلان");
  });

  it("صنفٌ غاب عن البيع يُعاد باسمه ويومِ آخر بيعٍ له", () => {
    const key = itemAbsentKey("V60 Yemen", "2026-12-08");
    expect(signalPrefix(key)).toBe("item-absent");
    expect(signalChoiceRows([row(key)], new Map(), "2026-12-23")[0].subject).toBe(`صنف غاب عن البيع — V60 Yemen — ${formatDay("2026-12-08")}`);
    /* عاد ثمّ غاب ثانيةً: سؤالٌ جديد */
    expect(itemAbsentKey("V60 Yemen", "2026-12-20")).not.toBe(key);
    expect(signalPrefix(itemAbsentKey("كيكة مدريد بالجبنة الكريمية الطويلة الاسم جداً", "2026-12-08"))).toBe("item-absent");
  });

  it("ما يكشف راتباً يُحجب عمّن لا يراه", () => {
    expect(signalChoiceRows([row(`payroll-tx:${ID}`)], names, "2026-12-23", ["payroll-tx"])).toEqual([]);
  });

  it("مفاتيحُ الإخفاء الجديدة يقبلها المسار، ولا يحمل مفتاحُ المستفيد رقمَه", () => {
    expect(signalPrefix(foodicsSupplierKey("a1e7"))).toBe("foodics-supplier");
    const key = bankPayeeKey("0011223344");
    expect(signalPrefix(key)).toBe("bank-payee");
    expect(key).not.toContain("0011223344");
    expect(signalPrefix(driveNameKey("1AbC_d-9", "05730", "5703"))).toBe("drive-name");
    expect(driveNameKey("1AbC_d-9", "05730", "5703")).not.toBe(driveNameKey("1AbC_d-9", "05730", "5704"));
    expect(signalIds(driveNameKey("1AbC_d-9", "05730", "5703"))).toEqual(["1AbC_d-9"]);
  });
});
