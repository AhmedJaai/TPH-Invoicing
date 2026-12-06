import { describe, expect, it } from "vitest";
import { BlockedError, reviewForArchive } from "./validation.service";

/*
  الخادمُ يمنع «غير محدّد» ولو أرسل متصفّحٌ قديمٌ ما تمنعه البطاقة الجديدة: بلا نوعٍ لا فاتورةَ
  تُقيَّد، والملفُّ يُؤرشف والشاشةُ تقول «أُرشف» (وكالة شباك، ٦ ديسمبر ٢٠٢٦).
  يُردّ قبل أيّ قراءةٍ من القاعدة، فلا يحتاج اتصالاً.
*/
describe("بوّابة الأرشفة — نوعٌ لم يُعرف", () => {
  it("ترفض غير المحدّد ولو كُتبت كلُّ بيانات الفاتورة", async () => {
    await expect(
      reviewForArchive({
        documentKind: "UNKNOWN",
        invoiceNumber: "85",
        invoiceDate: "2026-12-06",
        totalMinor: 431_250,
        vatMinor: 56_250,
      }),
    ).rejects.toBeInstanceOf(BlockedError);
  });

  it("وتقول لصاحبها ما يفعل: اختر النوع", async () => {
    const e = await reviewForArchive({ documentKind: "UNKNOWN" }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(BlockedError);
    expect((e as BlockedError).blockers[0]).toContain("نوع المستند");
  });
});
