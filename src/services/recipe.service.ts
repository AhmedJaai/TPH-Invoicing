/**
 * الوصفات — إنشاءً وتنسيخاً وتفعيلاً.
 *
 * ── التفعيلُ فعلٌ لا حفظ ──
 *
 * النسخةُ تُكتَب مسوّدةً، ثمّ تُفعَّل بفترتها. والتفعيلُ **يُغلق
 * سابقتَها في اليوم الذي قبله** — فلا تتداخل نسختان ساريتان، ولا
 * تُترَك فجوةٌ بينهما تسقط فيها مبيعاتُ يوم.
 *
 * ومؤثِّرُ `036` يمنع التداخل في القاعدة أيضاً: الكتابةُ تأتي من
 * مسارين (الواجهة ونصُّ تهيئة)، والاتّفاقُ البرمجيّ وحده لا يُعوَّل
 * عليه — درسٌ مكتوبٌ في `CLAUDE.md` عن ثلاث طبقاتٍ لمنع التكرار.
 */
import { NotFound } from "@/lib/domain-error";
import { RECIPE, countNoun, countNounGen } from "@/lib/arabic";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { products, recipeIngredients, recipeVersions, recipes } from "@/db/schema";
import { recordAudit, recordAudits } from "@/lib/audit";
import { createId } from "@/lib/id";
import { isStoredUnit, type StoredUnit } from "@/lib/unit-conversion";
import { RECIPE_EPOCH, type RecipeVersionInput } from "@/lib/inventory/recipe";
import { MAX_PREP_LOSS_BP } from "@/lib/inventory/consumption";
import { recipeCost, type CostBasis, type CostedIngredient, type RecipeCost } from "@/lib/inventory/recipe-cost";
import { milliToDecimal } from "@/lib/inventory/units";
import { milliMinorToMinor } from "@/lib/money";
import { todayInRiyadh, isoDay } from "@/lib/riyadh-time";
import { latestInvoiceUnitCosts } from "./inventory.service";
import type { Conn } from "./types";

export interface IngredientDraft {
  productId: string;
  quantityMilli: number;
  unit: StoredUnit;
  prepLossBp?: number | null;
  /** يُملأ حين يزيد خيارٌ بعينه هذا المكوّن — ولا يقع بلا قرار إنسان. */
  modifierExternalId?: string | null;
  note?: string | null;
}

export interface SaveVersionInput {
  menuProductId: string;
  effectiveFrom: string;
  yieldQuantityMilli?: number | null;
  yieldUnit?: StoredUnit | null;
  note?: string | null;
  ingredients: IngredientDraft[];
  activate: boolean;
  actorId: string;
  /**
   * من أين جاءت هذه النسخة.
   *
   * و`FOODICS_CATALOG` تعني أنّ استيراداً كتبها، فيجوز لاستيرادٍ لاحق
   * أن يُحدّثها. أمّا ما كتبه إنسانٌ (فارغٌ أو `HUMAN`) **فلا يُكتَب
   * فوقه**: من عدّل جرعةً بيده لا يُلغى عملُه لأنّ ملفّاً رُفع.
   */
  source?: string | null;
}

export interface SaveVersionResult {
  recipeId: string;
  versionId: string;
  version: number;
  activated: boolean;
  closedPrevious: string | null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** فحصُ المسوّدة — واحدٌ للحفظ والتصحيح، فلا يفترق الشرطان. */
function validateDraft(ingredients: readonly IngredientDraft[]): void {
  if (ingredients.length === 0) throw new Error("لا تُحسب وصفة بلا مكوّنات. أضف مكوّناً واحداً على الأقل");
  for (const ing of ingredients) {
    if (!isStoredUnit(ing.unit)) throw new Error("وحدة مكوّن غير معروفة");
    if (!Number.isInteger(ing.quantityMilli) || ing.quantityMilli <= 0) {
      throw new Error("يجب أن تكون كمية المكوّن أكبر من صفر");
    }
    /* مئةٌ بالمئة قسمةٌ على صفر، وما فوقها استهلاكٌ سالب — يُردّ من كلّ باب */
    const loss = ing.prepLossBp ?? null;
    if (loss !== null && (!Number.isInteger(loss) || loss < 0 || loss > MAX_PREP_LOSS_BP)) {
      throw new Error("يجب أن يكون فاقد التجهيز أقل من مئة بالمئة");
    }
  }
  /* المكوّنُ يتكرّر بخيارين مختلفين — ولا يتكرّر بالخيار نفسه */
  const seen = new Set<string>();
  for (const ing of ingredients) {
    const key = `${ing.productId}|${ing.modifierExternalId ?? ""}`;
    if (seen.has(key)) throw new Error("المكوّن مذكور مرتين بالخيار نفسه، فاجمعه في سطر واحد");
    seen.add(key);
  }
}

/** اليومُ السابق — نصّاً، بلا `Date` محلّيّة تجرّ منطقةَ الجلسة. */
export function previousDay(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return isoDay(new Date(Date.UTC(y, m - 1, d - 1)));
}

/**
 * يحفظ نسخةً جديدة، ويفعّلها إن طُلب.
 *
 * ولا تُعدَّل نسخةٌ سارية في مكانها أبداً: التعديلُ نسخةٌ جديدة
 * بفترةٍ جديدة. فلو عُدّلت في مكانها لتغيّر بأثرٍ رجعيّ كلُّ تقريرٍ
 * حُسب بها — وهو ما تمنعه هذه الطبقةُ كلُّها.
 */
export async function saveRecipeVersion(input: SaveVersionInput, conn: Conn = db): Promise<SaveVersionResult> {
  const [r] = await saveRecipeVersions([input], conn);
  if ("error" in r) throw new Error(r.error);
  return r;
}

/**
 * نسخٌ كثيرة بالقاعدة نفسِها في عشرة استعلاماتٍ لا في عشرةٍ لكلّ نسخة.
 *
 * استيرادُ الكتالوج يكتب خمسين وصفة، وكانت كلُّ واحدةٍ اثني عشر ذهاباً إلى
 * القاعدة — فبلغ الاستيرادُ دقيقتين على اتّصالٍ بعيد. والشروطُ هي هي، تُفحَص
 * لكلّ نسخةٍ قبل الكتابة: ما سقط منها يرجع بسببه في موضعه ولا يُكتب، والباقي يُكتب.
 */
export async function saveRecipeVersions(
  inputs: readonly SaveVersionInput[],
  conn: Conn = db,
): Promise<(SaveVersionResult | { error: string })[]> {
  const results: (SaveVersionResult | { error: string } | null)[] = inputs.map((input) => {
    if (!DATE.test(input.effectiveFrom)) return { error: "اكتب تاريخ بدء السريان بصيغة YYYY-MM-DD" };
    try {
      validateDraft(input.ingredients);
    } catch (e) {
      return { error: (e as Error).message };
    }
    return null;
  });
  /* الصنفُ الواحد لا يُكتب له نسختان في دفعةٍ واحدة — الثانيةُ تُردّ */
  const seenMenu = new Set<string>();
  inputs.forEach((input, i) => {
    if (results[i]) return;
    if (seenMenu.has(input.menuProductId)) results[i] = { error: "الصنف مذكور مرتين في الدفعة نفسها" };
    seenMenu.add(input.menuProductId);
  });
  const pendingIdx = () => inputs.map((_, i) => i).filter((i) => results[i] === null);
  if (pendingIdx().length === 0) return results as (SaveVersionResult | { error: string })[];

  await conn.transaction(async (tx) => {
    const menuIds = pendingIdx().map((i) => inputs[i].menuProductId);
    const menus = await tx
      .select({ id: products.id, nameAr: products.nameAr })
      .from(products)
      .where(inArray(products.id, menuIds));
    const menuName = new Map(menus.map((m) => [m.id, m.nameAr] as const));
    for (const i of pendingIdx()) {
      if (!menuName.has(inputs[i].menuProductId)) results[i] = { error: "الصنف المباع غير موجود" };
    }
    if (pendingIdx().length === 0) return;

    const ids = pendingIdx().map((i) => inputs[i].menuProductId);
    const recipeRows = await tx
      .select({ id: recipes.id, productId: recipes.productId })
      .from(recipes)
      .where(inArray(recipes.productId, ids));
    const recipeByMenu = new Map(recipeRows.map((r) => [r.productId, r.id] as const));
    const knownRecipeIds = recipeRows.map((r) => r.id);

    const nextByRecipe = new Map<string, number>();
    const currentByRecipe = new Map<string, { id: string; effectiveFrom: string }>();
    if (knownRecipeIds.length > 0) {
      const maxRows = await tx
        .select({ recipeId: recipeVersions.recipeId, max: sql<number>`max(${recipeVersions.version})` })
        .from(recipeVersions)
        .where(inArray(recipeVersions.recipeId, knownRecipeIds))
        .groupBy(recipeVersions.recipeId);
      for (const m of maxRows) nextByRecipe.set(m.recipeId, Number(m.max) + 1);

      /* السارية: آخرُ نسخةٍ فُعِّلت، بترتيب بدئها — كما في الحفظ المفرد */
      const current = await tx.execute<{ id: string; recipe_id: string; effective_from: string }>(sql`
        select distinct on (recipe_id) id, recipe_id, effective_from
          from recipe_versions
         where status = 'ACTIVE' and recipe_id in (${sql.join(knownRecipeIds.map((id) => sql`${id}`), sql`, `)})
         order by recipe_id, effective_from desc
      `);
      for (const c of current.rows) currentByRecipe.set(String(c.recipe_id), { id: String(c.id), effectiveFrom: String(c.effective_from) });
    }

    /*
      ── أوّلُ نسخةٍ سارية منذ البداية ──

      تصف **كيف كان يُصنَع المشروب دائماً**، لا كيف سيُصنَع من الغد.
      فلو بدأت يومَ كتابتها لخرج كلُّ بيعٍ قبلها «بلا نسخةٍ سارية».

      وقد وقع ذلك: رُفع الكتالوج بتاريخ سريانٍ في المستقبل، فقالت
      شاشةُ الجرد «لم يدخل الحسابَ سطرُ بيعٍ واحد» — ١٧٠٦ من ١٧١٧،
      والوصفاتُ كلُّها صحيحة.

      **والتغييرُ اللاحق وحده يُؤرَّخ**، فيبقى تقريرُ ما مضى محسوباً
      بما كان.
    */
    type Plan = {
      i: number; recipeId: string; created: boolean; version: number; first: boolean;
      effectiveFrom: string; close: { id: string; to: string } | null; versionId: string;
    };
    const plans: Plan[] = [];
    for (const i of pendingIdx()) {
      const input = inputs[i];
      const existing = recipeByMenu.get(input.menuProductId);
      const recipeId = existing ?? createId();
      const version = existing ? (nextByRecipe.get(existing) ?? 1) : 1;
      const first = version === 1;
      const effectiveFrom = first ? RECIPE_EPOCH : input.effectiveFrom;
      /*
        ── تُغلَق السابقةُ قبل أن تُكتَب اللاحقة ──

        ومؤثِّرُ القاعدة يرفض التداخل، فلو عُكس الترتيب سقطت الكتابةُ
        كلُّها. والإغلاقُ في اليومِ الذي قبل بدءِ الجديدة: فلا يوم
        بلا وصفة، ولا يومٌ بوصفتين.
      */
      let close: Plan["close"] = null;
      const current = existing ? currentByRecipe.get(existing) : undefined;
      if (input.activate && current) {
        if (current.effectiveFrom >= effectiveFrom) {
          results[i] = {
            error: `النسخة السارية تبدأ في ${current.effectiveFrom}، فيجب أن تبدأ النسخة الجديدة بعدها. اختر تاريخاً لاحقاً.`,
          };
          continue;
        }
        close = { id: current.id, to: previousDay(effectiveFrom) };
      }
      plans.push({ i, recipeId, created: !existing, version, first, effectiveFrom, close, versionId: createId() });
    }
    if (plans.length === 0) return;

    /* الصنفُ الذي له وصفةٌ صنفُ قائمة — يُوسَم صراحةً لا يُستنتَج */
    await tx.update(products).set({ isMenuItem: true, updatedAt: new Date() })
      .where(inArray(products.id, plans.map((p) => inputs[p.i].menuProductId)));

    const fresh = plans.filter((p) => p.created);
    if (fresh.length > 0) {
      await tx.insert(recipes).values(fresh.map((p) => ({
        id: p.recipeId, productId: inputs[p.i].menuProductId, createdById: inputs[p.i].actorId,
      })));
    }

    const closing = plans.filter((p) => p.close !== null);
    if (closing.length > 0) {
      await tx.execute(sql`
        update recipe_versions as v set effective_to = c.effective_to
          from (values ${sql.join(closing.map((p) => sql`(${p.close!.id}, ${p.close!.to})`), sql`, `)})
            as c(id, effective_to)
         where v.id = c.id
      `);
    }

    const at = new Date();
    await tx.insert(recipeVersions).values(plans.map((p) => {
      const input = inputs[p.i];
      return {
        id: p.versionId,
        recipeId: p.recipeId,
        version: p.version,
        status: input.activate ? "ACTIVE" as const : "DRAFT" as const,
        effectiveFrom: p.effectiveFrom,
        effectiveTo: null,
        yieldQuantityMilli: input.yieldQuantityMilli ?? null,
        yieldUnit: input.yieldUnit ?? null,
        note: input.note ?? null,
        source: input.source ?? "HUMAN",
        createdById: input.actorId,
        activatedById: input.activate ? input.actorId : null,
        activatedAt: input.activate ? at : null,
      };
    }));

    await tx.insert(recipeIngredients).values(plans.flatMap((p) =>
      inputs[p.i].ingredients.map((ing) => ({
        recipeVersionId: p.versionId,
        productId: ing.productId,
        quantityMilli: ing.quantityMilli,
        unit: ing.unit,
        prepLossBp: ing.prepLossBp ?? null,
        modifierExternalId: ing.modifierExternalId ?? null,
        note: ing.note ?? null,
      }))));

    await recordAudits(plans.flatMap((p) => {
      const input = inputs[p.i];
      const name = menuName.get(input.menuProductId)!;
      return [
        ...(p.created ? [{
          actorId: input.actorId, action: "RECIPE_CREATED" as const,
          entityType: "recipe", entityId: p.recipeId, after: { الصنف: name },
        }] : []),
        {
          actorId: input.actorId,
          action: input.activate ? "RECIPE_VERSION_ACTIVATED" as const : "RECIPE_VERSION_SAVED" as const,
          entityType: "recipe_version",
          entityId: p.versionId,
          after: {
            الصنف: name,
            النسخة: p.version,
            تسري_من: p.first ? "منذ البداية" : p.effectiveFrom,
            المكوّنات: input.ingredients.length,
            ...(p.close ? { أُغلقت_السابقة_في: p.close.to } : {}),
          },
        },
      ];
    }), tx);

    for (const p of plans) {
      results[p.i] = {
        recipeId: p.recipeId,
        versionId: p.versionId,
        version: p.version,
        activated: inputs[p.i].activate,
        closedPrevious: p.close?.id ?? null,
      };
    }
  });

  return results as (SaveVersionResult | { error: string })[];
}

/** يفعّل مسوّدةً قائمة بالمنطق نفسه: تُغلَق السابقةُ ثمّ تُفتَح هذه. */
export async function activateRecipeVersion(versionId: string, actorId: string, conn: Conn = db): Promise<void> {
  await conn.transaction(async (tx) => {
    const [v] = await tx
      .select({
        id: recipeVersions.id, recipeId: recipeVersions.recipeId,
        status: recipeVersions.status, effectiveFrom: recipeVersions.effectiveFrom,
        version: recipeVersions.version,
      })
      .from(recipeVersions)
      .where(eq(recipeVersions.id, versionId))
      .limit(1);
    if (!v) throw new Error("نسخة الوصفة غير موجودة");
    if (v.status === "ACTIVE") return;

    const [current] = await tx
      .select({ id: recipeVersions.id, effectiveFrom: recipeVersions.effectiveFrom })
      .from(recipeVersions)
      .where(and(eq(recipeVersions.recipeId, v.recipeId), eq(recipeVersions.status, "ACTIVE")))
      .orderBy(desc(recipeVersions.effectiveFrom))
      .limit(1);

    if (current) {
      if (current.effectiveFrom >= v.effectiveFrom) {
        throw new Error(`النسخة السارية تبدأ في ${current.effectiveFrom}. عدّل تاريخ هذه النسخة لتبدأ بعده.`);
      }
      await tx
        .update(recipeVersions)
        .set({ effectiveTo: previousDay(v.effectiveFrom) })
        .where(eq(recipeVersions.id, current.id));
    }

    await tx
      .update(recipeVersions)
      .set({ status: "ACTIVE", activatedById: actorId, activatedAt: new Date() })
      .where(eq(recipeVersions.id, versionId));

    await recordAudit({
      actorId,
      action: "RECIPE_VERSION_ACTIVATED",
      entityType: "recipe_version",
      entityId: versionId,
      after: { النسخة: v.version, تسري_من: v.effectiveFrom },
    }, tx);
  });
}

/**
 * نسخُ الوصفات بمكوّناتها — مدخلُ المحرّك.
 *
 * وتُحمَّل كلُّها لا الساريةُ اليوم فحسب: الجردُ قد يكون عن فترةٍ ماضية،
 * وحسابُها بالنسخة السارية **الآن** هو بالضبط ما تمنعه هذه الطبقة.
 */
export async function loadRecipeVersions(conn: Conn = db): Promise<RecipeVersionInput[]> {
  const rows = await conn
    .select({
      id: recipeVersions.id,
      recipeId: recipeVersions.recipeId,
      menuProductId: recipes.productId,
      version: recipeVersions.version,
      status: recipeVersions.status,
      effectiveFrom: recipeVersions.effectiveFrom,
      effectiveTo: recipeVersions.effectiveTo,
      yieldQuantityMilli: recipeVersions.yieldQuantityMilli,
      yieldUnit: recipeVersions.yieldUnit,
    })
    .from(recipeVersions)
    .innerJoin(recipes, eq(recipes.id, recipeVersions.recipeId))
    .orderBy(asc(recipes.productId), asc(recipeVersions.effectiveFrom));

  const ingredients = await conn
    .select({
      recipeVersionId: recipeIngredients.recipeVersionId,
      productId: recipeIngredients.productId,
      quantityMilli: recipeIngredients.quantityMilli,
      unit: recipeIngredients.unit,
      prepLossBp: recipeIngredients.prepLossBp,
      modifierExternalId: recipeIngredients.modifierExternalId,
    })
    .from(recipeIngredients);

  const byVersion = new Map<string, RecipeVersionInput["ingredients"][number][]>();
  for (const ing of ingredients) {
    const list = byVersion.get(ing.recipeVersionId);
    const value = {
      productId: ing.productId,
      quantityMilli: Number(ing.quantityMilli),
      unit: ing.unit,
      prepLossBp: ing.prepLossBp,
      modifierExternalId: ing.modifierExternalId,
    };
    if (list) list.push(value);
    else byVersion.set(ing.recipeVersionId, [value]);
  }

  return rows.map((r) => ({
    id: r.id,
    recipeId: r.recipeId,
    menuProductId: r.menuProductId,
    version: r.version,
    status: r.status,
    effectiveFrom: r.effectiveFrom,
    effectiveTo: r.effectiveTo,
    yieldQuantityMilli: r.yieldQuantityMilli === null ? null : Number(r.yieldQuantityMilli),
    yieldUnit: r.yieldUnit,
    ingredients: byVersion.get(r.id) ?? [],
  }));
}

export interface RecipeRow {
  recipeId: string;
  menuProductId: string;
  menuProductName: string;
  versions: number;
  activeVersion: number | null;
  activeFrom: string | null;
  ingredientCount: number;
  /**
   * كلفةُ وحدةٍ مباعة بالهللات، و`null` إن جُهل مكوّنٌ واحد.
   *
   * بآخر فاتورةٍ لكلّ مكوّنٍ حيث وُجدت، وإلّا بكلفة الكتالوج — و`costBasis`
   * يقول أيّهما.
   */
  costMinor: number | null;
  costBasis: CostBasis | "MIXED" | null;
  /**
   * والكلفةُ بالكتالوج وحده — **لمقابلة المعلَنة عند فودكس**: كلاهما معياريّ،
   * فمخالفتُهما خبرٌ عن الوصفة لا عن سعر السوق.
   */
  catalogCostMinor: number | null;
  /** وما جُهلت كلفتُه بأسمائه وأسبابه — «لماذا لا رقمَ هنا». */
  unknownCost: RecipeCost["unknown"];
  /** سعرُ بيعه عند نقاط البيع. */
  priceMinor: number | null;
  /** والكلفةُ التي يعلنها المصدر — تُقارَن ولا تحلّ محلّ الحساب. */
  declaredCostMinor: number | null;
  /** يومُ بدء السريان، و`RECIPE_EPOCH` تعني «منذ البداية». */
  activeFromLabel: string;
  /**
   * أيجوز تصحيحُها في مكانها؟
   *
   * يجوز ما دام **لا جردَ مقفَلٌ تتقاطع فترتُه مع سريانها**. فالتصحيح
   * يقول «كانت دائماً كذا وأخطأنا في كتابتها»، وذلك يسري على ما مضى.
   * أمّا إن قُفل عليها جردٌ فالتصحيحُ يجعل أصلَ تقريرٍ مجمَّدٍ يكذب —
   * فيُطلَب حينئذٍ **تغييرٌ مؤرَّخ** لا تصحيح.
   */
  correctable: boolean;
  /** مكوّناتُ النسخة القائمة، بكلفة كلٍّ — يُفتَح بها اللوحُ بلا طلبٍ ثانٍ. */
  ingredients: RecipeIngredientView[];
}

/** مكوّنٌ كما يُعرَض ويُعدَّل. */
export interface RecipeIngredientView {
  productId: string;
  name: string;
  /** الكمّيّة نصّاً بوحدتها: «0.18» — تُكتب في الحقل كما هي. */
  quantity: string;
  unit: StoredUnit;
  baseUnit: StoredUnit;
  costMinor: number | null;
}

/**
 * قائمةُ الوصفات كما تُعرَض — ومعها كلفتُها محسوبةً من عبوات مكوّناتها.
 *
 * والكلفةُ تُحسَب هنا ولا تُقرأ من عمود: الوصفةُ تتغيّر، والعبوةُ
 * يُعاد استيرادُها، ورقمٌ محفوظٌ بينهما يفترق عن مصدريه. والمجهولُ
 * يُنشر: مكوّنٌ بلا كلفةٍ يجعل مجموعَ وصفته `null` لا ناقصاً.
 */
export async function listRecipes(conn: Conn = db): Promise<RecipeRow[]> {
  const rows = await conn.execute<Record<string, unknown>>(sql`
    select r.id as recipe_id,
           r.product_id,
           p.name_ar as product_name,
           p.catalog_declared_cost_minor as declared_cost,
           (select pp.price_minor from pos_products pp
             where pp.product_id = p.id and pp.kind = 'PRODUCT'
             order by pp.created_at limit 1) as price_minor,
           count(v.id)::int as versions,
           max(v.version) filter (where v.status = 'ACTIVE') as active_version,
           max(v.effective_from) filter (where v.status = 'ACTIVE') as active_from,
           coalesce((
             select count(*)::int from recipe_ingredients ri
              where ri.recipe_version_id = (
                select v2.id from recipe_versions v2
                 where v2.recipe_id = r.id and v2.status = 'ACTIVE'
                 order by v2.effective_from desc limit 1
              )
           ), 0) as ingredient_count
      from recipes r
      join products p on p.id = r.product_id
      left join recipe_versions v on v.recipe_id = r.id
     group by r.id, p.name_ar, p.catalog_declared_cost_minor, p.id
     order by p.name_ar
  `);

  /*
    مكوّناتُ النسخة السارية لكلّ وصفةٍ في استعلامٍ واحد — لا استعلامٌ
    لكلّ صفّ. وصفحةٌ فيها ستّون وصفةً تعني ستّين رحلةً إلى القاعدة،
    وهي على فيرسل في المجمَّع طابورٌ على اتّصالٍ واحد.
  */
  const ings = await conn.execute<Record<string, unknown>>(sql`
    select r.id as recipe_id, i.product_id, p.name_ar, i.quantity_milli, i.unit, i.prep_loss_bp,
           v.yield_quantity_milli, v.yield_unit,
           p.base_unit, p.catalog_pack_milli, p.catalog_pack_cost_minor
      from recipes r
      join recipe_versions v on v.recipe_id = r.id
       and v.id = (select v2.id from recipe_versions v2
                    where v2.recipe_id = r.id and v2.status = 'ACTIVE'
                    order by v2.effective_from desc limit 1)
      join recipe_ingredients i on i.recipe_version_id = v.id
      join products p on p.id = i.product_id
  `);

  /*
    ── أيُّ النسخ يجوز تصحيحُها ──

    التصحيحُ يسري على ما مضى، فلا يقع على نسخةٍ قُفل عليها جرد:
    أرقامُ المقفَل مجمَّدةٌ ولن تتغيّر، لكنّ **أصلَها سيكذب**. ويُقرأ
    الجوابُ لكلّ الوصفات في استعلامٍ واحد لا استعلامٍ لكلّ صفّ.
  */
  const locked = new Set(
    (await conn.execute<{ recipe_id: string }>(sql`
      select distinct v.recipe_id
        from recipe_versions v
        join inventory_counts c
          on c.status = 'FINALISED'
         and c.period_end >= v.effective_from
         and (v.effective_to is null or c.period_start <= v.effective_to)
       where v.status = 'ACTIVE' and v.effective_to is null
    `)).rows.map((r) => String(r.recipe_id)),
  );

  /*
    آخرُ كلفةٍ من فاتورةٍ لكلّ مكوّن — الواقعُ قبل التقدير، بالترتيب الذي
    يقوِّم به الجرد. وما لا فاتورةَ له يُسعَّر بالكتالوج ويُقال.
  */
  const invoiceRates = await latestInvoiceUnitCosts(todayInRiyadh(), conn);

  const byRecipe = new Map<string, CostedIngredient[]>();
  /** ناتجُ النسخة السارية عدداً ممّا يُباع — والحبّةُ وحدها تُترجَم إليه. */
  const yieldByRecipe = new Map<string, number>();
  for (const r of ings.rows) {
    const unit = r.unit;
    const base = r.base_unit;
    if (!isStoredUnit(unit) || !isStoredUnit(base)) continue;
    const key = String(r.recipe_id);
    if (r.yield_unit === "PIECE" && r.yield_quantity_milli !== null) yieldByRecipe.set(key, Number(r.yield_quantity_milli));
    const list = byRecipe.get(key) ?? [];
    list.push({
      productId: String(r.product_id),
      name: String(r.name_ar),
      quantityMilli: Number(r.quantity_milli),
      unit,
      baseUnit: base,
      packMilli: r.catalog_pack_milli === null ? null : Number(r.catalog_pack_milli),
      packCostMinor: r.catalog_pack_cost_minor === null ? null : Number(r.catalog_pack_cost_minor),
      prepLossBp: r.prep_loss_bp === null ? null : Number(r.prep_loss_bp),
      invoiceRateMilliMinor: invoiceRates.get(String(r.product_id)) ?? null,
    });
    byRecipe.set(key, list);
  }

  return rows.rows.map((r) => {
    const mine = byRecipe.get(String(r.recipe_id)) ?? [];
    const yieldMilli = yieldByRecipe.get(String(r.recipe_id));
    const cost = recipeCost(mine, { yieldMilli, preferInvoice: true });
    const catalogCost = recipeCost(mine, { yieldMilli });
    const costByProduct = new Map(cost.lines.map((l) => [l.productId, l.costMilliMinor] as const));
    return {
      recipeId: String(r.recipe_id),
      menuProductId: String(r.product_id),
      menuProductName: String(r.product_name),
      versions: Number(r.versions),
      activeVersion: r.active_version === null ? null : Number(r.active_version),
      activeFrom: r.active_from === null ? null : String(r.active_from),
      ingredientCount: Number(r.ingredient_count),
      costMinor: cost.costMinor,
      costBasis: cost.basis,
      catalogCostMinor: catalogCost.costMinor,
      unknownCost: cost.unknown,
      priceMinor: r.price_minor === null ? null : Number(r.price_minor),
      declaredCostMinor: r.declared_cost === null ? null : Number(r.declared_cost),
      activeFromLabel: r.active_from === null ? "" : String(r.active_from),
      correctable: !locked.has(String(r.recipe_id)),
      ingredients: mine.map((i) => ({
        productId: i.productId,
        name: i.name,
        /* تُعرَض بوحدتها كما كُتبت — لا تُحوَّل إلى وحدة الصنف فتُقرأ «١٨٠ مليلتر» لمن كتب «٠٫١٨ لتر» */
        quantity: milliToDecimalTrimmed(i.quantityMilli),
        unit: i.unit,
        baseUnit: i.baseUnit,
        costMinor: (() => {
          const m = costByProduct.get(i.productId);
          return m === null || m === undefined ? null : milliMinorToMinor(m);
        })(),
      })),
    };
  });
}

/** «0.180» ← «0.18»، و«18.000» ← «18» — للعرض في حقلٍ يُكتب فيه. */
function milliToDecimalTrimmed(milliValue: number): string {
  return milliToDecimal(milliValue).replace(/\.?0+$/, "");
}


/* ───────────────────── التصحيحُ والحذف ───────────────────── */

/**
 * يُصحِّح مكوّناتِ النسخة القائمة **في مكانها**.
 *
 * ── ومتى يجوز ──
 *
 * «لا تُعدَّل نسخةٌ في مكانها» قاعدةٌ وُضعت لحماية **تقريرٍ مجمَّد**:
 * لو عُدِّلت وصفةٌ حُسب بها جردٌ مقفَل لصار أصلُ ذلك التقرير يكذب.
 *
 * فالحدُّ هو ذاك بعينه، لا أكثر: ما لم يُقفَل جردٌ تتقاطع فترتُه مع
 * سريان النسخة، فالتصحيح **يسري على ما مضى** — وهو الصواب: من كتب
 * «١٨ جراماً» وهي عشرون لم يُغيّر وصفتَه، بل أخطأ في كتابتها.
 *
 * وما عداه **تغييرٌ مؤرَّخ**: نسخةٌ ثانية تقول «من هنا صار كذا».
 */
export async function correctRecipeVersion(
  input: { menuProductId: string; ingredients: IngredientDraft[]; actorId: string },
  conn: Conn = db,
): Promise<{ versionId: string; version: number; ingredients: number }> {
  validateDraft(input.ingredients);

  return conn.transaction(async (tx) => {
    const [current] = (await tx.execute<{ version_id: string; version: number; recipe_id: string; name_ar: string }>(sql`
      select v.id as version_id, v.version, r.id as recipe_id, p.name_ar
        from recipes r
        join products p on p.id = r.product_id
        join recipe_versions v on v.recipe_id = r.id
       where r.product_id = ${input.menuProductId}
         and v.status = 'ACTIVE' and v.effective_to is null
       limit 1
    `)).rows;
    if (!current) throw new Error("لا نسخة سارية لهذا الصنف. احفظ وصفة أولاً");

    const [locked] = (await tx.execute<{ period_start: string; period_end: string }>(sql`
      select c.period_start, c.period_end
        from recipe_versions v
        join inventory_counts c
          on c.status = 'FINALISED'
         and c.period_end >= v.effective_from
         and (v.effective_to is null or c.period_start <= v.effective_to)
       where v.id = ${String(current.version_id)}
       limit 1
    `)).rows;
    if (locked) {
      throw new RecipeLockedError(String(locked.period_start), String(locked.period_end));
    }

    /*
      ── والمصحَّحُ صار مكتوباً بيد إنسان ──

      النسخةُ المستورَدة مصدرُها `FOODICS_CATALOG`، والاستيرادُ يكتب
      فوقها بحقّ. فلو بقي مصدرُها كما هو بعد التصحيح لعاد أوّلُ استيرادٍ
      فكتب فوق ما صحّحه صاحبُ المقهى — **وهو بالضبط ما تمنعه القاعدة
      القائمة**: ما كتبه إنسانٌ لا يُكتَب فوقه، ويُعلَن أنّه تُخطّي.
    */
    await tx.execute(sql`update recipe_versions set source = 'HUMAN' where id = ${String(current.version_id)}`);

    await tx.delete(recipeIngredients).where(eq(recipeIngredients.recipeVersionId, String(current.version_id)));
    await tx.insert(recipeIngredients).values(
      input.ingredients.map((ing) => ({
        recipeVersionId: String(current.version_id),
        productId: ing.productId,
        quantityMilli: ing.quantityMilli,
        unit: ing.unit,
        prepLossBp: ing.prepLossBp ?? null,
        modifierExternalId: ing.modifierExternalId ?? null,
        note: ing.note ?? null,
      })),
    );

    await recordAudit({
      actorId: input.actorId,
      action: "RECIPE_VERSION_CORRECTED",
      entityType: "recipe_version",
      entityId: String(current.version_id),
      after: {
        الصنف: String(current.name_ar),
        النسخة: Number(current.version),
        المكوّنات: input.ingredients.length,
        ملاحظة: "تصحيح في مكانه — يسري على ما مضى، ولا جرد مقفل عليه",
      },
    }, tx);

    return {
      versionId: String(current.version_id),
      version: Number(current.version),
      ingredients: input.ingredients.length,
    };
  });
}

/** نسخةٌ حُسب بها جردٌ مقفَل — تُغيَّر بنسخةٍ مؤرَّخة لا بتصحيح. */
export class RecipeLockedError extends Error {
  constructor(readonly periodStart: string, readonly periodEnd: string) {
    super(
      `حُسب بهذه الوصفة جرد مقفل (${periodStart} → ${periodEnd})،`
      + ` وتصحيحها سيجعل تقرير ذلك الجرد خاطئاً.`
      + ` احفظ **تغييراً بتاريخ** يبدأ بعد الجرد المقفل.`,
    );
    this.name = "RecipeLockedError";
  }
}

/**
 * يحذف وصفةً بنسخها كلِّها.
 *
 * ولا يقع على ما حُسب به جردٌ مقفَل — للسبب نفسه: التقريرُ المجمَّد
 * يحفظ **بم حُسب**، وحذفُ أصله يجعل ذلك الحفظ إشارةً إلى لا شيء.
 */
export async function deleteRecipe(
  menuProductId: string,
  actorId: string,
  conn: Conn = db,
): Promise<{ deletedVersions: number; name: string }> {
  return conn.transaction(async (tx) => {
    const [row] = (await tx.execute<{ recipe_id: string; name_ar: string; versions: number }>(sql`
      select r.id as recipe_id, p.name_ar,
             (select count(*)::int from recipe_versions v where v.recipe_id = r.id) as versions
        from recipes r
        join products p on p.id = r.product_id
       where r.product_id = ${menuProductId}
       limit 1
    `)).rows;
    if (!row) throw new Error("لا وصفة لهذا الصنف");

    const [locked] = (await tx.execute<{ period_start: string; period_end: string }>(sql`
      select c.period_start, c.period_end
        from recipe_versions v
        join inventory_counts c
          on c.status = 'FINALISED'
         and c.period_end >= v.effective_from
         and (v.effective_to is null or c.period_start <= v.effective_to)
       where v.recipe_id = ${String(row.recipe_id)}
       limit 1
    `)).rows;
    if (locked) {
      throw new RecipeLockedError(String(locked.period_start), String(locked.period_end));
    }

    await tx.delete(recipes).where(eq(recipes.id, String(row.recipe_id)));

    await recordAudit({
      actorId,
      action: "RECIPE_DELETED",
      entityType: "recipe",
      entityId: String(row.recipe_id),
      before: { الصنف: String(row.name_ar), النسخ: Number(row.versions) },
    }, tx);

    return { deletedVersions: Number(row.versions), name: String(row.name_ar) };
  });
}

/**
 * صنفُ مخزونٍ لا يخرج من القائمة لأنّه مذكورٌ في وصفةٍ سارية.
 *
 * فإخراجُه يترك وصفاتٍ تشير إلى صنفٍ لا يُعَدّ — فتُحسَب لها كلفةٌ
 * ولا يُقابلها عدٌّ على الرفّ، ويظهر فرقُها الأسبوعيّ بحجم ما اشتُري
 * منه. والوصفةُ تُصحَّح أوّلاً، ثمّ يخرج الصنف.
 */
export class ItemInUseError extends Error {
  constructor(public readonly recipes: readonly string[]) {
    super(
      `هذا الصنف مكوّنٌ في ${countNounGen(recipes.length, RECIPE)} ${recipes.length === 2 ? "ساريتين" : "سارية"} (${recipes.slice(0, 5).join("، ")}`
      + `${recipes.length > 5 ? "…" : ""}). احذفه من هذه الوصفات أولاً، ثم أخرجه من المخزون.`,
    );
    this.name = "ItemInUseError";
  }
}

/**
 * يُخرج صنفَ مخزونٍ من القائمة — **ولا يحذف تاريخه**.
 *
 * ── ولماذا إخراجٌ لا حذف ──
 *
 * الصنفُ مذكورٌ في بنود فواتير، وحركات مخزون، وأسطر جردٍ مقفَل. فحذفُه
 * يجعل تلك الأسطر تشير إلى لا شيء — وأسطرُ الجرد المقفَل مجمَّدةٌ
 * عمداً كي يبقى التقريرُ التاريخيّ صادقاً. والقاعدةُ نفسُها في
 * المورّدين منذ اليوم الأوّل: **يُدمَج ويُعطَّل، ولا يُحذف**.
 *
 * فالذي يقع هو `is_active = false`: يختفي من الجرد ومن قوائم اختيار
 * المكوّنات، ويبقى ما مضى كما حُسب.
 */
export async function retireStockItem(
  productId: string,
  actorId: string,
  conn: Conn = db,
): Promise<{ name: string }> {
  return conn.transaction(async (tx) => {
    const [row] = (await tx.execute<{ name_ar: string }>(sql`
      select p.name_ar from products p
       where p.id = ${productId} and p.is_stock_item and p.is_active
       limit 1
    `)).rows;
    if (!row) throw new NotFound("هذا الصنف لم يعد في الجرد، فربما أُخرج من نافذة أخرى. حدّث الصفحة.");

    /* الوصفاتُ السارية وحدها تمنع — والمؤرشفةُ ذكرى، لا استعمال */
    const used = (await tx.execute<{ name_ar: string }>(sql`
      select distinct mp.name_ar
        from recipe_ingredients ri
        join recipe_versions v on v.id = ri.recipe_version_id
        join recipes r on r.id = v.recipe_id
        join products mp on mp.id = r.product_id
       where ri.product_id = ${productId}
         and v.status = 'ACTIVE' and v.effective_to is null
       order by mp.name_ar
    `)).rows;
    if (used.length > 0) throw new ItemInUseError(used.map((u) => String(u.name_ar)));

    await tx.execute(sql`update products set is_active = false where id = ${productId}`);

    await recordAudit({
      actorId,
      action: "STOCK_ITEM_RETIRED",
      entityType: "product",
      entityId: productId,
      before: { الصنف: String(row.name_ar), قائم: true },
      after: { قائم: false },
    }, tx);

    return { name: String(row.name_ar) };
  });
}

/**
 * إعادةُ صنفٍ أُخرج — تراجعُ «أخرِجه» من الإشعار.
 *
 * الإخراجُ تعطيلٌ لا حذف، فعكسُه تامّ: يعود إلى شاشة العدّ وقوائم المكوّنات،
 * وتاريخُه لم يُمسّ أصلاً. ويُكتب في السجلّ كما كُتب الإخراج.
 */
export async function restoreStockItem(
  productId: string,
  actorId: string,
  conn: Conn = db,
): Promise<{ name: string }> {
  return conn.transaction(async (tx) => {
    const [row] = (await tx.execute<{ name_ar: string }>(sql`
      select p.name_ar from products p
       where p.id = ${productId} and p.is_stock_item and not p.is_active
       limit 1
    `)).rows;
    if (!row) throw new NotFound("لا صنف مُخرَج بهذا المعرّف، فربما أُعيد من قبل. حدّث الصفحة.");

    await tx.execute(sql`update products set is_active = true where id = ${productId}`);

    await recordAudit({
      actorId,
      action: "STOCK_ITEM_RESTORED",
      entityType: "product",
      entityId: productId,
      before: { الصنف: String(row.name_ar), قائم: false },
      after: { قائم: true },
    }, tx);

    return { name: String(row.name_ar) };
  });
}

/**
 * بدايةُ النسخة السارية تُقدَّم إلى يومٍ أسبق — حين بدأ التغييرُ فعلاً قبل أن نقرأه.
 *
 * فودكس غيّر «V60 كولومبي» إلى الناتشرل يوم وصوله من كوهي (١٥ نوفمبر ٢٠٢٦)، ولم يُقرأ الكتالوجُ إلّا
 * يوم ٢٣، فصرف التطبيقُ المارقو ثمانيةَ أيّام. والحفظُ يرفض نسخةً قبل السارية — بحقّ — فهذا بابٌ ضيّق:
 * السابقةُ تنتهي قبل اليوم الجديد، والساريةُ تبدأ منه، ولا يُقبل إن كان في الأيّام التي يتغيّر حسابُها
 * جردٌ مقفَل، ولا إلى يومٍ لا يبقى للسابقة بعده يوم.
 */
export async function moveRecipeVersionStart(
  input: { menuProductId: string; effectiveFrom: string; actorId: string },
  conn: Conn = db,
): Promise<{ version: number; from: string; was: string }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.effectiveFrom)) throw new Error("اكتب التاريخ بصيغة YYYY-MM-DD");
  return conn.transaction(async (tx) => {
    const [cur] = (await tx.execute<{ id: string; version: number; recipe_id: string; effective_from: string }>(sql`
      select v.id, v.version, v.recipe_id, v.effective_from from recipe_versions v join recipes r on r.id = v.recipe_id
       where r.product_id = ${input.menuProductId} and v.status = 'ACTIVE' and v.effective_to is null limit 1
    `)).rows;
    if (!cur) throw new Error("لا نسخة سارية لهذا الصنف");
    if (input.effectiveFrom >= cur.effective_from) throw new Error(`النسخة السارية تبدأ ${cur.effective_from}. اختر يوماً قبله`);
    const [prev] = (await tx.execute<{ id: string; effective_from: string }>(sql`
      select id, effective_from from recipe_versions
       where recipe_id = ${cur.recipe_id} and status = 'ACTIVE' and effective_to is not null and effective_to < ${cur.effective_from}
       order by effective_to desc limit 1
    `)).rows;
    if (prev && input.effectiveFrom <= prev.effective_from) throw new Error(`النسخة السابقة تبدأ ${prev.effective_from}، فلا يبقى لها يوم. اختر يوماً بعده`);
    const [locked] = (await tx.execute<{ period_start: string; period_end: string }>(sql`
      select period_start, period_end from inventory_counts
       where status = 'FINALISED' and period_end >= ${input.effectiveFrom} and period_start < ${cur.effective_from} limit 1
    `)).rows;
    if (locked) throw new RecipeLockedError(String(locked.period_start), String(locked.period_end));

    const dayBefore = isoDay(new Date(Date.parse(`${input.effectiveFrom}T00:00:00Z`) - 86_400_000));
    if (prev) await tx.update(recipeVersions).set({ effectiveTo: dayBefore }).where(eq(recipeVersions.id, prev.id));
    await tx.update(recipeVersions).set({ effectiveFrom: input.effectiveFrom }).where(eq(recipeVersions.id, cur.id));
    await recordAudit({
      actorId: input.actorId,
      action: "RECIPE_VERSION_CORRECTED",
      entityType: "recipe_version",
      entityId: cur.id,
      before: { يسري_من: cur.effective_from },
      after: { يسري_من: input.effectiveFrom, السبب: "بدأ التغيير فعلاً قبل قراءته" },
    }, tx);
    return { version: Number(cur.version), from: input.effectiveFrom, was: cur.effective_from };
  });
}
