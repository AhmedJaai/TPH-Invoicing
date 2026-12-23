/**
 * نقدُ فودكس الذي لم يُكتب في الإقرار — قبل أن يُقدَّم، لا بعده.
 *
 * النقدُ لا يدخل البنك، فلا يعرفه الإقرارُ إلّا إن كتبه صاحبُه شهراً بشهر. قُدّم الربعُ الثالث بلا ١٨٬٦١٢ ريالاً
 * منه، ثمّ مضى نوفمبر بلا أن يُكتب نقدُه ولا أن يُقال، وضريبةُ الربع الرابع في «النقد القادم» أقلُّ بقدره.
 *
 * فودكس شاهدٌ لا يكتب في الإقرار: الشهرُ المنقضي يُقترح ويُدخله صاحبُه بضغطة، وما لم يُدخَل يُضاف إلى
 * **التوقّع** وحده بسطره المسمّى. والصفرُ المكتوب جوابٌ («أودعتُه») لا غياب. وقبل أن يقول أين نقدُه
 * (`cash_custody`) لا يُضاف شيء: قد يكون في الحساب محسوباً.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { formatMonth, monthEndDay, todayInRiyadh } from "@/lib/riyadh-time";
import { parseVatPeriod, periodKey, periodMonths, quarterOfMonth, unenteredFoodicsCash, type UntypedCash } from "@/lib/vat-return";
import { loadCashCustody } from "./app-settings.service";
import { loadFoodicsCashByMonth } from "./sales-witness.service";
import { loadUnfiledPastQuarters, setVatCashSales, VatChoiceRefused } from "./vat-return.service";
import type { Conn } from "./types";

/** ما لم يُكتب من نقد هذه الأشهر، حتى اليوم — للتوقّع. */
export async function loadUnenteredCash(typed: readonly { month: string; grossMinor: number | null }[], conn: Conn = db): Promise<UntypedCash[]> {
  const blank = typed.filter((t) => t.grossMinor === null);
  if (blank.length === 0) return [];
  const [custody, cash] = await Promise.all([loadCashCustody(conn), loadFoodicsCashByMonth(blank.map((t) => t.month), conn)]);
  return custody.value === null ? [] : unenteredFoodicsCash(blank, cash);
}

export interface FinishedCash extends UntypedCash {
  /** إقرارُه — `2026-Q4`. */
  periodKey: string;
}

/** أشهرٌ انقضت في إقرارٍ لم يُقدَّم، واكتملت مبيعاتُها من فودكس، ولم يُكتب نقدُها. */
export async function loadFinishedUnenteredCash(today: string = todayInRiyadh(), conn: Conn = db): Promise<FinishedCash[]> {
  const current = quarterOfMonth(today.slice(0, 7));
  const months = [...await loadUnfiledPastQuarters(today, conn), current].flatMap(periodMonths).filter((m) => m < today.slice(0, 7));
  if (months.length === 0) return [];
  const { rows } = await conn.execute<{ month: string; gross: number | null; last_day: string | null }>(sql`
    select m.month, v.cash_sales_gross_minor as gross, (select max(business_date) from foodics_orders) as last_day
      from unnest(${`{${months.join(",")}}`}::text[]) as m(month)
      left join vat_period_inputs v on v.month = m.month
     order by m.month
  `);
  /* آخرُ يومٍ في الشهر يصل بعد انقضائه: يُنتظر طلبٌ من بعده، فلا يُكتب نقدُ شهرٍ ناقصَ يوم */
  const complete = rows.filter((r) => r.last_day !== null && r.last_day > monthEndDay(r.month));
  const open = await loadUnenteredCash(complete.map((r) => ({ month: r.month, grossMinor: r.gross === null ? null : Number(r.gross) })), conn);
  return open.map((c) => ({ ...c, periodKey: periodKey(quarterOfMonth(c.month)) }));
}

/** يُدخل نقدَ فودكس لشهرٍ منقضٍ بضغطةِ صاحبه — الشهرُ وحده من المتصفّح، والمبلغُ يُقرأ هنا. */
export async function enterFoodicsCash(month: string, actorId: string, conn: Conn = db, today: string = todayInRiyadh()): Promise<number> {
  if (parseVatPeriod(month)?.kind !== "month") throw new VatChoiceRefused("شهر غير صالح");
  const found = (await loadFinishedUnenteredCash(today, conn)).find((c) => c.month === month);
  if (!found) throw new VatChoiceRefused(`لا يوجد نقد من فودكس ينتظر إدخاله عن ${formatMonth(month)}. حدّث الصفحة`);
  await setVatCashSales(month, found.foodicsCashMinor, actorId, conn);
  return found.foodicsCashMinor;
}
