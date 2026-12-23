import { describe, expect, it } from "vitest";
import { buildPurchaseAlerts, overdueAlerts, PURCHASE_ALERT_KINDS, PURCHASE_ALERT_TEXT, routePurchaseAlerts, type PurchaseAlertFacts, type PurchaseAlertState } from "./purchase-alerts";
import { foodicsCostKey, priceRiseKey, signalPrefix, statementMissingKey } from "./signal-decisions";

const TODAY = "2026-12-22";
const none: PurchaseAlertFacts = { priceMoves: [], foodicsDiffers: [], foodicsOnly: [], notInFoodics: [], staleCosts: [], pastEmpty: [], statementMissing: [], noFile: [], proformas: [], settledPaper: new Set() };
const build = (f: Partial<PurchaseAlertFacts>) => buildPurchaseAlerts({ ...none, ...f }, TODAY);
const invoice = (id: string, day: string) => ({ key: `foodics-purchase:inv-${id}`, invoiceId: id, supplierName: "مخبز", invoiceNumber: `INV-${id}`, totalMinor: 7_360, day });
const move = { key: priceRiseKey("s1", "علب برجر", 21_500), itemName: "علب برجر", supplierName: "تغليف", fromMinor: 15_000, toMinor: 21_500 };
const state = (over: Partial<PurchaseAlertState> & { alertId: string }): PurchaseAlertState => ({ firstSeenOn: "2026-12-20", answer: null, note: null, answeredOn: null, answeredBy: null, ...over });

const milk = { productId: "0b5c1d9e-1111-4222-8333-944455556666", name: "حليب", baseUnit: "L" as const, countDay: "2026-12-10", countedMilli: 21_000, beyondMilli: 18_000, days: 4, last: { day: "2026-12-09", supplierName: "الألبان", rhythmDays: 6 } };

describe("buildPurchaseAlerts — كلُّ نوعٍ بما يكفي لعلاجه", () => {
  it("يكتب السعرين والرقمين بالهللات الصحيحة، ولكلّ نوعٍ عنوانُه وفعلُه", () => {
    const [price] = build({ priceMoves: [move] });
    expect(price).toMatchObject({ kind: "PRICE_RISE", title: "علب برجر", signalKey: move.key });
    expect(price.detail).toBe("تغليف · كان 150.00 وصار 215.00 ريال، زاد 43٪");
    const [differs] = build({ foodicsDiffers: [{ key: "foodics-purchase:p1", supplierName: "مخبز", invoiceNumber: "9", foodicsMinor: 10_000, invoiceMinor: 11_500 }] });
    expect(differs.detail).toBe("في فودكس 100.00 ريال · في الفاتورة 115.00 ريال");
    for (const k of PURCHASE_ALERT_KINDS) for (const v of [PURCHASE_ALERT_TEXT[k].heading, PURCHASE_ALERT_TEXT[k].todo, PURCHASE_ALERT_TEXT[k].done]) expect(v.length).toBeGreaterThan(3);
  });

  it("فاتورةُ اليوم والأمس لا يُسأل عنها بعد — يومان لإدخالها", () => {
    expect(build({ notInFoodics: [invoice("a", "2026-12-21"), invoice("b", "2026-12-20")] }).map((a) => a.title)).toEqual(["مخبز · INV-b"]);
  });

  it("فاتورةٌ بلا ورقة تُطلب ورقتُها، ولا يُطلب إدخالُها في فودكس معها", () => {
    const got = build({ notInFoodics: [invoice("a", "2026-10-28")], noFile: [{ invoiceId: "a", supplierName: "مخبز", slug: "bakery", invoiceNumber: "INV-a", totalMinor: 7_360, day: "2026-10-28" }] });
    expect(got.map((a) => a.kind)).toEqual(["NO_FILE"]);
    /* «محلول» عن الفاتورة لا عن السؤال: كانت تعود فوراً «لم تدخل فودكس» */
    expect(build({ settledPaper: new Set(["no-file:a"]), notInFoodics: [invoice("a", "2026-10-28")], noFile: [{ invoiceId: "a", supplierName: "مخبز", slug: "bakery", invoiceNumber: "INV-a", totalMinor: 7_360, day: "2026-10-28" }] })).toEqual([]);
  });

  it("صنفٌ يُباع ورفُّه فارغ: يُقال آخرُ عدٍّ وآخرُ شراء، وعدٌّ جديد سؤالٌ جديد", () => {
    const [a] = build({ pastEmpty: [milk] });
    expect(a).toMatchObject({ kind: "SOLD_PAST_EMPTY", title: "حليب", href: `/inventory/items/${milk.productId}` });
    expect(a.detail).toContain("الألبان");
    expect(build({ pastEmpty: [{ ...milk, countDay: "2026-12-17" }] })[0].id).not.toBe(a.id);
  });

  it("رقمٌ أُدخل خطأً في فودكس: يُقال رقمُ فاتورتنا المشابهة لا «اطلبها»", () => {
    const [a] = build({ foodicsOnly: [{ key: "foodics-purchase:p2", supplierName: "أفال", invoiceNumber: "16608", totalMinor: 5_000, day: "2026-12-10", nearInvoiceNumber: "INV03176" }] });
    expect(a.detail).toContain("INV03176");
    expect(a.detail).toContain("صحّح الرقم في فودكس");
  });

  it("المعرّفُ يقبله قيدُ القاعدة (131)، ومفتاحُ الإسكات يقبله مسارُه", () => {
    const got = build({
      priceMoves: [move], notInFoodics: [invoice("a", "2026-12-01")],
      foodicsDiffers: [{ key: "foodics-purchase:p1", supplierName: "س", invoiceNumber: "9", foodicsMinor: 1, invoiceMinor: 2 }],
      foodicsOnly: [{ key: "foodics-purchase:p2", supplierName: "س", invoiceNumber: null, totalMinor: 1, day: "2026-12-01", nearInvoiceNumber: null }],
      staleCosts: [{ key: foodicsCostKey("p", 18_750, 16_875), productId: "p", name: "كاسات", packUnit: "كرتون", foodicsMinor: 18_750, invoiceMinor: 16_875, monthlyMinor: 12_694 }],
      pastEmpty: [milk],
      statementMissing: [{ key: statementMissingKey("مورّد بمسافات طويلة جدّاً في اسمه", "فاتورة رقم 12/أ", "2026-12-01", 5_000), supplierName: "س", slug: "x", ref: "12/أ", day: "2026-12-01", amountMinor: 5_000, unclear: true }],
      noFile: [{ invoiceId: "c0ffee", supplierName: "س", slug: "x", invoiceNumber: "1", totalMinor: 1, day: "2026-12-01" }],
      proformas: [{ documentId: "d0c", supplierName: "س", supplierSlug: "x", number: null, periodMonth: null }],
    });
    expect(new Set(got.map((a) => a.kind)).size).toBe(PURCHASE_ALERT_KINDS.length);
    for (const a of got) {
      expect(a.id, a.id).toMatch(/^[A-Z_]{3,24}\/[^\s]{3,200}$/);
      expect(signalPrefix(a.signalKey), a.signalKey).not.toBeNull();
      expect(a.href).toMatch(/^\//);
    }
  });
});

describe("routePurchaseAlerts — ينتظره · عالجه · أعاده", () => {
  const [entry] = build({ notInFoodics: [invoice("a", "2026-12-01")] });
  const [price] = build({ priceMoves: [move] });

  it("بلا جوابٍ ينتظره، و«أعِدها للإدارة» تخرج من عنده بسببها", () => {
    expect(routePurchaseAlerts([entry], [], TODAY)).toMatchObject({ waiting: [{ id: entry.id, waitingSince: null }], done: [], returned: [] });
    const desk = routePurchaseAlerts([entry], [state({ alertId: entry.id, answer: "RETURNED", note: "ليست لنا", answeredOn: "2026-12-21", answeredBy: "موظّف" })], TODAY);
    expect(desk.waiting).toEqual([]);
    expect(desk.returned[0]).toMatchObject({ note: "ليست لنا", answeredBy: "موظّف" });
  });

  it("«أدخلتها» تُصدَّق ثلاثة أيّام؛ وما زالت غائبة؟ تعود، ومهلتُها من يوم عودتها", () => {
    const at = (day: string) => routePurchaseAlerts([entry], [state({ alertId: entry.id, firstSeenOn: "2026-12-01", answer: "DONE", answeredOn: day })], TODAY);
    expect(at("2026-12-20").done).toHaveLength(1);
    const back = at("2026-12-19");
    expect(back.waiting[0]).toMatchObject({ cameBack: true, waitingSince: "2026-12-22" });
    expect(overdueAlerts(back, TODAY)).toEqual([]);
  });

  it("«كلّمت المورّد» لا تعود بمرور الوقت — وارتفاعٌ جديد تنبيهٌ جديد", () => {
    const answered = state({ alertId: price.id, answer: "DONE", answeredOn: "2026-09-01" });
    expect(routePurchaseAlerts([price], [answered], TODAY).done).toHaveLength(1);
    const [again] = build({ priceMoves: [{ ...move, key: priceRiseKey("s1", "علب برجر", 23_000), toMinor: 23_000 }] });
    expect(routePurchaseAlerts([again], [answered], TODAY).waiting).toHaveLength(1);
    const [cheaper] = build({ priceMoves: [{ ...move, key: priceRiseKey("s1", "علب برجر", 21_000), toMinor: 21_000 }] });
    expect(routePurchaseAlerts([cheaper], [answered], TODAY).done).toHaveLength(1);
  });

  it("أسبوعٌ عنده بلا جواب يُقال لصاحب المقهى — وما لم يصله بعدُ لا يُعدّ إهمالاً", () => {
    const seen = (day: string) => overdueAlerts(routePurchaseAlerts([entry], [state({ alertId: entry.id, firstSeenOn: day })], TODAY), TODAY).length;
    expect([seen("2026-12-16"), seen("2026-12-15")]).toEqual([0, 1]);
    expect(overdueAlerts(routePurchaseAlerts([entry], [], TODAY), TODAY)).toEqual([]);
  });
});
