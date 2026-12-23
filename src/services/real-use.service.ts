/**
 * «الوصفات والواقع» — ما يخرج من الرفّ لكلّ صنفٍ مقابل ما تقوله وصفتُه، من الجرود (`lib/inventory/real-use.ts`).
 * الأرقامُ من `loadStockBalance` (لا معادلةَ ثانية)، ومعها جرعةُ الوصفة السارية ليُقال الفرقُ بالكوب.
 */
import { db } from "@/db";
import { BEYOND_NOTICE_MINOR, MIN_USE_COUNTS, judgeUse, realMilli, usualDose, type RealUse, type UseVerdict } from "@/lib/inventory/real-use";
import { sameUnitFamily, toCanonical } from "@/lib/inventory/units";
import type { StoredUnit } from "@/lib/unit-conversion";
import { loadRecipeVersions } from "./recipe.service";
import { loadStockBalance } from "./stock-balance.service";
import type { Conn } from "./types";

export interface RealUseRow {
  productId: string;
  name: string;
  baseUnit: StoredUnit;
  verdict: UseVerdict;
  use: RealUse;
  /** آخرُ أربعة أسابيع: ما تقوله الوصفات، وما يخرج، والفرقُ بالريال. */
  recipeMilli: number;
  realMilli: number;
  extraMinor: number | null;
  /** جرعةُ الوصفة وما يخرج لها — `null` لا وصفةَ سارية بوحدته. */
  dose: { recipeMilli: number; realMilli: number } | null;
  /** ما خرج في الجرد الأخير فوق عادته بمبلغٍ يُسأل عنه — `null` كالمعتاد. */
  beyond: { milli: number; from: string; to: string } | null;
}

export interface RealUseView {
  /** كلُّ صنفٍ عُرفت عادتُه — لصفحته. */
  rows: RealUseRow[];
  /** ما يبعد عن وصفته، الأغلى فرقاً أوّلاً. */
  off: RealUseRow[];
  /** أصنافٌ توافق وصفاتها. */
  matching: number;
  /** ما خرج زيادةً على الوصفات في آخر أربعة أسابيع، من `off` وحدها. */
  extraMinor: number;
  /** تُصرف كلَّ أسبوع ولم تكتمل جرودُها بعد — تُسمّى لئلّا يُقرأ غيابُها موافقةً. */
  pending: string[];
}

/** `null` لم تُعرف عادةُ صنفٍ بعد: تحتاج جروداً متقاربة. وما خرج من كلّ وصفةٍ سارية لا يُذكر: لا وصفةَ تُصحَّح له. */
export async function loadRealUse(conn: Conn = db): Promise<RealUseView | null> {
  const [balance, versions] = await Promise.all([loadStockBalance(null, {}, conn), loadRecipeVersions(conn)]);
  const known = balance.items.flatMap((x) => (x.realUse && x.realUse.recipeMilli > 0 ? [{ x, use: x.realUse }] : []));
  if (known.length === 0) return null;
  const doses = new Map<string, { milli: number; unit: StoredUnit }[]>();
  for (const v of versions) {
    if (v.status !== "ACTIVE" || v.effectiveTo !== null) continue;
    for (const i of v.ingredients) doses.set(i.productId, [...(doses.get(i.productId) ?? []), { milli: toCanonical(i.quantityMilli, i.unit), unit: i.unit }]);
  }
  const rows = known.map(({ x, use }): RealUseRow => {
    const dose = usualDose((doses.get(x.productId) ?? []).flatMap((d) => (sameUnitFamily(d.unit, x.baseUnit) ? [d.milli] : [])));
    return {
      productId: x.productId, name: x.name, baseUnit: x.baseUnit, verdict: judgeUse(use), use,
      recipeMilli: use.recipeMilli, realMilli: use.realMilli, extraMinor: use.extraMinor,
      dose: dose === null ? null : { recipeMilli: dose, realMilli: realMilli(dose, use) },
      beyond: x.lastCount && (x.lastCount.beyondMinor ?? 0) >= BEYOND_NOTICE_MINOR ? { milli: x.lastCount.beyondMilli, from: x.lastCount.from, to: x.lastCount.to } : null,
    };
  });
  const off = rows.filter((r) => r.verdict !== "MATCHES" && doses.has(r.productId)).sort((a, b) => Math.abs(b.extraMinor ?? 0) - Math.abs(a.extraMinor ?? 0) || a.name.localeCompare(b.name, "ar"));
  return {
    rows, off, matching: rows.filter((r) => r.verdict === "MATCHES").length, extraMinor: off.reduce((s, r) => s + Math.max(0, r.extraMinor ?? 0), 0),
    pending: balance.items.filter((x) => x.realUse === null && x.useCounts > 0 && x.useCounts < MIN_USE_COUNTS && (x.cover?.dailyUseMilli ?? 0) > 0 && doses.has(x.productId)).map((x) => x.name),
  };
}
