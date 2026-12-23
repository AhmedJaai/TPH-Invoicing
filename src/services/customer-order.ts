/**
 * «كم طلباً؟» — جوابٌ واحد لكلّ شاشة: طلبٌ مكتمل **دفع فيه زبون**.
 *
 * كانت المبيعاتُ والأداءُ تعدّان مشروباتِ الموظّفين (House Account) طلباتٍ، والرئيسيّةُ والنموُّ لا تعدّانها:
 * فقالت صفحةٌ «متوسّط الطلب ٣٠٫٩٦ ونزل ٧٪» وقالت أخرى «٣٤٫٣٣ وبقي بحجمه» — والبسطُ واحد (ما دفعه
 * الزبائن) والمقامُ مختلف (٢٣ ديسمبر ٢٠٢٦). ومن أراد كلَّ ما خرج من شاشة التحضير فليقلها باسمها.
 *
 * يُقرأ على `foodics_orders o join foodics_order_payments p` — والاسمان شرطٌ فيه.
 */
import { sql } from "drizzle-orm";

/** الطلبُ المكتمل الذي دفع فيه زبون — شرطُ صفّ. */
export const PAID_BY_CUSTOMER = sql`o.status = 4 and p.method_type <> 5 and p.amount_minor > 0`;

/** عددُ طلبات الزبائن — عمودُ تجميع. */
export const CUSTOMER_ORDERS = sql`count(distinct o.id) filter (where ${PAID_BY_CUSTOMER})::int`;
