/**
 * تغيّر حجمُ العبوة؟ — المورّدُ يبيع «كرتوناً» بالاسم نفسه، وفيه ٣٠٠ حبّةٍ أمس و٥٠٠ اليوم.
 *
 * الفاتورةُ لا تقول ذلك، فيُقرأ ثلاثةَ أخطاءٍ معاً: ارتفاعُ سعرٍ (١٥٠ ← ٢١٥) والحبّةُ نزل ثمنُها، ومشترىً أكثرُ
 * ممّا وصل، ومفقودٌ لم يُشترَ. فالعبوةُ القديمة تُحفظ بيومِ انتهائها (`supplier_pack_history`)، والسعرُ القديم
 * يُساوى بالعبوة الحاليّة قبل أن يُقارَن.
 *
 * وعددُ القديمة يعرفه صاحبُ المقهى لا النظام. لكنّ الجردَ شاهد: ما «فُقد» مقسوماً على الكراتين القديمة هو ما
 * نقص كلَّ كرتون — فيُعرض تقديراً بجانب الحقل ولا يُكتب فيه.
 */
import { MILLI } from "./units";

export interface Pack {
  /** عددُ العبوات في الوحدة، وما في الواحدة — بالمِلّي. */
  packSizeMilli: number;
  contentMilli: number;
}

/** كلُّ ما في الوحدة، بمِلّي وحدة المحتوى. */
export const packTotal = (p: Pack) => Math.round((p.packSizeMilli * p.contentMilli) / MILLI);

/**
 * كم كان في الوحدة القديمة بشهادة الجرد؟ — `lostMilli` الناقصُ على الرفّ منذ البداية والعبوةُ الحاليّة مفترَضةٌ
 * على كلّ الفواتير، و`oldUnitsMilli` كم وحدةً اشتُريت قبل التغيّر. `null` حين لا يقول الجردُ شيئاً: لا نقص، أو
 * نقصٌ دون عُشر الوحدة (هدرٌ لا حجم)، أو أكثرُ ممّا تحمله.
 */
export function packFromCounts(nowTotalMilli: number, lostMilli: number, oldUnitsMilli: number): number | null {
  if (oldUnitsMilli <= 0 || lostMilli <= 0) return null;
  const each = Math.round((lostMilli * MILLI) / oldUnitsMilli);
  return each * 10 >= nowTotalMilli && each * 10 <= nowTotalMilli * 8 ? nowTotalMilli - each : null;
}
