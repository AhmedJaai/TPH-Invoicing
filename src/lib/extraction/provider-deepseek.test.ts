import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeepseekMessage } from "@/lib/ai/deepseek";

/** مسارُ القراءة كلُّه بلا شبكة: ما يُعرَض على النموذج، ومتى يُعاد السؤال، وأيُّ الجوابين يُؤخَذ. */

const { ask, letters, input } = vi.hoisted(() => ({ ask: vi.fn(), letters: vi.fn(), input: { current: null as unknown } }));
vi.mock("@/lib/ai/deepseek", async (original) => ({ ...await original<object>(), callDeepseek: ask }));
vi.mock("@/lib/ai/ocr", () => ({ ocrDocument: letters }));
vi.mock("@/lib/ai/document-input", async (original) => ({
  ...await original<object>(),
  resolveDocumentInput: async () => input.current,
  renderPdfPages: async () => ({ images: [picture], pageCount: 1 }),
  normalizeImage: async () => picture,
}));

const picture = { data: Buffer.from("jpeg"), mimeType: "image/jpeg" as const, width: 800, height: 1000 };
const { deepseekExtractionProvider, endsInLoop } = await import("./provider-deepseek");

const cells = { packSize: "", unitPriceWithVat: "", lineDiscount: "", lineVat: "", lineGross: "" };
const invoice = (over: Record<string, unknown> = {}) => ({
  supplierNameAr: "مود القهوة", supplierNameEn: "", sellerVatNumber: "311111111100003", sellerCrNumber: "", buyerNameAr: "", buyerVatNumber: "",
  invoiceNumber: "86012", invoiceDate: "2026-12-01", subtotalAmount: "100.00", vatAmount: "15.00", discountAmount: "", chargesAmount: "", totalAmount: "115.00",
  tableColumns: "", lines: [{ description: "فلتر مخروطي", ...cells, quantity: "2", unitPrice: "50.00", lineNet: "100.00" }],
  confidence: { supplierName: 1, invoiceNumber: 1, invoiceDate: 1, amounts: 1, vatNumbers: 1 }, notes: "", ...over,
});
const says = (value: unknown) => ({
  ok: true, text: JSON.stringify(value), model: "deepseek-flash", usage: { inputTokens: 10, outputTokens: 5, cachedTokens: 0, estimatedCostUsd: 0 },
});
const classified = (documentKind = "TAX_INVOICE") => says({ documentKind, confidence: 0.9, reason: "", supplierNameAr: "مود القهوة", supplierNameEn: "", sellerVatNumber: "311111111100003" });
const memory = { invoiceNumbers: ["85803", "85411", "84990"], catalog: [{ name: "فلتر مخروطي", forms: [], unitPricesMinor: [5000], invoices: 3 }] };
const recall = vi.fn(async () => memory as typeof memory | null);

const request = { data: Buffer.from("x"), mimeType: "image/jpeg", companyVat: "310007971600003", companyName: "ذا بوبليك هاوس", supplierNames: [], recall };
const shown = (call: number) => {
  const { messages } = ask.mock.calls[call][0] as { messages: DeepseekMessage[] };
  const content = messages[1].content;
  return typeof content === "string" ? content : content.map((p) => (p.type === "text" ? p.text : "[صورة]")).join("\n");
};

beforeEach(() => {
  vi.stubEnv("DEEPSEEK_API_KEY", "test-key");
  input.current = { mode: "IMAGE", images: [picture], originals: [Buffer.from("x")], source: "DIRECT", pagesRead: 1, pagesTotal: 1 };
  letters.mockResolvedValue({ ok: true, text: "طلب :86012", pages: 1 });
});
afterEach(() => { vi.unstubAllEnvs(); ask.mockReset(); letters.mockReset(); recall.mockClear(); });

describe("ما يوضع أمام النموذج", () => {
  it("فاتورةٌ مصوَّرة: الصورةُ وقراءةُ الحروف وما نعرفه عن المورّد", async () => {
    ask.mockResolvedValueOnce(classified()).mockResolvedValueOnce(says(invoice()));
    const r = await deepseekExtractionProvider.extract(request);
    expect(r.ok && r.value.lines[0]).toMatchObject({ quantity: "2", lineTotal: "100.00", check: "PROVEN" });
    expect(recall).toHaveBeenCalledWith(expect.objectContaining({ sellerVatNumber: "311111111100003" }));
    expect(shown(1)).toContain("طلب :86012");
    expect(shown(1)).toContain("85803");
    expect(shown(1)).toContain("1) فلتر مخروطي");
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("وفاتورةٌ نصّيّة: نصُّها وصورةُ صفحتها، بلا قارئ حروف", async () => {
    input.current = { mode: "TEXT", text: "طلب :86012 | 115.00", pageCount: 1, wordCount: 90, pagesRead: 1 };
    ask.mockResolvedValueOnce(classified()).mockResolvedValueOnce(says(invoice()));
    await deepseekExtractionProvider.extract({ ...request, mimeType: "application/pdf" });
    expect(shown(1)).toContain("طلب :86012 | 115.00");
    expect(shown(1)).toContain("[صورة]");
    expect(letters).not.toHaveBeenCalled();
  });

  it("والإيصالُ لا يُسأل عنه الدفتر ولا تُعرض عليه مفردات", async () => {
    ask.mockResolvedValueOnce(classified("RECEIPT")).mockResolvedValueOnce(says({
      beneficiaryName: "سرد", beneficiaryAccount: "", senderName: "", referenceNumber: "1", transferDate: "2026-12-01", totalAmount: "10.00",
      confidence: invoice().confidence, notes: "",
    }));
    await deepseekExtractionProvider.extract(request);
    expect(recall).not.toHaveBeenCalled();
    expect(shown(1)).not.toContain("المشتري مقهى مختصّ");
  });
});

describe("العونُ لا يُسقط القراءة", () => {
  it("تعذّر قارئُ الحروف وتعذّر الدفتر: يُقرأ بالصورة وحدها", async () => {
    letters.mockRejectedValue(new Error("انقطع"));
    recall.mockRejectedValueOnce(new Error("القاعدة لا تردّ"));
    ask.mockResolvedValueOnce(classified()).mockResolvedValueOnce(says(invoice()));
    expect((await deepseekExtractionProvider.extract(request)).ok).toBe(true);
  });
});

describe("إعادةُ السؤال", () => {
  const broken = invoice({ lines: [{ description: "فلتر مخروطي", ...cells, quantity: "3", unitPrice: "70.00", lineNet: "100.00" }] });

  it("سطرٌ لا يستقيم يُعاد عنه السؤال، ويُؤخَذ ما استقام", async () => {
    ask.mockResolvedValueOnce(classified()).mockResolvedValueOnce(says(broken)).mockResolvedValueOnce(says(invoice()));
    const r = await deepseekExtractionProvider.extract(request);
    expect(r.ok && r.value.lines[0].quantity).toBe("2");
    expect(r.ok && r.evidence?.unresolvedConflicts).toEqual([]);
  });

  it("وإن عاد الثاني أسوأ بقي الأوّلُ بتعارضه المعلَن", async () => {
    const worse = invoice({ ...broken, totalAmount: "900.00" });
    ask.mockResolvedValueOnce(classified()).mockResolvedValueOnce(says(broken)).mockResolvedValueOnce(says(worse));
    const r = await deepseekExtractionProvider.extract(request);
    expect(r.ok && r.value.totalAmount).toBe("115.00");
    expect(r.ok && r.evidence?.unresolvedConflicts.length).toBeGreaterThan(0);
  });

  it("وإن انقطع الثاني لا تضيع القراءةُ الأولى", async () => {
    ask.mockResolvedValueOnce(classified()).mockResolvedValueOnce(says(broken))
      .mockResolvedValueOnce({ ok: false, kind: "AI_UNAVAILABLE", reason: "انتهت المهلة" });
    const r = await deepseekExtractionProvider.extract(request);
    expect(r.ok && r.value.invoiceNumber).toBe("86012");
    expect(ask).toHaveBeenCalledTimes(3);
  });

  it("وإن دار النموذجُ حتّى السقف أُعيد بسقفٍ أعلى لا يُرمى", async () => {
    ask.mockResolvedValueOnce(classified())
      .mockResolvedValueOnce({ ok: false, kind: "INVALID_RESPONSE", truncated: true, reason: "انقطع المخرَج" })
      .mockResolvedValueOnce(says(invoice()));
    const r = await deepseekExtractionProvider.extract(request);
    expect(r.ok).toBe(true);
    expect((ask.mock.calls[2][0] as { maxTokens: number }).maxTokens).toBe(16000);
  });

  it("والدورانُ يُكسَر بسؤالٍ آخر لا بسقفٍ أعلى", async () => {
    const text = JSON.stringify(invoice()).replace(/"lines":.*/, `"lines":[{"description":"نايمور - ش.م.${"د.".repeat(400)}`);
    ask.mockResolvedValueOnce(classified())
      .mockResolvedValueOnce({ ok: false, kind: "INVALID_RESPONSE", truncated: true, partialText: text, reason: "انقطع", model: "deepseek-flash" })
      .mockResolvedValueOnce(says(invoice()));
    const r = await deepseekExtractionProvider.extract(request);
    expect(r.ok && r.value.lines).toHaveLength(1);
    const again = ask.mock.calls[2][0] as { maxTokens: number; temperature?: number };
    expect([again.maxTokens, again.temperature]).toEqual([8000, 0.4]);
  });

  it("جوابٌ يدور وجوابٌ طويلٌ صحيح", () => {
    const row = (n: number) => `{"description":"صنف ${n}","quantity":"1.00","lineNet":"${n * 7}.00"},`;
    expect(endsInLoop("اسم " + "د.".repeat(100))).toBe(true);
    expect(endsInLoop(`${row(1).repeat(12)}{"descr`)).toBe(true);
    expect(endsInLoop(Array.from({ length: 40 }, (_, i) => row(i + 3)).join(""))).toBe(false);
    expect(endsInLoop("")).toBe(false);
  });

  it("وإن دار ثانيةً بقي رأسُ الفاتورة، وقيل إنّ البنود لم تُقرأ", async () => {
    const text = JSON.stringify(invoice()).replace(/"lines":.*/, '"lines":[{"description":"لاتيه 02"},{"descr');
    const cut = { ok: false, kind: "INVALID_RESPONSE", truncated: true, partialText: text, reason: "انقطع المخرَج", model: "deepseek-flash" };
    ask.mockResolvedValueOnce(classified()).mockResolvedValueOnce(cut).mockResolvedValueOnce(cut);
    const r = await deepseekExtractionProvider.extract(request);
    expect(r.ok && [r.value.invoiceNumber, r.value.totalAmount, r.value.lines.length]).toEqual(["86012", "115.00", 0]);
    expect(r.ok && r.evidence?.unresolvedConflicts.join()).toContain("لم تكتمل قراءة البنود");
  });

  it("وإن نفد الوقتُ في الإعادة بقي الرأسُ كذلك", async () => {
    const text = JSON.stringify(invoice()).replace(/"lines":.*/, '"lines":[{"descr');
    ask.mockResolvedValueOnce(classified())
      .mockResolvedValueOnce({ ok: false, kind: "INVALID_RESPONSE", truncated: true, partialText: text, reason: "انقطع", model: "deepseek-flash" })
      .mockResolvedValueOnce({ ok: false, kind: "TIMEOUT", reason: "نفد الوقت", model: "deepseek-flash" });
    const r = await deepseekExtractionProvider.extract(request);
    expect(r.ok && [r.value.invoiceNumber, r.value.totalAmount]).toEqual(["86012", "115.00"]);
  });

  it("ورقمٌ على غير هيئة المورّد يُعاد عنه السؤال بما في الورقة", async () => {
    ask.mockResolvedValueOnce(classified()).mockResolvedValueOnce(says(invoice({ invoiceNumber: "N40933" }))).mockResolvedValueOnce(says(invoice()));
    const r = await deepseekExtractionProvider.extract(request);
    const { messages } = ask.mock.calls[2][0] as { messages: DeepseekMessage[] };
    expect(messages.some((m) => typeof m.content === "string" && m.content.includes("86012"))).toBe(true);
    expect(r.ok && r.value.invoiceNumber).toBe("86012");
  });
});
