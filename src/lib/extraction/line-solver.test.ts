import { describe, expect, it } from "vitest";
import { cellMinor, solveInvoiceLines, type InvoiceAnchor, type LineCells } from "./line-solver";

/** الأرقامُ من فواتير المقهى نفسها: كلُّ حالةٍ عطبٌ وقع في الدفتر أو كاد. */

const line = (over: Partial<LineCells>): LineCells => ({
  description: "صنف", quantity: "", packSize: "", unitPrice: "", unitPriceWithVat: "", lineDiscount: "", lineNet: "", lineVat: "", lineGross: "",
  ...over,
});
const anchor = (subtotal: number | null, vat: number | null, total: number | null, discount: number | null = null): InvoiceAnchor =>
  ({ subtotalMinor: subtotal, vatMinor: vat, totalMinor: total, discountMinor: discount });
const brief = (l: { quantity: string; unitPrice: string; lineTotal: string; lineDiscount: string; status: string }) =>
  [l.quantity, l.unitPrice, l.lineTotal, l.lineDiscount, l.status];

describe("خانةُ المبلغ كما تُطبع", () => {
  it.each([
    ["SAR 750.00 .ر.س", 75_000],
    ["+91.00", 9_100],
    ["1,540.00 SR", 154_000],
    ["١٬٢٣٤٫٥٠", 123_450],
    ["-20.00", -2_000],
    ["12.125", 1_213],
  ])("%s", (raw, minor) => expect(cellMinor(raw)).toBe(minor));

  it("وما فيه عددان أو لا عدد فيه لا يُختار له", () => {
    expect(cellMinor("54.60 / 9.10")).toBeNull();
    expect(cellMinor("ر.س")).toBeNull();
    expect(cellMinor("")).toBeNull();
  });
});

describe("الكمّيّة من عمودها لا من جارها", () => {
  it("نادك: «+1 / 5» كرتونٌ وخمسُ حبّات، والسعران كرتونٌ وحبّة", () => {
    const [l] = solveInvoiceLines(
      [line({ quantity: "+1 / 5", packSize: "6", unitPrice: "54.60 / 9.10", lineNet: "100.10", lineVat: "15.02", lineGross: "115.12" })],
      anchor(10_010, 1_502, 11_512),
    );
    expect(brief(l)).toEqual(["11", "9.10", "100.10", "", "PROVEN"]);
  });

  it("وخانتاها مبدَّلتان: «٦» في الكمّيّة و«+2 / 0» في الكرتون — اثنتا عشرة حبّة لا كرتونان", () => {
    const lines = solveInvoiceLines(
      [
        line({ quantity: "6", packSize: "+2 / 0", unitPrice: "54.60 / 9.10", lineNet: "109.20", lineVat: "16.38", lineGross: "125.58" }),
        line({ quantity: "6", packSize: "+0 / 1", unitPrice: "54.60 / 9.10", lineNet: "9.10", lineVat: "1.37", lineGross: "10.47" }),
      ],
      anchor(11_830, 1_775, 13_605),
    );
    expect(lines.map(brief)).toEqual([["12", "9.10", "109.20", "", "PROVEN"], ["1", "9.10", "9.10", "", "PROVEN"]]);
  });

  it("وحبّاتُ الكرتون وحدها في خانة الكمّيّة: ٦ × ٩٫١٠ لا تبلغ ١٣٦٫٥٠، والمجموعُ ÷ السعر ١٥", () => {
    const [l] = solveInvoiceLines([line({ quantity: "6", unitPrice: "54.60 / 9.10", lineNet: "136.50" })], anchor(13_650, 2_048, 15_698));
    expect(brief(l)).toEqual(["15", "9.10", "136.50", "", "PROVEN"]);
  });

  it("«١٥ × ١٥ = ٢٤٠» بلا كرتونٍ يفسّرها: أخطأ أحدُهما ولا يُعرف أيُّهما، فلا يُعَدّ مُثبَتاً", () => {
    const [l] = solveInvoiceLines([line({ quantity: "15.00", unitPrice: "15.00", lineNet: "240.00" })], anchor(24_000, 3_600, 27_600));
    expect(l.lineTotal).toBe("240.00");
    expect(l.status).toBe("PRINTED");
  });

  it("«1 × 269.00 = 209.00» وخصمُ الفاتورة ٣١٫٣٥: سعرٌ مغلوط لا خصمُ ستّين", () => {
    const [l] = solveInvoiceLines(
      [line({ quantity: "1.00", unitPrice: "269.0", lineDiscount: "31.35", lineNet: "209.00", lineVat: "26.65" })],
      { ...anchor(17_765, 2_665, 20_430), discountMinor: 3_135 },
    );
    expect(l.lineTotal).toBe("209.00");
    expect([l.status, l.lineDiscount]).toEqual(["PRINTED", ""]);
  });

  it("رقمٌ من داخل الاسم في خانة الكمّيّة: «هاريو 02 … (10.00)» عشرةٌ لا اثنان", () => {
    const [l] = solveInvoiceLines([line({ description: "فلتر ترشيح هاريو 02 عدد 100 فلتر (10.00)", quantity: "02", lineGross: "191.00" })], anchor(16_609, 2_491, 19_100));
    expect(l.quantity).toBe("10");
    expect(l.lineTotal).toBe("166.09");
  });

  it("و«(750)» في آخر الاسم رقمُ صنفٍ لا كمّيّة — إلّا مع وحدتها", () => {
    expect(solveInvoiceLines([line({ description: "إبريق TCS-750 (750)", lineNet: "160.00" })], anchor(16_000, 2_400, 18_400))[0].quantity).toBe("");
    /* قوسٌ ضاع في طباعةٍ باهتة */
    for (const name of ["ميزان - ميرو (2.00 حبة", "ميزان ميرو 2.00 حبة"]) {
      expect(solveInvoiceLines([line({ description: name, lineGross: "98.00" })], anchor(8_522, 1_278, 9_800))[0].quantity).toBe("2");
    }
    expect(solveInvoiceLines([line({ description: "سكر 2.00 كيلو", lineGross: "98.00" })], anchor(8_522, 1_278, 9_800))[0].quantity).toBe("");
    expect(solveInvoiceLines([line({ description: "كوب (6) حبة", unitPrice: "10.00", lineNet: "60.00" })], anchor(6_000, 900, 6_900))[0].quantity).toBe("6");
  });

  it("رفاهيةُ القهوة: «المبلغ الخاضع» للحبّة لا للسطر", () => {
    const [l] = solveInvoiceLines(
      [line({ quantity: "3", unitPrice: "40.00", lineNet: "40.00", lineGross: "138.00" })],
      anchor(12_000, 1_800, 13_800),
    );
    expect(brief(l)).toEqual(["3", "40.00", "120.00", "", "PROVEN"]);
  });

  it("كمّيّةٌ مطبوعةٌ في آخر الاسم حين لا عمودَ لها", () => {
    const [l] = solveInvoiceLines([line({ description: "كيك تمر (2.00) حبة", unitPrice: "30.00", lineNet: "60.00" })], anchor(6_000, 900, 6_900));
    expect(brief(l)).toEqual(["2", "30.00", "60.00", "", "PROVEN"]);
  });

  it("خانةُ الكمّيّة فارغة: تُعرف من المجموع ÷ السعر حين يكون عدداً صحيحاً", () => {
    const [l] = solveInvoiceLines([line({ unitPrice: "12.50", lineNet: "50.00" })], anchor(5_000, 750, 5_750));
    expect(brief(l)).toEqual(["4", "12.50", "50.00", "", "PROVEN"]);
  });
});

describe("الخصم", () => {
  it("أفال: ٢٠ × ١٤٠ بخصم ٤٥٪", () => {
    const [l] = solveInvoiceLines([line({ quantity: "20", unitPrice: "140.00", lineDiscount: "45.00%", lineNet: "1540.00" })], anchor(154_000, 23_100, 177_100));
    expect(brief(l)).toEqual(["20", "140.00", "1540.00", "1260.00", "PROVEN"]);
  });

  it("غاناش: بندٌ مجموعُه نصفُ حاصل ضربه، وخصمُ الفاتورة مطبوع", () => {
    const [l] = solveInvoiceLines([line({ quantity: "4", unitPrice: "100.00", lineNet: "200.00" })], anchor(20_000, 3_000, 23_000, 20_000));
    expect(brief(l)).toEqual(["4", "100.00", "200.00", "200.00", "PROVEN"]);
  });

  it("وبلا خصمٍ مطبوع لا يُخترع خصم: السطرُ لا يستقيم فيُراجَع", () => {
    const [l] = solveInvoiceLines([line({ quantity: "4", unitPrice: "70.00", lineNet: "200.00" })], anchor(20_000, 3_000, 23_000));
    expect(l.status).toBe("PRINTED");
    expect(l.lineDiscount).toBe("");
  });

  it("مود القهوة: عمودُ المجموع قبل الخصم، وخصمُ كلّ سطرٍ مطبوع — يُقيَّد ما دُفع (89052)", () => {
    const lines = solveInvoiceLines(
      [
        line({ quantity: "8.00", unitPrice: "51.30", lineDiscount: "102.60", lineVat: "46.17", lineNet: "410.40" }),
        line({ quantity: "2.00", unitPrice: "16.52", lineDiscount: "3.30", lineVat: "4.46", lineNet: "33.04" }),
      ],
      anchor(33_754, 5_063, 38_817, 10_590),
    );
    expect(lines.map(brief)).toEqual([["8", "51.30", "307.80", "102.60", "PROVEN"], ["2", "16.52", "29.74", "3.30", "PROVEN"]]);
  });

  it("وخصمٌ على سطرٍ واحد لا يمسّ جارَه (44302)", () => {
    const lines = solveInvoiceLines(
      [
        line({ quantity: "1.00", unitPrice: "109.00", lineDiscount: "10.90", lineVat: "14.72", lineNet: "109.00" }),
        line({ quantity: "2.00", unitPrice: "16.52", lineDiscount: "0.00", lineVat: "4.96", lineNet: "33.04" }),
        line({ quantity: "2.00", unitPrice: "16.52", lineDiscount: "0.00", lineVat: "4.96", lineNet: "33.04" }),
      ],
      anchor(16_418, 2_463, 18_881, 1_090),
    );
    expect(lines.map((l) => l.lineTotal)).toEqual(["98.10", "33.04", "33.04"]);
  });

  it("وخصمٌ مطبوعٌ أسفلَ الورقة وحده يتوزّع بنسبة البنود ويبلغ الصافيَ بالهللة (85803)", () => {
    const lines = solveInvoiceLines(
      [["1", "164.35", "164.35"], ["1", "164.35", "164.35"], ["4", "51.30", "205.20"], ["1", "110.00", "110.00"], ["1", "110.00", "110.00"], ["1", "95.00", "95.00"]]
        .map(([quantity, unitPrice, lineNet]) => line({ quantity, unitPrice, lineDiscount: "0.00", lineNet })),
      anchor(76_401, 11_460, 87_861, 8_489),
    );
    expect(lines.map((l) => l.lineTotal)).toEqual(["147.92", "147.92", "184.67", "99.00", "99.00", "85.50"]);
    expect(lines.reduce((s, l) => s + Math.round(Number(l.lineTotal) * 100), 0)).toBe(76_401);
  });

  it("وعمودُ الخصم نسبةٌ «10.00» لا مبلغ", () => {
    const lines = solveInvoiceLines(
      [line({ quantity: "2", unitPrice: "60.00", lineDiscount: "10.00", lineNet: "120.00" }), line({ quantity: "1", unitPrice: "80.00", lineDiscount: "0.00", lineNet: "80.00" })],
      anchor(18_800, 2_820, 21_620, 1_200),
    );
    expect(lines.map((l) => l.lineTotal)).toEqual(["108.00", "80.00"]);
  });

  it("وبلا خصمٍ مطبوعٍ في الأسطر يتوزّع بنسبتها", () => {
    const lines = solveInvoiceLines(
      [line({ quantity: "2", unitPrice: "60.00", lineNet: "120.00" }), line({ quantity: "1", unitPrice: "80.00", lineNet: "80.00" })],
      anchor(18_000, 2_700, 20_700, 2_000),
    );
    expect(lines.map((l) => l.status)).toEqual(["PROVEN", "PROVEN"]);
    expect(lines.map((l) => l.lineTotal)).toEqual(["108.00", "72.00"]);
  });

  it("سطرُ خصمٍ سالبٌ بين البنود يبقى سالباً", () => {
    const lines = solveInvoiceLines(
      [line({ quantity: "1", unitPrice: "100.00", lineNet: "100.00" }), line({ description: "خصم", quantity: "1", unitPrice: "-20.00", lineNet: "-20.00" })],
      anchor(8_000, 1_200, 9_200),
    );
    expect(lines.map((l) => l.lineTotal)).toEqual(["100.00", "-20.00"]);
  });
});

describe("الضريبة", () => {
  it("إيصالُ بقالة: السعرُ والمجموع شاملان، والبندُ يُقيَّد صافياً", () => {
    const [l] = solveInvoiceLines([line({ quantity: "2", unitPrice: "11.50", lineNet: "23.00" })], anchor(2_000, 300, 2_300));
    expect(brief(l)).toEqual(["2", "10.00", "20.00", "", "PROVEN"]);
  });

  it("أوراقُ الزيتون بلا ضريبة: غيابُ سطرها ليس «شاملاً لم يُقرأ»", () => {
    const [l] = solveInvoiceLines([line({ quantity: "6", unitPrice: "23.00", lineNet: "138.00" })], anchor(null, null, 13_800));
    expect(brief(l)).toEqual(["6", "23.00", "138.00", "", "PROVEN"]);
  });
});

describe("البنودُ تُحسم معاً على صافي الفاتورة", () => {
  it("خانتان محتملتان في سطر، والمجموعُ يحكم", () => {
    const lines = solveInvoiceLines(
      [
        line({ quantity: "2", unitPrice: "50.00", lineNet: "100.00" }),
        /* العمودان متعارضان: الصافي ٣٠ والشامل ٣٤٫٥٠، ومجموعُ السطر واحدٌ منهما */
        line({ quantity: "3", unitPrice: "10.00", lineNet: "34.50" }),
      ],
      anchor(13_000, 1_950, 14_950),
    );
    expect(lines.map((l) => l.lineTotal)).toEqual(["100.00", "30.00"]);
    expect(lines.every((l) => l.status === "PROVEN")).toBe(true);
  });

  it("وما لم يبلغ مجموعُه الصافي يُعلَن: ضربُه سليم ولم يشهد له المجموع", () => {
    const [l] = solveInvoiceLines([line({ quantity: "2", unitPrice: "50.00", lineNet: "100.00" })], anchor(15_000, 2_250, 17_250));
    expect(l.status).toBe("BALANCED");
  });

  it("وما لا رقمَ فيه يبقى فارغاً لا صفراً", () => {
    const [l] = solveInvoiceLines([line({ description: "سطرٌ لم يُقرأ" })], anchor(10_000, 1_500, 11_500));
    expect(brief(l)).toEqual(["", "", "", "", "PRINTED"]);
  });
});
