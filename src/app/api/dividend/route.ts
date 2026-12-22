/**
 * توزيعُ الأرباح — يُعلنه المالكُ ويعدّله ويلغيه، ويقول عن حوالةٍ بعينها أهي منه أم تحويلٌ شخصيّ.
 *
 * المبلغُ يصل نصّاً ويحوّله الخادم، ومبلغُ الحوالة من الكشف لا من المتصفّح. ولا مالَ يتحرّك هنا.
 */
import { z } from "zod";
import { NextResponse } from "next/server";
import { readJson } from "@/lib/request-body";
import { parseRiyals } from "@/lib/money";
import { isRealDay } from "@/lib/tasks";
import { guard, respondTo } from "@/services/guard";
import { MonthClosedError } from "@/services/validation.service";
import { markDistributionSent, saveDistribution, setTransferDividend, voidDistribution } from "@/services/dividend.service";

export const runtime = "nodejs";

const Id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "المعرّف غير صالح");
const Day = z.string().refine(isRealDay, "التاريخ غير صالح");
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), id: Id.optional(), amount: z.string().max(30), declaredOn: Day, dueOn: Day.nullable(), note: z.string().max(300).nullish() }),
  z.object({ action: z.literal("void"), id: Id }),
  z.object({ action: z.literal("sent"), id: Id, sentOn: Day.nullable() }),
  z.object({ action: z.literal("transfer"), transactionId: Id, dividend: z.boolean() }),
]);

export async function POST(request: Request) {
  try {
    const user = await guard("dividend", "payment:approve");
    const read = await readJson(request, Body);
    if (!read.ok) return read.response;
    const body = read.body;
    if (body.action === "transfer") {
      await setTransferDividend(body.transactionId, body.dividend, user.id);
      return NextResponse.json({ ok: true, message: body.dividend ? "حُسبت توزيع أرباح، ولا تُطرح من الربح" : "عادت تحويلاً شخصياً" });
    }
    if (body.action === "sent") {
      const { linked } = await markDistributionSent(body.id, body.sentOn, user.id);
      return NextResponse.json({ ok: true, message: body.sentOn === null ? "عاد الباقي كما كان، لم يُحوَّل" : linked > 0 ? "حوالته في الكشف، وحُسبت من التوزيع" : "سُجّل، ويربطه كشف البنك حين يصل" });
    }
    if (body.action === "void") {
      await voidDistribution(body.id, user.id);
      return NextResponse.json({ ok: true, message: "أُلغي التوزيع، وبقيت الحوالات التي خرجت" });
    }
    const amountMinor = parseRiyals(body.amount);
    if (amountMinor === null || amountMinor <= 0) return NextResponse.json({ error: "اكتب المبلغ الكلي بالريال" }, { status: 400 });
    if (body.dueOn !== null && body.dueOn < body.declaredOn) return NextResponse.json({ error: "موعد التحويل قبل يوم بدء التوزيع" }, { status: 400 });
    await saveDistribution(body.id ?? null, { amountMinor, declaredOn: body.declaredOn, dueOn: body.dueOn, note: body.note?.trim() || null }, user.id);
    return NextResponse.json({ ok: true, message: "حُفظ التوزيع، ودخل ما بقي منه في «النقد القادم»" });
  } catch (e) {
    if (e instanceof MonthClosedError) return NextResponse.json({ error: e.message }, { status: 409 });
    const mapped = respondTo(e);
    if (mapped) return mapped;
    throw e;
  }
}
