import { describe, expect, it } from "vitest";
import { foldHref, isFoldOpen } from "./fold-param";

describe("المطويّاتُ في العنوان", () => {
  it("تُفتح فتبقى بقيّةُ الوسائط، وتُغلق فيزول اسمُها وحده", () => {
    expect(foldHref("/close/vat", { period: "2026-Q3" }, undefined, "sales")).toBe("/close/vat?period=2026-Q3&open=sales#fold-sales");
    expect(foldHref("/close/vat", { period: "2026-Q3" }, "sales", "fees")).toBe("/close/vat?period=2026-Q3&open=sales%2Cfees#fold-fees");
    expect(foldHref("/close/vat", { period: "2026-Q3" }, "sales,fees", "sales")).toBe("/close/vat?period=2026-Q3&open=fees#fold-sales");
    expect(foldHref("/x", {}, "sales", "sales")).toBe("/x#fold-sales");
  });
  it("وما كُتب باليد في العنوان لا يُصدَّق ولا يُردَّد", () => {
    expect(isFoldOpen("sales,<script>", "sales")).toBe(true);
    expect(foldHref("/x", { open: "كذب" }, "<b>,sales", "fees")).toBe("/x?open=sales%2Cfees#fold-fees");
    expect(isFoldOpen(undefined, "sales")).toBe(false);
  });
});
