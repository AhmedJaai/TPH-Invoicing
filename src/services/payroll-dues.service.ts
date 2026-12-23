/**
 * ما بقي من رواتب الشهر — سؤالٌ واحد لـ«النقد القادم» و«الربح» و«الربح بعد كل ما عليك».
 *
 * في ملفٍّ وحده لأنّ «الربح» يقرؤه و«النقد القادم» يقرأ «الربح»: كان في الثاني فلا يصل إليه الأوّل.
 */
import { db } from "@/db";
import type { PayrollDue } from "@/lib/cash-outlook";
import { payrollTotals, suggestedPayMonth } from "@/lib/payroll/calc";
import { paydayProposals } from "@/lib/payroll/payday-match";
import { loadOpenTransfers, loadPayrollMonths, paydaySheet, transfersSince } from "./payroll.service";
import type { Conn } from "./types";

/**
 * ما بقي من الرواتب في المسيّر — من المصدر نفسه الذي يقرؤه `/payroll` (`loadPayrollMonths`).
 * الأشهرُ المطلوبة وحدها؛ ومن لا راتبَ مكتوبٌ له يُعَدّ ولا يُحسب. وجدولٌ لم تُطبَّق هجرتُه
 * أو قراءةٌ تعذّرت: لا رواتبَ في الإسقاط (كما كان) — لا صفرٌ مكتوب.
 */
export async function loadPayrollDues(months: readonly string[], conn: Conn = db): Promise<PayrollDue[]> {
  try {
    const first = [...months].sort()[0];
    const [sheets, open] = await Promise.all([loadPayrollMonths(months, conn), loadOpenTransfers(transfersSince(first), conn)]);
    /*
      حوالةُ «راتب» في الكشف لم توزَّع بعد خرجت من الرصيد فعلاً — فتُخصم من باقي شهرها
      المقترح، وإلّا طُرحت مرّتين: كانت «رواتب سبتمبر ١٩٬١٣٤ متأخّرة» وحوالاتُها في الكشف
      يوم ٢٧ سبتمبر تنتظر التوزيع. والشهرُ من اقتراح المسيّر نفسه (`suggestedPayMonth`).
    */
    const undistributed = new Map<string, number>();
    for (const o of open) {
      if (o.viaOwner || o.freeMinor <= 0) continue;
      const m = o.suggestion?.month ?? suggestedPayMonth(o.day);
      undistributed.set(m, (undistributed.get(m) ?? 0) + o.freeMinor);
    }
    /*
      وتحويلُه لنفسه الذي يساوي رواتبَ بعينها بالهللة كذلك: خرج من البنك ودخل الربحَ «تحويلاً شخصيّاً»،
      فعدُّ الرواتب باقيةً حتى يوزّعه يطرحها مرّتين (١٢٬٠٠٥٫٦١ يومَ ٢٧ نوفمبر).
    */
    for (const p of paydayProposals(open, sheets.map(paydaySheet))) {
      undistributed.set(p.month, (undistributed.get(p.month) ?? 0) + p.amountMinor);
    }
    return sheets.map((sh) => {
      const slips = sh.rows.map((r) => r.slip);
      const t = payrollTotals(slips);
      const sent = Math.min(t.remainingMinor, undistributed.get(sh.month) ?? 0);
      return {
        month: sh.month,
        amountMinor: t.remainingMinor - sent,
        people: slips.filter((x) => (x.remainingMinor ?? 0) > 0).length,
        unknownPeople: t.unknown,
        undistributedMinor: sent,
        settledMinor: Math.max(0, t.dueMinor - (t.remainingMinor - sent)),
      };
    });
  } catch {
    return [];
  }
}
