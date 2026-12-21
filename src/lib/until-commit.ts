/**
 * قراءةٌ ثقيلة تبقى بين الصفحات ما بقيت القاعدةُ كما كانت — `snapshot-memo.ts` بمفتاح.
 *
 * صفحةُ الربح كانت تحسب ثمانيةَ أشهرٍ في كلّ زيارة (مئةٌ وستّةٌ وعشرون استعلاماً)، ثمّ يفتح صاحبُها
 * «الأداء» فتُحسب من جديد، ثمّ يعود فتُحسب ثالثة — والدفاترُ لم يُكتب فيها حرف. فالنتيجةُ تُحفظ مع لقطة
 * القاعدة: أيُّ كتابةٍ تُختم في أيّ جدول تُبطلها، ولا يحتاج أحدٌ أن يتذكّر مسحَ شيء.
 *
 * - لقراءاتٍ بالاتّصال الافتراضيّ وحدها. من مرّر مقبضَ معاملةٍ يرى ما كتبه قبل أن يُختم، فلا يمرّ من هنا.
 * - ما يُعاد نسخةٌ (`structuredClone`): صفحةٌ ترتّب مصفوفةً في مكانها لا تغيّر ما يراه غيرُها.
 * - اللقطةُ تُقرأ مرّةً في الطلب الواحد مهما كثرت القراءات.
 */
import { cache } from "react";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { snapshotMemo } from "./snapshot-memo";
import { todayInRiyadh } from "./riyadh-time";

/** لقطةُ القاعدة الآن — مرّةً لكلّ طلب عرض. خارج العرض (الواجهات، المهامّ) تُقرأ كلَّ مرّة. */
export const databaseSnapshot = cache(async (): Promise<string> =>
  (await db.execute<{ s: string }>(sql`select pg_current_snapshot()::text as s`)).rows[0]?.s ?? "");

export interface UntilCommitOptions {
  /** حدُّ ما يتغيّر بالساعة وحدها. */
  maxAgeMs?: number;
  /** كم مفتاحاً يُحفظ — الأقدمُ استعمالاً يخرج. */
  maxKeys?: number;
}

export function untilCommit<T>(load: (key: string) => Promise<T>, { maxAgeMs = 300_000, maxKeys = 16 }: UntilCommitOptions = {}): (key?: string) => Promise<T> {
  const memos = new Map<string, () => Promise<T>>();
  return async (key = "") => {
    let memo = memos.get(key);
    if (memo) memos.delete(key);
    else memo = snapshotMemo(() => load(key), { readSnapshot: databaseSnapshot, dayKey: () => todayInRiyadh(), maxAgeMs });
    memos.set(key, memo);
    while (memos.size > maxKeys) memos.delete(memos.keys().next().value!);
    return structuredClone(await memo());
  };
}
