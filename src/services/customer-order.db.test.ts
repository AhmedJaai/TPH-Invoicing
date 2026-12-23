import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { withRollback } from "@/test/db";
import { addDays, currentMonthRiyadh, todayInRiyadh } from "@/lib/riyadh-time";
import { previousMonth } from "@/lib/finance/stock-window";
import { loadPulse } from "./pulse.service";
import { loadRevenue } from "./profit.service";
import { loadSalesAnalysis } from "./sales-analysis.service";
import type { Tx } from "./types";

/**
 * «كم طلباً؟» في كلّ شاشةٍ جوابٌ واحد — على المخطّط الحقيقيّ.
 *
 * طلبُ زبون، ومشروبُ موظّفٍ على حساب المقهى، وطلبٌ قُسم بين نقدٍ وبطاقة، ومرتجَع. الزبائنُ اثنان.
 */
const TODAY = todayInRiyadh();
/* ظهرَ اليوم بتوقيت الرياض: بعد بدء يوم العمل في أيّ ساعةٍ يعمل فيها الاختبار */
const NOON = new Date(`${TODAY}T12:00:00+03:00`);

async function order(tx: Tx, n: number, status: 4 | 5, payments: [type: number, minor: number][], day = TODAY) {
  const id = `co-${n}`;
  await tx.execute(sql`
    insert into foodics_orders (id, reference, business_date, status, type, source, total_minor, opened_at, closed_at, source_updated_at)
    values (${id}, ${900_000 + n}, ${day}, ${status}, 1, 1, ${payments.reduce((s, p) => s + p[1], 0)}, ${NOON.toISOString()}, ${NOON.toISOString()}, now())
  `);
  for (const [i, [type, minor]] of payments.entries()) await tx.execute(sql`
    insert into foodics_order_payments (id, order_id, method_type, method_name, amount_minor, business_date)
    values (${`${id}-${i}`}, ${id}, ${type}, ${type === 5 ? "House Account" : type === 1 ? "Cash" : "Card"}, ${minor}, ${day})
  `);
}

describe("عددُ الطلبات واحدٌ في كلّ شاشة", () => {
  it("مشروبُ الموظّف ليس طلباً، والطلبُ بدفعتين واحد، والمرتجَعُ لا يزيد العدد", () =>
    withRollback(async (tx) => {
      await tx.execute(sql`delete from foodics_orders`);
      await order(tx, 1, 4, [[2, 18_00]]);
      await order(tx, 2, 4, [[5, 16_00]]);
      await order(tx, 3, 4, [[1, 10_00], [2, 12_00]]);
      await order(tx, 4, 5, [[2, -5_00]]);

      const month = currentMonthRiyadh();
      const revenue = (await loadRevenue(tx)).get(month)!;
      const sales = await loadSalesAnalysis(month, tx);
      const pulse = await loadPulse(new Date(NOON.getTime() + 3_600_000), tx);

      expect(revenue).toMatchObject({ orders: 2, paidMinor: 35_00, staffListMinor: 16_00 });
      expect(sales.days).toEqual([{ day: TODAY, paidMinor: 35_00, orders: 2 }]);
      expect(sales.types.map((t) => t.orders)).toEqual([2]);
      expect(sales.leaks.staffOrders).toBe(1);
      expect(pulse?.orders).toBe(2);
    }));

  it("الشهرُ الجاري يُقابَل حتى الأمس بالأيّام نفسها من سابقه: لا يدخل يومٌ لم ينتهِ في طرفٍ دون طرف", () =>
    withRollback(async (tx) => {
      const month = currentMonthRiyadh();
      const prev = previousMonth(month);
      await tx.execute(sql`delete from foodics_orders`);
      await order(tx, 1, 4, [[2, 100_00]]);
      await order(tx, 2, 4, [[2, 40_00]], `${prev}-01`);
      /* في أوّل الشهر لا أمسَ يُقابَل */
      if (TODAY.endsWith("-01")) { expect((await loadSalesAnalysis(month, tx)).sameDays).toBeNull(); return; }
      await order(tx, 3, 4, [[2, 30_00]], `${month}-01`);
      const day = Number(TODAY.slice(8, 10));
      /* اليومُ المقابل من الشهر السابق وما بعده لا يدخلان */
      if (addDays(`${prev}-01`, day - 1).startsWith(prev)) await order(tx, 4, 4, [[2, 900_00]], addDays(`${prev}-01`, day - 1));
      const sales = await loadSalesAnalysis(month, tx);
      expect(sales.sameDays).toEqual({ days: 1, paidMinor: 30_00, orders: 1, previousPaidMinor: 40_00, previousOrders: 1 });
      expect(sales.revenue?.paidMinor).toBe(130_00);
    }));
});
