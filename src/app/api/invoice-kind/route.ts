import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { guard, respondTo } from "@/services/guard";
import { readJson } from "@/lib/request-body";
import { INVOICE_KINDS, INVOICE_KIND_LABEL } from "@/lib/finance/invoice-kind";
import { InvoiceCorrectionRefused, setInvoiceKind } from "@/services/invoice-correction.service";
import { MonthClosedError } from "@/services/validation.service";

/**
 * نوعُ فاتورةٍ مقيَّدة — بضاعةٌ أو تجهيزٌ أو مصروفُ تشغيل: حكمُ إنسان (`setInvoiceKind`).
 * الطلبُ معرّفٌ ونوعٌ وسبب؛ والشهرُ المقفل يرفض.
 */
export const runtime = "nodejs";

const Body = z.object({
  invoiceId: z.string().trim().min(1).max(64),
  kind: z.enum(INVOICE_KINDS),
  reason: z.string().trim().max(300).nullable().optional(),
}).strict();

export async function POST(request: Request) {
  try {
    const user = await guard("invoice-kind", "invoice:edit");
    const read = await readJson(request, Body);
    if (!read.ok) return read.response;
    const { kind } = read.body;
    const out = await db.transaction((tx) => setInvoiceKind(tx, { ...read.body, reason: read.body.reason || null }, user.id));
    return NextResponse.json({
      ok: true,
      changed: out.changed,
      message: out.changed ? `سُجّلت: ${INVOICE_KIND_LABEL[kind]}` : `هي ${INVOICE_KIND_LABEL[kind]} كما كانت، ولن أسألك عنها ثانية`,
    });
  } catch (e) {
    if (e instanceof InvoiceCorrectionRefused) return NextResponse.json({ error: e.message }, { status: e.status });
    if (e instanceof MonthClosedError) return NextResponse.json({ error: e.message }, { status: 409 });
    const mapped = respondTo(e);
    if (mapped) return mapped;
    throw e;
  }
}
