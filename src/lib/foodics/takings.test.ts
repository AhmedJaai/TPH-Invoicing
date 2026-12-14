import { describe, expect, it } from "vitest";
import { bankOverAdvice, compareCardTakings, possibleCashDeposit, summariseCash, type BankBatchDay, type CardPayment } from "./takings";

/** لحظةٌ بتوقيت الرياض. */
const at = (day: string, time: string) => Date.parse(`${day}T${time}:00+03:00`);
const pay = (day: string, time: string, amountMinor: number): CardPayment => ({ atMs: at(day, time), amountMinor });
const addDay = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const batch = (day: string, settlementMinor: number, byValueDate = false): BankBatchDay => ({ day, settlementMinor, byValueDate });

describe("بطاقاتُ فودكس أمام دفعات البنك", () => {
  it("إقفالٌ آليٌّ عند منتصف الليل: دفعةُ اليوم تحمل بطاقاتِ اليوم الذي قبله", () => {
    const r = compareCardTakings(
      [pay("2026-06-12", "18:00", 500_000), pay("2026-06-12", "23:50", 302_700), pay("2026-06-13", "00:10", 40_000)],
      [batch("2026-06-13", 802_700)],
      "2026-06-30",
    );
    expect(r.batches[0]).toMatchObject({ day: "2026-06-13", foodicsMinor: 802_700, gapMinor: 0, verdict: "AGREES", payments: 2 });
    expect(r.unsettled).toMatchObject({ foodicsMinor: 40_000, payments: 1 });
  });

  it("إقفالٌ بيدٍ يتغيّر كلَّ ليلة: الحدُّ يُبحَث عنه ولا يُفترَض", () => {
    const r = compareCardTakings(
      [
        pay("2026-09-22", "21:00", 100_000), pay("2026-09-23", "01:40", 30_000),
        /* أُقفلت الأولى ٢:١٠ فجراً، والثانية ٣:٠٥ */
        pay("2026-09-23", "02:30", 20_000), pay("2026-09-23", "22:00", 90_000), pay("2026-09-24", "02:50", 15_000),
        pay("2026-09-24", "03:20", 7_000),
      ],
      [batch("2026-09-23", 130_000), batch("2026-09-24", 125_000)],
      "2026-10-09",
    );
    const by = new Map(r.batches.map((b) => [b.day, b]));
    expect(by.get("2026-09-23")).toMatchObject({ gapMinor: 0, verdict: "AGREES", payments: 2 });
    expect(by.get("2026-09-24")).toMatchObject({ gapMinor: 0, verdict: "AGREES", payments: 3 });
    expect(r.unsettled?.foodicsMinor).toBe(7_000);
  });

  it("ما لا موضعَ يساويه فالباقي فرقُ تلك الدفعة — ولا يُعدي جارتَها", () => {
    const r = compareCardTakings(
      [pay("2026-06-12", "20:00", 100_000), pay("2026-06-13", "20:00", 100_000), pay("2026-06-14", "20:00", 100_000)],
      /* دفعةُ الرابع عشر نقصت ٤٠٠ ريال */
      [batch("2026-06-13", 100_000), batch("2026-06-14", 60_000), batch("2026-06-15", 100_000)],
      "2026-06-30",
    );
    const by = new Map(r.batches.map((b) => [b.day, b]));
    expect(by.get("2026-06-13")?.verdict).toBe("AGREES");
    expect(by.get("2026-06-14")).toMatchObject({ gapMinor: 40_000, verdict: "BANK_SHORT" });
    expect(by.get("2026-06-15")?.verdict).toBe("AGREES");
    expect(r.months[0]).toMatchObject({ month: "2026-06", comparedBatches: 3, exactBatches: 2, gapMinor: 40_000, notable: true });
    /* الصفُّ يقول أيّامَ دفعاته — لا يُقرأ مجموعَ الشهر كلّه (أحمد: «الأرقام غلط») */
    /* ودفعةُ اليوم تحمل مبيعاتِ أمس: الشهرُ والأيّامُ بيوم البيع */
    expect(r.months[0]).toMatchObject({ firstDay: "2026-06-12", lastDay: "2026-06-14" });
  });

  it("وصل البنكَ أكثر ممّا سجّله فودكس بطاقةً ← يُقال باتّجاهه", () => {
    const r = compareCardTakings([pay("2026-06-12", "20:00", 100_000)], [batch("2026-06-13", 130_000)], "2026-06-30");
    expect(r.batches[0]).toMatchObject({ gapMinor: -30_000, verdict: "BANK_OVER" });
  });

  it("ليلةٌ لم يُقفَل فيها الجهاز: الدفعةُ التالية تحمل اليومين", () => {
    const r = compareCardTakings(
      [pay("2026-06-11", "20:00", 50_000), pay("2026-06-12", "20:00", 100_000), pay("2026-06-13", "20:00", 70_000)],
      [batch("2026-06-12", 50_000), batch("2026-06-14", 170_000)],
      "2026-06-30",
    );
    expect(r.batches[0]).toMatchObject({ day: "2026-06-14", gapMinor: 0, payments: 2 });
  });

  it("المردودُ على البطاقة يُنقص مقطعَه", () => {
    const r = compareCardTakings(
      [pay("2026-06-12", "20:00", 100_000), pay("2026-06-12", "21:00", -9_400)],
      [batch("2026-06-13", 90_600)],
      "2026-06-30",
    );
    expect(r.batches[0].verdict).toBe("AGREES");
  });

  it("دفعاتُ الأيّام الأخيرة قد لا تكتمل — لا حكمَ ولا تدخل فرقَ الشهر", () => {
    const r = compareCardTakings([pay("2026-06-12", "20:00", 100_000)], [batch("2026-06-13", 80_000)], "2026-06-14");
    expect(r.batches[0].verdict).toBe("RECENT");
    expect(r.months).toEqual([]);
  });

  it("فرقٌ صغير يُعرَض ولا يُسمّى نقصاً", () => {
    const r = compareCardTakings([pay("2026-06-12", "20:00", 100_000)], [batch("2026-06-13", 98_100)], "2026-06-30");
    expect(r.batches[0].verdict).toBe("SMALL_GAP");
  });

  it("ما بِيع قبل أن يبدأ الكشف لا يُحمَّل على أوّل دفعة", () => {
    const r = compareCardTakings(
      [pay("2026-05-05", "20:00", 999_000), pay("2026-06-12", "20:00", 100_000)],
      [batch("2026-06-13", 100_000)],
      "2026-06-30",
    );
    expect(r.batches[0]).toMatchObject({ gapMinor: 0, payments: 1 });
  });

  it("دفعاتٌ قبل أوّل ما قُرئ من فودكس أو بعد آخره: مجهولةٌ لا «فودكس صفر»", () => {
    const r = compareCardTakings(
      [pay("2026-08-20", "20:00", 100_000)],
      [batch("2026-08-10", 400_000), batch("2026-08-21", 100_000), batch("2026-09-15", 300_000)],
      "2026-09-30",
      at("2026-08-22", "09:00"),
    );
    expect(r.batches.map((b) => b.day)).toEqual(["2026-08-21"]);
    expect(r.months[0]).toMatchObject({ comparedBatches: 1, gapMinor: 0 });
  });

  it("النتيجةُ لا تتغيّر بترتيب المدخلات", () => {
    const ps = [pay("2026-06-12", "20:00", 100_000), pay("2026-06-13", "20:00", 70_000)];
    const bs = [batch("2026-06-13", 100_000), batch("2026-06-14", 70_000)];
    expect(compareCardTakings([...ps].reverse(), [...bs].reverse(), "2026-06-30")).toEqual(compareCardTakings(ps, bs, "2026-06-30"));
  });

  /*
    ما قيس على الإنتاج (٣ ديسمبر ٢٠٢٦): الدفعةُ المؤرّخة بيومٍ تُقفَل بين ١١ مساءً و٣ فجراً (تحرّك
    الإقفالُ في ٢٥ نوفمبر من نحو ١١ مساءً إلى ٢:٤٥ فجراً)، والتسويةُ إجماليّةٌ والرسمُ يُخصَم وحده.
    من مايو إلى ٢٦ نوفمبر وسيطُ فرق الدفعة ١١٫٨٨ ريالاً، وكلُّ فرقٍ فوق المئة كان «دخل البنك أكثر».
    ثمّ دفعةُ ٢٧ نوفمبر (بيعُ الخميس ٢٦): ١٦٬٦٥٣٫٨٢ وفودكس ٧٬٥٥٩٫٦٨، منها فيزا ١١٬٣٢٩٫٥٠ وأعلى
    فيزا قبلها ١٬٩٠٨٫٥٠، ونقدُ الليلة ١٧١. وواجهةُ فودكس نفسُها تقول ما في المرآة إلى الهللة.
  */
  const nov = (day: string, sm: number, vc: number): BankBatchDay => ({ day, settlementMinor: sm + vc, byValueDate: false, schemes: { SM: sm, VC: vc } });

  it("الإقفالُ يتحرّك من ١١ مساءً إلى ٢:٤٥ فجراً بين ليلتين — يُوجد ولا فرق", () => {
    const r = compareCardTakings(
      [
        pay("2026-11-24", "20:00", 340_000), pay("2026-11-24", "23:10", 8_017),
        /* بعد إقفال ٢٣:١٤ */
        pay("2026-11-24", "23:20", 40_000), pay("2026-11-25", "21:00", 450_930),
        /* بعد إقفال ١:٥٣ */
        pay("2026-11-26", "02:10", 30_000), pay("2026-11-26", "21:00", 700_000), pay("2026-11-27", "02:40", 25_968),
      ],
      [batch("2026-11-25", 348_017), batch("2026-11-26", 490_930), batch("2026-11-27", 755_968)],
      "2026-12-15",
    );
    expect(r.batches.map((b) => b.verdict)).toEqual(["AGREES", "AGREES", "AGREES"]);
  });

  it("فيزا ٢٦ نوفمبر: الفرقُ أكبر من نقد الليلة كلّه، والشبكةُ غيرُ المعتادة تُسمّى", () => {
    const days = ["2026-11-20", "2026-11-21", "2026-11-22", "2026-11-23", "2026-11-24", "2026-11-25"];
    const pays = days.map((d) => pay(addDay(d, -1), "21:00", 400_000));
    const bank = days.map((d) => nov(d, 310_000, 90_000));
    pays.push(pay("2026-11-26", "21:00", 755_968));
    bank.push({ day: "2026-11-27", settlementMinor: 1_665_382, byValueDate: false, schemes: { SM: 511_532, VC: 1_132_950, MC: 20_900 } });
    const cash = [pay("2026-11-26", "19:00", 17_100)];
    const r = compareCardTakings(pays, bank, "2026-12-15", null, { cash });
    const b = r.batches.find((x) => x.day === "2026-11-27")!;
    expect(b).toMatchObject({ verdict: "BANK_OVER", gapMinor: -909_414, cashMinor: 17_100, overCause: "BEYOND_CASH" });
    expect(b.unusualScheme).toEqual({ code: "VC", amountMinor: 1_132_950, usualMinor: 90_000 });
    expect(bankOverAdvice(b)).toContain("فيزا (VC) وحدها");
    expect(bankOverAdvice(b)).toContain("لم يُسجَّل في فودكس");
    /* الأيّامُ السابقة متطابقة: لا تُسمّى فيها شبكة */
    expect(r.batches.filter((x) => x.day < "2026-11-27").every((x) => x.verdict === "AGREES" && x.unusualScheme === null)).toBe(true);
  });

  it("ردُّ العميل بحوالة يُخصم من دفعة الشبكة التي جاءت به — فلا فرق، ولا تنزاح الليالي التالية", () => {
    const days = ["2026-11-20", "2026-11-21", "2026-11-22", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26"];
    const pays = days.map((d) => pay(addDay(d, -1), "21:00", 400_000));
    const bank = days.map((d) => nov(d, 330_000, 70_000));
    /* الخميس ٢٦: بيعُ الليلة ٦٢٥٬٣٨٢ ثمّ الجمعة ٧٦٩٬٨٩١ — والإقفالُ ٢:٤٥ فجراً */
    pays.push(pay("2026-11-26", "21:00", 625_382), pay("2026-11-27", "02:30", 0), pay("2026-11-27", "21:00", 769_891));
    bank.push(
      { day: "2026-11-27", settlementMinor: 1_665_382, byValueDate: false, schemes: { SM: 511_532, VC: 1_132_950, MC: 20_900 } },
      nov("2026-11-28", 700_000, 69_891),
    );
    const refunds = [{ day: "2026-11-26", amountMinor: 1_040_000 }];
    const r = compareCardTakings(pays, bank, "2026-12-15", null, { refunds });
    const by = new Map(r.batches.map((b) => [b.day, b]));
    expect(by.get("2026-11-27")).toMatchObject({ refundMinor: 1_040_000, gapMinor: 0, verdict: "AGREES" });
    expect(by.get("2026-11-28")).toMatchObject({ refundMinor: 0, gapMinor: 0, verdict: "AGREES" });
    expect(r.months.find((m) => m.month === "2026-11")?.gapMinor).toBe(0);
    /* وبلا الردّ: فرقُ الدفعة كلُّه زيادة */
    expect(compareCardTakings(pays, bank, "2026-12-15").batches.find((b) => b.day === "2026-11-27")?.verdict).toBe("BANK_OVER");
  });

  it("ردٌّ لا دفعةَ زادت بقدره قربه لا يُلصق بدفعة", () => {
    const days = ["2026-11-20", "2026-11-21", "2026-11-22", "2026-11-23", "2026-11-24", "2026-11-25"];
    const r = compareCardTakings(
      days.map((d) => pay(addDay(d, -1), "21:00", 400_000)),
      days.map((d) => nov(d, 330_000, 70_000)),
      "2026-12-15", null,
      { refunds: [{ day: "2026-11-24", amountMinor: 50_000 }] },
    );
    expect(r.batches.every((b) => b.refundMinor === 0 && b.verdict === "AGREES")).toBe(true);
  });

  it("زيادةٌ يكفيها نقدُ الليلة ← «ربما سُجّل نقداً»، ولا تُسمّى شبكةٌ لم تخرج عن عادتها", () => {
    const r = compareCardTakings(
      [pay("2026-11-27", "21:00", 714_191)],
      [{ day: "2026-11-28", settlementMinor: 769_891, byValueDate: false, schemes: { SM: 651_993, VC: 93_150, MC: 24_748 } }],
      "2026-12-15", null,
      { cash: [pay("2026-11-27", "20:00", 60_000)] },
    );
    expect(r.batches[0]).toMatchObject({ gapMinor: -55_700, overCause: "CASH_COVERS", unusualScheme: null });
    expect(bankOverAdvice(r.batches[0])).toContain("سُجّل نقداً");
  });

  it("النقدُ لم يُقرأ ← لا يُقال سببٌ", () => {
    const r = compareCardTakings([pay("2026-06-12", "20:00", 100_000)], [batch("2026-06-13", 130_000)], "2026-06-30");
    expect(r.batches[0]).toMatchObject({ verdict: "BANK_OVER", cashMinor: null, overCause: null });
  });

  it("المطابقةُ لا تخلق مالاً: مجموعُ فروق الدفعات = فودكس − البنك على المدى كلّه", () => {
    const pays = [pay("2026-11-24", "23:10", 8_017), pay("2026-11-25", "01:00", 3_000), pay("2026-11-25", "21:00", 450_930), pay("2026-11-26", "02:00", 777), pay("2026-11-26", "21:00", 700_000)];
    const bank = [batch("2026-11-25", 340_000), batch("2026-11-26", 500_000), batch("2026-11-27", 1_665_382)];
    const r = compareCardTakings(pays, bank, "2026-12-15");
    const used = r.batches.reduce((s, b) => s + b.foodicsMinor, 0);
    expect(r.batches.reduce((s, b) => s + b.gapMinor, 0)).toBe(used - bank.reduce((s, b) => s + b.settlementMinor, 0));
    expect(used + (r.unsettled?.foodicsMinor ?? 0)).toBe(pays.reduce((s, p) => s + p.amountMinor, 0));
  });

  it("فودكس لم يُقرأ بعد ← لا صفوف، لا أصفار", () => {
    expect(compareCardTakings([], [batch("2026-06-13", 1)], "2026-06-20")).toEqual({ batches: [], months: [], unsettled: null });
  });
});

describe("النقدُ شهراً بشهر", () => {
  it("ما قُبض نقداً ولا أثرَ لإيداعه، وما كُتب للإقرار بجانبه", () => {
    const [m] = summariseCash([{ month: "2026-06", cashMinor: 537_019, staffDrinksMinor: 307_500, otherMinor: 0, tillVarianceMinor: -300, bankOtherCreditsMinor: 0, typedForVatMinor: 500_000, tillSpentMinor: 0 }]);
    expect(m.notBankedMinor).toBe(537_019);
    expect(m.vatTypedGapMinor).toBe(37_019);
  });
  it("ما لم يُكتب للإقرار «غير معروف» لا صفر", () => {
    const [m] = summariseCash([{ month: "2026-06", cashMinor: 10, staffDrinksMinor: 0, otherMinor: 0, tillVarianceMinor: null, bankOtherCreditsMinor: 0, typedForVatMinor: null, tillSpentMinor: 0 }]);
    expect(m.vatTypedGapMinor).toBeNull();
  });
});

describe("أين ذهب نقدُ فودكس — ما صُرف من الصندوق يُطرح ممّا لم يدخل البنك", () => {
  it("نقدٌ ٥٠٠ ودخل البنك ١٠٠ وصُرف من الصندوق ٣٠٠ — بلا أثرٍ معروف ١٠٠", () => {
    const [m] = summariseCash([{ month: "2026-11", cashMinor: 50_000, staffDrinksMinor: 0, otherMinor: 0, tillVarianceMinor: null, bankOtherCreditsMinor: 10_000, typedForVatMinor: null, tillSpentMinor: 30_000 }]);
    expect(m.notBankedMinor).toBe(40_000);
    expect(m.untracedMinor).toBe(10_000);
  });
  it("صُرف أكثرُ ممّا بقي (أُضيف للصندوق من خارجه) — لا يُقال سالباً", () => {
    const [m] = summariseCash([{ month: "2026-11", cashMinor: 10_000, staffDrinksMinor: 0, otherMinor: 0, tillVarianceMinor: null, bankOtherCreditsMinor: 0, typedForVatMinor: null, tillSpentMinor: 15_000 }]);
    expect(m.untracedMinor).toBe(0);
  });
});

describe("possibleCashDeposit — ما يُطرح من «لم يُودَع» (F7)", () => {
  it("ثمنُ بيعٍ وردُّ مورّدٍ وتحويلٌ داخليّ ليست نقدَ صندوق", () => {
    expect(possibleCashDeposit("OTHER_SALES", "حوالة واردة · شراء بضاعة")).toBe(false);
    expect(possibleCashDeposit("SUPPLIER", "استرداد")).toBe(false);
    expect(possibleCashDeposit("INTERNAL", null)).toBe(false);
  });
  it("الإيداعُ النقديّ والصرّافُ يُطرحان أيّاً كان بابه، وما لا يُعرف أصلُه يُطرح", () => {
    expect(possibleCashDeposit("INTERNAL", "ايداع نقدي")).toBe(true);
    expect(possibleCashDeposit("OTHER_SALES", "CASH DEPOSIT ATM 0412")).toBe(true);
    expect(possibleCashDeposit("PERSONAL", "حوالة من أحمد")).toBe(true);
    expect(possibleCashDeposit("UNKNOWN", null, null)).toBe(true);
  });
});
