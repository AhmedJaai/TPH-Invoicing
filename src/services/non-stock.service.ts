/**
 * ما اشتُري وليس بضاعة — لوحةٌ وثلاجةٌ وطاولةٌ وتوصيل.
 *
 * تكلفةُ المبيعات تبدأ من «كلّ ما اشتُري»، ففاتورةُ أثاثٍ تُقرأ هدراً: خرج ثمنُها ولم يوجد على الرفّ
 * ولا في وصفة. في ديسمبر ٢٠٢٦ كان «الفرقُ غير المفسَّر» ثمانية عشر ألفاً، خمسةَ عشر منها تجهيزاتٌ
 * وفاتورةٌ بلا بنود. فيُقال نصيبُها باسمه في قائمة الدخل، ويُسأل صاحبُ المقهى عن كبيرها مرّةً واحدة.
 *
 * والحكمُ من الربط لا من الاسم: بندٌ لا يقابله صنفُ مخزون. وفاتورةٌ بلا بنود كلُّها كذلك.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import type { Conn } from "./types";

/** دون هذا لا يُسأل عنه (صافٍ) — توصيلٌ وفرشاةُ دهانٍ لا تستحقّ قراراً. */
export const EQUIPMENT_ASK_MINOR = 100_000;

const DAY = sql`coalesce(i.received_on, to_char(i.invoice_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD'))`;
const NET = sql`(case when i.subtotal_minor is not null then i.subtotal_minor when i.vat_minor is not null then i.total_minor - i.vat_minor else i.total_minor end)`;
/** بنودُ الفاتورة: كلُّها، وما قابله منها صنفُ مخزون. */
const LINES = sql`
  select l.invoice_id, sum(l.line_total_minor)::bigint as every,
         coalesce(sum(l.line_total_minor) filter (where p.is_stock_item), 0)::bigint as stock,
         string_agg(l.description, '، ' order by l.line_total_minor desc) as what
    from invoice_lines l
    left join supplier_products sp on sp.id = l.supplier_product_id
    left join products p on p.id = sp.product_id
   group by 1`;

/** صافي ما ليس بضاعةً في مدى — بنصيب بنوده من صافي فاتورته (البنودُ قد تُكتب شاملةً الضريبة). */
export async function loadNonStockMinor(from: string, to: string, conn: Conn = db): Promise<number> {
  const rows = await conn.execute<{ net: string | null }>(sql`
    select sum(case when coalesce(x.every, 0) > 0 then round(${NET}::numeric * (x.every - x.stock) / x.every) else ${NET} end)::bigint::text as net
      from invoices i left join (${LINES}) x on x.invoice_id = i.id
     where i.is_fixed_asset = false and ${DAY} >= ${from} and ${DAY} <= ${to}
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
 * والحكمُ السابق (`INVOICE_FIXED_ASSET_SET` في سجلّ التدقيق، أيّاً كان) يُسكت السؤال.
 */
export async function loadEquipmentQuestions(conn: Conn = db): Promise<EquipmentQuestion[]> {
  const rows = await conn.execute<{ id: string; supplier: string; day: string; net: string; what: string | null }>(sql`
    select i.id, s.name_ar as supplier, ${DAY} as day, ${NET}::text as net, x.what
      from invoices i join suppliers s on s.id = i.supplier_id left join (${LINES}) x on x.invoice_id = i.id
     where i.is_fixed_asset = false and ${NET} >= ${EQUIPMENT_ASK_MINOR} and coalesce(x.stock, 0) = 0
       and (x.invoice_id is not null or not exists (
         select 1 from supplier_products sp join products p on p.id = sp.product_id
          where sp.supplier_id = i.supplier_id and p.is_stock_item))
       and not exists (select 1 from month_closes mc where mc.status = 'CLOSED' and mc.month = i.period_month)
       and not exists (select 1 from audit_logs a where a.action = 'INVOICE_FIXED_ASSET_SET' and a.entity_id = i.id)
     order by ${NET} desc
  `);
  return rows.rows.map((r) => ({ invoiceId: r.id, supplierName: r.supplier, day: r.day, netMinor: Number(r.net), what: r.what }));
}
