/**
 * «أيّ المنتجات بلا وصفة أو بكلفةٍ لا يُوثق بها، وكم من المبيعات تمثّل؟»
 *
 * سؤالُ صفحة الوصفات. كانت تعرض قائمةَ الموجود مرتّبةً بالاسم، وفوقها
 * أسماءُ ما بِيع بلا وصفة بلا وزن — فلا يُعرف أيُّها يغيّر الجردَ وأيُّها
 * لا يُرى. فصار لكلّ نقصٍ نصيبُه من المبيعات، ويُرتَّب به.
 *
 * دالّةٌ خالصة: الأرقامُ من الخادم، وهنا الحكمُ والترتيب وحدهما.
 */

export type RecipeGapKind =
  /** بِيع ولا وصفةَ له — استهلاكُه لا يُحسب أصلاً */
  | "NO_RECIPE"
  /** وصفتُه مسودّةٌ لا نسخةَ سارية لها — كأنّها غير موجودة */
  | "DRAFT"
  /** مكوّنٌ فيها لا تُعرف كلفتُه — فلا كلفةَ ولا هامش */
  | "UNKNOWN_COST"
  /** كلفتُها بعيدةٌ عن المعلَنة في فودكس — غالباً سقط جوهرُ الصنف منها */
  | "COST_DISAGREES"
  /** مكوّناتُها لم تُشترَ بفاتورةٍ نعرفها — الكلفةُ رقمُ الكتالوج لا ما دُفع */
  | "CATALOG_ONLY";

/** الأشدُّ أوّلاً — ما لا يُحسب أشدُّ ممّا يُحسب بكلفةٍ تقريبيّة. */
export const GAP_SEVERITY: Record<RecipeGapKind, number> = {
  NO_RECIPE: 0,
  DRAFT: 1,
  UNKNOWN_COST: 2,
  COST_DISAGREES: 3,
  CATALOG_ONLY: 4,
};

export const GAP_LABEL: Record<RecipeGapKind, string> = {
  NO_RECIPE: "بيع بلا وصفة",
  DRAFT: "وصفته مسودة لا تدخل في الحساب",
  UNKNOWN_COST: "تكلفة مكوّن غير معروفة",
  COST_DISAGREES: "تكلفته بعيدة عن تكلفته في فودكس",
  CATALOG_ONLY: "تكلفته من الكتالوج لا من فاتورة",
};

export interface RecipeGap {
  kind: RecipeGapKind;
  productId: string;
  name: string;
  /** للوصفة القائمة — فيُفتح صفُّها */
  recipeId: string | null;
  /** مبيعاتُه في المدّة بالهللات، و`null` إن لم تصل مبيعاتٌ أصلاً */
  soldMinor: number | null;
  /** نصيبُه من مبيعات المدّة بنقاط الأساس، و`null` إن لم تُعرف المبيعات */
  shareBp: number | null;
}

export interface RecipeFacts {
  recipeId: string;
  menuProductId: string;
  menuProductName: string;
  activeVersion: number | null;
  costMinor: number | null;
  costBasis: "INVOICE" | "CATALOG" | "MIXED" | null;
  costDisagrees: boolean;
}

export interface SoldProduct {
  productId: string;
  name: string;
  soldMinor: number;
}

export interface RecipeCoverage {
  /** مجموعُ مبيعات المدّة، و`null` حين لا مبيعاتَ مستوردة فيها */
  totalMinor: number | null;
  /** ما بيع بوصفةٍ سارية — يُحسب استهلاكُه */
  coveredMinor: number;
  /** ما بيع بلا صنفٍ مقابل عندنا — مكانُه «الربط» لا هنا */
  unmappedMinor: number;
  /** ما بيع بصنفٍ لا وصفةَ سارية له */
  uncoveredMinor: number;
  coveredBp: number | null;
  gaps: RecipeGap[];
}

export function shareBp(part: number, total: number | null): number | null {
  if (total === null || total <= 0) return null;
  return Math.round((part * 10_000) / total);
}

/**
 * يجمع النقصَ كلَّه بنصيبه، والأكبرُ أثراً أوّلاً؛ وما تساوى أثرُه فالأشدُّ،
 * ثمّ الاسم. والوصفةُ الواحدة تُذكر بأشدّ عيوبها لا بكلّها.
 */
export function recipeCoverage(
  recipes: readonly RecipeFacts[],
  sold: readonly SoldProduct[],
  totalMinor: number | null,
  unmappedMinor: number,
): RecipeCoverage {
  const soldBy = new Map(sold.map((s) => [s.productId, s.soldMinor]));
  const withRecipe = new Map(recipes.map((r) => [r.menuProductId, r]));
  const known = totalMinor !== null && totalMinor > 0;
  const soldOf = (productId: string) => (known ? soldBy.get(productId) ?? 0 : null);

  const gaps: RecipeGap[] = [];
  let coveredMinor = 0;
  let uncoveredMinor = 0;

  for (const s of sold) {
    const r = withRecipe.get(s.productId);
    if (!r) {
      uncoveredMinor += s.soldMinor;
      gaps.push({ kind: "NO_RECIPE", productId: s.productId, name: s.name, recipeId: null, soldMinor: s.soldMinor, shareBp: shareBp(s.soldMinor, totalMinor) });
    } else if (r.activeVersion === null) {
      uncoveredMinor += s.soldMinor;
    } else {
      coveredMinor += s.soldMinor;
    }
  }

  for (const r of recipes) {
    const kind: RecipeGapKind | null =
      r.activeVersion === null ? "DRAFT"
        : r.costMinor === null ? "UNKNOWN_COST"
          : r.costDisagrees ? "COST_DISAGREES"
            : r.costBasis === "CATALOG" ? "CATALOG_ONLY"
              : null;
    if (!kind) continue;
    const s = soldOf(r.menuProductId);
    gaps.push({ kind, productId: r.menuProductId, name: r.menuProductName, recipeId: r.recipeId, soldMinor: s, shareBp: s === null ? null : shareBp(s, totalMinor) });
  }

  gaps.sort((a, b) =>
    (b.soldMinor ?? 0) - (a.soldMinor ?? 0)
    || GAP_SEVERITY[a.kind] - GAP_SEVERITY[b.kind]
    || a.name.localeCompare(b.name));

  return {
    totalMinor: known ? totalMinor : null,
    coveredMinor,
    unmappedMinor,
    uncoveredMinor,
    coveredBp: shareBp(coveredMinor, known ? totalMinor : null),
    gaps,
  };
}
