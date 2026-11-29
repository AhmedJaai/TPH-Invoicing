/**
 * ‏٢ · ما دخل وما خرج — أيُّ الأصناف جاهزٌ للعدّ، وأيُّها يحتاج صاحبَ المقهى، ولماذا.
 *
 * لا يحسب شيئاً من المعادلة: يقرأ حدودَها كما أخرجها المحرّك (`engine.ts`) نصّاً
 * أو `null`، ويسمّي الناقص. فالصنفُ «جاهز» حين يُعرف متوقَّعُه ولا يقع تحت الصفر
 * ولا ينتظر استلامُه قراراً — وما عدا ذلك يُعرض مفتوحاً وبجانبه فعلُه.
 *
 * والسببُ الواحد لا يُعدّ مرّتين: الاستلامُ المعلَّق يجعل المشتريات `null` في
 * المحرّك، فيُسمّى «استلام ينتظر قرارك» وحده، لا «مشتريات غير معروفة» أيضاً.
 */
export type FlowIssue = "OPENING" | "PURCHASES" | "DUPLICATE" | "RECIPE" | "BELOW_ZERO";

export const FLOW_ISSUES: readonly FlowIssue[] = ["OPENING", "PURCHASES", "DUPLICATE", "RECIPE", "BELOW_ZERO"];

export interface FlowTriageRow {
  productId: string;
  category: string;
  openingText: string | null;
  purchasesText: string | null;
  consumptionText: string | null;
  expected: string | null;
  expectedBelowZero: boolean;
}

export function flowIssues(row: FlowTriageRow, hasDuplicate: boolean): FlowIssue[] {
  const out: FlowIssue[] = [];
  if (row.openingText === null) out.push("OPENING");
  if (hasDuplicate) out.push("DUPLICATE");
  else if (row.purchasesText === null) out.push("PURCHASES");
  if (row.consumptionText === null) out.push("RECIPE");
  /* المتوقَّعُ المعروف تحت الصفر — والمجهولُ لا يقال عنه تحت الصفر */
  if (row.expected !== null && row.expectedBelowZero) out.push("BELOW_ZERO");
  return out;
}

export interface FlowGroup<R> {
  key: string;
  label: string;
  /** ما يحتاجه، بترتيبه في الجرد — ومعه أسبابُه. */
  needs: { row: R; issues: FlowIssue[] }[];
  settled: R[];
}

export interface FlowTriage<R> {
  total: number;
  settled: number;
  needs: number;
  /** كم صنفاً في كلّ سبب — الصنفُ الواحد قد يقع في أكثر من سبب. */
  byIssue: Record<FlowIssue, number>;
  groups: FlowGroup<R>[];
}

export function triageFlow<R extends FlowTriageRow>(
  rows: readonly R[],
  duplicateProductIds: ReadonlySet<string>,
  categories: readonly { key: string; label: string }[],
): FlowTriage<R> {
  const byIssue: Record<FlowIssue, number> = { OPENING: 0, PURCHASES: 0, DUPLICATE: 0, RECIPE: 0, BELOW_ZERO: 0 };
  const groups = new Map<string, FlowGroup<R>>();
  /* ترتيبُ الأبواب كما وصلت — وما لا باب له في القائمة يُلحَق باسمه */
  for (const c of categories) groups.set(c.key, { key: c.key, label: c.label, needs: [], settled: [] });

  let needs = 0;
  for (const row of rows) {
    let g = groups.get(row.category);
    if (!g) {
      g = { key: row.category, label: row.category, needs: [], settled: [] };
      groups.set(row.category, g);
    }
    const issues = flowIssues(row, duplicateProductIds.has(row.productId));
    if (issues.length === 0) {
      g.settled.push(row);
      continue;
    }
    needs++;
    for (const i of issues) byIssue[i]++;
    g.needs.push({ row, issues });
  }

  return {
    total: rows.length,
    settled: rows.length - needs,
    needs,
    byIssue,
    groups: [...groups.values()].filter((g) => g.needs.length + g.settled.length > 0),
  };
}
