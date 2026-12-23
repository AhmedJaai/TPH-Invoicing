import { describe, expect, it } from "vitest";
import type { StaffShift } from "./hour-worth";
import { MIN_REST_MINUTES, moveAdvice, type Demand } from "./shift-move";

const WEEK = [0, 1, 2, 3, 4, 5, 6];
const every = (employeeId: string, startMinute: number, minutes = 540, days = WEEK): StaffShift[] =>
  days.map((weekday) => ({ employeeId, weekday, startMinute, minutes }));
/** طلباتُ كلّ ساعةٍ من الثامنة صباحاً إلى الثانية ليلاً، بأجزاء المئة. */
const demand = (at: (slot: number, weekday: number) => number): Demand[] =>
  WEEK.flatMap((weekday) => Array.from({ length: 18 }, (_, k) => ({ weekday, slot: k + 8, ordersCenti: at(k + 8, weekday) })));

const opener = every("opener", 8 * 60);
const closer = every("closer", 17 * 60);

describe("النقلةُ التي تنفع", () => {
  it("موظّفٌ في نهارٍ هادئ والمساءُ مزدحم: يُنقل إلى المساء، ويُقال ما يخفّ وما يثقل", () => {
    const busyNight = demand((slot) => (slot >= 18 && slot < 25 ? 1_200 : 100));
    const a = moveAdvice(busyNight, [...opener, ...closer, ...every("idle", 9 * 60)]);
    const m = a?.moves[0];
    expect(m?.employeeId).toBe("idle");
    expect(m?.toStart).toBe(16 * 60);
    expect(m?.weekdays).toHaveLength(7);
    expect(m?.gains).toMatchObject({ fromSlot: 18, toSlot: 25 });
    expect(m && m.gains && m.gains.afterCenti * 2).toBe(m?.gains?.beforeCenti);
    expect(m?.gives).toMatchObject({ beforeCenti: 50, afterCenti: 100 });
    expect(a?.bestBp).toBe(m?.reliefBp);
  });

  it("دوامٌ على قدر الزحام: لا نقلة، وأنفعُ ما جُرّب يُقال", () => {
    const flat = demand(() => 300);
    const a = moveAdvice(flat, [...opener, ...closer, ...every("mid", 13 * 60)]);
    expect(a?.moves).toEqual([]);
    expect(a?.bestBp).toBeGreaterThanOrEqual(0);
    expect(a?.bestBp).toBeLessThan(500);
  });

  it("لا تُترك ساعةٌ بلا أحد ولو كان الزحامُ في غيرها", () => {
    const busyNight = demand((slot) => (slot >= 18 ? 1_200 : 100));
    for (const m of moveAdvice(busyNight, [...opener, ...closer])?.moves ?? []) expect(m.employeeId).not.toBe("opener");
  });

  it("دقيقةٌ زائدة في دوام من يغلق لا تجعل الواحدَ أقلَّ من واحد", () => {
    const busyNoon = demand((slot) => (slot >= 10 && slot < 17 ? 1_200 : 100));
    /* تنتهي وارديتُه الواحدةَ ودقيقة: في الواحدة واحدٌ وستّون دقيقةً، وبعد نقله ستّون — وهي موظّفٌ كامل */
    const a = moveAdvice(busyNoon, [...opener, ...closer, ...every("early", 16 * 60, 541)]);
    expect(a?.moves[0]?.employeeId).toBe("early");
    expect(a?.moves[0]?.toStart).toBeLessThan(12 * 60);
  });

  it("أيّامٌ لا راحةَ كافيةً حولها تسقط من النقلة", () => {
    /* يعمل مساءً إلى الثانية ليلاً يومَي الخميس والجمعة بوقتٍ آخر، فلا يبدأ الجمعةَ ولا السبتَ صباحاً */
    const mine = [...every("both", 16 * 60, 540, [6, 0, 1, 2, 3]), ...every("both", 18 * 60, 480, [4, 5])];
    const busyMorning = demand((slot, w) => (w !== 4 && w !== 5 && slot < 16 ? 1_200 : 100));
    const m = moveAdvice(busyMorning, [...opener, ...closer, ...mine])?.moves.find((x) => x.employeeId === "both");
    expect(m).toBeDefined();
    const start = (w: number) => (m?.weekdays.includes(w) ? m.toStart : mine.find((s) => s.weekday === w)?.startMinute ?? 0);
    const end = (w: number) => start(w) + (mine.find((s) => s.weekday === w)?.minutes ?? 0);
    for (const w of WEEK) expect(start((w + 1) % 7) + 1_440 - end(w)).toBeGreaterThanOrEqual(MIN_REST_MINUTES);
    expect(m?.weekdays).not.toContain(6);
  });

  it("بلا دوامٍ أو بلا طلب: لا جواب", () => {
    expect(moveAdvice(demand(() => 300), [])).toBeNull();
    expect(moveAdvice(demand(() => 0), opener)).toBeNull();
  });
});
