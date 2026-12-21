/**
 * أسئلةُ المبيعات بأرقامها — للمستشار ولوحة الأوامر: أيُّ صنف، في أيّ مدّةٍ وساعاتٍ وأيّام.
 *
 * للمقهى كلّه: ما دفعه الزبائن وعددُ الطلبات (شبكةُ «النموّ» نفسُها). ولصنف: كمّيّتُه وقيمتُه **بسعر
 * القائمة قبل خصم الطلب** — ويُقال ذلك مع الرقم. بلا إضافاتٍ ولا ملغًى ولا مرتجعٍ ولا مشروبات موظّفين.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { decimalToMilli } from "@/lib/inventory/units";
import { inScope, type Scope } from "@/lib/growth/experiment";
import type { SaleCell } from "@/lib/sales/item-question";
import { loadCube } from "./growth.service";
import type { Conn } from "./types";

export interface SoldItem { key: string; name: string; firstDay: string; lastDay: string }

const itemKey = sql`coalesce(l.pos_product_id, 'desc:' || l.description)`;
const counted = sql`not s.is_void and not l.is_modifier and not l.is_refund and not l.is_void and not l.is_complimentary`;

/** كلُّ ما بيع قطّ — لا أعلاه. */
export async function listSoldItems(conn: Conn = db): Promise<SoldItem[]> {
  const { rows } = await conn.execute<{ key: string; name: string; first_day: string; last_day: string }>(sql`
    select ${itemKey} as key, coalesce(max(pp.name), max(l.description)) as name,
           min(s.business_date)::text as first_day, max(s.business_date)::text as last_day
      from sale_lines l join sales s on s.id = l.sale_id
      left join pos_products pp on pp.id = l.pos_product_id
     where ${counted}
     group by 1
  `);
  return rows.map((r) => ({ key: r.key, name: r.name, firstDay: r.first_day, lastDay: r.last_day }));
}

export async function loadItemCells(keys: readonly string[], range: { from?: string; to?: string }, scope: Scope, conn: Conn = db): Promise<SaleCell[]> {
  if (keys.length === 0) return [];
  const { rows } = await conn.execute<{ day: string; hour: number; qty: string; minor: string }>(sql`
    select s.business_date::text as day, extract(hour from s.sold_at at time zone 'Asia/Riyadh')::int as hour,
           sum(l.quantity)::text as qty, sum(l.line_total_minor)::bigint as minor
      from sale_lines l join sales s on s.id = l.sale_id
     where ${counted} and ${itemKey} in (${sql.join(keys.map((k) => sql`${k}`), sql`, `)})
       ${range.from ? sql`and s.business_date >= ${range.from}` : sql``}
       ${range.to ? sql`and s.business_date <= ${range.to}` : sql``}
     group by 1, 2
  `);
  return rows
    .map((r) => ({ day: r.day, hour: Number(r.hour), count: decimalToMilli(r.qty) ?? 0, minor: Number(r.minor) }))
    .filter((c) => inScope(c, scope));
}

/** المقهى كلُّه: طلباتٌ وما دُفع. `null` لا طلباتَ مقروءة. */
export async function loadCafeCells(range: { from?: string; to?: string }, scope: Scope): Promise<SaleCell[] | null> {
  const cube = await loadCube();
  if (!cube) return null;
  return cube.cells
    .filter((c) => (!range.from || c.day >= range.from) && (!range.to || c.day <= range.to) && inScope(c, scope))
    .map((c) => ({ day: c.day, hour: c.hour, count: c.orders, minor: c.paidMinor }));
}
