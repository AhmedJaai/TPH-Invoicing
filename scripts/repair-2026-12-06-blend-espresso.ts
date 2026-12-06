/**
 * «غيّرتُ البلند فيوجن إلى بلند اسبريسو، فانقل الاستهلاك والمشتريات تبعه» — أحمد، ٦ ديسمبر ٢٠٢٦.
 *
 * فُحص على الإنتاج وشاهدِ فودكس معاً:
 *
 *   • **الاستهلاك** انتقل أصلاً: كتالوجُ فودكس كتب نسخاً جديدةً لـ١٣ وصفةً تبدأ ٣ ديسمبر بـ«Blend espresso»
 *     (٢٬٢٣٢ جراماً في أسبوع ٢٩ نوفمبر–٥ ديسمبر، وفودكس يقول الرقمَ نفسَه). وما قبلها بقي على Fusion بحقّه.
 *   • **المشتريات** لم تنتقل: صنفُ المورّد «بلند سربيس و» (المحمصة الغربية = «بلند اسبريسو» مقروءةً مشوَّهة)
 *     مربوطٌ بـFusion، فكان استلامُ ٢ ديسمبر (١٢ كجم، فاتورة ٣٠٣٦٥٣٢٠٣) يُحسَب فيوجن في الجرد الجاري —
 *     وأحمد نفسُه سجّله في فودكس على sk-0078 (PUR-000306).
 *
 * فيُعاد ربطُ صنف المورّد بـ«Blend espresso» (بالباب الذي يستعمله الجرد، بمواصفة عبوته كما هي، وفي سجلّ
 * التدقيق بقيمته قبلُ)، ثمّ تُعاد حسابُ **المسوّدات وحدها**. **المقفَلُ لا يُمسّ**: جردُ ٢٢–٢٨ نوفمبر يحمل
 * ٣ كجم (فاتورة ٣٠١٧٨٥١٥٠، ٢٥ نوفمبر) تحت Fusion — وهي اسبريسو (قال أحمد لاحقاً، ٦ ديسمبر)، وتتمّتُها في
 * `repair-2026-12-06-blend-espresso-b.ts`: التحوّلُ بدأ ٣٠ نوفمبر لا ٣ ديسمبر.
 *
 * يعرض الأثرَ أوّلاً بمعاملةٍ تُلغى (لا يُكتب شيء)، ويكتب بالعلم. ومرّتين = مرّة.
 *
 *   npx tsx --env-file=.env scripts/repair-2026-12-06-blend-espresso.ts                              ← يعرض
 *   npx tsx --env-file=.env scripts/repair-2026-12-06-blend-espresso.ts --i-know-this-is-production  ← ينفّذ
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { isStoredUnit } from "@/lib/unit-conversion";
import { recomputeCount } from "@/services/inventory.service";
import { savePurchaseLink } from "@/services/inventory-purchase-link.service";
import type { Conn } from "@/services/types";
import { writeAllowed } from "./lib/guard-write";

const WRITE = writeAllowed();

const SUPPLIER_PRODUCT = "e9c3eaf5-7491-4f9a-90c8-dc37cff3bec6"; // المحمصة الغربية · «بلند سربيس و»
const FUSION = "81aa4114-95b0-4562-9196-ae31fd84e031";
const ESPRESSO = "55e8cd48-5fe2-43d8-8f3f-c5783cc426ec";

class DryRun extends Error {}

type Row = { period_start: string; period_end: string; blend: string; opening: string | null; purchases: string | null; used: string | null; expected: string | null };

const grams = (v: string | null) => (v === null ? "غير معروف" : `${Number(v) / 1000} جم`);

async function lines(conn: Conn) {
  return (await conn.execute<Row>(sql`
    select c.period_start, c.period_end,
           case when l.product_id = ${FUSION} then 'Blend fusion' else 'Blend espresso' end as blend,
           l.opening_milli as opening, l.purchases_milli as purchases,
           l.theoretical_consumption_milli as used, l.theoretical_closing_milli as expected
      from inventory_count_lines l join inventory_counts c on c.id = l.count_id
     where c.status = 'DRAFT' and l.product_id in (${FUSION}, ${ESPRESSO})
     order by c.period_start, blend desc
  `)).rows;
}

function show(title: string, rows: Row[]) {
  console.log(`\n${title}`);
  for (const r of rows) {
    console.log(`  ${r.period_start}→${r.period_end} · ${r.blend.padEnd(14)} افتتاحي ${grams(r.opening)} · مشتريات ${grams(r.purchases)} · استهلاك ${grams(r.used)} · متوقَّع ${grams(r.expected)}`);
  }
}

async function main() {
  console.log("المضيف:", new URL(process.env.DATABASE_URL ?? "postgres://?").host);
  const owner = (await db.execute<{ id: string }>(sql`select id from users where role = 'OWNER' and is_active order by created_at limit 1`)).rows[0];
  if (!owner) throw new Error("لا مالك");

  const sp = (await db.execute<{
    id: string; display_name: string; supplier: string; product_id: string | null;
    pack_size: string | null; content_quantity: string | null; content_unit: string | null;
  }>(sql`
    select sp.id, sp.display_name, s.name_ar as supplier, sp.product_id, sp.pack_size, sp.content_quantity, sp.content_unit
      from supplier_products sp join suppliers s on s.id = sp.supplier_id where sp.id = ${SUPPLIER_PRODUCT}
  `)).rows[0];
  if (!sp) throw new Error("صنفُ المورّد غير موجود — توقّف");
  if (sp.product_id !== FUSION && sp.product_id !== ESPRESSO) throw new Error("صنفُ المورّد مربوطٌ بصنفٍ ثالث — لا يُكتب فوقه");
  if (!sp.pack_size || !sp.content_quantity || !sp.content_unit || !isStoredUnit(sp.content_unit)) throw new Error("مواصفةُ عبوة صنف المورّد ناقصة — لا يُعاد ربطُه بمواصفةٍ مخمَّنة");
  const contentUnit = sp.content_unit;

  const purchased = (await db.execute<{ invoice_number: string; d: string; qty: string }>(sql`
    select i.invoice_number, to_char(coalesce(i.received_on::date, (i.invoice_date at time zone 'Asia/Riyadh')::date), 'YYYY-MM-DD') as d, il.qty
      from invoice_lines il join invoices i on i.id = il.invoice_id where il.supplier_product_id = ${sp.id} order by 2
  `)).rows;
  console.log(`\n${sp.supplier} · «${sp.display_name}» · الآن مربوطٌ بـ${sp.product_id === ESPRESSO ? "Blend espresso" : "Blend fusion"}`);
  for (const p of purchased) console.log(`  فاتورة ${p.invoice_number} · ${p.d} · ${Number(p.qty)} × ${sp.pack_size} ${contentUnit}`);

  const drafts = (await db.execute<{ id: string }>(sql`select id from inventory_counts where status = 'DRAFT' order by period_start`)).rows;
  show("المسوّدات قبل:", await lines(db));

  const apply = async (tx: Conn) => {
    if (sp.product_id !== ESPRESSO) {
      await savePurchaseLink({
        supplierProductId: sp.id, productId: ESPRESSO,
        packSize: sp.pack_size!, contentQuantity: sp.content_quantity!, contentUnit,
      }, owner.id, tx);
    }
    for (const d of drafts) await recomputeCount(d.id, tx);
    return lines(tx);
  };

  if (!WRITE) {
    let after: Row[] = [];
    try {
      await db.transaction(async (tx) => { after = await apply(tx); throw new DryRun(); });
    } catch (e) { if (!(e instanceof DryRun)) throw e; }
    show("المسوّدات بعد (معاينةٌ أُلغيت — لم يُكتب شيء):", after);
    console.log("\nأعِد الأمر مع --i-know-this-is-production للتنفيذ.");
    return;
  }

  const after = await db.transaction((tx) => apply(tx));
  show("المسوّدات بعد:", after);
  const check = (await db.execute<{ product_id: string | null }>(sql`select product_id from supplier_products where id = ${sp.id}`)).rows[0];
  console.log(`\n${check?.product_id === ESPRESSO ? "✓ صنفُ المورّد مربوطٌ بـBlend espresso" : "✕ الربطُ لم يقع"}`);
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
