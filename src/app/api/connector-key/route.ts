/**
 * مفاتيحُ ربط Claude — للمالك وحده (`users:manage`).
 *
 *   POST { action: "create", label, includesPayroll } → { id, key }   (المفتاحُ يُرى مرّةً واحدة)
 *   POST { action: "revoke", id }                     → { ok }
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { readJson } from "@/lib/request-body";
import { createConnectorKey, revokeConnectorKey } from "@/services/connector.service";
import { failWith, guard, respondTo } from "@/services/guard";

export const runtime = "nodejs";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), label: z.string().trim().min(1, "اكتب اسماً للمفتاح").max(60), includesPayroll: z.boolean() }).strict(),
  z.object({ action: z.literal("revoke"), id: z.string().min(1).max(64) }).strict(),
]);

export async function POST(request: Request) {
  let user;
  try {
    user = await guard("connector-key", "users:manage");
  } catch (e) {
    const mapped = respondTo(e);
    if (mapped) return mapped;
    throw e;
  }
  const read = await readJson(request, Body);
  if (!read.ok) return read.response;
  try {
    if (read.body.action === "create") return NextResponse.json(await createConnectorKey(read.body, user.id));
    const done = await revokeConnectorKey(read.body.id, user.id);
    if (!done) return NextResponse.json({ error: "هذا المفتاح أُلغي من قبل. حدّث الصفحة" }, { status: 409 });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return failWith(e, "connector-key");
  }
}
