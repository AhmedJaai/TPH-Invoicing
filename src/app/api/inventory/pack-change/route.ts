/**
 * «تغيّر حجمُ العبوة» — كم كان في الوحدة حتى يومٍ بعينه وكم فيها الآن؛ و`DELETE` يتراجع عنه.
 *
 * الطلبُ معرّفٌ وأعدادٌ نصّاً (zod)، والخادمُ يعرف الصنفَ ووحدتَه وصيغَ اسمه (`pack-history.service.ts`).
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { ITEM, countNoun } from "@/lib/arabic";
import { readJson } from "@/lib/request-body";
import { failWith, guard } from "@/services/guard";
import { PackChangeRefused, savePackChange, undoPackChange } from "@/services/pack-history.service";

export const runtime = "nodejs";

const Id = z.string().trim().min(1).max(64);
const Day = z.iso.date("اختر يوم أول فاتورة بالحجم الجديد");
/** نصٌّ كما كُتب — يقرؤه قارئُ كمّيّات الجرد في الخدمة: «٣٠٠» و«0.5»، ويرفض «5,200» الملتبسة. */
const Decimal = z.string().trim().min(1).max(20);
const Pack = z.object({ packSize: Decimal, contentQuantity: Decimal }).strict();
const Body = z.object({ supplierProductId: Id, untilDay: Day, before: Pack, now: Pack }).strict();
const Undo = z.object({ supplierProductId: Id, untilDay: Day }).strict();

const refused = (e: unknown, route: string) => (e instanceof PackChangeRefused ? NextResponse.json({ error: e.message }, { status: 409 }) : failWith(e, route));

export async function POST(request: Request) {
  try {
    const user = await guard("inventory-pack-change", "inventory:count");
    const read = await readJson(request, Body);
    if (!read.ok) return read.response;
    const r = await savePackChange(read.body, user.id);
    return NextResponse.json({ ok: true, message: `حُفظ، وأُعيد حساب ${countNoun(r.lines, ITEM)} بالحجم القديم` });
  } catch (e) {
    return refused(e, "inventory-pack-change");
  }
}

export async function DELETE(request: Request) {
  try {
    const user = await guard("inventory-pack-change", "inventory:count");
    const read = await readJson(request, Undo);
    if (!read.ok) return read.response;
    await undoPackChange(read.body, user.id);
    return NextResponse.json({ ok: true, message: "تُقرأ كل الفواتير الآن بالحجم الحالي" });
  } catch (e) {
    return refused(e, "inventory-pack-change");
  }
}
