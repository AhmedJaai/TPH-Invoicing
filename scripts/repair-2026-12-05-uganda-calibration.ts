/**
 * Uganda: فاقدُ ضبط الطحن يُسجَّل هدراً — أحمد، ٥ ديسمبر ٢٠٢٦: «سجّله هدراً».
 *
 * مشترى Uganda يطابق فودكس كيلو بكيلو، والجردُ الأسبوعيّ يجد نقصاً كلَّ أسبوع (٠٫٣–١٫٣ كيلو،
 * ~١٩٪ من الاستهلاك) فظهر في «يحتاج قرارك» نقصاً لا تفسّره الوصفات (٤٨١ ريالاً، أكتوبر ونوفمبر).
 * فيُسجَّل نقصُ كلّ أسبوعٍ من أكتوبر ونوفمبر هدراً بسبب «معايرة» في أسبوعه نفسه — لا كتلةً
 * في آخر الشهر تُفسد جرداً واحداً. والأسبوعُ المقفل يُعاد فتحُه بسببٍ مكتوب ثمّ يُقفل.
 * وأسبوع ٢٢–٢٨ نوفمبر لا فرقَ محسوباً فيه (نفد الصنف) فلا يُكتب له شيء.
 *
 * بخدمات التطبيق (الأثرُ باسم المالك). ومرّتين = مرّة: مفتاحُ طلبٍ لكلّ أسبوع.
 *
 *   npx tsx --env-file=.env scripts/repair-2026-12-05-uganda-calibration.ts                              ← يعرض
 *   npx tsx --env-file=.env scripts/repair-2026-12-05-uganda-calibration.ts --i-know-this-is-production  ← ينفّذ
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { finaliseCount, recomputeCount, reopenCount } from "@/services/inventory.service";
import { recordWaste } from "@/services/inventory-movement.service";
import { refreshRecurringGaps } from "@/services/finance-attention.service";
import { writeAllowed } from "./lib/guard-write";

const WRITE = writeAllowed();
const FROM = "2026-10-04";
const TO = "2026-11-28";
const NOTE = "فاقدُ ضبط الطحن (معايرة) — نقصُ الجرد الأسبوعيّ، سُجّل هدراً بقرار أحمد ٥ ديسمبر ٢٠٢٦";
const REOPEN_WHY = "نقصُ Uganda في هذا الأسبوع فاقدُ ضبط طحن — يُسجَّل هدراً «معايرة» ويُعاد الإقفال (أحمد، ٥ ديسمبر ٢٠٢٦)";

async function main() {
  console.log("المضيف:", new URL(process.env.DATABASE_URL ?? "postgres://?").host);
  const owner = (await db.execute<{ id: string }>(sql`select id from users where role = 'OWNER' and is_active order by created_at limit 1`)).rows[0];
  const product = (await db.execute<{ id: string; base_unit: string }>(sql`select id, base_unit from products where name_ar = 'Uganda' and is_stock_item and is_active`)).rows;
  if (!owner || product.length !== 1) throw new Error("المالك أو صنف Uganda غير موجود أو مكرّر");
  const uganda = product[0];
  if (uganda.base_unit !== "G") throw new Error("وحدة Uganda ليست الجرام — توقّف");

  const weeks = await db.execute<{ id: string; branch_id: string | null; period_start: string; period_end: string; status: string; variance: string | null }>(sql`
    select c.id, c.branch_id, c.period_start, c.period_end, c.status, l.variance_milli::text as variance
      from inventory_counts c join inventory_count_lines l on l.count_id = c.id and l.product_id = ${uganda.id}
     where c.period_start >= ${FROM} and c.period_end <= ${TO} and c.branch_id is not null
     order by c.period_start
  `);
  let total = 0;
  for (const w of weeks.rows) {
    const key = `uganda-calibration:${w.period_start}`;
    const done = (await db.execute<{ n: number }>(sql`select count(*)::int as n from waste_records where client_request_id = ${key} and voided_at is null`)).rows[0];
    const variance = w.variance === null ? null : Number(w.variance);
    if (done?.n) { console.log(`✓ ${w.period_start}→${w.period_end} مسجَّلٌ أصلاً`); continue; }
    if (variance === null || variance >= 0) { console.log(`— ${w.period_start}→${w.period_end}: لا نقصَ محسوب (${variance})`); continue; }
    const qty = -variance;
    total += qty;
    console.log(`${WRITE ? "←" : "سيُسجَّل"} ${w.period_start}→${w.period_end}: ${(qty / 1_000_000).toFixed(3)} كغ هدرَ معايرة`);
    if (!WRITE) continue;
    const reopened = w.status === "FINALISED";
    if (reopened) await reopenCount(w.id, REOPEN_WHY, owner.id);
    /* الفرقُ بالمِلّي من الجرام، والهدرُ يُدخَل بالوحدة نفسها */
    await recordWaste({
      productId: uganda.id, quantityMilli: qty, unit: "G", occurredOn: w.period_end, reason: "CALIBRATION",
      note: NOTE, branchId: w.branch_id, countId: w.id, clientRequestId: key, actorId: owner.id,
    });
    if (reopened) { await recomputeCount(w.id); await finaliseCount(w.id, owner.id); }
  }
  console.log(`المجموع: ${(total / 1_000_000).toFixed(3)} كغ`);
  if (!WRITE) { console.log("لم يُكتب شيء — أعِد الأمر مع --i-know-this-is-production"); return; }
  const gaps = await refreshRecurringGaps();
  console.log("\nالأصنافُ المتكرّرُ فرقُها الآن:");
  for (const g of gaps) console.log(`  ${g.kind === "SHORTAGE" ? "نقص" : "فوق المتاح"} · ${g.name} · ${(g.totalMinor / 100).toFixed(2)} ريال`);
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
