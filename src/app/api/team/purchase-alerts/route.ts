/**
 * جوابُ مسؤول المشتريات عن تنبيه من «TPH Team» — لمستلم الفواتير وحده، بلا جلسة، ورمزُه إذنُه.
 *
 *   POST { token, id, answer: "DONE" | "RETURNED" | null, note? } → { ok }
 *
 * «عالجتها» تُخفيه أيّاماً حتى يؤكّده النظام، و«أعِدها للإدارة» تعيده إلى «يحتاج قرارك» بسببه، و`null` تراجع.
 * لا يمسّ فاتورةً ولا سعراً ولا فودكس: صفٌّ في `purchase_alert_states`.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { readJson } from "@/lib/request-body";
import { purchaseDesk } from "@/lib/work";
import { failWith } from "@/services/guard";
import { consume } from "@/services/rate-limit.service";
import { resolveCheckinToken } from "@/services/payroll.service";
import { answerPurchaseAlert } from "@/services/purchase-desk.service";

export const runtime = "nodejs";

const Body = z.object({
  token: z.string().trim().min(24).max(64),
  id: z.string().min(5).max(230),
  answer: z.enum(["DONE", "RETURNED"]).nullable(),
  note: z.string().trim().max(300).optional(),
}).strict();

export async function POST(request: Request) {
  try {
    const read = await readJson(request, Body);
    if (!read.ok) return read.response;
    const { token, id, answer } = read.body;
    const note = read.body.note || null;
    const employee = await resolveCheckinToken(token);
    if (!employee) return NextResponse.json({ error: "هذا الرابط لم يعد يعمل. اطلب رابطاً جديداً من الإدارة." }, { status: 404 });
    if (!employee.receivesInvoices) return NextResponse.json({ error: "تنبيهات المشتريات ليست من صلاحيتك." }, { status: 403 });
    await consume("team-purchase", employee.id);
    if (answer === "RETURNED" && (note === null || note.length < 3)) {
      return NextResponse.json({ error: "اكتب للإدارة سبب إعادته، ولو كلمتين." }, { status: 400 });
    }
    /* التنبيهُ يُشتقّ الآن من الخادم — لا يُجاب عمّا ليس قائماً */
    const desk = await purchaseDesk();
    const alert = desk && [...desk.waiting, ...desk.done, ...desk.returned].find((a) => a.id === id);
    if (!alert) return NextResponse.json({ error: "لم يعد هذا التنبيه قائماً، فربما عولج. حدّث الصفحة." }, { status: 409 });
    await answerPurchaseAlert({ alertId: alert.id, title: alert.title, employee, answer, note });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return failWith(e, "team-purchase");
  }
}
