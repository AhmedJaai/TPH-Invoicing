import { describe, expect, it } from "vitest";
import { isAbortedViewTransition } from "./view-transition-abort";

describe("isAbortedViewTransition", () => {
  it("الانتقالُ الملغى بإخفاء اللسان أو بالمهلة", () => {
    expect(isAbortedViewTransition({ name: "InvalidStateError", message: "Transition was aborted because of invalid state. Document hidden" })).toBe(true);
    expect(isAbortedViewTransition({ name: "TimeoutError", message: "Transition was aborted because of timeout in DOM update. DOM update timed out" })).toBe(true);
    expect(isAbortedViewTransition({ name: "AbortError", message: "Transition was skipped" })).toBe(true);
  });

  it("كلُّ خطأٍ آخر يبقى", () => {
    expect(isAbortedViewTransition(new TypeError("Failed to fetch"))).toBe(false);
    expect(isAbortedViewTransition({ name: "AbortError", message: "The user aborted a request." })).toBe(false);
    expect(isAbortedViewTransition("Transition was aborted")).toBe(false);
    expect(isAbortedViewTransition(null)).toBe(false);
  });
});
