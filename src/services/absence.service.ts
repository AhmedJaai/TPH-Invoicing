/**
 * «ما غاب عن البيع» من مبيعاتنا — يُحسب بعد كلّ مزامنةٍ لفودكس ويُحفظ صفّاً في `daily_checks`، فتقرؤه
 * «القائمة» و«يحتاج قرارك» بلا أن تعيدا قراءةَ أربعة أشهرٍ من البيع في كلّ صفحة. والحكمُ في `lib/growth/absence.ts`.
 */
import { sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { familyKey, familyName } from "@/lib/finance/menu";
import { READ_DAYS, findAbsences, type AbsenceView, type ItemSold, type MadeForStaff, type OrderSeen } from "@/lib/growth/absence";
import { decimalToMilli } from "@/lib/inventory/units";
import { addDays, todayInRiyadh } from "@/lib/riyadh-time";
import { latestDailyCheck, recordDailyCheck } from "./daily-checks.service";
import type { Conn } from "./types";

/** ما بيع لزبونٍ فعلاً — لا إضافةَ ولا ملغيَّ ولا مرتجعَ ولا مشروبَ موظّف. */
const SOLD = sql`not l.is_modifier and not l.is_void and not l.is_refund and not l.is_complimentary`;
const NAME = sql`coalesce(p.name, l.description)`;

export async function computeAbsences(conn: Conn = db, today: string = todayInRiyadh()): Promise<AbsenceView | null> {
  const from = addDays(today, -READ_DAYS);
  /* موضعُ الطلب في الترتيب هو هويّتُه بين الاستعلامين — أخفُّ من المعرّف في ستّةٍ وعشرين ألف سطر */
  const customers = sql`
    select s.id, s.sold_at, s.business_date, row_number() over (order by s.sold_at, s.id) - 1 as n
      from sales s
     where not s.is_void and s.business_date >= ${from}::date
       and exists (select 1 from sale_lines l where l.sale_id = s.id and ${SOLD})`;
  /* واحداً بعد واحد: المقبضُ قد يكون معاملةً */
  const orders = await conn.execute<{ at: string; day: string; hour: number; total: string }>(sql`
    with c as (${customers})
    select floor(extract(epoch from c.sold_at))::bigint as at, c.business_date::text as day,
           extract(hour from c.sold_at at time zone 'Asia/Riyadh')::int as hour, coalesce(sum(l.line_total_minor), 0)::bigint as total
      from c left join sale_lines l on l.sale_id = c.id and not l.is_void and not l.is_refund
     group by c.n, c.sold_at, c.business_date order by c.n`);
  const lines = await conn.execute<{ n: string; name: string; quantity: string }>(sql`
    with c as (${customers})
    select c.n, ${NAME} as name, sum(l.quantity)::text as quantity
      from c join sale_lines l on l.sale_id = c.id and ${SOLD} left join pos_products p on p.id = l.pos_product_id
     group by 1, 2`);
  const staff = await conn.execute<{ at: string; name: string }>(sql`
    select floor(extract(epoch from s.sold_at))::bigint as at, ${NAME} as name
      from sales s join sale_lines l on l.sale_id = s.id left join pos_products p on p.id = l.pos_product_id
     where s.business_date >= ${from}::date and not s.is_void and l.is_complimentary and not l.is_void and not l.is_modifier`);
  return findAbsences(
    orders.rows.map((o): OrderSeen => ({ at: Number(o.at), day: o.day, hour: Number(o.hour), totalMinor: Number(o.total) })),
    lines.rows.flatMap((l): ItemSold[] => {
      const quantityMilli = decimalToMilli(l.quantity);
      return quantityMilli === null || quantityMilli <= 0 ? [] : [{ order: Number(l.n), key: familyKey(l.name), name: familyName(l.name), quantityMilli }];
    }),
    staff.rows.map((s): MadeForStaff => ({ at: Number(s.at), key: familyKey(s.name) })),
  );
}

/** يحسبها ويحفظها. @returns ما هو غائبٌ الآن. */
export async function checkAbsences(conn: Conn = db): Promise<{ name: string }[]> {
  const view = await computeAbsences(conn);
  await recordDailyCheck("ABSENT", { view }, conn);
  return view?.now ?? [];
}

const effect = z.enum(["LOWER", "SAME", "UNKNOWN"]);
const absence = z.object({
  key: z.string(), name: z.string(), lastDay: z.string(), lastAt: z.number(), backAt: z.number().nullable(), backDay: z.string().nullable(),
  orders: z.number(), missedMilli: z.number(), missedInWindowMilli: z.number(),
});
const viewSchema = z.object({
  asOf: z.string(),
  now: z.array(absence),
  items: z.array(z.object({ key: z.string(), name: z.string(), gaps: z.array(absence), effect, usualTicketMinor: z.number(), absentTicketMinor: z.number() })),
  stopped: z.array(z.object({ key: z.string(), name: z.string(), lastDay: z.string() })),
  endsEarly: z.array(z.object({
    key: z.string(), name: z.string(), nights: z.number(), ofNights: z.number(), weekdays: z.array(z.number().int().min(0).max(6)),
    medianMinute: z.number(), medianOrdersAfter: z.number(), effect,
  })),
  missedMilli: z.record(z.string(), z.number()),
});

/** فحصٌ أقدم من يومٍ ونصف لا يُقال منه «غائبٌ الآن»: المزامنةُ كلَّ ساعة، فتأخُّرُها يعني أنّا لا نعرف. */
const FRESH_MS = 36 * 60 * 60_000;

/** آخرُ ما حُفظ إن كان حديثاً — وإلّا `null`: «لا يُعرف» لا «لم يغب شيء». */
export async function loadAbsences(now: Date = new Date(), conn: Conn = db): Promise<AbsenceView | null> {
  const last = await latestDailyCheck("ABSENT", conn);
  if (!last || now.getTime() - last.checkedAt.getTime() > FRESH_MS) return null;
  const read = z.object({ view: viewSchema }).safeParse(last.payload);
  return read.success ? read.data.view : null;
}
