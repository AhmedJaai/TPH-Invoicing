/**
 * «ألغِ هذه الدفعة» — دفعةٌ سُجّلت بيدٍ ولم تقع (`hand-payment-void.service.ts`).
 * الطلبُ معرّفُها وسببٌ اختياريّ (zod)، والخادمُ يقرأ حالَها ويحكم.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { formatRiyalsDisplay } from "@/lib/money";
import { readJson } from "@/lib/request-body";
import { guard, respondTo } from "@/services/guard";
import { voidPaymentByHand } from "@/services/hand-payment-void.service";
import { MonthClosedError } from "@/services/validation.service";

export const runtime = "nodejs";

const Body = z.object({ paymentId: z.string().trim().min(1).max(64), reason: z.string().trim().max(300).optional() }).strict();

export async function POST(request: Request) {
  try {
    const user = await guard("mark-paid", "payment:approve");
    const read = await readJson(request, Body);
    if (!read.ok) return read.response;
    const out = await db.transaction((tx) => voidPaymentByHand(tx, { ...read.body, userId: user.id }));
    return NextResponse.json({
      ok: true,
      message: `أُلغيت دفعة ${formatRiyalsDisplay(out.amountMinor)} ريال، وبقي أثرها في السجل.`
        + (out.returnedMinor > 0 ? ` وعادت حوالة المقهى إلى الفاتورة بمبلغ ${formatRiyalsDisplay(out.returnedMinor)}.` : ""),
    });
  } catch (e) {
    if (e instanceof MonthClosedError) return NextResponse.json({ error: e.message }, { status: 409 });
    const mapped = respondTo(e);
    if (mapped) return mapped;
    throw e;
  }
}
