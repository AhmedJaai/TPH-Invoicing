/**
 * بنودُ الفاتورة كما تُعرَض: سبعةَ عشر سطراً «فلتر 02 · 1 × 21» سطرٌ واحد يقول «١٧ سطراً متطابقاً».
 *
 * الكاشيرُ يمرّر العلبةَ على القارئ سبعَ عشرة مرّة فتُطبع سبعةَ عشر سطراً. وهي في القاعدة كما على الورقة —
 * الجمعُ في العرض وحده، ولا يُجمع إلّا ما تطابق صنفُه وكمّيّتُه وسعرُه ومجموعُه وخصمُه.
 */
export interface ViewLine {
  id: string;
  description: string;
  qty: string | null;
  unitPriceMinor: number;
  lineTotalMinor: number;
  discountMinor: number;
}

export interface LineGroup<L extends ViewLine> {
  line: L;
  /** كم سطراً متطابقاً على الورقة. */
  count: number;
  totalMinor: number;
}

/** أقلُّ ما يُجمع: سطران متطابقان قد يكونان قراءةً مكرَّرة، فيُتركان ظاهرين. */
export const MIN_SAME_LINES = 3;

export function groupSameLines<L extends ViewLine>(lines: readonly L[]): LineGroup<L>[] {
  const key = (l: L) => JSON.stringify([l.description, l.qty, l.unitPriceMinor, l.lineTotalMinor, l.discountMinor]);
  const counts = new Map<string, number>();
  for (const l of lines) counts.set(key(l), (counts.get(key(l)) ?? 0) + 1);
  const done = new Set<string>();
  return lines.flatMap((line) => {
    const k = key(line);
    const count = counts.get(k)!;
    if (count < MIN_SAME_LINES) return [{ line, count: 1, totalMinor: line.lineTotalMinor }];
    if (done.has(k)) return [];
    done.add(k);
    return [{ line, count, totalMinor: line.lineTotalMinor * count }];
  });
}

/** «2.000» ← «2»: ما يُخزَّن بثلاث منازل يُقرأ عدداً. */
export function trimQty(qty: string): string {
  return qty.includes(".") ? qty.replace(/\.?0+$/, "") : qty;
}
