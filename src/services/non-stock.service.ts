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
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import type { Conn } from "./types";

/**
 * فاتورةُ بضاعة: لا أصلٌ ولا مصروفُ تشغيل — وحدها تدخل تكلفةَ المبيعات. والشرطُ واحدٌ لكلّ من يجمع
 * المشتريات (`i` = `invoices`)، فلا تُعدّ فاتورةُ التسويق في بابين.
 */
export const IS_GOODS = sql`(i.is_fixed_asset = false and i.operating_kind is null)`;

/** دون هذا لا يُسأل عنه (صافٍ) — توصيلٌ وفرشاةُ دهانٍ لا تستحقّ قراراً. */
export const EQUIPMENT_ASK_MINOR = 100_000;

/** يومُ دخول البضاعة: يومُ الوصول إن عُرف، وإلّا يومُ الفاتورة. */
export const INVOICE_DAY = sql`coalesce(i.received_on, to_char(i.invoice_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD'))`;
/** صافي الفاتورة: المقروء، وإلّا الإجماليّ ناقصاً ضريبتَه، وإلّا الإجماليّ. */
export const INVOICE_NET = sql`(case when i.subtotal_minor is not null then i.subtotal_minor when i.vat_minor is not null then i.total_minor - i.vat_minor else i.total_minor end)`;

/*
  ── فاتورةٌ فيها أبوابٌ عدّة ──

  الكاساتُ والصابونُ وعربةُ المسح في ورقةٍ واحدة. فصافي الفاتورة يُقسَم بنصيب بنودها من نوع أصنافها
  (`supplier_products.purchase_kind`، ١٢٩)، وما بقي بعد الأبواب الأخرى بضاعةٌ — فالمجموعُ لا يتغيّر بهللة.

  - البنودُ الموجبةُ وحدها: سطرُ الخصم يتوزّع بنسبتها، لا يُحسب على باب.
  - والمقسومُ عليه مجموعُ البنود (قد تُكتب شاملةً الضريبةَ أو قبل الخصم)، إلّا أن تنقص البنودُ عن الصافي:
    ما لم يُقرأ من الفاتورة بضاعةٌ كما كان، ولا يُحمَّل على صابونٍ قُرئ وحده.
*/
const KIND_PARTS = sql`(
  select sp.purchase_kind as kind, sum(l.line_total_minor)::numeric as part,
         sum(sum(l.line_total_minor)) over ()::numeric as every,
         string_agg(distinct sp.display_name, '، ') as what
    from invoice_lines l left join supplier_products sp on sp.id = l.supplier_product_id
   where l.invoice_id = i.id and l.line_total_minor > 0
   group by sp.purchase_kind)`;
const whole = (every: SQL) => sql`(case when ${every} >= ${INVOICE_NET}::numeric * 0.98 then ${every} else ${INVOICE_NET}::numeric end)`;
const KIND_SHARE = (amount: SQL) => sql`round(${amount}::numeric * k.part / nullif(${whole(sql`k.every`)}, 0))`;

/** نصيبُ البضاعة من `amount` — صافي الفاتورة `i` أو صافي إشعارٍ دائن عليها. */
export const goodsOf = (amount: SQL) => sql`(${amount} - coalesce((
  select sum(${KIND_SHARE(amount)}) from ${KIND_PARTS} k where k.kind is not null and k.kind <> 'GOODS'), 0))::bigint`;

/** أنصبةُ ما ليس بضاعةً من فاتورة بضاعة: `cross join lateral` باسم `k` — `kind` · `what` · والمبلغُ من `kindShareOf`. */
export const OTHER_KINDS = sql`lateral (select * from ${KIND_PARTS} parts where parts.kind is not null and parts.kind <> 'GOODS') k`;
export const kindShareOf = (amount: SQL) => sql`${KIND_SHARE(amount)}::bigint`;

/** أيقيس هذا الصنفَ شيء؟ — عدٌّ (جردُنا أو فودكس) أو وصفة. */
const MEASURED = sql`(
  exists (select 1 from inventory_count_lines cl join inventory_counts c on c.id = cl.count_id
           where cl.product_id = p.id and c.status = 'FINALISED' and cl.in_scope and cl.actual_milli is not null)
  or exists (select 1 from foodics_stock_count_items fi where fi.sku = p.foodics_item_sku)
  or exists (select 1 from recipe_ingredients ri where ri.product_id = p.id))`;

/** بنودُ الفاتورة الموجبة: كلُّها، وما قابله منها صنفُ مخزون، وما يقيسه منها جردٌ أو وصفة، وما لم يُحكم عليه. */
const LINES = sql`
  select l.invoice_id, sum(l.line_total_minor)::numeric as every,
         coalesce(sum(l.line_total_minor) filter (where p.is_stock_item), 0)::bigint as stock,
         coalesce(sum(l.line_total_minor) filter (where p.is_stock_item and ${MEASURED}), 0)::numeric as measured,
         coalesce(sum(l.line_total_minor) filter (where sp.purchase_kind is null and p.is_stock_item is not true), 0)::numeric as unjudged,
         string_agg(l.description, '، ' order by l.line_total_minor desc) as what
    from invoice_lines l
    left join supplier_products sp on sp.id = l.supplier_product_id
    left join products p on p.id = sp.product_id
   where l.line_total_minor > 0
   group by 1`;

/** صافي البضاعة التي لا يقيسها الجردُ ولا الوصفات في مدى — نصيبُ البضاعة من الفاتورة ناقصاً ما يُقاس منها. */
export async function loadNonStockMinor(from: string, to: string, conn: Conn = db): Promise<number> {
  const rows = await conn.execute<{ net: string | null }>(sql`
    select sum(${goodsOf(INVOICE_NET)} - coalesce(round(${INVOICE_NET}::numeric * x.measured / nullif(${whole(sql`x.every`)}, 0)), 0))::bigint::text as net
      from invoices i left join (${LINES}) x on x.invoice_id = i.id
     where ${IS_GOODS} and ${INVOICE_DAY} >= ${from} and ${INVOICE_DAY} <= ${to}
  `);
  return Number(rows.rows[0]?.net ?? 0);
}

/** صافي ما ليس بضاعةً في مدى: أصولٌ ومصروفُ تشغيل، ونصيبُ المنظّفات والأدوات من فواتير البضاعة. */
export async function loadNotGoodsMinor(from: string, to: string, conn: Conn = db): Promise<number> {
  const rows = await conn.execute<{ net: string | null }>(sql`
    select sum(${INVOICE_NET} - case when ${IS_GOODS} then ${goodsOf(INVOICE_NET)} else 0 end)::bigint::text as net
      from invoices i where ${INVOICE_DAY} >= ${from} and ${INVOICE_DAY} <= ${to}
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
 * والحكمُ السابق يُسكت السؤال: على الفاتورة (`INVOICE_KIND_SET` في سجلّ التدقيق، أيّاً كان)، أو على
 * أصنافها — فلا يُسأل إلّا عمّا بقي منها بلا حكمٍ وهو كبير.
 */
export async function loadEquipmentQuestions(conn: Conn = db): Promise<EquipmentQuestion[]> {
  const rows = await conn.execute<{ id: string; supplier: string; day: string; net: string; what: string | null }>(sql`
    select i.id, s.name_ar as supplier, ${INVOICE_DAY} as day, ${INVOICE_NET}::text as net, x.what
      from invoices i join suppliers s on s.id = i.supplier_id left join (${LINES}) x on x.invoice_id = i.id
     where ${IS_GOODS} and ${INVOICE_NET} >= ${EQUIPMENT_ASK_MINOR} and coalesce(x.stock, 0) = 0
       and (x.invoice_id is null or ${INVOICE_NET}::numeric * x.unjudged / nullif(${whole(sql`x.every`)}, 0) >= ${EQUIPMENT_ASK_MINOR})
       and (x.invoice_id is not null or not exists (
         select 1 from supplier_products sp join products p on p.id = sp.product_id
          where sp.supplier_id = i.supplier_id and p.is_stock_item))
       and not exists (select 1 from month_closes mc where mc.status = 'CLOSED' and mc.month = i.period_month)
       and not exists (select 1 from audit_logs a where a.action in ('INVOICE_KIND_SET', 'INVOICE_FIXED_ASSET_SET') and a.entity_id = i.id)
     order by ${INVOICE_NET} desc
  `);
  return rows.rows.map((r) => ({ invoiceId: r.id, supplierName: r.supplier, day: r.day, netMinor: Number(r.net), what: r.what }));
}
