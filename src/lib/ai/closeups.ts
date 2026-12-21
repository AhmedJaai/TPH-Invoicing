/**
 * مقاطعُ مكبَّرة من صورة الفاتورة — ليقرأ النموذجُ ما في الجدول لا ما بقي منه.
 *
 * المزوّدُ يصغّر كلَّ صورةٍ إلى نحو ١٫٧ مليون نقطة أيّاً كان ما أُرسل. فإيصالُ «مود القهوة»
 * (٦٠٠×٢٠٠٠، حراريٌّ باهت) يصل كلُّ حرفٍ فيه بضعَ نقاط، وتُقرأ أسماؤه تخميناً:
 * «PourMate فلتر مخروطي» ← «Post Mate محروق». فيُقصّ إلى مقاطعَ متداخلة يملأ كلٌّ منها
 * الحصّةَ كلَّها، مكبَّرةً مرفوعةَ التباين — ومعها الصفحةُ كاملةً ليُعرف موضعُ كلّ مقطع.
 */
import { MAX_IMAGE_PIXELS } from "@/lib/file-signature";
import type { EmbeddedImage } from "./pdf-images";

/** ما يبلغ النموذجَ من صورةٍ واحدة — وما فوقه يُصغَّر عنده */
const MODEL_PIXELS = 1_600_000;
/** إيصالٌ لا صفحة: طولُه ضعفُ عرضه فأكثر */
const STRIP_RATIO = 1.9;
const STRIP_WIDTH = 1200;
const PAGE_WIDTH = 1500;
const MAX_ENLARGE = 2.6;
/** تداخلُ المقاطع نسبةً إلى طول الواحد — كي لا يُقصّ سطرٌ عند الحدّ */
const OVERLAP = 0.09;
const MAX_CLOSEUPS = 5;

export interface Slice { top: number; height: number }

/** كيف تُقسَم صورةٌ بهذا القياس — `null` إن كانت تصل النموذجَ كاملةَ الوضوح أصلاً. */
export function planCloseUps(width: number, height: number): { width: number; slices: Slice[] } | null {
  if (!(width > 0) || !(height > 0)) return null;
  const strip = height / width >= STRIP_RATIO;
  const target = strip ? STRIP_WIDTH : PAGE_WIDTH;
  /* الصفحةُ لا تُكبَّر فوق أصلها: التكبيرُ للإيصال الضيّق وحده */
  const scale = strip ? Math.min(MAX_ENLARGE, target / width) : Math.min(1, target / width);
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  /* ما يبلغه المقطعُ من تكبيرٍ على ما تبلغه الصفحةُ كاملةً — ودون ربعٍ زيادةً لا يستحقّ */
  const asWhole = Math.min(1, Math.sqrt(MODEL_PIXELS / (width * height)));
  if (scale < asWhole * 1.25) return null;
  const count = Math.min(MAX_CLOSEUPS, Math.max(1, Math.ceil((w * h * 1.1) / MODEL_PIXELS)));
  const step = h / count;
  const over = count === 1 ? 0 : Math.round(step * OVERLAP);
  const slices = Array.from({ length: count }, (_, i) => {
    const top = Math.max(0, Math.round(step * i) - over);
    const bottom = Math.min(h, Math.round(step * (i + 1)) + over);
    return { top, height: bottom - top };
  });
  return { width: w, slices };
}

/** المقاطعُ من أعلى الصورة إلى أسفلها. لا ترمي: ما تعذّر يعود فارغاً وتبقى الصفحةُ كاملة. */
export async function closeUps(source: Buffer): Promise<EmbeddedImage[]> {
  try {
    const { default: sharp } = await import("sharp");
    const upright = await sharp(source, { limitInputPixels: MAX_IMAGE_PIXELS }).rotate().toBuffer({ resolveWithObject: true });
    const plan = planCloseUps(upright.info.width, upright.info.height);
    if (!plan) return [];
    const { data, info } = await sharp(upright.data)
      .resize({ width: plan.width, kernel: "lanczos3" })
      .grayscale()
      .clahe({ width: 160, height: 160, maxSlope: 2 })
      .sharpen({ sigma: 1 })
      .png()
      .toBuffer({ resolveWithObject: true });
    const out: EmbeddedImage[] = [];
    for (const s of plan.slices) {
      const height = Math.min(s.height, info.height - s.top);
      const jpeg = await sharp(data).extract({ left: 0, top: s.top, width: info.width, height }).jpeg({ quality: 78 }).toBuffer();
      out.push({ data: jpeg, mimeType: "image/jpeg", width: info.width, height });
    }
    return out;
  } catch (e) {
    console.warn("[closeups] تعذّر قصّ مقاطع الصورة:", e instanceof Error ? e.message : String(e));
    return [];
  }
}
