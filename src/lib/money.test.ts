import { describe, expect, it } from "vitest";
import { checkInvoiceTotals, formatRiyals, formatRiyalsDisplay, formatSignedRiyalsDisplay, parseRiyals, formatWholeRiyals } from "./money";

describe("تحويل المبالغ", () => {
  it("يقرأ الأرقام اللاتينية", () => {
    expect(parseRiyals("410.00")).toBe(41_000);
    expect(parseRiyals("410")).toBe(41_000);
    expect(parseRiyals("17,572.00")).toBe(1_757_200);
    expect(parseRiyals("4151.50")).toBe(415_150);
  });

  it("يقرأ الأرقام العربية الهندية وفواصلها", () => {
    expect(parseRiyals("٤١٠٫٠٠")).toBe(41_000);
    expect(parseRiyals("١٧٬٥٧٢")).toBe(1_757_200);
  });

  it("يرفض ما ليس مبلغاً", () => {
    expect(parseRiyals("")).toBeNull();
    expect(parseRiyals("abc")).toBeNull();
    /* رقمٌ ملتصقٌ بحروف: لا يُعرَف أين ينتهي المبلغ */
    expect(parseRiyals("SAR410")).toBeNull();
    expect(parseRiyals("12ريالx")).toBeNull();
  });

  /*
    ── ما كان يُرَدّ فصار يُقبَل، وبدليلٍ من الأرشيف ──

    كان «1,151.15 SR» و«437.000» يُردّان `null` — أي «لم يُقرأ». وكشف
    القياسُ ثمنَ ذلك: مستندان قُرئا كاملَين ولم تُنشَأ لهما فاتورة،
    فبقيا في الأرشيف بلا رقمٍ ولا اسمٍ ولا ظهورٍ في البحث. فالتشدّد
    الذي يبدو حذراً أضاع مالاً مقروءاً.

    والقبول مضيَّقٌ عمداً: رمزُ العملة يُسقَط إن كان منفصلاً، والمنزلة
    الثالثة تُقبَل **إن كانت صفراً وحدها** — فـ«437.005» مبلغٌ لا
    يُمثَّل بالهللات، وحسمُه تخمين.
  */
  it("يقبل رمز العملة منفصلاً — والمورّد يكتبه", () => {
    expect(parseRiyals("1,151.15 SR")).toBe(115_115);
    expect(parseRiyals("SAR 1,250.50")).toBe(125_050);
    expect(parseRiyals("1250 ريال")).toBe(125_000);
    expect(parseRiyals("1250 ر.س")).toBe(125_000);
  });

  it("ويقبل المنزلة الثالثة إن كانت صفراً — و«437.000» هو «437.00» يقيناً", () => {
    expect(parseRiyals("437.000")).toBe(43_700);
    expect(parseRiyals("437.0")).toBe(43_700);
  });

  it("ويردّ المنزلة الثالثة غير الصفر — والمجهول يعلن ولا يقرّب", () => {
    expect(parseRiyals("437.005")).toBeNull();
    expect(parseRiyals("437.123")).toBeNull();
  });

  it("يطبع منزلتين دائماً", () => {
    expect(formatRiyals(41_000)).toBe("410.00");
    expect(formatRiyals(5)).toBe("0.05");
    expect(formatRiyals(1_757_200)).toBe("17572.00");
    expect(formatRiyalsDisplay(1_757_200)).toBe("17,572.00");
  });

  it("لا يفقد هللة في الجمع المتكرر", () => {
    // 0.1 + 0.2 !== 0.3 في الفاصلة العائمة. بالهللات لا خطأ إطلاقاً.
    let total = 0;
    for (let i = 0; i < 1000; i++) total += 1010; // ١٠٫١٠ ريال
    expect(total).toBe(1_010_000);
    expect(formatRiyals(total)).toBe("10100.00");
  });
});

describe("parseRiyals — سقف عمود المال", () => {
  it("يردّ ما لا يتّسع له العمود بدل أن يسقط الخادم", () => {
    expect(parseRiyals("99999999999999999")).toBeNull();
    expect(parseRiyals("21474836.48")).toBeNull();
  });
  it("يقبل أقصى ما يتّسع", () => {
    expect(parseRiyals("21474836.47")).toBe(2147483647);
  });
});

describe("checkInvoiceTotals — الخصم والرسوم بعد الضريبة", () => {
  it("الصافي + الضريبة = الإجماليّ: لا خصم يطرح ولو قرئ (كان قبل الضريبة)", () => {
    expect(checkInvoiceTotals(1000_00, 150_00, 1150_00, { discountMinor: 100_00 }))
      .toEqual({ verdict: "EXACT", discountMinor: null, chargesMinor: null });
  });
  it("الخصم بعد الضريبة يفسّر الفرق: يطرح والضريبة كما هي", () => {
    expect(checkInvoiceTotals(1000_00, 150_00, 1100_00, { discountMinor: 50_00 }))
      .toEqual({ verdict: "ADJUSTED", discountMinor: 50_00, chargesMinor: null });
  });
  it("رسوم التوصيل بعد الضريبة تفسّر الزيادة — رونة ٩٢٥ + ١٣٨٫٧٥ + ٢٥", () => {
    expect(checkInvoiceTotals(925_00, 138_75, 1088_75, { chargesMinor: 25_00 }))
      .toEqual({ verdict: "ADJUSTED", discountMinor: null, chargesMinor: 25_00 });
  });
  it("وكلاهما معاً حين لا يفسّره أحدهما وحده", () => {
    expect(checkInvoiceTotals(1000_00, 150_00, 1125_00, { discountMinor: 50_00, chargesMinor: 25_00 }))
      .toEqual({ verdict: "ADJUSTED", discountMinor: 50_00, chargesMinor: 25_00 });
  });
  it("ولا يحفظ ما لم يلزم: الخصم وحده يكفي فالرسوم المقروءة لا تكتب", () => {
    expect(checkInvoiceTotals(1000_00, 150_00, 1100_00, { discountMinor: 50_00, chargesMinor: 25_00 }).chargesMinor).toBeNull();
  });
  it("وتقريب المورّد بريال تقريب لا خصم", () => {
    expect(checkInvoiceTotals(574_00, 86_10, 660_00).verdict).toBe("ROUNDING");
  });
  it("وما لا يفسّره المقروء — لا يستقيم", () => {
    expect(checkInvoiceTotals(1000_00, 150_00, 1100_00, { discountMinor: 20_00 }).verdict).toBe("MISMATCH");
    expect(checkInvoiceTotals(1000_00, 150_00, 1100_00).verdict).toBe("MISMATCH");
    expect(checkInvoiceTotals(925_00, 138_75, 1088_75, { discountMinor: 25_00 }).verdict).toBe("MISMATCH");
  });
});

/*
 * خمسُ دوالّ محلّيّة كانت تنسّق الريال بقسمةٍ عائمة (`month-close` · `attention` ·
 * `double-paid` · `adjudicator-prompt` · `adjudicator.service`) وصارت تستدعي المالك.
 * كلٌّ منها منسوخةٌ هنا كما كانت، ويُقابَل نصُّها بنصّه — فلا رسالةَ تغيّر حرفٌ منها.
 */
describe("المنسّق الواحد يطابق النسخ المحلّيّة التي حلّ محلّها", () => {
  const amounts: number[] = [];
  for (let m = -1_100; m <= 2_100; m++) amounts.push(m);
  for (let m = 2_100; m <= 60_000_000; m += 12_347) amounts.push(m, -m);
  amounts.push(66_010, 60_375, 1_757_200, 99_999_999, 2_147_483_647, -2_147_483_647);

  const oldLocale = (m: number) => (m / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const oldIntl = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const oldFixed = (m: number) => (m / 100).toFixed(2);

  it("formatRiyalsDisplay = toLocaleString و Intl.NumberFormat بمنزلتين", () => {
    for (const m of amounts) {
      expect(formatRiyalsDisplay(m)).toBe(oldLocale(m));
      expect(formatRiyalsDisplay(m)).toBe(oldIntl.format(m / 100));
      expect(formatRiyalsDisplay(Math.abs(m))).toBe(oldIntl.format(Math.abs(m) / 100));
    }
  });

  it("formatRiyals = ‎(m / 100).toFixed(2)‎ — نصّ النموذج لم يتغيّر", () => {
    for (const m of amounts) expect(formatRiyals(m)).toBe(oldFixed(m));
  });
});

describe("المبلغ بإشارته في نصّ", () => {
  it("علامةُ الطرح لا الشَّرطة، معزولة، والموجبُ بلا علامة", () => {
    expect(formatSignedRiyalsDisplay(-1_416_69)).toBe("⁦−1,416.69⁩");
    expect(formatSignedRiyalsDisplay(25_00)).toBe("⁦25.00⁩");
    expect(formatSignedRiyalsDisplay(99_22, { plus: true })).toBe("⁦+99.22⁩");
    expect(formatSignedRiyalsDisplay(0, { plus: true })).toBe("⁦0.00⁩");
  });
});

describe("parseRiyals — فاصلةٌ في غير موضع الآلاف", () => {
  it("لا تُقرأ «12,50» ألفاً ومئتين وخمسين", () => {
    expect(parseRiyals("12,50")).toBeNull();
    expect(parseRiyals("12,5")).toBeNull();
    expect(parseRiyals("250,00")).toBeNull();
    expect(parseRiyals("١٢٬٥٠")).toBeNull();
    expect(parseRiyals("1,2345")).toBeNull();
  });
  it("وتبقى فاصلةُ الآلاف الصحيحة مقبولة", () => {
    expect(parseRiyals("1,151.15")).toBe(115_115);
    expect(parseRiyals("12,345,678.90")).toBe(1_234_567_890);
    expect(parseRiyals("-1,000")).toBe(-100_000);
    expect(parseRiyals("1 151.15")).toBe(115_115);
    expect(parseRiyals("١٬٢٣٤٫٥٠")).toBe(123_450);
  });
});

describe("formatWholeRiyals — لأقرب ريال", () => {
  it("يقرّب ولا يكتب هللات، وبفاصلة الآلاف", () => {
    expect(formatWholeRiyals(1_757_249)).toBe("17,572");
    expect(formatWholeRiyals(1_757_250)).toBe("17,573");
    expect(formatWholeRiyals(123_456_789)).toBe("1,234,568");
  });
  it("السالبُ بعلامة الطرح، والموجبُ بإشارته إن طُلبت", () => {
    expect(formatWholeRiyals(-265_000)).toBe("\u22122,650");
    expect(formatWholeRiyals(265_000, { plus: true })).toBe("+2,650");
    expect(formatWholeRiyals(265_000)).toBe("2,650");
  });
  it("ما يصير صفراً لا إشارةَ له", () => {
    expect(formatWholeRiyals(-49)).toBe("0");
    expect(formatWholeRiyals(49, { plus: true })).toBe("0");
  });
});
