import { describe, expect, it } from "vitest";
import { guessPackSpec, stockItemSuggester, type StockOption } from "./purchase-link";

describe("guessPackSpec — ما في الوحدة الواحدة من نصّ البند", () => {
  it("رونة كما في الإنتاج: «1 كيلو اوغندا اميولو مقطرة اكياس بيضاء»", () => {
    expect(guessPackSpec("1 كيلو اوغندا اميولو مقطرة اكياس بيضاء اضافة استيكرات"))
      .toEqual({ packSize: "1", contentQuantity: "1", contentUnit: "KG" });
  });

  it("كرتون فيه عبوات: «12 × 1 لتر» و«24x250ml»", () => {
    expect(guessPackSpec("حليب المراعي 12 × 1 لتر")).toEqual({ packSize: "12", contentQuantity: "1", contentUnit: "L" });
    expect(guessPackSpec("Water 24x250ml")).toEqual({ packSize: "24", contentQuantity: "250", contentUnit: "ML" });
  });

  it("الأرقام العربيّة والوحدة الملتصقة", () => {
    expect(guessPackSpec("سكر ٥كجم")).toEqual({ packSize: "1", contentQuantity: "5", contentUnit: "KG" });
    expect(guessPackSpec("كريمة 500مل")).toEqual({ packSize: "1", contentQuantity: "500", contentUnit: "ML" });
  });

  it("لا تخمين حيث لا وحدة — المجهول لا يفترض", () => {
    expect(guessPackSpec("كروسان زبدة")).toBeNull();
    expect(guessPackSpec("SI-0034 كيك")).toBeNull();
  });
});

const suggestStockItem = (text: string, options: readonly StockOption[], others?: readonly string[]) => stockItemSuggester(options, others)(text);

describe("suggestStockItem — أقرب صنف اسماً", () => {
  const options = [
    { id: "esp", nameAr: "بن اوغندا اميولو" },
    { id: "milk", nameAr: "حليب كامل الدسم" },
    { id: "sugar", nameAr: "سكر أبيض" },
  ];

  it("الكلمات المشتركة ترجّح", () => {
    expect(suggestStockItem("1 كيلو اوغندا اميولو مقطرة اكياس بيضاء", options)?.id).toBe("esp");
    expect(suggestStockItem("حليب المراعي كامل الدسم 12 × 1 لتر", options)?.id).toBe("milk");
  });

  it("لا اقتراح بلا كلمة مشتركة", () => {
    expect(suggestStockItem("كروسان زبدة", options)).toBeNull();
  });
});

describe("suggestStockItem — يتعلّم من الربط السابق", () => {
  it("اسم المورّد الآخر يقترح له ما ربط به اسم يشبهه", () => {
    const options = [
      { id: "eth", nameAr: "بن اثيوبي", aliases: ["[100791] Ethiopia Guji – Medium Roast 1 KG / إثيوبيا قوجي – وسط كجم"] },
      { id: "col", nameAr: "بن كولومبي" },
    ];
    expect(suggestStockItem("Ethiopia Guji Coffee 1000g", options)?.id).toBe("eth");
    expect(suggestStockItem("اثيوبيا قوجي كيلو", options)?.id).toBe("eth");
  });
});

describe("حرف x في الاسم ليس علامة ضرب", () => {
  const options = [
    { id: "mix", nameAr: "خلطة", nameEn: "Berry Mix" },
    { id: "extra", nameAr: "زيت", nameEn: "Extra Virgin Oil" },
    { id: "box", nameAr: "علب", nameEn: "Cake Box" },
  ];

  it("«Extra» و«Mix» و«Box» تبقى كلمات كاملة", () => {
    expect(suggestStockItem("Extra Virgin 1L", options)?.id).toBe("extra");
    expect(suggestStockItem("Mix 500g", options)?.id).toBe("mix");
    expect(suggestStockItem("Box 10x10", options)?.id).toBe("box");
  });

  it("وبين رقمين تبقى ضرباً — بمسافة وبلا مسافة", () => {
    expect(guessPackSpec("Oxford Mix 6 x 1 kg")).toEqual({ packSize: "6", contentQuantity: "1", contentUnit: "KG" });
    expect(guessPackSpec("Max 12X330ml")).toEqual({ packSize: "12", contentQuantity: "330", contentUnit: "ML" });
  });
});

describe("suggestStockItem — الأوصافُ المشتركة لا تقترح (مراجعة ٢٣ نوفمبر ٢٠٢٦)", () => {
  const options = [
    { id: "blend", nameAr: "Blend fusion", aliases: ["[100051] Blend Fusion – Medium Roast 1 KG / بلند فيوجن – وسط"] },
    { id: "decaf", nameAr: "Colombia decaf", aliases: ["قصب السكر - كولومبيا kg شوكولاته مرة ,لوز محمص ,الدبس الأسود"] },
    { id: "guji", nameAr: "Ethiopia guji", aliases: ["[100791] Ethiopia Guji – Medium Roast 1 KG / إثيوبيا قوجي – وسط"] },
    { id: "grapes", nameAr: "Colombia grabes", aliases: ["كولومبي عنب", "عنب"] },
  ];
  it("«Medium Roast · وسط» وحدها لا تجعل «Brazil Teera» خلطةً أخرى", () => {
    expect(suggestStockItem("[100411] Brazil Teera – Medium Roast 1 KG / برازيل تيرا – وسط 1 كجم", options)).toBeNull();
  });
  it("«أسود» وحدها لا تجعل ميزاناً بُنّاً", () => {
    expect(suggestStockItem("ميزان تايمور بيتك ٦ اسود (2.00 حبة)", options)).toBeNull();
  });
  it("الاسمُ المميِّز ما زال يقترح", () => {
    expect(suggestStockItem("Ethiopia Guji – [100791] / Medium Roast 1 KG إثيوبيا قوجي – وسط كجم 1", options)?.id).toBe("guji");
    expect(suggestStockItem("كولومبي عنب 1 كيلو", options)?.id).toBe("grapes");
  });
});

describe("suggestStockItem — كلمةٌ واحدة من اسمٍ طويل ليست اقتراحاً", () => {
  const options = [
    { id: "syrup", nameAr: "شراب شاي الخوخ المركّز للمشروبات الباردة" },
    { id: "sugar", nameAr: "سكر" },
  ];
  it("«شاي» في السطر لا يقترح شراباً باسمٍ من ستّ كلمات", () => {
    expect(suggestStockItem("ترمس شاي ستانلس", options)).toBeNull();
    expect(suggestStockItem("شاي الكبوس 454 غرام", options)).toBeNull();
  });
  it("واسمٌ من كلمةٍ واحدة يكفيه ذكرُها", () => {
    expect(suggestStockItem("سكر الاسرة 5 كيلو", options)?.id).toBe("sugar");
  });
});

describe("stockItemSuggester — الكلمةُ الشائعة لا تربط (٢٢ ديسمبر ٢٠٢٦)", () => {
  const options = [
    { id: "free", nameAr: "حليب فري لاكتوز", aliases: ["المراعي خالي من اللاكتوز 1 لتر"] },
    { id: "nadec", nameAr: "حليب نادك", aliases: ["حليب نادك كامل الدسم 2 لتر"] },
    { id: "cup12", nameAr: "كاسات ١٢ اونص", aliases: ["DW 12oz - The Public House / دبل 12 اونز"] },
    { id: "cup10", nameAr: "كاسات ١٠ اونص", aliases: ["DW 10oz - The Public House / دبل 10 اونز"] },
    { id: "mojito", nameAr: "سيرب موهيتو" },
    { id: "peach", nameAr: "سيرب خوخ" },
    { id: "bag", nameAr: "كيس ورق بني" },
  ];
  it("«المراعي» علامةٌ لا صنف: الكريمةُ ليست حليباً بلا لاكتوز", () => {
    expect(suggestStockItem("كريمة الخفق 1 لتر المراعي", options)).toBeNull();
  });
  it("مقاسُ الكأس يحسم بين اسمين متطابقين", () => {
    expect(suggestStockItem("كاسات 12 اونز دبل", options)?.id).toBe("cup12");
    expect(suggestStockItem("كاسات 10 اونز دبل", options)?.id).toBe("cup10");
    expect(suggestStockItem("كاسات 4 اونز دبل", options)).toBeNull();
  });
  it("واختلافُ الكتابة لا يمنع", () => {
    expect(suggestStockItem("سيرب الموهيتوو 1 لتر", options)?.id).toBe("mojito");
  });
  it("وما قيل إنّه ليس مخزوناً يصدّ ما يشبهه", () => {
    expect(suggestStockItem("كيس ورق زبدة بني", options)?.id).toBe("bag");
    expect(suggestStockItem("كيس ورق زبدة بني", options, ["كيس ورق زبدة رول"])).toBeNull();
  });
});
