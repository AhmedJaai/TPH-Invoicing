import { beforeEach, describe, expect, it, vi } from "vitest";

const state = { snapshot: "1" };
vi.mock("@/db", () => ({ db: { execute: async () => ({ rows: [{ s: state.snapshot }] }) } }));

import { untilCommit } from "./until-commit";

beforeEach(() => { state.snapshot = "1"; });

describe("untilCommit — ما بقيت القاعدةُ كما كانت", () => {
  it("لا يُعاد الحسابُ حتى تُختم كتابةٌ ما", async () => {
    const load = vi.fn(async (k: string) => ({ k, n: load.mock.calls.length }));
    const read = untilCommit(load);
    expect((await read("2026-12")).n).toBe(1);
    expect((await read("2026-12")).n).toBe(1);
    state.snapshot = "2";
    expect((await read("2026-12")).n).toBe(2);
  });

  it("ولكلّ مفتاحٍ حسابُه", async () => {
    const load = vi.fn(async (k: string) => k);
    const read = untilCommit(load);
    expect([await read("a"), await read("b"), await read("a")]).toEqual(["a", "b", "a"]);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("ومن غيّر نسختَه لا يغيّر ما يراه غيرُه", async () => {
    const read = untilCommit(async () => ({ rows: [3, 1, 2] }));
    (await read()).rows.sort();
    expect((await read()).rows).toEqual([3, 1, 2]);
  });

  it("والأقدمُ استعمالاً يخرج حين تكثر المفاتيح", async () => {
    const load = vi.fn(async (k: string) => k);
    const read = untilCommit(load, { maxKeys: 2 });
    await read("a"); await read("b"); await read("a"); await read("c");
    await read("a");
    expect(load).toHaveBeenCalledTimes(3);
    await read("b");
    expect(load).toHaveBeenCalledTimes(4);
  });
});
