import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { ITEM_KINDS, ITEM_KIND_LABEL } from "@/lib/finance/item-kind";
import { readJson } from "@/lib/request-body";
import { guard, respondTo } from "@/services/guard";
import { ItemKindRefused, setItemKind } from "@/services/item-kind.service";

/**
 * نوعُ صنفٍ عند مورّده — منظّفٌ أو أداةٌ أو تجهيزٌ أو بضاعةٌ لا تُجرد: حكمُ إنسان (`setItemKind`).
 * الطلبُ معرّفٌ ونوع؛ و`null` يرفع الحكم (التراجع).
 */
export const runtime = "nodejs";

const Body = z.object({
  supplierProductId: z.string().trim().min(1).max(64),
  kind: z.enum(ITEM_KINDS).nullable(),
}).strict();

export async function POST(request: Request) {
  try {
    const user = await guard("item-kind", "invoice:edit");
    const read = await readJson(request, Body);
    if (!read.ok) return read.response;
    const { kind } = read.body;
    const out = await db.transaction((tx) => setItemKind(tx, read.body, user.id));
    return NextResponse.json({ ok: true, changed: out.changed, message: kind === null ? "أُعيد السؤال عنه" : `سُجّل: ${ITEM_KIND_LABEL[kind]}` });
  } catch (e) {
    if (e instanceof ItemKindRefused) return NextResponse.json({ error: e.message }, { status: e.status });
    const mapped = respondTo(e);
    if (mapped) return mapped;
    throw e;
  }
}
