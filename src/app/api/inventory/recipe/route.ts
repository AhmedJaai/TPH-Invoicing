/**
 * الوصفات — حفظُ نسخةٍ وتفعيلُها.
 *
 * ولا تُعدَّل نسخةٌ في مكانها أبداً: التعديلُ نسخةٌ جديدة بتاريخٍ
 * جديد. فتقريرُ الأسبوع الماضي يبقى محسوباً بالوصفة التي كانت عاملةً
 * فيه — وهذا هو الشرطُ الذي بلا وفائه يصير كلُّ تقريرٍ تاريخيّ كاذباً.
 */
import { z } from "zod";
import { readJson } from "@/lib/request-body";
import { NextResponse } from "next/server";
import { guard, respondTo, failWith } from "@/services/guard";
import {
  RecipeLockedError, activateRecipeVersion, correctRecipeVersion, deleteRecipe, moveRecipeVersionStart,
  saveRecipeVersion, type IngredientDraft,
} from "@/services/recipe.service";
import { backdateRecipeBatch, restoreRecipeBatch } from "@/services/recipe-batch.service";
import { loadPnl, type PnlView } from "@/services/profit.service";
import { RECIPE, countNoun, countNounGen } from "@/lib/arabic";
import { formatRiyalsDisplay } from "@/lib/money";
import { formatDay, formatMonth } from "@/lib/riyadh-time";
import { decimalToMilli } from "@/lib/inventory/units";
import { MAX_PREP_LOSS_BP } from "@/lib/inventory/consumption";
import { isStoredUnit } from "@/lib/unit-conversion";

export const runtime = "nodejs";


const IngredientBody = z.object({
  productId: z.string().trim().min(1).max(64).optional(),
  /** الكمّيّة كما كتبها الإنسان: «18». */
  /* نصّاً لا عدداً عائماً (القيد ٣) — الشاشةُ ترسله نصّاً، والعددُ كان باباً لـ0.1 العائمة */
  quantity: z.string().max(30).optional(),
  unit: z.string().max(10).optional(),
  /** فاقدُ التجهيز نسبةً مئويّة: «2.5». */
  prepLossPercent: z.string().max(10).nullable().optional(),
  note: z.string().max(500).nullable().optional(),
});
type IngredientBody = z.infer<typeof IngredientBody>;

const Body = z.object({
  action: z.enum(["save", "activate", "correct", "delete", "move-start", "backdate", "backdate-undo"]).optional(),
  versionId: z.string().trim().min(1).max(64).optional(),
  menuProductId: z.string().trim().min(1).max(64).optional(),
  effectiveFrom: z.string().max(10).optional(),
  /** يومُ دفعة الوصفات التي قُرئت من فودكس. */
  batchDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  yieldQuantity: z.string().max(30).nullable().optional(),
  yieldUnit: z.string().max(10).nullable().optional(),
  note: z.string().max(500).nullable().optional(),
  activate: z.boolean().optional(),
  ingredients: z.array(IngredientBody).max(200).optional(),
});
type Body = z.infer<typeof Body>;

/** أثرُ التطبيق في ربح الشهر — من مصدره نفسِه قبلُ وبعدُ، بالاسم الذي يحمله هناك. */
function profitMoved(month: string, before: PnlView, after: PnlView): string {
  const [a, b] = [before.pnl.profitMinor, after.pnl.profitMinor];
  if (a === null || b === null) return "";
  return a === b ? `وربح ${formatMonth(month)} لم يتغيّر.` : `وربح ${formatMonth(month)} صار ${formatRiyalsDisplay(b)} ريالاً بعد أن كان ${formatRiyalsDisplay(a)}.`;
}

export async function POST(request: Request) {
  let user;
  try {
    user = await guard("inventory-recipe", "recipe:edit");
  } catch (e) {
    const mapped = respondTo(e);
    if (mapped) return mapped;
    throw e;
  }

  const read = await readJson(request, Body);
  if (!read.ok) return read.response;
  const body: Body = read.body;

  try {
    if (body.action === "activate") {
      if (!body.versionId) return NextResponse.json({ error: "لم تحدّد النسخة" }, { status: 400 });
      await activateRecipeVersion(body.versionId, user.id);
      return NextResponse.json({ ok: true, message: "فُعّلت النسخة، وأُغلقت النسخة السابقة في اليوم الذي قبلها." });
    }

    if (body.action === "backdate" || body.action === "backdate-undo") {
      if (!body.batchDay) return NextResponse.json({ error: "لم تحدّد يوم الوصفات" }, { status: 400 });
      const month = body.batchDay.slice(0, 7);
      const before = await loadPnl(month);
      if (body.action === "backdate") {
        const r = await backdateRecipeBatch({ day: body.batchDay, from: body.effectiveFrom ?? "", actorId: user.id });
        return NextResponse.json({
          ok: true, ...r,
          message: `صارت ${countNoun(r.recipes, RECIPE)} تسري من ${formatDay(body.effectiveFrom ?? "")}${r.later > 0 ? `، ما عدا ${countNounGen(r.later, RECIPE)} تبدأ بعده` : ""}. ${profitMoved(month, before, await loadPnl(month))}`,
        });
      }
      const r = await restoreRecipeBatch({ day: body.batchDay, actorId: user.id });
      return NextResponse.json({
        ok: true, ...r,
        message: `رجعت ${countNoun(r.recipes, RECIPE)} إلى ${formatDay(body.batchDay)}. ${profitMoved(month, before, await loadPnl(month))}${r.left > 0 ? ` وبقيت ${countNoun(r.left, RECIPE)} كما هي لأنها تغيّرت بعد التطبيق.` : ""}`,
      });
    }

    if (!body.menuProductId) return NextResponse.json({ error: "لم تحدّد الصنف المباع" }, { status: 400 });

    if (body.action === "move-start") {
      const r = await moveRecipeVersionStart({ menuProductId: body.menuProductId, effectiveFrom: body.effectiveFrom ?? "", actorId: user.id });
      return NextResponse.json({ ok: true, ...r, message: `صارت النسخة ${r.version} تسري من ${r.from} بدل ${r.was}، وأُغلقت سابقتها قبله.` });
    }

    if (body.action === "delete") {
      const gone = await deleteRecipe(body.menuProductId, user.id);
      return NextResponse.json({
        ok: true,
        message: `حُذفت وصفة «${gone.name}» بكل نسخها (${gone.deletedVersions}).`,
      });
    }

    const ingredients: IngredientDraft[] = [];
    for (const raw of body.ingredients ?? []) {
      if (!raw.productId) continue;
      if (!isStoredUnit(raw.unit)) {
        return NextResponse.json({ error: "وحدة أحد المكوّنات غير معروفة" }, { status: 400 });
      }
      const quantityMilli = decimalToMilli((raw.quantity ?? "").trim());
      if (quantityMilli === null || quantityMilli <= 0) {
        return NextResponse.json({ error: `تعذّرت قراءة كمية أحد المكوّنات: «${String(raw.quantity ?? "")}»` }, { status: 400 });
      }

      /* النسبةُ تُكتب مئويّةً وتُخزَّن نقاطَ أساسٍ صحيحة — لا كسرَ عائم */
      let prepLossBp: number | null = null;
      if (raw.prepLossPercent !== null && raw.prepLossPercent !== undefined && String(raw.prepLossPercent).trim() !== "") {
        const milli = decimalToMilli(String(raw.prepLossPercent).trim());
        if (milli === null) return NextResponse.json({ error: "تعذّرت قراءة نسبة فاقد التجهيز" }, { status: 400 });
        prepLossBp = Math.round(milli / 10);
        if (prepLossBp < 0 || prepLossBp > MAX_PREP_LOSS_BP) {
          return NextResponse.json({ error: "فاقد التجهيز يجب أن يكون من صفر إلى أقل من مئة بالمئة" }, { status: 400 });
        }
      }

      ingredients.push({ productId: raw.productId, quantityMilli, unit: raw.unit, prepLossBp, note: raw.note ?? null });
    }

    const yieldUnit = body.yieldUnit ?? null;
    if (yieldUnit !== null && !isStoredUnit(yieldUnit)) {
      return NextResponse.json({ error: "وحدة ناتج الوصفة غير معروفة" }, { status: 400 });
    }
    const yieldQuantityMilli = body.yieldQuantity === null || body.yieldQuantity === undefined || String(body.yieldQuantity).trim() === ""
      ? null
      : decimalToMilli(String(body.yieldQuantity).trim());
    if (yieldQuantityMilli !== null && (yieldQuantityMilli <= 0 || yieldUnit === null)) {
      return NextResponse.json({ error: "اكتب ناتج الوصفة بكميته ووحدته معاً" }, { status: 400 });
    }

    /*
      ── التصحيحُ غيرُ التغيير ──

      التصحيحُ يقول «كانت دائماً كذا وأخطأنا في كتابتها»، فيسري على ما
      مضى ولا يُنشئ نسخة. والتغييرُ يقول «من هنا صار كذا»، فيُؤرَّخ.
    */
    if (body.action === "correct") {
      const fixed = await correctRecipeVersion({
        menuProductId: body.menuProductId, ingredients, actorId: user.id,
      });
      return NextResponse.json({
        ok: true, ...fixed,
        message: `صُحّحت النسخة ${fixed.version}، ويسري التصحيح على كل الأسابيع.`,
      });
    }

    const result = await saveRecipeVersion({
      menuProductId: body.menuProductId,
      effectiveFrom: body.effectiveFrom ?? "",
      yieldQuantityMilli,
      yieldUnit,
      note: body.note ?? null,
      ingredients,
      activate: body.activate !== false,
      actorId: user.id,
    });

    return NextResponse.json({
      ok: true, ...result,
      message: result.activated
        ? `حُفظت النسخة ${result.version}، وتسري من ${body.effectiveFrom}.`
        : `حُفظت النسخة ${result.version} مسودة، ولا تدخل في الحساب حتى تفعّلها.`,
    });
  } catch (e) {
    /* «حُسب بها جردٌ مقفَل» خبرٌ عن الحال لا عطبٌ في الطلب */
    if (e instanceof RecipeLockedError) {
      return NextResponse.json({ error: e.message }, { status: 409 });
    }
    return failWith(e, "inventory-recipe");
  }
}
