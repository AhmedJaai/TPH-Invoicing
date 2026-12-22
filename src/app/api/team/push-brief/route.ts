/**
 * نصُّ تنبيه «TPH Team» — يسأله عاملُ الخدمة برمز الرابط حين يصله النداءُ الفارغ.
 *
 *   GET ?token=… → { title, body, url }
 *
 * بلا أسماء مورّدين ولا مبالغ: النصُّ يظهر على شاشة القفل.
 */
import { NextResponse } from "next/server";
import { resolveCheckinToken } from "@/services/payroll.service";
import { unenteredInvoices } from "@/services/team-invoices.service";
import { teamPushBrief } from "@/lib/team-app";
import { purchaseDesk } from "@/lib/work";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const token = new URL(request.url).searchParams.get("token");
  const employee = await resolveCheckinToken(token).catch(() => null);
  if (!employee || !token) return NextResponse.json({ error: "الرابط لا يعمل" }, { status: 404 });
  const [left, desk] = employee.invoicesSince ? await Promise.all([
    unenteredInvoices(employee.invoicesSince).catch(() => null),
    purchaseDesk().catch(() => null),
  ]) : [null, null];
  const brief = teamPushBrief(token, { unentered: left?.count ?? 0, newestAt: left?.newestAt ?? null, alerts: desk?.waiting.length ?? 0 }, new Date());
  return NextResponse.json(brief, { headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}
