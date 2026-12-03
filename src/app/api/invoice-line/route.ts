import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { guard, respondTo } from "@/services/guard";
import { can } from "@/lib/permissions";
import { correctInvoiceLine, correctInvoiceLines, InvoiceCorrectionRefused } from "@/services/invoice-correction.service";
import { MonthClosedError } from "@/services/validation.service";

/**
 * تصحيحُ بنود فاتورةٍ مقيَّدة — والقيمُ تأتي من المتصفّح نصّاً، وسعرُ الوحدة يشتقّه الخادم.
 *
 *   • كمّيّةُ بندٍ وحده: المجموعُ لا يتغيّر (`correctInvoiceLine`).
 *   • البنودُ معاً كمّيّةً ومجموعاً (`correctInvoiceLines`): مبلغٌ، فيحتاج «تصحيح مبالغ الفاتورة»،
 *     ولا يُقبل إن ابتعد مجموعُها عن صافي الفاتورة.
 */
export const runtime = "nodejs";

const Qty = z.object({
  lineId: z.string().trim().min(1).max(64),
  /** الفراغُ أو `null` «غير معروفة» */
  quantity: z.string().max(40).nullable(),
}).strict();
const Lines = z.object({
  invoiceId: z.string().trim().min(1).max(64),
  lines: z.array(z.object({
    lineId: z.string().trim().min(1).max(64),
    quantity: z.string().max(40).nullable(),
    /** بالريال قبل الضريبة، نصّاً */
    total: z.string().trim().min(1, "اكتب مجموع كلّ بند").max(40),
  }).strict()).min(1).max(200),
}).strict();
const Body = z.union([Qty, Lines]);

export async function POST(request: Request) {
  try {
    const user = await guard("invoice-line", "document:upload");
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return NextResponse.json({ error: "تعذّرت قراءة الطلب. أعد المحاولة." }, { status: 400 });
    }
    const parsed = Body.safeParse(raw);
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "الطلب غير مفهوم" }, { status: 400 });

    if ("lines" in parsed.data) {
      if (!can(user.role, "invoice:edit")) {
        return NextResponse.json({ error: "تعديل مجموع البنود يحتاج إلى صلاحية «تصحيح مبالغ الفاتورة ومورّدها». اطلبها من مالك الحساب." }, { status: 403 });
      }
      const body = parsed.data;
      const out = await db.transaction((tx) => correctInvoiceLines(tx, body, user.id));
      return NextResponse.json({ ok: true, changed: out.changed, sumBeforeMinor: out.sumBeforeMinor, sumAfterMinor: out.sumAfterMinor });
    }
    const body = parsed.data;
    const out = await db.transaction((tx) => correctInvoiceLine(tx, body, user.id));
    return NextResponse.json({ ok: true, changed: out.changed, qty: out.qty, unitPriceMinor: out.unitPriceMinor });
  } catch (e) {
    if (e instanceof InvoiceCorrectionRefused) return NextResponse.json({ error: e.message }, { status: e.status });
    if (e instanceof MonthClosedError) return NextResponse.json({ error: e.message }, { status: 409 });
    const mapped = respondTo(e);
    if (mapped) return mapped;
    throw e;
  }
}
