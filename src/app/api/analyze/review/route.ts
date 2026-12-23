/**
 * يعيد حكمَ الرفع بعد تعديل الإنسان (`upload-review.service.ts`) — بلا قراءةٍ ثانية.
 * الطلبُ بصمةُ الملفّ وما صحّحه نصّاً؛ والقراءةُ من الخادم.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { guard, respondTo } from "@/services/guard";
import { readJson } from "@/lib/request-body";
import { asksWhoPaid } from "@/lib/owner-paid-habit";
import { can } from "@/lib/permissions";
import { loadOwnerPaidHabit } from "@/services/owner-paid-habit.service";
import { reviewUpload, UploadReviewMissing } from "@/services/upload-review.service";

export const runtime = "nodejs";

const Text = (n: number) => z.string().max(n).optional();
const Body = z.object({
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  originalFileName: z.string().min(1).max(300),
  supplierId: z.string().trim().min(1).max(64).nullish(),
  invoiceNumber: Text(120),
  invoiceDate: Text(40),
  vat: Text(40),
  total: Text(40),
  discount: Text(40),
  /* نوعُ الورقة كما صنّفه من يرفعها — من قائمةٍ مغلقة */
  documentKind: z.enum(["TAX_INVOICE", "SIMPLIFIED_INVOICE", "DELIVERY_NOTE", "QUOTATION", "PROFORMA"]).optional(),
}).strict();

export async function POST(request: Request) {
  try {
    const user = await guard("analyze-review", "document:upload");
    const read = await readJson(request, Body);
    if (!read.ok) return read.response;
    const { sha256, originalFileName, ...edits } = read.body;
    const result = await reviewUpload(sha256, originalFileName, edits);
    /* المورّدُ تغيّر أو صُحّح المبلغ: عادةُ سداده هو لا عادةُ من قُرئ أوّلاً */
    const supplierId = edits.supplierId ?? result.supplier?.id;
    const paidHabit = supplierId && asksWhoPaid(result.documentKind) && can(user.role, "payment:approve") ? await loadOwnerPaidHabit(supplierId, result.totalMinor ?? null) : null;
    return NextResponse.json({
      paidHabit,
      result: {
        ...result,
        supplier: result.supplier ? { id: result.supplier.id, slug: result.supplier.slug, nameAr: result.supplier.nameAr } : undefined,
        supplierCandidates: result.supplierCandidates.map((c) => ({ id: c.id, slug: c.slug, nameAr: c.nameAr })),
      },
    });
  } catch (e) {
    if (e instanceof UploadReviewMissing) return NextResponse.json({ error: e.message }, { status: 409 });
    const mapped = respondTo(e);
    if (mapped) return mapped;
    throw e;
  }
}
