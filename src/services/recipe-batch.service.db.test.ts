import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { caught, withRollback } from "@/test/db";
import { importLatteSales, isolateProducts, latteSalesFile, makeActor, makeBranch, makeMenuProduct, makeStockProduct } from "@/test/inventory";
import { computeConsumption } from "@/lib/inventory/consumption";
import { indexRecipeVersions } from "@/lib/inventory/recipe";
import { weekdayOf } from "@/lib/growth/cube";
import { addDays, monthEndDay, todayInRiyadh } from "@/lib/riyadh-time";
import { DISMISSED, recipeBatchKey } from "@/lib/signal-decisions";
import { loadSoldForReport, saveActualCounts, startCount } from "./inventory.service";
import { backdateRecipeBatch, laterStarts, loadAppliedBatch, loadRecipeBatch, restoreRecipeBatch } from "./recipe-batch.service";
import { loadRecipeVersions, saveRecipeVersion } from "./recipe.service";
import type { Tx } from "./types";

/**
 * وصفةٌ صُحّحت في فودكس فقُرئت متأخّرة — على المخطّط الحقيقيّ.
 *
 * والسؤالُ: أيصحّ ما قبلها كلُّه، ويرجع كما كان بضغطة، ولا يُمسّ شهرٌ أُقفل ولا جردٌ عُدّ فيه ما اختلف؟
 */
const TODAY = todayInRiyadh();
/* آخرُ الشهر الماضي يومُ القراءة: اختبارٌ يعمل في أوّل يومٍ من الشهر كما في آخره */
const BATCH = monthEndDay(addDays(`${TODAY.slice(0, 7)}-01`, -1).slice(0, 7));
const START = `${BATCH.slice(0, 7)}-01`;
const SOLD = addDays(START, 9);

async function setup(tx: Tx) {
  const actorId = await makeActor(tx);
  const branch = await makeBranch(tx);
  const cup = await makeStockProduct(tx, "كوب", "PIECE");
  const lid = await makeStockProduct(tx, "غطاء", "PIECE");
  const latte = await makeMenuProduct(tx, "لاتيه");
  await isolateProducts(tx, [cup, lid, latte]);
  await tx.execute(sql`delete from month_closes`);
  await tx.execute(sql`update recipe_versions set source = 'HUMAN'`);
  const recipe = (lidMilli: number, from: string) => saveRecipeVersion({
    menuProductId: latte, effectiveFrom: from, activate: true, actorId, source: "FOODICS_CATALOG",
    ingredients: [{ productId: cup, quantityMilli: 1_000, unit: "PIECE" }, { productId: lid, quantityMilli: lidMilli, unit: "PIECE" }],
  }, tx);
  await recipe(1_000, START);
  await recipe(200, BATCH);
  /* قُرئت من فودكس يومَ سريانها */
  await tx.execute(sql`update recipe_versions set created_at = (${BATCH} || ' 06:00:00+03')::timestamptz where effective_from = ${BATCH}`);
  await importLatteSales(tx, latteSalesFile(10, SOLD, "ORD", branch.nameAr), actorId, latte, branch.nameAr);
  const lidsUsed = async () => {
    const versions = await loadRecipeVersions(tx);
    const sold = await loadSoldForReport(START, addDays(BATCH, -1), versions, tx);
    return computeConsumption(sold, indexRecipeVersions(versions)).byIngredient.get(lid)?.canonicalMilli ?? 0;
  };
  return { actorId, branch, cup, lid, latte, lidsUsed };
}

describe("وصفةٌ صُحّحت في فودكس", () => {
  it("يُعرض ما حُسب زيادةً قبل أن يُضغط شيء، ثمّ تسري من أوّل الشهر، ثمّ ترجع كما كانت", () =>
    withRollback(async (tx) => {
      const { actorId, lid, lidsUsed } = await setup(tx);
      expect(await lidsUsed()).toBe(10_000);

      const b = (await loadRecipeBatch(null, tx))!;
      expect(b).toMatchObject({ day: BATCH, from: START, kept: [] });
      expect(b.recipes).toHaveLength(1);
      expect(b.ingredients.find((i) => i.productId === lid)).toMatchObject({ before: 1_000, after: 200, overMilli: 8_000 });

      expect(await backdateRecipeBatch({ day: BATCH, from: START, actorId }, tx)).toEqual({ recipes: 1, later: 0, kept: 0 });
      expect(await lidsUsed()).toBe(2_000);
      expect(await loadRecipeBatch(null, tx)).toBeNull();
      expect(await loadAppliedBatch(tx)).toMatchObject({ day: BATCH, from: START, recipes: 1, later: [] });
      /* ضغطةٌ ثانية لا تُقدّمها مرّتين */
      expect(String(await caught(backdateRecipeBatch({ day: BATCH, from: START, actorId }, tx)))).toContain("ربما طُبّقت");

      expect(await restoreRecipeBatch({ day: BATCH, actorId }, tx)).toEqual({ recipes: 1, left: 0 });
      expect(await lidsUsed()).toBe(10_000);
      expect(await loadAppliedBatch(tx)).toBeNull();
    }));

  it("«تغيّرت فعلاً ذلك اليوم» تُنهي السؤال", () =>
    withRollback(async (tx) => {
      const { actorId } = await setup(tx);
      await tx.execute(sql`insert into alert_resolutions (key, decision, user_id) values (${recipeBatchKey(BATCH)}, ${DISMISSED}, ${actorId})`);
      expect(await loadRecipeBatch(null, tx)).toBeNull();
    }));

  it("ولا يومَ يُختار قبل أوّل شهرٍ لم يُقفل", () =>
    withRollback(async (tx) => {
      const { actorId } = await setup(tx);
      const closed = addDays(START, -1).slice(0, 7);
      await tx.execute(sql`insert into month_closes (id, month, status) values ('mc-batch', ${closed}, 'CLOSED')`);
      expect((await loadRecipeBatch(null, tx))!.starts).toEqual([START]);
      expect(String(await caught(backdateRecipeBatch({ day: BATCH, from: `${closed}-01`, actorId }, tx)))).toContain("البدايات المعروضة");
      /* وشهرُ الدفعة نفسُه إن أُقفل لا يُسأل عنها */
      await tx.execute(sql`update month_closes set month = ${BATCH.slice(0, 7)} where id = 'mc-batch'`);
      expect(await loadRecipeBatch(null, tx)).toBeNull();
    }));

  it("وجردٌ مقفَل عُدّ فيه الغطاء تبدأ بعده", () =>
    withRollback(async (tx) => {
      const { actorId, branch, cup, lid } = await setup(tx);
      /* الأسبوعُ من الأحد إلى السبت */
      const sunday = addDays(START, (7 - weekdayOf(START)) % 7);
      const end = addDays(sunday, 6);
      const { countId } = await startCount({ branchId: branch.id, periodStart: sunday, periodEnd: end, actorId }, tx);
      await saveActualCounts(countId, [{ productId: cup, actualMilli: 5_000 }], actorId, tx);
      await tx.execute(sql`update inventory_counts set status = 'FINALISED', finalised_at = now() where id = ${countId}`);
      /* عُدّ الكوبُ وحده، والكوبُ لم يختلف: لا يمنع */
      expect((await loadRecipeBatch(null, tx))!.recipes[0].from).toBe(START);
      await tx.execute(sql`update inventory_counts set status = 'DRAFT' where id = ${countId}`);
      await saveActualCounts(countId, [{ productId: lid, actualMilli: 5_000 }], actorId, tx);
      await tx.execute(sql`update inventory_counts set status = 'FINALISED', finalised_at = now() where id = ${countId}`);
      const late = [{ name: expect.stringContaining("لاتيه"), from: addDays(end, 1) }];
      expect(laterStarts((await loadRecipeBatch(null, tx))!)).toEqual(late);
      /* ويُقال بعد التطبيق كما قيل قبله: العنوانُ يقول «من أوّل الشهر» وهذه ليست منه */
      expect(await backdateRecipeBatch({ day: BATCH, from: START, actorId }, tx)).toEqual({ recipes: 1, later: 1, kept: 0 });
      expect((await loadAppliedBatch(tx))!.later).toEqual(late);
    }));
});
