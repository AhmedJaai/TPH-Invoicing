/**
 * نتيجةٌ تبقى ما بقيت القاعدةُ كما كانت — لا ساعةَ تقدّر صلاحيتها ولا وسمَ يُنسى مسحُه.
 *
 * عدّادُ «يحتاج قرارك» يُحسب مع كلّ تحميلٍ للصفحة وكلّ `router.refresh()` بعد فعل: نحو مئةٍ
 * وأربعين استعلاماً و١٫٧ م.ب. ومن يتنقّل بين خمس صفحاتٍ في دقيقة يدفعها خمساً والقاعدةُ لم
 * يتغيّر فيها حرف. فالحسابُ يُحفظ مع **لقطة القاعدة** (`pg_current_snapshot()`) التي أُخذت قبل
 * أن يبدأ: ما دامت اللقطةُ الآن هي هي فلم تُختم معاملةٌ ولم تُلغَ منذ بدأ — فكلُّ استعلامٍ فيه
 * يرى ما يراه الآن، والنتيجةُ هي نتيجةُ إعادة الحساب نفسُها. وأيُّ كتابةٍ تُختم في أيّ جدول
 * تغيّر اللقطة فيُعاد الحساب: الإبطالُ لا يحتاج أن يعرفه أحدٌ من مئةٍ وأربعين باب كتابة.
 *
 * وما يتغيّر بالوقت لا باللقطة (اليوم، و«منذ كم ساعة»، ونوافذُ `now()`) يحدّه `maxAgeMs`
 * ومفتاحُ اليوم. والفشلُ لا يُحفظ: الطلبُ التالي يحاول من جديد.
 */
export interface SnapshotMemoOptions {
  /** لقطةُ القاعدة الآن — نصُّها يكفي للمقارنة. */
  readSnapshot: () => Promise<string>;
  /** ما يتغيّر به الحسابُ بلا كتابة — اليومُ بتوقيت الرياض. */
  dayKey: () => string;
  /** أقصى عمرٍ للنتيجة وإن لم تتغيّر القاعدة. */
  maxAgeMs: number;
  now?: () => number;
}

export function snapshotMemo<T>(load: () => Promise<T>, opts: SnapshotMemoOptions): () => Promise<T> {
  const now = opts.now ?? Date.now;
  let entry: { key: string; at: number; value: Promise<T> } | null = null;
  return async () => {
    /* اللقطةُ قبل الحساب لا بعده: ما يُختم أثناءه يغيّرها، فلا تُحفظ نتيجةٌ أقدمُ من مفتاحها */
    const snapshot = await opts.readSnapshot().catch(() => "");
    /* لقطةٌ لم تُقرأ لا تُطابَق بشيء: يُحسب ولا يُحفظ */
    if (snapshot === "") return load();
    const key = `${snapshot}|${opts.dayKey()}`;
    const t = now();
    if (entry && entry.key === key && t - entry.at < opts.maxAgeMs) return entry.value;
    const value = load();
    const mine = { key, at: t, value };
    entry = mine;
    value.catch(() => {
      if (entry === mine) entry = null;
    });
    return value;
  };
}
