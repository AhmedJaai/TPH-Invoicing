import { sql } from "drizzle-orm";
import { db } from "@/db";
import type { SoldProduct } from "@/lib/inventory/recipe-gaps";

/**
 * مبيعاتُ المدّة مقسومةً بالصنف — لتُوزن بها نواقصُ الوصفات والربط.
 *
 * المصدرُ `sale_lines` وحده (فودكس، القيد ٥)، والملغى مستبعَد كما في
 * حساب الاستهلاك. و«غير المربوط» ما بيع بمنتجٍ في نقاط البيع لا صنفَ
 * له عندنا — مكانُه صفحةُ الربط، ويُذكر هنا ليُعرف أنّه خارج الحساب.
 */
export interface SalesImpact {
  since: string;
  /** `null` حين لا مبيعاتَ مستوردة في المدّة — مجهولٌ لا صفر */
  totalMinor: number | null;
  unmappedMinor: number;
  byProduct: SoldProduct[];
}

export async function loadSalesImpact(since: string): Promise<SalesImpact> {
  const [totals, rows] = await Promise.all([
    db.execute<{ total: string | null; unmapped: string | null; n: string }>(sql`
      select coalesce(sum(sl.line_total_minor), 0)::bigint as total,
             coalesce(sum(sl.line_total_minor) filter (where pp.product_id is null), 0)::bigint as unmapped,
             count(sl.id)::int as n
        from sale_lines sl
        join sales s on s.id = sl.sale_id
        left join pos_products pp on pp.id = sl.pos_product_id
       where s.business_date >= ${since}
         and not sl.is_void
    `),
    db.execute<{ product_id: string; name_ar: string; sold: string }>(sql`
      select p.id as product_id, p.name_ar, coalesce(sum(sl.line_total_minor), 0)::bigint as sold
        from sale_lines sl
        join sales s on s.id = sl.sale_id
        join pos_products pp on pp.id = sl.pos_product_id
        join products p on p.id = pp.product_id
       where s.business_date >= ${since}
         and not sl.is_void
       group by p.id, p.name_ar
       order by sold desc
    `),
  ]);
  const t = totals.rows[0];
  const n = Number(t?.n ?? 0);
  return {
    since,
    totalMinor: n === 0 ? null : Number(t.total),
    unmappedMinor: Number(t?.unmapped ?? 0),
    byProduct: rows.rows.map((r) => ({ productId: r.product_id, name: r.name_ar, soldMinor: Number(r.sold) })),
  };
}
