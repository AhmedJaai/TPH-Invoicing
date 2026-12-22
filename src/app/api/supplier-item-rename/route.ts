/**
 * «الاسم خطأ؟ صحّحه» — اسمُ صنفٍ كما هو على ورقته.
 *
 * القارئُ يعرف الصنفَ في الفاتورة القادمة من قائمة أسماء مورّده، فالاسمُ الذي قُرئ خطأً أوّلَ مرّةٍ
 * يعود معها. يُرسَل المعرّفُ والاسمُ وحدهما، والخادمُ يصحّح البنودَ ويدمج إن كان للمورّد صنفٌ
 * بالاسم الصحيح (`renameSupplierItem`). ولا يتغيّر مبلغٌ ولا كمّيّة.
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { guard, respondTo } from "@/services/guard";
import { readJson } from "@/lib/request-body";
import { ItemMergeRefused, renameSupplierItem } from "@/services/supplier-item-merge.service";

export const runtime = "nodejs";

const Body = z.object({
  supplierProductId: z.string().trim().min(1).max(64),
  name: z.string().trim().min(2, "اكتب اسم الصنف كما هو على الورقة.").max(300),
}).strict();

export async function POST(request: Request) {
  try {
    const user = await guard("supplier-item-rename", "supplier:edit");
    const read = await readJson(request, Body);
    if (!read.ok) return read.response;
    const out = await db.transaction((tx) => renameSupplierItem(tx, { ...read.body, misread: true }, user.id));
    return NextResponse.json({
      ok: true,
      message: !out.changed ? "الاسم كما هو" : out.linesTouched === 1 ? "صُحّح في بند واحد" : `صُحّح في بنوده (${out.linesTouched})`,
    });
  } catch (e) {
    if (e instanceof ItemMergeRefused) return NextResponse.json({ error: e.message }, { status: e.status });
    const mapped = respondTo(e);
    if (mapped) return mapped;
    throw e;
  }
}
