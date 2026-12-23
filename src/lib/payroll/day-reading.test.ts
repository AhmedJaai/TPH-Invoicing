import { describe, expect, it } from "vitest";
import { dayForIn, nextKind, repeatOf, type DayShift } from "./attendance";
import { askable, dayClosesAt, readDay, saidInstant, type DayMark } from "./day-reading";

const D = "2026-12-19";
const at = (clock: string, day = D) => new Date(`${day}T${clock}:00+03:00`);
const mark = (kind: "IN" | "OUT", clock: string, over: Partial<DayMark> & { day?: string } = {}): DayMark => ({ kind, at: at(clock, over.day), review: over.review ?? null, said: over.said ?? false });
const evening: DayShift = { off: false, start: "16:00", minutes: 360, source: "BASE" }; // 4 م – 10 م
const night: DayShift = { off: false, start: "18:00", minutes: 540, source: "BASE" }; // 6 م – 3 ص
const next = "2026-12-20";

describe("readDay — ما وقع فعلاً في ديسمبر ٢٠٢٦ وألغاه المالك بيده", () => {
  it("حضورٌ وانصرافٌ في الدقيقة نفسها آخرَ الدوام: نسي حضوره، لا متأخّرٌ ٣٦٠ دقيقة", () => {
    const r = readDay(D, evening, [mark("IN", "22:00"), mark("OUT", "22:00")]);
    expect([r.lateMinutes, r.earlyMinutes, r.missing, r.arrivedAt]).toEqual([0, 0, "IN", null]);
    expect(r.leftAt).toEqual(at("22:00"));
  });
  it("انصرافٌ ثمّ حضورٌ أوّلَ الدوام: أعاد التسجيلَ بموقعه، لا منصرفٌ قبل ٥٤٠ دقيقة", () => {
    const r = readDay(D, night, [mark("IN", "17:41", { review: "REJECTED" }), mark("OUT", "17:57"), mark("IN", "17:57")]);
    expect([r.lateMinutes, r.earlyMinutes, r.missing]).toEqual([0, 0, "OUT"]);
  });
  it("جاء أبكر بنصف ساعة وانصرف أبكر بها: أتمّ ساعاته فلا خصم", () => {
    const r = readDay(D, { off: false, start: "16:00", minutes: 540, source: "BASE" }, [mark("IN", "15:31"), mark("OUT", "00:31", { day: next })]);
    expect([r.lateMinutes, r.earlyMinutes, r.offsetMinutes, r.missing]).toEqual([0, 0, 29, null]);
  });
  it("وجاء أبكر بعشرين وانصرف أبكر بخمسين: ثلاثون لم يعملها وحدها", () => {
    const r = readDay(D, evening, [mark("IN", "15:40"), mark("OUT", "21:10")]);
    expect([r.earlyMinutes, r.offsetMinutes]).toEqual([30, 20]);
  });
  it("أوّلُ حضورٍ بعد نهاية الدوام المكتوب: دوامٌ غيرُه، لا تأخيرٌ بطول الدوام", () => {
    const morning: DayShift = { off: false, start: "07:00", minutes: 540, source: "BASE" };
    const r = readDay(D, morning, [mark("IN", "17:52")]);
    expect([r.lateMinutes, r.otherShift]).toEqual([0, true]);
  });
});

describe("readDay — الخصمُ الصحيح يبقى", () => {
  it("متأخّرٌ ٢٠ ومنصرفٌ قبل النهاية ٣٠: الاثنان كما هما", () => {
    const r = readDay(D, evening, [mark("IN", "16:20"), mark("OUT", "21:30")]);
    expect([r.lateMinutes, r.earlyMinutes, r.missing]).toEqual([20, 30, null]);
  });
  it("البقاءُ بعد الدوام لا يمحو التأخير", () => {
    const r = readDay(D, evening, [mark("IN", "16:20"), mark("OUT", "22:40")]);
    expect([r.lateMinutes, r.earlyMinutes]).toEqual([20, 0]);
  });
  it("حضورٌ بلا انصراف: التأخيرُ يُحسب والانصرافُ يُسأل عنه", () => {
    expect(readDay(D, evening, [mark("IN", "16:20")])).toMatchObject({ lateMinutes: 20, earlyMinutes: 0, missing: "OUT" });
  });
  it("متأخّرٌ ثلاث ساعات وما زال يعمل: متأخّر، لا ناسٍ", () => {
    expect(readDay(D, evening, [mark("IN", "19:30")])).toMatchObject({ lateMinutes: 210, missing: "OUT", otherShift: false });
    expect(readDay(D, evening, [mark("IN", "19:30"), mark("OUT", "22:00")])).toMatchObject({ lateMinutes: 210, earlyMinutes: 0, missing: null });
  });
  it("انصرف قبل ساعتين ثمّ ضُغط «حضور» في دقيقته: الانصرافُ قائم", () => {
    expect(readDay(D, evening, [mark("IN", "16:00"), mark("OUT", "20:00"), mark("IN", "20:01")])).toMatchObject({ earlyMinutes: 120, missing: null });
  });
  it("خرج وعاد: آخرُ انصرافٍ هو المحسوب", () => {
    expect(readDay(D, evening, [mark("IN", "16:00"), mark("OUT", "18:00"), mark("IN", "18:40"), mark("OUT", "22:00")])).toMatchObject({ earlyMinutes: 0, missing: null });
  });
  it("«حضور» وحده عند نهاية الدوام: ضغطه بدل «انصراف»", () => {
    expect(readDay(D, evening, [mark("IN", "21:58")])).toMatchObject({ lateMinutes: 0, missing: "IN" });
  });
  it("يومُ راحةٍ وبلا وقت دوام: لا يُحسب شيء", () => {
    expect(readDay(D, { off: true }, [mark("IN", "16:00")])).toMatchObject({ lateMinutes: 0, earlyMinutes: 0, missing: "OUT" });
    expect(readDay(D, { off: false, start: null, minutes: 480, source: "BASE" }, [mark("IN", "16:00"), mark("OUT", "17:00")])).toMatchObject({ earlyMinutes: 0, missing: null });
    expect(readDay(D, evening, [])).toMatchObject({ arrivedAt: null, missing: null });
  });
  it("بلا حضورٍ أصلاً: انصرافٌ لا يُحسب مبكّراً", () => {
    expect(readDay(D, evening, [mark("OUT", "20:00")])).toMatchObject({ earlyMinutes: 0, missing: "IN" });
  });
});

describe("readDay — ما قاله الموظّف", () => {
  const phone = [mark("IN", "22:00"), mark("OUT", "22:00")];
  it("«حضرتُ ٤:٢٠» لا يُسقط شيئاً ولا يُثبت حتى يُقبل، فإن قُبل حُسب به", () => {
    expect(readDay(D, evening, [...phone, mark("IN", "16:20", { said: true })])).toMatchObject({ lateMinutes: 0, missing: "IN" });
    expect(readDay(D, evening, [...phone, mark("IN", "16:20", { said: true, review: "ACCEPTED" })])).toMatchObject({ lateMinutes: 20, earlyMinutes: 0, missing: null });
  });
  it("وإن رُدّ حُكم بما سجّله جوالُه", () => {
    expect(readDay(D, evening, [...phone, mark("IN", "16:00", { said: true, review: "REJECTED" })])).toMatchObject({ lateMinutes: 360 });
  });
  it("«انصرفتُ ٩» يُحسب عليه، و«انصرفتُ في نهاية دوامي» لا يخصم شيئاً", () => {
    expect(readDay(D, evening, [mark("IN", "16:00"), mark("OUT", "21:00", { said: true })])).toMatchObject({ earlyMinutes: 60, missing: null });
    expect(readDay(D, evening, [mark("IN", "16:00"), mark("OUT", "22:00", { said: true })])).toMatchObject({ earlyMinutes: 0, missing: null });
  });
});

describe("dayForIn — «حضور» آخرَ دوام الليل لأمس", () => {
  const shifts = (d: string): DayShift => (d === "2026-12-10" ? { off: true } : night);
  it("٢:٥٨ صباحاً قبل نهاية دوام أمس بدقيقتين", () => {
    expect(dayForIn(at("02:58", next), shifts)).toBe(D);
    expect(dayForIn(at("03:20", next), shifts)).toBe(D);
  });
  it("ومن دوامُه الصباح قريباً فهو ليومه، وبعد الظهر ليومه", () => {
    expect(dayForIn(at("02:58", next), (d) => (d === next ? { off: false, start: "05:00", minutes: 540, source: "DAY" } : night))).toBe(next);
    expect(dayForIn(at("17:50", next), shifts)).toBe(next);
    expect(dayForIn(at("02:58", "2026-12-11"), shifts)).toBe("2026-12-11");
    expect(dayForIn(at("02:58", next))).toBe(next);
  });
});

describe("repeatOf · nextKind", () => {
  const last = { kind: "IN" as const, at: at("17:41"), day: D };
  it("بلا موقعٍ ثمّ بموقعه في المقهى: يُكتب، ولو في الدقيقة نفسها", () => {
    expect(repeatOf({ ...last, trusted: false }, "IN", at("17:57"), { trustedNow: true })).toBeNull();
    expect(repeatOf({ ...last, trusted: false }, "IN", at("17:42"), { trustedNow: true })).toBeNull();
    expect(repeatOf({ ...last, trusted: false }, "IN", at("17:57"), { trustedNow: false })).toBe("ALREADY_IN");
    expect(repeatOf({ ...last, trusted: true }, "IN", at("17:57"), { trustedNow: true })).toBe("ALREADY_IN");
  });
  it("«حضور» بعد منتصف الليل وهو في دوامه: مسجّلٌ من قبل", () => {
    expect(repeatOf({ ...last, trusted: true }, "IN", at("02:58", next), { trustedNow: true, day: D })).toBe("ALREADY_IN");
  });
  it("من نسي انصرافَ الليل وجاء صباحاً يُقترح عليه «حضور»", () => {
    expect(nextKind(last, at("08:00", next), at("07:00", next))).toBe("IN");
    expect(nextKind(last, at("02:58", next), at("07:00", next))).toBe("OUT");
    expect(nextKind(last, at("08:00", next))).toBe("OUT");
  });
});

describe("dayClosesAt · askable · saidInstant", () => {
  it("بعد نهاية الدوام بأربع ساعات، ودوامُ الليل يُغلق في الغد", () => {
    expect(dayClosesAt(D, evening, at("16:00"))).toEqual(at("02:00", next));
    expect(dayClosesAt(D, night, at("18:00"))).toEqual(at("07:00", next));
    expect(dayClosesAt(D, { off: true }, at("16:00"))).toEqual(at("12:00", next));
    /* جاء بعد نهاية المكتوب: ما زال يعمل، فلا يُسأل فورَ حضوره */
    expect(dayClosesAt(D, { off: false, start: "07:00", minutes: 540, source: "BASE" }, at("17:52"))).toEqual(at("13:52", next));
  });
  it("لا يُسأل عن انصرافه وهو في دوامه، ويُسأل عن حضوره المنسيّ في لحظته", () => {
    const working = readDay(D, evening, [mark("IN", "16:00")]);
    expect(askable(working, D, evening, at("23:30"))).toBeNull();
    expect(askable(working, D, evening, at("02:00", next))).toBe("OUT");
    expect(askable(readDay(D, evening, [mark("IN", "22:00"), mark("OUT", "22:00")]), D, evening, at("22:01"))).toBe("IN");
    expect(askable(readDay(D, evening, [mark("IN", "16:00"), mark("OUT", "22:00")]), D, evening, at("02:00", next))).toBeNull();
  });
  it("«انصرفتُ ٢:٠٠» لمن حضر في غير دوامه: بعد حضوره", () => {
    expect(saidInstant(D, { off: false, start: "07:00", minutes: 540, source: "BASE" }, "08:00", at("17:52"))).toEqual(at("08:00", next));
  });
  it("٣:٠٠ صباحاً لدوام الليل في الغد، و٣:٣٠ عصراً في يومه", () => {
    expect(saidInstant(D, night, "03:00")).toEqual(at("03:00", next));
    expect(saidInstant(D, evening, "15:30")).toEqual(at("15:30"));
    expect(saidInstant(D, evening, "25:00")).toBeNull();
  });
});
