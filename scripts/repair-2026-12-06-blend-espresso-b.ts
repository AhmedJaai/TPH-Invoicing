/**
 * تتمّةُ «انقل الاستهلاك والمشتريات إلى بلند اسبريسو» — أحمد، ٦ ديسمبر ٢٠٢٦:
 * «أوّلُ طلبيةِ بلند اسبريسو ٢٥ نوفمبر ٣ كيلو واستُخدمت يوم ٣٠، وبعدها بقيّةُ الطلبات».
 *
 * فالتحوّلُ الفعليّ **٣٠ نوفمبر** لا ٣ ديسمبر (تاريخُ قراءة التطبيق للكتالوج). ويشهد لقوله فودكس:
 * عدُّ ٢٨ نوفمبر «Blend fusion ٣٫٣٧١» كان يضمّ الثلاثةَ كيلو (٣٧١ فيوجن استُهلكت يوم ٢٩: ٣٧٨ جراماً)،
 * وعدُّ ٢ ديسمبر: Fusion = ٠ وEspresso = ١٫٦ كجم (٣٠٠٠ − ١٬٣٥٠ استهلاكَ ٣٠–٢).
 *
 *   ١. بدايةُ النسخة السارية لكلّ وصفةٍ على Blend espresso تُقدَّم من ٣ ديسمبر إلى ٣٠ نوفمبر —
 *      بالباب المصمَّم لها (`moveRecipeVersionStart`: تُغلَق السابقةُ قبلها، ولا يُقبل إن مسّ جرداً مقفَلاً).
 *   ٢. افتتاحيُّ جرد ٢٩ نوفمبر–٥ ديسمبر يدوياً: Espresso ٣٠٠٠ جم، وFusion ٣٧١ جم (٣٬٣٧١ − ٣٠٠٠)
 *      — وإلّا ورث Fusion الثلاثةَ كيلو من عدّ ٢٨ نوفمبر فظهر فرقٌ كاذب عند عدّ هذا الأسبوع.
 *      (المقفَلُ لا يُمسّ: جردُ ٢٢–٢٨ نوفمبر يعدّ البلندَين معاً تحت اسمٍ واحد، وفرقُه يبقى ‑١٫٥٣٢ في الحالين.)
 *
 * معاينةٌ بمعاملةٍ تُلغى، وتنفيذٌ بالعلم. ومرّتين = مرّة.
 *
 *   npx tsx --env-file=.env scripts/repair-2026-12-06-blend-espresso-b.ts                              ← يعرض
 *   npx tsx --env-file=.env scripts/repair-2026-12-06-blend-espresso-b.ts --i-know-this-is-production  ← ينفّذ
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { loadManualOpenings, recomputeCount, setOpenings } from "@/services/inventory.service";
import { moveRecipeVersionStart } from "@/services/recipe.service";
import type { Conn } from "@/services/types";
import { writeAllowed } from "./lib/guard-write";

const WRITE = writeAllowed();

const FUSION = "81aa4114-95b0-4562-9196-ae31fd84e031";
const ESPRESSO = "55e8cd48-5fe2-43d8-8f3f-c5783cc426ec";
const SWITCH_DAY = "2026-11-30";
const WEEK = { start: "2026-11-29", end: "2026-12-05" };

/** افتتاحيُّ الأسبوع بالمِلّي-جرام: ٣٠٠٠ جم اسبريسو، و٣٧١ جم فيوجن (٣٬٣٧١ − ٣٠٠٠). */
const OPENINGS = [
  { productId: ESPRESSO, enteredMilli: 3_000_000, unit: "G" as const, note: "طلبيةُ ٢٥ نوفمبر (٣ كجم) لم تُستعمل قبل ٣٠ نوفمبر — أحمد، ٦ ديسمبر ٢٠٢٦" },
  { productId: FUSION, enteredMilli: 371_000, unit: "G" as const, note: "عدُّ ٢٨ نوفمبر ٣٬٣٧١ جم كان يضمّ ٣٠٠٠ اسبريسو — الباقي فيوجن انتهى يوم ٢٩ (فودكس: ٠ يوم ٢ ديسمبر)" },
];

class DryRun extends Error {}

type Row = { blend: string; opening: string | null; purchases: string | null; used: string | null; expected: string | null };
const grams = (v: string | null) => (v === null ? "غير معروف" : `${Number(v) / 1000} جم`);

async function lines(conn: Conn, countId: string) {
  return (await conn.execute<Row>(sql`
    select case when l.product_id = ${FUSION} then 'Blend fusion' else 'Blend espresso' end as blend,
           l.opening_milli as opening, l.purchases_milli as purchases,
           l.theoretical_consumption_milli as used, l.theoretical_closing_milli as expected
      from inventory_count_lines l where l.count_id = ${countId} and l.product_id in (${FUSION}, ${ESPRESSO})
     order by blend desc
  `)).rows;
}
const show = (title: string, rows: Row[]) => {
  console.log(`\n${title}`);
  for (const r of rows) console.log(`  ${r.blend.padEnd(14)} افتتاحي ${grams(r.opening)} · مشتريات ${grams(r.purchases)} · استهلاك ${grams(r.used)} · متوقَّع ${grams(r.expected)}`);
};

async function main() {
  console.log("المضيف:", new URL(process.env.DATABASE_URL ?? "postgres://?").host);
  const owner = (await db.execute<{ id: string }>(sql`select id from users where role = 'OWNER' and is_active order by created_at limit 1`)).rows[0];
  if (!owner) throw new Error("لا مالك");

  const count = (await db.execute<{ id: string; status: string }>(sql`
    select id, status from inventory_counts where period_start = ${WEEK.start} and period_end = ${WEEK.end} and branch_id is not null
  `)).rows[0];
  if (!count) throw new Error("جردُ الأسبوع غير موجود");
  if (count.status !== "DRAFT") throw new Error(`جردُ الأسبوع ${count.status} لا مسوّدة — لا يُعاد حسابُه`);

  /* ── الوصفاتُ التي على Espresso اليوم ── */
  const current = (await db.execute<{ menu_id: string; name: string; effective_from: string; recipe_id: string }>(sql`
    select r.product_id as menu_id, p.name_ar as name, v.effective_from, r.id as recipe_id
      from recipe_versions v join recipes r on r.id = v.recipe_id join products p on p.id = r.product_id
     where v.status = 'ACTIVE' and v.effective_to is null
       and exists (select 1 from recipe_ingredients i where i.recipe_version_id = v.id and i.product_id = ${ESPRESSO})
     order by p.name_ar
  `)).rows;
  if (current.length === 0) throw new Error("لا وصفةَ على Blend espresso");
  const todo = current.filter((c) => c.effective_from > SWITCH_DAY);
  console.log(`\nوصفاتٌ على Blend espresso: ${current.length} · تحتاج تقديمَ البدء إلى ${SWITCH_DAY}: ${todo.length}`);

  /* السابقةُ لكلّ منها **فيوجن** حقّاً — وإلّا امتدّت وصفةُ اسبريسو فوق نسخةٍ لم تكن كذلك */
  for (const c of todo) {
    const prev = (await db.execute<{ fusion: boolean; espresso: boolean; effective_to: string }>(sql`
      select v.effective_to,
             exists (select 1 from recipe_ingredients i where i.recipe_version_id = v.id and i.product_id = ${FUSION}) as fusion,
             exists (select 1 from recipe_ingredients i where i.recipe_version_id = v.id and i.product_id = ${ESPRESSO}) as espresso
        from recipe_versions v
       where v.recipe_id = ${c.recipe_id} and v.status = 'ACTIVE' and v.effective_to is not null and v.effective_to < ${c.effective_from}
       order by v.effective_to desc limit 1
    `)).rows[0];
    if (!prev || !prev.fusion || prev.espresso) throw new Error(`«${c.name}»: السابقةُ ليست نسخةَ Fusion — توقّف`);
  }
  const before = await lines(db, count.id);
  show("الأسبوع قبل:", before);

  const apply = async (tx: Conn) => {
    for (const c of todo) {
      const m = await moveRecipeVersionStart({ menuProductId: c.menu_id, effectiveFrom: SWITCH_DAY, actorId: owner.id }, tx);
      console.log(`  ← ${c.name}: النسخة ${m.version} من ${m.was} إلى ${m.from}`);
    }
    const manual = await loadManualOpenings(count.id, tx);
    const same = OPENINGS.every((o) => manual.get(o.productId)?.enteredMilli === o.enteredMilli && manual.get(o.productId)?.unit === o.unit);
    if (same) console.log("  ✓ الافتتاحيّان مكتوبان أصلاً");
    else console.log("  ← افتتاحيّا الأسبوع:", JSON.stringify(await setOpenings(count.id, OPENINGS, owner.id, tx)));
    await recomputeCount(count.id, tx);
    return lines(tx, count.id);
  };

  if (!WRITE) {
    let after: Row[] = [];
    try { await db.transaction(async (tx) => { after = await apply(tx); throw new DryRun(); }); }
    catch (e) { if (!(e instanceof DryRun)) throw e; }
    show("الأسبوع بعد (معاينةٌ أُلغيت — لم يُكتب شيء):", after);
    console.log("\nأعِد الأمر مع --i-know-this-is-production للتنفيذ.");
    return;
  }
  const after = await db.transaction((tx) => apply(tx));
  show("الأسبوع بعد:", after);
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
