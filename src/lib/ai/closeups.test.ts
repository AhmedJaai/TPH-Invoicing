import { describe, expect, it } from "vitest";
import { closeUps, planCloseUps } from "./closeups";

describe("متى تُكبَّر الصورة، وكيف تُقسَم", () => {
  it("إيصالُ مود القهوة (٥١٤×٢٠٠٠): يُكبَّر إلى مقاطعَ متداخلة تغطّيه كلَّه", () => {
    const plan = planCloseUps(514, 2000)!;
    expect(plan.width).toBe(1200);
    const height = Math.round(2000 * (1200 / 514));
    expect(plan.slices.length).toBeGreaterThan(2);
    expect(plan.slices[0].top).toBe(0);
    const last = plan.slices.at(-1)!;
    expect(last.top + last.height).toBe(height);
    for (let i = 1; i < plan.slices.length; i++) {
      const before = plan.slices[i - 1];
      expect(plan.slices[i].top).toBeLessThan(before.top + before.height);
    }
  });

  it("صورةٌ صغيرةٌ تصل النموذجَ كاملةً لا تُقسَم", () => expect(planCloseUps(987, 723)).toBeNull());

  it("وصفحةٌ عالية الدقّة تُقسَم بدقّتها ولا تُكبَّر فوق أصلها", () => {
    const plan = planCloseUps(2400, 3300)!;
    expect(plan.width).toBe(1500);
    expect(plan.slices.length).toBeGreaterThanOrEqual(2);
  });

  it("وقياسٌ لا يُعقَل لا يُخطَّط له", () => {
    expect(planCloseUps(0, 100)).toBeNull();
    expect(planCloseUps(Number.NaN, 100)).toBeNull();
  });
});

describe("المقاطعُ نفسُها", () => {
  it("JPEG بعرضٍ واحد من أعلى الصورة إلى أسفلها", async () => {
    const { default: sharp } = await import("sharp");
    const receipt = await sharp({ create: { width: 500, height: 2000, channels: 3, background: "#ffffff" } }).jpeg().toBuffer();
    const crops = await closeUps(receipt);
    expect(crops.length).toBe(planCloseUps(500, 2000)!.slices.length);
    for (const c of crops) {
      expect(c).toMatchObject({ mimeType: "image/jpeg", width: 1200 });
      expect((await sharp(c.data).metadata()).height).toBe(c.height);
    }
    /* أوّلُ تحميلٍ لمكتبة الصور بطيءٌ والجهازُ مشغول */
  }, 20_000);

  it("وما لا يُفتح يعود بلا مقاطع ولا يرمي — تبقى الصفحةُ كاملة", async () => {
    expect(await closeUps(Buffer.from("ليست صورة"))).toEqual([]);
  });
});
