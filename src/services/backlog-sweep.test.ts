import { describe, expect, it, vi } from "vitest";

vi.mock("./auto-process.service", () => ({ isAutoPaused: vi.fn(async () => true) }));

import { runBacklogSweep } from "./backlog-sweep.service";

/*
  «أعده إلى المراجعة» يطلب بعده كنسَ ما اجتمعت شروطه. كان يُطلب كضغطةٍ بيد
  فيتجاهل الإيقاف، فيُعتمَد كلُّ ما ينتظر والعملُ الآليّ موقوف.
*/
describe("الكنسُ التابعُ للإعادة يحترم إيقافَ العمل الآليّ", () => {
  const owner = { id: "u", role: "OWNER" as const };
  it("موقوفٌ ← لا يعمل، ويقول السبب", async () => {
    const out = await runBacklogSweep(owner, { background: false, followUp: true });
    expect(out).toMatchObject({ kind: "skipped", reason: "paused" });
  });
  it("والخلفيُّ كذلك", async () => {
    const out = await runBacklogSweep(owner, { background: true });
    expect(out).toMatchObject({ kind: "skipped", reason: "paused" });
  });
});
