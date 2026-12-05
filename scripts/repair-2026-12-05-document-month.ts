/**
 * شهرُ المستند يتبع شهرَ فاتورته — ما بقي على الشهر المقلوب بعد تصحيح تاريخ الفاتورة.
 * خانةُ `documents.period_month` وحدها، ولا مبلغ. التشغيلُ الثاني لا يغيّر شيئاً.
 *   tsx --env-file=.env scripts/repair-2026-12-05-document-month.ts [--i-know-this-is-production]
 */
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { documents, invoices } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { writeAllowed } from "./lib/guard-write";

async function main() {
  console.log("المضيف:", new URL(process.env.DATABASE_URL ?? "").host);
  const rows = await db.select({ id: documents.id, name: documents.fileName, was: documents.periodMonth, month: invoices.periodMonth })
    .from(documents).innerJoin(invoices, eq(invoices.documentId, documents.id))
    .where(sql`${documents}.period_month is distinct from ${invoices}.period_month`);
  for (const r of rows) console.log(r.name, r.was, "←", r.month);
  if (!writeAllowed()) { console.log("قراءةٌ وحدها."); return; }
  for (const r of rows) {
    await db.transaction(async (t) => {
      await t.update(documents).set({ periodMonth: r.month }).where(eq(documents.id, r.id));
      await recordAudit({ actorId: null, action: "DOCUMENT_STATUS_CHANGED", entityType: "document", entityId: r.id,
        before: { periodMonth: r.was }, after: { periodMonth: r.month, السبب: "شهرُ المستند من شهر فاتورته" } }, t);
    });
  }
  console.log("صُحّح", rows.length);
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
