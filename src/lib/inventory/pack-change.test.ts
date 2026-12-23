import { describe, expect, it } from "vitest";
import { packFromCounts, packTotal } from "./pack-change";

const pack = (packs: number, content: number) => ({ packSizeMilli: packs * 1000, contentMilli: content * 1000 });

describe("تغيّر حجمُ العبوة", () => {
  it("ما في الوحدة كلُّه: كرتونٌ من اثني عشر لتراً، وكرتونٌ من خمسمئة حبّة", () => {
    expect(packTotal(pack(12, 1000))).toBe(12_000_000);
    expect(packTotal(pack(1, 500))).toBe(500_000);
  });
  it("الجردُ يقول كم كان فيها: الناقصُ مقسوماً على الكراتين القديمة", () => {
    /* ١٢ كرتوناً حُسبت ٥٠٠، وناقصُ الرفّ ٢٬٠٤٨ حبّة */
    expect(packFromCounts(500_000, 2_048_000, 12_000)).toBe(329_333);
  });
  it("ولا يقول شيئاً بلا نقص، أو بنقصٍ يُفسّره الهدر، أو بأكثر ممّا تحمله العبوة", () => {
    expect(packFromCounts(500_000, -10_000, 12_000)).toBeNull();
    expect(packFromCounts(500_000, 300_000, 12_000)).toBeNull();
    expect(packFromCounts(500_000, 5_900_000, 12_000)).toBeNull();
    expect(packFromCounts(500_000, 2_048_000, 0)).toBeNull();
  });
});
