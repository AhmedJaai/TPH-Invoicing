/** عادةُ السداد لمورّدٍ بعينه من فواتيره الأخيرة — والحكمُ في `lib/owner-paid-habit.ts`. قراءةٌ لا تكتب. */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { invoices, paymentAllocations, payments } from "@/db/schema";
import { ownerPaidHabit, type OwnerPaidHabit } from "@/lib/owner-paid-habit";
import type { Conn } from "./types";

/** أكثرُ ما يُقرأ من فواتيره: يكفي العادةَ وعددَها. */
const LOOK_BACK = 24;

export async function loadOwnerPaidHabit(supplierId: string, totalMinor: number | null, conn: Conn = db): Promise<OwnerPaidHabit | null> {
  const rows = await conn.execute<{ total: number | null; owner: boolean | null; transfers: boolean | null; personal: boolean | null }>(sql`
    select i.total_minor as total, h.owner, h.transfers, h.personal
      from ${invoices} i
      left join lateral (
        select bool_and(p.method = 'OWNER_ACCOUNT') as owner, bool_and(p.from_owner_transfers) as transfers, bool_and(not p.from_owner_transfers) as personal
          from ${paymentAllocations} a join ${payments} p on p.id = a.payment_id
         where a.invoice_id = i.id and p.reversed_at is null and p.voided_at is null
      ) h on true
     where i.supplier_id = ${supplierId}
     order by i.invoice_date desc, i.id desc
     limit ${LOOK_BACK}
  `);
  return ownerPaidHabit(
    rows.rows.map((r) => ({
      totalMinor: r.total === null ? null : Number(r.total),
      source: !r.owner ? null : r.transfers ? "TRANSFERS" : r.personal ? "PERSONAL" : null,
    })),
    totalMinor,
  );
}
