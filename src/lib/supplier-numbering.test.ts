import { describe, expect, it } from "vitest";
import { notSupplierInvoiceNumber, statementNumbering } from "./supplier-numbering";
import { reviewConfirmed } from "./confirm";

/* مراجعُ كشف ZED الحقيقيّ (٢١ ديسمبر ٢٠٢٦) */
const ZED = ["INV/2026/02955", "INV/2026/02956", "INV/2026/02957", "INV/2026/02996", "INV/2026/03398"];

describe("صيغةُ فواتير المورّد من كشفه", () => {
  it("تُعرف من بادئةٍ يحملها كلُّ مرجع", () => {
    expect(statementNumbering(ZED)).toEqual({ prefix: "INV", example: "INV/2026/03398" });
  });
  it("لا تُعرف من مرجعين", () => {
    expect(statementNumbering(ZED.slice(0, 2))).toBeNull();
  });
  it("ولا من مراجع مختلطة", () => {
    expect(statementNumbering(["INV-1", "INV-2", "SI-3", "SI-4"])).toBeNull();
  });
  it("ولا من أرقامٍ بلا حروف", () => {
    expect(statementNumbering(["1001", "1002", "1003"])).toBeNull();
  });
});

describe("رقمُ طلبٍ ليس رقمَ فاتورة (ZED: S16742 قُيّدت وقُيّدت فاتورتها)", () => {
  it("S16742 عند مورّدٍ فواتيرُه INV يُسأل عنه", () => {
    expect(notSupplierInvoiceNumber("S16742", ZED)).toMatch(/سند تسليم/);
  });
  it("رقمُ فاتورته بأيّ فاصلٍ لا يُسأل عنه", () => {
    expect(notSupplierInvoiceNumber("INV-2026-03397", ZED)).toBeNull();
  });
  it("ورقمٌ ورد في كشفه نفسِه لا يُسأل عنه وإن خالفت صيغتُه", () => {
    expect(notSupplierInvoiceNumber("S1", [...ZED, "S1"].concat(Array(30).fill("INV/2026/1")))).toBeNull();
  });
  it("ومورّدٌ بلا كشفٍ لا يُسأل عنه", () => {
    expect(notSupplierInvoiceNumber("S16742", [])).toBeNull();
  });
});

describe("كلمةٌ قبل الرقم في مراجع الكشف عنوانٌ لا صيغة", () => {
  it("«Invoice 1001» لا تجعل الصيغةَ INVOICE فتُمنع فاتورةُ «1005»", () => {
    expect(notSupplierInvoiceNumber("1005", ["Invoice 1001", "Invoice 1002", "Invoice 1003", "Invoice 1004"])).toBeNull();
  });
  it("ولا «Inv No. 1» ولا «فاتورة رقم 1»", () => {
    expect(notSupplierInvoiceNumber("1005", ["Inv No. 1", "Inv No. 2", "Inv No. 3"])).toBeNull();
    expect(notSupplierInvoiceNumber("1005", ["فاتورة رقم 1", "فاتورة رقم 2", "فاتورة رقم 3"])).toBeNull();
  });
  it("والعنوانُ قبل رقمٍ ببادئة يُسقَط وتبقى البادئة: «Invoice INV-7» صيغتُه INV", () => {
    const refs = ["Invoice INV-1", "Invoice INV-2", "Invoice INV-3"];
    expect(statementNumbering(refs)?.prefix).toBe("INV");
    expect(notSupplierInvoiceNumber("INV-9", refs)).toBeNull();
    expect(notSupplierInvoiceNumber("S16742", refs)).toMatch(/سند تسليم/);
  });
  it("ورقمُ الفاتورة المقروء بعنوانه يُقارَن برقمه: «Invoice 1003» ورد في الكشف", () => {
    expect(notSupplierInvoiceNumber("Invoice INV-2", ["INV-1", "INV-2", "INV-3"])).toBeNull();
  });
});

describe("كلمةٌ عربيّةٌ ملصقةٌ بالرقم عنوانٌ كذلك", () => {
  it("«رقم1001» لا تجعل الصيغةَ «رقم» فتُمنع فاتورةُ «1004»", () => {
    expect(notSupplierInvoiceNumber("1004", ["رقم1001", "رقم1002", "رقم1003"])).toBeNull();
    expect(notSupplierInvoiceNumber("1004", ["فاتورة رقم1001", "فاتورة رقم1002", "فاتورة رقم1003"])).toBeNull();
  });
  it("وما بعدها يبقى: «فاتورةINV-7» صيغتُه INV، وورقةُ الطلب S… تُمنع", () => {
    expect(statementNumbering(["فاتورةINV-1", "فاتورةINV-2", "فاتورةINV-3"])?.prefix).toBe("INV");
    expect(notSupplierInvoiceNumber("S17167", ["رقمINV-1", "رقمINV-2", "رقمINV-3"])).not.toBeNull();
  });
  it("والأرقامُ الهنديّة بعدها رقمٌ كذلك، والكلمةُ وحدها لا تُقصّ", () => {
    expect(notSupplierInvoiceNumber("1004", ["رقم١٠٠١", "رقم١٠٠٢", "رقم١٠٠٣"])).toBeNull();
    expect(statementNumbering(["سداد", "سداد", "سداد"])?.prefix).toBe("سداد");
  });
  it("ورقمُ الفاتورة المقروء ملصقاً يُقارَن برقمه: «رقم1003» ورد في الكشف", () => {
    expect(notSupplierInvoiceNumber("رقم1003", ["1001", "1002", "1003"])).toBeNull();
  });
});

describe("حكمُ الأرشفة", () => {
  const fields = {
    documentKind: "SIMPLIFIED_INVOICE", supplierId: "zed", invoiceNumber: "S17167", invoiceDate: "2026-12-05",
    subtotalMinor: 6400, vatMinor: 960, totalMinor: 7360, sellerVat: "302007276300003", buyerVat: "310007971600003",
  };
  const ctx = { companyVat: "310007971600003", statementInvoiceRefs: ZED };
  it("يمنع ورقةَ الطلب فاتورةً — مانعٌ يُقرّ به الإنسان", () => {
    const r = reviewConfirmed(fields, ctx);
    expect(r.blockers.map((b) => b.code)).toContain("NOT_SUPPLIER_INVOICE_NUMBER");
  });
  it("وسندُ التسليم بالرقم نفسه يمرّ ولا يُقيَّد", () => {
    const r = reviewConfirmed({ ...fields, documentKind: "DELIVERY_NOTE" }, ctx);
    expect(r.blockers.map((b) => b.code)).not.toContain("NOT_SUPPLIER_INVOICE_NUMBER");
    expect(r.canCreateInvoice).toBe(false);
  });
});
