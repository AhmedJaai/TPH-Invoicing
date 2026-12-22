/**
 * «كم كان على الرفّ من هذا الصنف في ذلك اليوم؟» — لكلّ صنفٍ دفترُه، لا جوابَ واحدٌ للمحلّ كلّه.
 *
 * كانت تكلفةُ المبيعات لا تعرف إلّا صنفاً عُدّ في الجردين معاً، وما نقص من أحدهما خرج من الحساب:
 * بنٌّ جديدٌ لم يكن في جرد أوّل الشهر حُسب ما بقي منه على الرفّ كأنّه بِيع. وقيس الغيابُ على واحدٍ
 * وثلاثين جرداً: ٦١ غياباً، عاد الصنفُ في أربعين منها **بلا شراءٍ بينهما** — فالغيابُ عدٌّ فات، لا نفاد.
 *
 * فالجواب بمراتب، أصدقُها أوّلاً:
 *   ‏COUNTED — عُدّ في ذلك اليوم.
 *   ‏ROLLED  — لم يُعدّ فيه، وعُدّ قبله بأسابيع قليلة: عدُّه ذاك + ما دخل − ما صُرف. تقديرٌ يُقال إنّه تقدير.
 *   ‏NOT_YET — لم يُشترَ ولم يُعدّ إلى ذلك اليوم قطّ: صفرٌ **بدليل**، لا مجهولٌ كُتب صفراً.
 *   ‏`null`  — لا نعرف. يبقى الصنفُ خارج فرق المخزون كما كان.
 *
 * وجُرّب على ٧٨٩ عدّاً حقيقيّاً (أُخفي العدُّ ثمّ قورن): خطأُ «ROLLED» أقلُّ من إخراج الصنف بالخُمس،
 * وانحيازُه أربعُ هللاتٍ لا مئةٌ وخمس عشرة.
 */
import { suspectCountJump } from "./stock-flow";
import { addDays } from "@/lib/riyadh-time";

/** أقدمُ عدٍّ يُبنى عليه التقدير. أطولُ غيابٍ معتادٍ أربعةُ أسابيع. */
export const SHELF_REACH_DAYS = 35;

export type ShelfBasis = "COUNTED" | "ROLLED" | "NOT_YET";

export interface CountPoint { day: string; milli: number }

export interface ShelfHistory {
  /** عدّاتُ الصنف من `اليوم − SHELF_REACH_DAYS`، أيُّها وُجد — ولو كان عدّاً جزئيّاً في وسط الأسبوع. */
  counts: readonly CountPoint[];
  /** أعُرف قبل أوّل يومٍ في `counts` المحمَّلة (شراءً أو عدّاً)؟ — به يُعلم أنّ البداية صفر. */
  seenBefore: boolean;
  /** أوّلُ يومِ شراءٍ له في المدّة المحمَّلة. */
  firstPurchase: string | null;
  /** ما دخل وما خرج بين يومين (شاملَين) بالمِلّي — `null` شراءٌ لا تُعرف كمّيّتُه أو وحدةٌ لا تتحوّل. */
  netMove: (from: string, to: string) => number | null;
}

export interface Shelf {
  milli: number;
  basis: ShelfBasis;
  /** يومُ العدّ الذي بُني عليه، وما عُدّ فيه — `null` لـ`NOT_YET`. */
  countDay: string | null;
  countedMilli: number | null;
  /** عدٌّ لا يُصدَّق استُبعد في الطريق (٨٠ كيلو وهي ٨٠ جراماً) — يُسمّى ليُصحَّح. */
  distrusted: CountPoint | null;
}

/** ما بقي نظريّاً من عدٍّ إلى يوم — والسالبُ صفر: لا رفَّ تحت الصفر. */
function rolled(from: CountPoint, day: string, h: ShelfHistory): number | null {
  if (from.day === day) return from.milli;
  const move = h.netMove(addDays(from.day, 1), day);
  return move === null ? null : Math.max(0, from.milli + move);
}

/**
 * الرفُّ في يوم. `valueOf` قيمةُ الكمّيّة بالهللات — القفزةُ تُشكّ بقيمتها لا بعددها وحده.
 *
 * والعدُّ يُصدَّق إلّا إن قفز عن دفتر الصنف نفسِه قفزةً لا يفسّرها شراء (`suspectCountJump`)؛ فإن
 * **أكّده العدُّ الذي يليه** فهو الصواب والأوّلُ هو الخطأ — كرتونٌ وصل ولم تُسجَّل فاتورتُه.
 */
export function shelfAt(day: string, h: ShelfHistory, valueOf: (milli: number) => number | null): Shelf | null {
  const upTo = [...h.counts].filter((c) => c.day <= day).sort((a, b) => a.day.localeCompare(b.day));
  const jumps = (from: CountPoint, to: CountPoint): boolean => {
    const book = rolled(from, to.day, h);
    if (book === null) return false;
    const [a, b] = [valueOf(book), valueOf(to.milli)];
    return a !== null && b !== null && suspectCountJump(book, to.milli, a, b);
  };

  const bornHere = !h.seenBefore;
  const born = [upTo[0]?.day, h.firstPurchase ?? undefined].filter((d): d is string => d !== undefined).sort()[0];
  if (bornHere && (born === undefined || born > day)) return { milli: 0, basis: "NOT_YET", countDay: null, countedMilli: null, distrusted: null };

  /* صنفٌ وُلد في المدّة يبدأ من صفرٍ معروف — فأوّلُ عدٍّ له يُقاس بما اشتُري، لا يُصدَّق وحده */
  let trusted: CountPoint | null = bornHere && born !== undefined ? { day: addDays(born, -1), milli: 0 } : null;
  let isCount = false;
  let pending: CountPoint | null = null;
  let distrusted: CountPoint | null = null;
  for (const c of upTo) {
    if (trusted && jumps(trusted, c)) {
      if (pending && !jumps(pending, c)) { distrusted = isCount ? trusted : null; trusted = c; isCount = true; pending = null; continue; }
      pending = c;
      distrusted = c;
      continue;
    }
    trusted = c; isCount = true; pending = null;
  }
  if (!trusted || !isCount) return null;
  if (trusted.day === day) return { milli: trusted.milli, basis: "COUNTED", countDay: day, countedMilli: trusted.milli, distrusted };
  if (trusted.day < addDays(day, -SHELF_REACH_DAYS)) return null;
  const milli = rolled(trusted, day, h);
  return milli === null ? null : { milli, basis: "ROLLED", countDay: trusted.day, countedMilli: trusted.milli, distrusted };
}

/** حركةُ صنفٍ في يومٍ واحد: ما دخل موجبٌ وما خرج سالب — و`null` ما لا يُقاس. */
export class DayMoves {
  private readonly byProduct = new Map<string, Map<string, number | null>>();

  add(productId: string, day: string, milli: number | null): void {
    let mine = this.byProduct.get(productId);
    if (!mine) this.byProduct.set(productId, (mine = new Map()));
    const before = mine.get(day);
    mine.set(day, milli === null || before === null ? null : (before ?? 0) + milli);
  }

  /** مجموعُها بين يومين شاملَين — `null` إن كان فيها ما لا يُقاس، وصفرٌ إن لم يتحرّك. */
  net(productId: string, from: string, to: string): number | null {
    let total = 0;
    for (const [day, milli] of this.byProduct.get(productId) ?? []) {
      if (day < from || day > to) continue;
      if (milli === null) return null;
      total += milli;
    }
    return total;
  }
}
