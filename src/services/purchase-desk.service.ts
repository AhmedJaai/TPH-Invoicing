/**
 * مكتبُ مسؤول المشتريات — مَن يستلم التنبيهات، وماذا أجاب، ومتى وصله الجديدُ منها.
 *
 * التنبيهاتُ نفسُها تُحسب في `lib/work.ts` مع «يحتاج قرارك» (قاعدةٌ واحدة وقراءةٌ واحدة) وتُوزَّع في
 * `lib/purchase-alerts.ts`. وهنا ما يُقرأ ويُكتب في القاعدة وحدها: `purchase_alert_states` (131).
 */
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { employees, purchaseAlertStates } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import type { PurchaseAlertFacts, PurchaseAlertState, PurchaseAnswer } from "@/lib/purchase-alerts";
import { addDays, todayInRiyadh } from "@/lib/riyadh-time";
import { silencedKeys } from "@/lib/signal-decisions";
import type { Conn } from "./types";

/** فاتورةٌ سُجّلت من الكشف قبل ربعٍ لا تُطلب ورقتُها من مسؤول المشتريات — تلك محاسبةٌ لا مشتريات. */
const NO_FILE_WINDOW_DAYS = 90;

/** أيوجد من تصله تنبيهاتُ المشتريات؟ — مستلمُ فواتيرٍ على رأس عمله ورابطُه قائم. بلا رابطٍ لا يراها أحد. */
export async function hasPurchaseReceiver(today = todayInRiyadh(), conn: Conn = db): Promise<boolean> {
  const [r] = await conn.select({ id: employees.id }).from(employees)
    .where(and(isNotNull(employees.invoicesSince), isNotNull(employees.checkinTokenHash), sql`(${employees}.left_on is null or ${employees}.left_on >= ${today})`)).limit(1);
  return Boolean(r);
}

export async function loadPurchaseAlertStates(conn: Conn = db): Promise<PurchaseAlertState[]> {
  const rows = await conn.select({
    alertId: purchaseAlertStates.alertId, firstSeenAt: purchaseAlertStates.firstSeenAt, answer: purchaseAlertStates.answer,
    note: purchaseAlertStates.note, answeredAt: purchaseAlertStates.answeredAt, answeredBy: employees.name,
  }).from(purchaseAlertStates).leftJoin(employees, eq(employees.id, purchaseAlertStates.answeredBy));
  return rows.map((r) => ({
    alertId: r.alertId, firstSeenOn: todayInRiyadh(r.firstSeenAt), answer: r.answer, note: r.note,
    answeredOn: r.answeredAt ? todayInRiyadh(r.answeredAt) : null, answeredBy: r.answeredBy,
  }));
}

/** فواتيرُ سُجّلت من كشف المورّد ولا ورقةَ لها في الدرايف (057). */
export async function loadInvoicesWithoutFile(today = todayInRiyadh(), conn: Conn = db): Promise<PurchaseAlertFacts["noFile"]> {
  const rows = (await conn.execute<{ id: string; supplier_name: string; slug: string; number: string; total_minor: string; day: string }>(sql`
    select i.id, s.name_ar as supplier_name, s.slug, i.invoice_number as number, i.total_minor::text as total_minor,
           to_char(i.invoice_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD') as day
      from documents d
      join invoices i on i.document_id = d.id
      join suppliers s on s.id = i.supplier_id
     where d.origin = 'STATEMENT_LINE' and d.drive_file_id is null and d.status <> 'REJECTED'
       and (i.invoice_date at time zone 'Asia/Riyadh')::date >= ${addDays(today, -NO_FILE_WINDOW_DAYS)}::date
     order by i.invoice_date desc
  `)).rows;
  return rows.map((r) => ({ invoiceId: r.id, supplierName: r.supplier_name, slug: r.slug, invoiceNumber: r.number, totalMinor: Number(r.total_minor), day: r.day }));
}

/** ما قال صاحبُ المقهى إنّه محلولٌ من الورق الناقص — وبقيّةُ الأنواع يُسقطها مصدرُها. */
export async function loadSettledPaperKeys(today = todayInRiyadh(), conn: Conn = db): Promise<Set<string>> {
  const rows = (await conn.execute<{ key: string; decision: string }>(sql`
    select key, decision from alert_resolutions where key like 'no-file:%' or key like 'proforma:%'
  `)).rows;
  return silencedKeys(rows, today);
}

/**
 * جوابُه في تنبيه — «عالجتها» أو «أعِدها للإدارة» بسببها، و`null` تراجعٌ. والمسارُ يتحقّق قبلها أنّ
 * التنبيه قائم. والقيدُ بلا مستخدم (الموظّفُ لا حسابَ له) فيُكتب من أجاب في نصّه.
 */
export async function answerPurchaseAlert(
  input: { alertId: string; title: string; employee: { id: string; name: string }; answer: PurchaseAnswer | null; note: string | null },
  conn: Conn = db,
): Promise<void> {
  const { alertId, employee, answer } = input;
  const note = answer === null ? null : input.note;
  const answered = answer === null
    ? { answer: null, note: null, answeredBy: null, answeredAt: null }
    : { answer, note, answeredBy: employee.id, answeredAt: new Date() };
  await conn.transaction(async (t) => {
    const [before] = await t.select().from(purchaseAlertStates).where(eq(purchaseAlertStates.alertId, alertId)).for("update");
    await t.insert(purchaseAlertStates).values({ alertId, ...answered })
      .onConflictDoUpdate({ target: purchaseAlertStates.alertId, set: answered });
    await recordAudit({
      actorId: null, action: "TEAM_PURCHASE_ALERT_ANSWERED", entityType: "purchase_alert", entityId: alertId,
      before: before?.answer ? { الجواب: before.answer, الملاحظة: before.note } : null,
      after: { التنبيه: input.title, الجواب: answer ?? "تراجع عن جوابه", الملاحظة: note, "أجاب": employee.name },
    }, t);
  });
}

/** يعيده صاحبُ المقهى إلى مسؤول المشتريات — ينتظره من اليوم، لا من أوّل مرّة. */
export async function sendBackPurchaseAlert(alertId: string, title: string, actorId: string, conn: Conn = db): Promise<void> {
  const fresh = { answer: null, note: null, answeredBy: null, answeredAt: null, firstSeenAt: new Date() };
  await conn.transaction(async (t) => {
    const [before] = await t.select().from(purchaseAlertStates).where(eq(purchaseAlertStates.alertId, alertId)).for("update");
    await t.insert(purchaseAlertStates).values({ alertId, ...fresh })
      .onConflictDoUpdate({ target: purchaseAlertStates.alertId, set: fresh });
    await recordAudit({
      actorId, action: "TEAM_PURCHASE_ALERT_SENT_BACK", entityType: "purchase_alert", entityId: alertId,
      before: before?.answer ? { الجواب: before.answer, الملاحظة: before.note } : null, after: { التنبيه: title },
    }, t);
  });
}

/** يكتب أنّ هذه وصلته — ويُرجع كم منها جديدٌ لم يصله قبلها. تشغيلان لا يُنبّهان بالجديد مرّتين. */
export async function markPurchaseAlertsSeen(alertIds: readonly string[], conn: Conn = db): Promise<number> {
  if (alertIds.length === 0) return 0;
  const added = await conn.insert(purchaseAlertStates).values(alertIds.map((alertId) => ({ alertId })))
    .onConflictDoNothing().returning({ id: purchaseAlertStates.alertId });
  return added.length;
}
