/**
 * «يُباع ورفُّه فارغٌ في الحساب» — ما يُسأل عنه، وبماذا.
 *
 * حليبُ نادك في أوّل نوفمبر ٢٠٢٦: عُدّ ٢١ لتراً في ٢٤ أكتوبر، ويُصرف نحو أربعة لتراتٍ في اليوم، ولا شراءَ مسجَّل
 * حتى ١٠ نوفمبر — والمقهى يبيع اللاتيه كلَّ يوم. فقيل «نفد أو يكاد» خمسةً وعشرين يوماً، والصحيحُ أنّ فاتورةً
 * لم تُصوَّر. ولا يُجزم أيُّ السببين هو: تُقال الوقائع (آخرُ عدّ، وما بيع فوقه، وآخرُ شراءٍ وعادتُه) ويُحسَم أمام الرفّ.
 */
import { DAY, countNounGen } from "@/lib/arabic";
import { readableQuantity } from "@/lib/finance/quantity";
import { soldPastEmpty, type BalanceItem } from "@/lib/finance/stock-balance";
import { formatDay } from "@/lib/riyadh-time";
import type { StoredUnit } from "@/lib/unit-conversion";

export interface PastEmpty {
  productId: string;
  name: string;
  baseUnit: StoredUnit;
  countDay: string;
  countedMilli: number;
  /** ما صُرف فوق المعدود وما اشتُري بعده، وكم يومَ صرفٍ هو. */
  beyondMilli: number;
  days: number;
  /** آخرُ شراءٍ مسجَّل ودورتُه — `null` لا فاتورةَ مربوطة به. */
  last: { day: string; supplierName: string; rhythmDays: number | null } | null;
}

/** الأبعدُ عن الصفر أوّلاً. */
export function findPastEmpty(
  items: readonly Pick<BalanceItem, "productId" | "name" | "baseUnit" | "cover" | "count">[],
  last: ReadonlyMap<string, { day: string; supplierName: string; rhythmDays?: number | null }> = new Map(),
): PastEmpty[] {
  return items.flatMap((x): PastEmpty[] => {
    if (!x.cover || !x.count || !soldPastEmpty(x.cover)) return [];
    const bought = last.get(x.productId);
    return [{
      productId: x.productId, name: x.name.trim(), baseUnit: x.baseUnit, countDay: x.count.day, countedMilli: x.count.milli,
      beyondMilli: x.cover.beyondMilli, days: Math.floor(x.cover.beyondMilli / x.cover.dailyUseMilli),
      last: bought ? { day: bought.day, supplierName: bought.supplierName, rhythmDays: bought.rhythmDays ?? null } : null,
    }];
  }).sort((a, b) => b.days - a.days || a.name.localeCompare(b.name, "ar"));
}

/** آخرُ شراءٍ وعادتُه — القرينةُ التي تفرّق بين فاتورةٍ غابت وعدٍّ نقص. */
export function lastBoughtWords(last: PastEmpty["last"]): string {
  if (!last) return "لا فاتورة شراء مربوطة به";
  const habit = last.rhythmDays === null ? "" : `، وعادةً يُشترى كل ${countNounGen(last.rhythmDays, DAY)}`;
  return `آخر شراء مسجّل ${formatDay(last.day)} من ${last.supplierName}${habit}`;
}

export function pastEmptyWords(x: PastEmpty): string {
  return `آخر عدّ ${formatDay(x.countDay)}: ${readableQuantity(x.countedMilli, x.baseUnit)}. وبيع بعده فوق كل ما كان على الرف ${readableQuantity(x.beyondMilli, x.baseUnit)}، أي بيع نحو ${countNounGen(x.days, DAY)}. ${lastBoughtWords(x.last)}`;
}
