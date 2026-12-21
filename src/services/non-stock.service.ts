/**
 * ما اشتُري وليس بضاعة — لوحةٌ وثلاجةٌ وطاولةٌ وتوصيل.
 *
 * تكلفةُ المبيعات تبدأ من «كلّ ما اشتُري»، ففاتورةُ أثاثٍ تُقرأ هدراً: خرج ثمنُها ولم يوجد على الرفّ
 * ولا في وصفة. في ديسمبر ٢٠٢٦ كان «الفرقُ غير المفسَّر» ثمانية عشر ألفاً، خمسةَ عشر منها تجهيزاتٌ
 * وفاتورةٌ بلا بنود. فيُقال نصيبُها باسمه في قائمة الدخل، ويُسأل صاحبُ المقهى عن كبيرها مرّةً واحدة.
 *
 * والحكمُ من الربط لا من الاسم: بندٌ لا يقابله صنفُ مخزون. وفاتورةٌ بلا بنود كلُّها كذلك. ومعها صنفُ
 * مخزونٍ **لا شيء يقيسه**: لم يُجرد قطّ ولا وصفةَ تذكره — نكهاتٌ وصلت أمس (٣٬٣٩٩، ديسمبر ٢٠٢٦) على
 * الرفّ لا فاقد. فإذا عُدّ أو دخل وصفةً خرج من هنا.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import type { Conn } from "./types";

/**
 * فاتورةُ بضاعة: لا أصلٌ ولا مصروفُ تشغيل — وحدها تدخل تكلفةَ المبيعات. والشرطُ واحدٌ لكلّ من يجمع
 * المشتريات (`i` = `invoices`)، فلا تُعدّ فاتورةُ التسويق في بابين.
 */
export const IS_GOODS = sql`(i.is_fixed_asset = false and i.operating_kind is null)`;

/** دون هذا لا يُسأل عنه (صافٍ) — توصيلٌ وفرشاةُ دهانٍ لا تستحقّ قراراً. */
export const EQUIPMENT_ASK_MINOR = 100_000;

const DAY = sql`coalesce(i.received_on, to_char(i.invoice_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD'))`;
const NET = sql`(case when i.subtotal_minor is not null then i.subtotal_minor when i.vat_minor is not null then i.total_minor - i.vat_minor else i.total_minor end)`;
/** أيقيس هذا الصنفَ شيء؟ — عدٌّ (جردُنا أو فودكس) أو وصفة. */
const MEASURED = sql`(
  exists (select 1 from inventory_count_lines cl join inventory_counts c on c.id = cl.count_id
           where cl.product_id = p.id and c.status = 'FINALISED' and cl.in_scope and cl.actual_milli is not null)
  or exists (select 1 from foodics_stock_count_items fi where fi.sku = p.foodics_item_sku)
  or exists (select 1 from recipe_ingredients ri where ri.product_id = p.id))`;

/** بنودُ الفاتورة: كلُّها، وما قابله منها صنفُ مخزون، وما يقيسه منها جردٌ أو وصفة. */
const LINES = sql`
  select l.invoice_id, sum(l.line_total_minor)::bigint as every,
         coalesce(sum(l.line_total_minor) filter (where p.is_stock_item), 0)::bigint as stock,
         coalesce(sum(l.line_total_minor) filter (where p.is_stock_item and ${MEASURED}), 0)::bigint as measured,
         string_agg(l.description, '، ' order by l.line_total_minor desc) as what
    from invoice_lines l
    left join supplier_products sp on sp.id = l.supplier_product_id
    left join products p on p.id = sp.product_id
   group by 1`;

/** صافي ما لا يقيسه الجردُ ولا الوصفات في مدى — بنصيب بنوده من صافي فاتورته (البنودُ قد تُكتب شاملةً الضريبة). */
export async function loadNonStockMinor(from: string, to: string, conn: Conn = db): Promise<number> {
  const rows = await conn.execute<{ net: string | null }>(sql`
    select sum(case when coalesce(x.every, 0) > 0 then round(${NET}::numeric * (x.every - x.measured) / x.every) else ${NET} end)::bigint::text as net
      from invoices i left join (${LINES}) x on x.invoice_id = i.id
     where ${IS_GOODS} and ${DAY} >= ${from} and ${DAY} <= ${to}
  `);
  return Number(rows.rows[0]?.net ?? 0);
}

export interface EquipmentQuestion {
  invoiceId: string;
  supplierName: string;
  day: string;
  netMinor: number;
  /** أسماءُ بنودها — `null` لم تُقرأ بنودُها. */
  what: string | null;
}

/**
 * فواتيرُ كبيرةٌ لا بندَ مخزونٍ فيها ولم يحكم عليها أحد، في شهرٍ مفتوح. والفاتورةُ بلا بنودٍ يُسأل عنها
 * إن لم يُعرف لمورّدها صنفُ مخزونٍ قطّ؛ وإلّا فهي بضاعةٌ تنتظر قراءةَ بنودها (تنبيهُ «no-lines»).
 * والحكمُ السابق (`INVOICE_KIND_SET` في سجلّ التدقيق، أيّاً كان) يُسكت السؤال.
 */
export async function loadEquipmentQuestions(conn: Conn = db): Promise<EquipmentQuestion[]> {
  const rows = await conn.execute<{ id: string; supplier: string; day: string; net: string; what: string | null }>(sql`
    select i.id, s.name_ar as supplier, ${DAY} as day, ${NET}::text as net, x.what
      from invoices i join suppliers s on s.id = i.supplier_id left join (${LINES}) x on x.invoice_id = i.id
     where ${IS_GOODS} and ${NET} >= ${EQUIPMENT_ASK_MINOR} and coalesce(x.stock, 0) = 0
       and (x.invoice_id is not null or not exists (
         select 1 from supplier_products sp join products p on p.id = sp.product_id
          where sp.supplier_id = i.supplier_id and p.is_stock_item))
       and not exists (select 1 from month_closes mc where mc.status = 'CLOSED' and mc.month = i.period_month)
       and not exists (select 1 from audit_logs a where a.action in ('INVOICE_KIND_SET', 'INVOICE_FIXED_ASSET_SET') and a.entity_id = i.id)
     order by ${NET} desc
  `);
  return rows.rows.map((r) => ({ invoiceId: r.id, supplierName: r.supplier, day: r.day, netMinor: Number(r.net), what: r.what }));
}
