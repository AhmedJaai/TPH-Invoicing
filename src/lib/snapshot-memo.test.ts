import { describe, expect, it } from "vitest";
import { snapshotMemo } from "./snapshot-memo";

function rig() {
  const state = { snapshot: "10:10:", day: "2026-11-29", t: 0, loads: 0 };
  const get = snapshotMemo(async () => ++state.loads, {
    readSnapshot: async () => state.snapshot,
    dayKey: () => state.day,
    maxAgeMs: 60_000,
    now: () => state.t,
  });
  return { state, get };
}

describe("snapshotMemo — النتيجةُ ما بقيت القاعدةُ كما كانت", () => {
  it("اللقطةُ نفسُها: حسابٌ واحد لطلبين", async () => {
    const { state, get } = rig();
    expect(await get()).toBe(1);
    state.t = 30_000;
    expect(await get()).toBe(1);
    expect(state.loads).toBe(1);
  });

  it("كتابةٌ خُتمت (تغيّرت اللقطة): يُعاد الحساب", async () => {
    const { state, get } = rig();
    await get();
    state.snapshot = "11:11:";
    expect(await get()).toBe(2);
  });

  it("معاملةٌ كانت جاريةً فخُتمت — قائمةُ الجاري تتغيّر فيُعاد", async () => {
    const { state, get } = rig();
    state.snapshot = "10:12:10";
    await get();
    state.snapshot = "11:12:";
    expect(await get()).toBe(2);
  });

  it("يومٌ جديد أو مضيُّ الحدّ: يُعاد وإن لم يُكتب شيء", async () => {
    const { state, get } = rig();
    await get();
    state.day = "2026-11-30";
    expect(await get()).toBe(2);
    state.t = 60_000;
    expect(await get()).toBe(3);
  });

  it("طلبان معاً على لقطةٍ واحدة: حسابٌ واحد", async () => {
    const { state, get } = rig();
    const [a, b] = await Promise.all([get(), get()]);
    expect([a, b, state.loads]).toEqual([1, 1, 1]);
  });

  it("لقطةٌ لم تُقرأ: يُحسب ولا يُحفظ", async () => {
    const { state, get } = rig();
    state.snapshot = "";
    await get();
    await get();
    expect(state.loads).toBe(2);
  });

  it("الفشلُ لا يُحفظ", async () => {
    let n = 0;
    const get = snapshotMemo(async () => {
      n++;
      if (n === 1) throw new Error("انقطع");
      return n;
    }, { readSnapshot: async () => "1:1:", dayKey: () => "d", maxAgeMs: 60_000, now: () => 0 });
    await expect(get()).rejects.toThrow("انقطع");
    expect(await get()).toBe(2);
  });
});
