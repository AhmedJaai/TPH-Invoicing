/**
 * «أعِده إليه» — صاحبُ المقهى يعيد تنبيهَ مشترياتٍ إلى مسؤول المشتريات، فينتظره من اليوم ويرنّ جوالُه.
 *
 *   POST { id } → { ok, message }
 *
 * والإسكاتُ من `/api/signal` كبقيّة الملاحظات: ما أُسكت خرج من عندهما معاً.
 */
import { after, NextResponse } from "next/server";
import { z } from "zod";
import { readJson } from "@/lib/request-body";
import { purchaseDesk } from "@/lib/work";
import { guard, respondTo } from "@/services/guard";
import { sendBackPurchaseAlert } from "@/services/purchase-desk.service";
import { notifyInvoiceReceivers } from "@/services/team-invoices.service";

export const runtime = "nodejs";

const Body = z.object({ id: z.string().min(5).max(230) }).strict();

export async function POST(request: Request) {
  try {
    const user = await guard("purchase-alerts", "bank:edit");
    const read = await readJson(request, Body);
    if (!read.ok) return read.response;
    const desk = await purchaseDesk();
    const alert = desk && [...desk.waiting, ...desk.done, ...desk.returned].find((a) => a.id === read.body.id);
    if (!alert) return NextResponse.json({ error: "لم يعد هذا التنبيه قائماً، فربما عولج. حدّث الصفحة." }, { status: 409 });
    await sendBackPurchaseAlert(alert.id, alert.title, user.id);
    after(async () => { await notifyInvoiceReceivers(null); });
    return NextResponse.json({ ok: true, message: "عاد التنبيه إلى مسؤول المشتريات" });
  } catch (e) {
    const mapped = respondTo(e);
    if (mapped) return mapped;
    throw e;
  }
}
