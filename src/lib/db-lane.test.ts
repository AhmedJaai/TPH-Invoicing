import { describe, expect, it } from "vitest";
import { backgroundLimit, createGate, inBackgroundLane, isBackgroundLane } from "./db-lane";

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("مسار الخلفيّة", () => {
  it("يترك للصفحة اتّصالاً واحداً على الأقلّ، ولا يحجز من تجمّعٍ ذي اتّصالٍ واحد", () => {
    expect(backgroundLimit(5)).toBe(4);
    expect(backgroundLimit(2)).toBe(1);
    expect(backgroundLimit(1)).toBe(1);
  });

  it("يرثه كلُّ ما يبدأ داخله، حتى بعد انتظار — ولا يتسرّب خارجه", async () => {
    expect(isBackgroundLane()).toBe(false);
    const seen = await inBackgroundLane(async () => {
      await tick();
      return Promise.all([Promise.resolve().then(isBackgroundLane), (async () => { await tick(); return isBackgroundLane(); })()]);
    });
    expect(seen).toEqual([true, true]);
    expect(isBackgroundLane()).toBe(false);
  });

  it("البوّابةُ لا تتجاوز حدّها، وتُخرج المنتظرين بترتيبهم، وتتحرّر عند الفشل", async () => {
    const gate = createGate(2);
    const order: number[] = [];
    const releases: (() => void)[] = [];
    const job = (n: number, fail = false) => gate.run(() => new Promise<number>((resolve, reject) => {
      order.push(n);
      releases.push(() => (fail ? reject(new Error(`x${n}`)) : resolve(n)));
    }));
    const all = [job(1, true), job(2), job(3), job(4)].map((p) => p.catch((e: Error) => e.message));
    await tick();
    expect(order).toEqual([1, 2]);
    expect(gate.active).toBe(2);
    expect(gate.waiting).toBe(2);
    releases[0]();
    await tick();
    expect(order).toEqual([1, 2, 3]);
    releases[1](); releases[2]();
    await tick();
    releases[3]();
    expect(await Promise.all(all)).toEqual(["x1", 2, 3, 4]);
    expect(gate.active).toBe(0);
  });
});
