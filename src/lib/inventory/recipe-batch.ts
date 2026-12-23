/**
 * وصفاتٌ تغيّرت في فودكس يوماً — أكانت خطأً من قبل، أم تغيّرت ذلك اليوم؟
 *
 * الاستيرادُ يقرأ كتالوج فودكس كلَّ صباح ويؤرّخ ما تغيّر بيوم قراءته. وهو صوابٌ لمن غيّر وصفتَه، وخطأٌ
 * لمن **صحّحها**: غطاءٌ كُتب حبّةً كاملة لكلّ كوب وهو خُمسُها، صُحّح في فودكس ٢٣ ديسمبر ٢٠٢٦، فبقي
 * الشهرُ كلُّه قبله محسوباً بالخطأ — وصرف المخزونُ أغطيةً لم تُصرف، وسُئل صاحبُ المقهى عن فاتورةٍ لا وجود لها.
 * والنظامُ لا يعرف أيَّهما وقع، فيسأل مرّةً ويطبّق جوابه على الدفعة كلِّها.
 *
 * هنا الحسابُ وحده: أيُّ مكوّنٍ اختلف، ومن أيّ يومٍ يجوز أن تسري المصحَّحة.
 */
import { addDays } from "@/lib/riyadh-time";
import type { StoredUnit } from "@/lib/unit-conversion";
import type { RecipeIngredientInput, RecipeVersionInput } from "./recipe";
import { sameUnitFamily, toCanonical } from "./units";

export interface IngredientChange {
  productId: string;
  /** وحدةُ ما بعد التغيير — أو ما قبله إن خرج المكوّن. */
  unit: StoredUnit;
  /** بالمِلّي المعياريّ — `null` لم يكن فيها، أو خرج منها. */
  before: number | null;
  after: number | null;
}

/** ما اختلف بين نسختين — والكمّيّةُ نفسُها بوحدةٍ أخرى («٠٫٠١٨ كجم» و«١٨ جم») ليست اختلافاً. */
export function ingredientChanges(before: readonly RecipeIngredientInput[], after: readonly RecipeIngredientInput[]): IngredientChange[] {
  const key = (i: RecipeIngredientInput) => `${i.productId}|${i.modifierExternalId ?? ""}`;
  const was = new Map(before.map((i) => [key(i), i] as const));
  const now = new Map(after.map((i) => [key(i), i] as const));
  return [...new Set([...was.keys(), ...now.keys()])].flatMap((k): IngredientChange[] => {
    const [a, b] = [was.get(k), now.get(k)];
    const [x, y] = [a ? toCanonical(a.quantityMilli, a.unit) : null, b ? toCanonical(b.quantityMilli, b.unit) : null];
    if (a && b && x === y && sameUnitFamily(a.unit, b.unit) && a.prepLossBp === b.prepLossBp) return [];
    const one = (b ?? a)!;
    return [{ productId: one.productId, unit: one.unit, before: x, after: y }];
  });
}

/**
 * أهو استبدالُ مكوّنٍ بآخر من جنسه؟ — بنٌّ خرج ودخل غيرُه. ذاك تغييرٌ وقع في يومه، لا خطأٌ يُصحَّح على
 * ما مضى: من باع بالقديم أسبوعين صرف القديم.
 */
export function isSubstitution(changes: readonly IngredientChange[]): boolean {
  const out = changes.filter((c) => c.after === null);
  return changes.some((c) => c.before === null && out.some((o) => sameUnitFamily(o.unit, c.unit)));
}

export interface StartPlan {
  /** أوّلُ يومٍ تسري فيه المصحَّحة. */
  from: string;
  /** السابقةُ بدأت في هذا المدى نفسِه فتحلّ المصحَّحةُ محلّها كلَّها؛ وإلّا تُغلَق قبلها بيوم. */
  replacesPrevious: boolean;
}

/**
 * من أيّ يومٍ تسري المصحَّحة؟ — `null` لا يومَ يُقدَّم إليه.
 *
 * - لا تعبر السابقةَ إلى ما قبلها: نسخةُ ١٦ ديسمبر غيّرت البنّ، فما قبلها ليس هذه الوصفة.
 * - ولا تمسّ جرداً مقفَلاً عُدّ فيه **ما اختلف**: فرقُه حُسب بالكمّيّة القديمة وأُقرّ. وما لم يُعدّ فيه
 *   (الأغطيةُ لا تُعدّ أسبوعيّاً) لا رقمَ له في ذلك الجرد يتغيّر.
 */
export function planStart(i: { target: string; currentFrom: string; previousFrom: string; countedThrough: string | null }): StartPlan | null {
  let from = i.previousFrom > i.target ? i.previousFrom : i.target;
  if (i.countedThrough !== null && i.countedThrough >= from) from = addDays(i.countedThrough, 1);
  return from < i.currentFrom ? { from, replacesPrevious: i.previousFrom >= from } : null;
}

/** النسخُ كما تصير بعد التطبيق — ليُحسب الأثرُ قبل أن يُكتب شيء. */
export function moved(versions: readonly RecipeVersionInput[], plans: ReadonlyMap<string, StartPlan & { previousId: string }>): RecipeVersionInput[] {
  const previous = new Map([...plans.values()].map((p) => [p.previousId, p] as const));
  return versions.map((v) => {
    const mine = plans.get(v.id);
    if (mine) return { ...v, effectiveFrom: mine.from };
    const next = previous.get(v.id);
    if (!next) return v;
    return next.replacesPrevious ? { ...v, status: "ARCHIVED" as const } : { ...v, effectiveTo: addDays(next.from, -1) };
  });
}
