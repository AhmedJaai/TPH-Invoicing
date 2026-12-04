/**
 * «٣ أصناف تخرج من المخزون أكثر مما تفسّره وصفاتها» (٢٬٠٨٣ ريالاً) — أحمد، ٤ ديسمبر ٢٠٢٦: «افحص المشكلة وحلها».
 *
 * فُحص الثلاثة على الإنتاج، فخرج اثنان منها خطأَ حسابٍ لا فاقداً:
 *
 *   ١. **حليب كوكنت** (٥٦٦): خيارُ «Coconut» على اللاتيه يُباع ~٩٠ مرّة في الشهر، ووصفةُ ٠٫١٨ علبة
 *      كتبها أحمد على صنف «Coconut milk» — لكنّ الخيار لم يُربط به، والخياراتُ كانت تُسقَط من
 *      الاستهلاك. فـ٩٠ × ٠٫١٨ ≈ ١٦ علبة = ما يُشترى كلَّ شهر بالضبط. يُربط الخيار (ومعه «Oat» و«Almond»
 *      بصنفيهما ذوَي الوصفة نفسها)، والشيفرةُ صارت تحسب الخيارَ المربوط (`inventory.service.ts`).
 *   ٢. **Colombia decaf** (١٬٠٣٦): استلامٌ يدويّ بكيلو يومَ ٨ ويومَ ١٤ نوفمبر وفاتورتا «مود القهوة»
 *      ‏84404 و85803 بكيلو في اليومين أنفسهما — الشحنةُ نفسُها حُسبت مرّتين فظهر الكيلوان «نقصاً».
 *      ومثلُها ماتشا ١٧ أكتوبر (INV76) وColombia grabes ١٤ نوفمبر (299218079) — وفودكس يشهد
 *      بشحنةٍ واحدة في كلٍّ منها. يُربط كلُّ استلامٍ ببنده («هو نفسه») في جرده: يُعاد فتحُه بسببٍ
 *      مكتوب، ويُربط، ويُعاد حسابُه ويُقفل.
 *   ٣. **Uganda** (٤٨١): المشترى يطابق فودكس كيلو بكيلو، والفرقُ ~٢٫٧ كيلو شهرياً (١٩٪ من
 *      الاستهلاك) — فاقدٌ حقيقيّ (ضبطُ الطحن أو جرعةٌ أكبر من الوصفة). لا يُمسّ؛ قرارُه لأحمد.
 *
 * بخدمات التطبيق نفسها (الأثرُ في سجلّ التدقيق باسم المالك). ومرّتين = مرّة.
 *
 *   npx tsx --env-file=.env scripts/repair-2026-12-04-stock-gaps.ts                              ← يعرض
 *   npx tsx --env-file=.env scripts/repair-2026-12-04-stock-gaps.ts --i-know-this-is-production  ← ينفّذ
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { isStoredUnit, type StoredUnit } from "@/lib/unit-conversion";
import { finaliseCount, loadReceiptDuplicates, recomputeCount, reopenCount } from "@/services/inventory.service";
import { resolveReceipt } from "@/services/inventory-receipt.service";
import { mapPosProducts } from "@/services/pos-mapping.service";
import { refreshRecurringGaps } from "@/services/finance-attention.service";
import { writeAllowed } from "./lib/guard-write";

const WRITE = writeAllowed();

/** خيارُ الإضافة ← صنفُ القائمة الذي يحمل وصفتَه (برمز فودكس). */
const OPTIONS = [
  { option: "sk-0028", name: "Coconut", recipeOn: "sk-0016" },
  { option: "sk-0029", name: "Oat", recipeOn: "sk-0018" },
  { option: "sk-0030", name: "Almond", recipeOn: "sk-0017" },
] as const;

/** الاستلامُ ← رقمُ الفاتورة التي هو نفسُها. يومٌ واحد وكمّيّةٌ واحدة، وفودكس بشحنةٍ واحدة. */
const RECEIPTS = [
  { id: "8c80f234-a753-40c6-908c-b63998c5ae85", invoice: "INV76", what: "ماتشا خام ١ كغ · ١٧ أكتوبر" },
  { id: "5623db52-00da-42af-9bb4-2ee662c25453", invoice: "84404", what: "Colombia decaf ١ كغ · ٨ نوفمبر" },
  { id: "0a76d5f8-4087-4c5d-a06f-8baf39d438ba", invoice: "85803", what: "Colombia decaf ١ كغ · ١٤ نوفمبر" },
  { id: "becd07b8-3708-44dd-a86a-e742db5d75ae", invoice: "299218079", what: "Colombia grabes ٥ كغ · ١٤ نوفمبر (فاتورة ١٠ نوفمبر)" },
] as const;

const REOPEN_WHY = "استلامٌ يدويّ في هذا الأسبوع هو نفسُ بند فاتورة (اليوم والكمّيّة نفساهما، وفودكس بشحنةٍ واحدة) فحُسبت الشحنةُ مرّتين — يُربط ببنده ويُعاد الإقفال (أحمد، ٤ ديسمبر ٢٠٢٦: «افحص المشكلة وحلها»)";

async function main() {
  console.log("المضيف:", new URL(process.env.DATABASE_URL ?? "postgres://?").host);
  const owner = (await db.execute<{ id: string }>(sql`select id from users where role = 'OWNER' and is_active order by created_at limit 1`)).rows[0];
  if (!owner) throw new Error("لا مالك");

  /* ── ١. الخيارات ── */
  const pos = await db.execute<{ id: string; external_id: string; kind: string; product_id: string | null }>(sql`
    select id, external_id, kind, product_id from pos_products
     where external_id in (${sql.join([...OPTIONS.flatMap((o) => [o.option, o.recipeOn])].map((x) => sql`${x}`), sql`, `)})
  `);
  const byExt = new Map(pos.rows.map((r) => [r.external_id, r]));
  for (const o of OPTIONS) {
    const opt = byExt.get(o.option);
    const target = byExt.get(o.recipeOn);
    if (!opt || opt.kind !== "MODIFIER" || !target?.product_id) throw new Error(`«${o.name}»: الخيار أو صنفُ وصفته غير موجود`);
    const recipe = (await db.execute<{ n: number }>(sql`
      select count(*)::int as n from recipes r join recipe_versions v on v.recipe_id = r.id
       where r.product_id = ${target.product_id} and v.status = 'ACTIVE'
    `)).rows[0];
    if (!recipe?.n) throw new Error(`«${o.name}»: صنفُ ${o.recipeOn} بلا وصفةٍ سارية — لا يُربط`);
    if (opt.product_id === target.product_id) { console.log(`✓ «${o.name}» مربوطٌ أصلاً`); continue; }
    if (opt.product_id) throw new Error(`«${o.name}» مربوطٌ بصنفٍ آخر — لا يُكتب فوقه`);
    if (!WRITE) { console.log(`سيُربط «${o.name}» (${o.option}) بصنف ${o.recipeOn}`); continue; }
    const m = await mapPosProducts({ posProductIds: [opt.id], productId: target.product_id, actorId: owner.id });
    console.log(`← رُبط «${o.name}» بـ«${m.productName}»`);
  }

  /* ── ٢. الاستلاماتُ المكرَّرة ── */
  const units = await db.execute<{ id: string; base_unit: string }>(sql`select id, base_unit from products`);
  const baseUnitOf = new Map<string, StoredUnit>(units.rows.flatMap((r) => (isStoredUnit(r.base_unit) ? [[r.id, r.base_unit] as const] : [])));
  const open = await loadReceiptDuplicates("2026-01-01", "2026-12-31", null, baseUnitOf);
  const plan: { id: string; lineId: string; what: string; day: string }[] = [];
  for (const r of RECEIPTS) {
    const row = (await db.execute<{ received_on: string; invoice_line_id: string | null }>(sql`
      select received_on, invoice_line_id from inventory_receipts where id = ${r.id} and voided_at is null
    `)).rows[0];
    if (!row) throw new Error(`${r.what}: الاستلام غير موجود أو ملغى`);
    const hit = open.find((d) => d.receiptId === r.id && d.invoiceNumber === r.invoice && d.basis === "SAME_QUANTITY");
    if (row.invoice_line_id) { console.log(`✓ ${r.what} مربوطٌ أصلاً`); continue; }
    if (!hit) throw new Error(`${r.what}: لا مرشّحَ بالكمّيّة نفسها في فاتورة ${r.invoice} — توقّف`);
    plan.push({ id: r.id, lineId: hit.invoiceLineId, what: `${r.what} ← فاتورة ${r.invoice}`, day: row.received_on });
  }
  const counts = await db.execute<{ id: string; period_start: string; period_end: string; status: string }>(sql`
    select id, period_start, period_end, status from inventory_counts where branch_id is not null
  `);
  const weekOf = (day: string) => counts.rows.find((c) => c.period_start <= day && c.period_end >= day) ?? null;
  const byWeek = new Map<string, typeof plan>();
  for (const p of plan) {
    const w = weekOf(p.day);
    const key = w?.id ?? "";
    byWeek.set(key, [...(byWeek.get(key) ?? []), p]);
  }
  for (const [countId, items] of byWeek) {
    const w = counts.rows.find((c) => c.id === countId);
    console.log(`\nجرد ${w ? `${w.period_start}→${w.period_end} (${w.status})` : "— لا جرد"}:`);
    for (const p of items) console.log(`  ${WRITE ? "←" : "سيُربط"} ${p.what}`);
    if (!WRITE) continue;
    const reopened = w?.status === "FINALISED";
    if (reopened) await reopenCount(countId, REOPEN_WHY, owner.id);
    for (const p of items) await resolveReceipt(p.id, { kind: "LINK", invoiceLineId: p.lineId }, owner.id);
    if (reopened) {
      await recomputeCount(countId);
      await finaliseCount(countId, owner.id);
      console.log("  ← أُعيد حسابُ الجرد وأُقفل");
    }
  }

  /* ── ٣. البندُ في «يحتاج قرارك» يُعاد حسابُه ── */
  if (!WRITE) { console.log("\nلم يُكتب شيء — أعِد الأمر مع --i-know-this-is-production"); return; }
  const gaps = await refreshRecurringGaps();
  console.log("\nالأصنافُ المتكرّرُ فرقُها الآن:");
  for (const g of gaps) console.log(`  ${g.kind === "SHORTAGE" ? "نقص" : "فوق المتاح"} · ${g.name} · ${g.months.join("، ")} · ${(g.totalMinor / 100).toFixed(2)} ريال`);
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
