/**
 * حالُ الدرايف — جوابُ «هل تعمل المزامنةُ والتسميةُ وحدهما؟» من الوقائع.
 *
 * المزامنةُ الآليّة تُطلَق من القشرة (`auto-process.tsx`) كلَّ ثلاث ساعات
 * لمن يملك أن يرفع، والتسميةُ تقع في الاستدراك كلَّ عشر دقائق. ولم يكن في
 * الشاشة ما يقول إنّهما وقعتا إلّا إن وجدتا جديداً — فصارت هنا:
 *
 *   - الربط: أله تفويضٌ من جوجل؟ (ووضعُ التجربة لا يستعير تفويضاً عمداً.)
 *   - آخرُ فحصٍ نجح، وآخرُ فحصٍ تعثّر وسببُه (046).
 *   - آخرُ ما وصل من الدرايف، وما ينتظر المراجعة منه.
 *   - التسمية: كم على الصيغة، وكم سيُسمّى في الاستدراك القادم، وكم لا يُبنى
 *     له اسم — بالحكم نفسه الذي يسمّي (`canonicalName`)، لا بنسخةٍ منه.
 *   - آخرُ ما فعلته المزامنةُ والتسميةُ، من سجلّ التدقيق بنصّه.
 */
import { and, desc, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs, documents, invoices, statements, suppliers, users } from "@/db/schema";
import { type NamedDocument } from "@/lib/canonical-name";
import { auditField, renamePreview, type RenamePreview } from "@/lib/drive-page";
import { driveWritesAllowed } from "@/lib/drive-readonly";
import { previewAllowed } from "@/lib/preview-mode";
import { inboxCount } from "@/lib/work";
import { driveState, type DriveState } from "@/lib/drive-state";
import { refreshTokenFor } from "./drive.service";
import { loadCronRun } from "./job-state.service";
import type { CronRun } from "@/lib/cron";
import { isoDayOrNull } from "@/lib/riyadh-time";
import { loadSilenced } from "./signals.service";

export type NamedRecord = NamedDocument & {
  invoiceId: string | null;
  documentId: string;
  /** لم يُعتمَد بعد — اسمُه من قراءةٍ لم تُحسَم، فيُسمّى حين يُعتمَد. */
  pending: boolean;
};

/**
 * كلُّ ما له سجلٌّ عندنا من ملفّات الدرايف (عدا المرفوض) ببيانات اسمه
 * القياسيّ. مصدرٌ واحد لمعاينة التسمية (`/api/drive-rename`) ولحال الدرايف.
 */
export async function loadNamedDocuments(): Promise<NamedRecord[]> {
  const rows = await db
    .select({
      driveFileId: documents.driveFileId,
      fileName: documents.fileName,
      mimeType: documents.mimeType,
      kind: documents.kind,
      slug: suppliers.slug,
      invoiceDate: invoices.invoiceDate,
      invoiceTotal: invoices.totalMinor,
      invoiceNumber: invoices.invoiceNumber,
      statementEnd: statements.periodEnd,
      statementTotal: statements.closingBalanceMinor,
      invoiceId: invoices.id,
      documentId: documents.id,
      status: documents.status,
    })
    .from(documents)
    .leftJoin(suppliers, eq(suppliers.id, documents.supplierId))
    .leftJoin(invoices, eq(invoices.documentId, documents.id))
    .leftJoin(statements, eq(statements.documentId, documents.id))
    /*
      كلُّ ما له سجلٌّ عندنا — لا المؤرشَف وحده.

      كان الشرط `status = ARCHIVED`، والملفّ الذي تسجّله المزامنة للتوّ
      يكون `PENDING` أو `NEEDS_REVIEW`. فتقترح المزامنة تسميته، ثمّ
      تطلبها، فلا يجده مسارُ التسمية في قائمته فيردّ «أُعيدت تسمية ٠
      ملفّاً» — طلبٌ نُفِّذ وأثرُه صفر، ولا يُقال السبب.

      والضمان المعلَن «ما له سجلٌّ عندنا وحده» لا يشترط الأرشفة؛ يشترط
      أن نعرف الملفّ. والمرفوض يُستثنى: قررنا ألّا نقيّده، فلا نكتب في
      اسمه.
    */
    .where(and(ne(documents.status, "REJECTED"), isNotNull(documents.driveFileId)));

  return rows
    .filter((r): r is typeof r & { driveFileId: string } => Boolean(r.driveFileId))
    .map((r) => ({
      driveFileId: r.driveFileId,
      fileName: r.fileName,
      mimeType: r.mimeType,
      kind: r.kind,
      slug: r.slug,
      date: isoDayOrNull(r.invoiceDate ?? r.statementEnd),
      totalMinor: r.invoiceTotal ?? r.statementTotal ?? null,
      invoiceNumber: r.invoiceNumber ?? null,
      invoiceId: r.invoiceId ?? null,
      documentId: r.documentId,
      pending: r.status !== "ARCHIVED",
    }));
}

/* ─────────────────────────── أثرُ الفحص (046) ─────────────────────────── */

/** فحصٌ نجح بتفويض هذا المستخدم — وإن لم يجد جديداً. */
export async function markDriveChecked(userId: string): Promise<void> {
  await db.update(users).set({ driveCheckedAt: new Date() }).where(eq(users.id, userId));
}

/** فحصٌ تعثّر — يُحفظ سببُه بنصّه ليُقال في الشاشة لا ليُبتلَع. */
export async function markDriveFailed(userId: string, reason: string): Promise<void> {
  await db
    .update(users)
    .set({ driveFailedAt: new Date(), driveFailedReason: reason.slice(0, 500) })
    .where(eq(users.id, userId));
}

/* ─────────────────────────── الحال ─────────────────────────── */

export interface DriveActivity {
  id: string;
  at: Date;
  kind: "SYNCED" | "RENAMED";
  actor: string | null;
  /** سطرُ الخلاصة: «سُجّل ٣ ملفّات» أو «سُمّي ملفّان». */
  count: number;
  /** الأسماء: «القديم ← الجديد» للتسمية، ولا شيء للمزامنة. */
  lines: string[];
  /** ما سجّلته المزامنةُ بأسمائه — يُفتح كلٌّ منها. */
  documents: { id: string; name: string }[];
}

/** مستندٌ لم يُبَتّ فيه — بما يكفي ليُعرف ويُفتح من صفحة الدرايف. */
export interface WaitingDocument {
  id: string;
  fileName: string;
  supplier: string | null;
  status: "PENDING" | "NEEDS_REVIEW";
  /** سببُ آخر قراءةٍ تعثّرت — `null`: قُرئ وينتظر نظرَ إنسان. */
  readError: string | null;
  at: Date;
  fromDrive: boolean;
}

export interface DriveStatus extends DriveHeartbeat {
  /** الكتابةُ على الدرايف (التسمية) — في الإنتاج وحده. */
  writesAllowed: boolean;
  /** آخرُ مزامنةٍ وجدت جديداً فسجّلته (`DRIVE_SYNCED`). */
  lastFoundAt: Date | null;
  /** آخرُ تسميةٍ وقعت في الدرايف (`DRIVE_FILE_RENAMED`). */
  lastRenamedAt: Date | null;
  fromDrive: number;
  lastArrivalAt: Date | null;
  arrivedLast7Days: number;
  waitingReview: number;
  naming: {
    /** ما نعرفه من ملفّات الدرايف (عدا المرفوض). */
    known: number;
    onStandard: number;
    /** مؤرشَفٌ اسمُه خارج الصيغة — يُسمّى في الاستدراك القادم. */
    toRenameArchived: number;
    /** ينتظر المراجعة — يُسمّى حين يُعتمَد. */
    toRenamePending: number;
    /** لا يُبنى له اسمٌ من المقيَّد — ينقصه رقمٌ أو تاريخ. */
    cannot: number;
  };
  recent: DriveActivity[];
  /** أوّلُ ما ينتظر المراجعة (الأقدمُ أوّلاً) — والعددُ كلُّه في `waitingReview`. */
  waiting: WaitingDocument[];
  /** معاينةُ التسمية بالاسمين — ما تعرضه الصفحةُ بلا ضغطة «افحص». */
  rename: RenamePreview;
  /** آخرُ تشغيلٍ مجدول (`/api/cron/drive`) — `null`: لم يجرِ قطّ. */
  scheduled: CronRun | null;
}

function countOf(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function linesOf(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

function toActivity(
  r: { id: string; at: Date; action: string; actor: string | null; after: unknown },
  names: ReadonlyMap<string, string>,
): DriveActivity {
  if (r.action === "DRIVE_FILE_RENAMED") {
    const lines = linesOf(auditField(r.after, "الملفّات"));
    return { id: r.id, at: r.at, kind: "RENAMED", actor: r.actor, count: countOf(auditField(r.after, "عدد")) || lines.length, lines, documents: [] };
  }
  const ids = linesOf(auditField(r.after, "المستندات"));
  return {
    id: r.id, at: r.at, kind: "SYNCED", actor: r.actor,
    count: countOf(auditField(r.after, "سُجّلت")) || ids.length,
    lines: [],
    documents: ids.flatMap((id) => { const name = names.get(id); return name ? [{ id, name }] : []; }),
  };
}

/**
 * نبضُ الدرايف — حالُه بكلمة (`driveState`)، وآخرُ فحصٍ نجح، وآخرُ تعثّرٍ
 * أحدثُ منه وسببُه. خفيفٌ لرأس «المستندات» ولمركز الإشعارات.
 */
export interface DriveHeartbeat {
  state: DriveState;
  previewMode: boolean;
  /** أله تفويضُ درايف؟ — `null` في وضع التجربة: السؤالُ لا معنى له. */
  connected: boolean | null;
  checkedAt: Date | null;
  failure: { at: Date; reason: string } | null;
}

export async function loadDriveHeartbeat(userId: string): Promise<DriveHeartbeat> {
  const previewMode = previewAllowed(process.env);
  const [[checked], [failed], token] = await Promise.all([
    db.select({ at: sql<Date | null>`max(${users.driveCheckedAt})` }).from(users),
    /* آخرُ تعثّرٍ بسببه في صفٍّ واحد — لا مطابقةَ لاحقة بالوقت */
    db
      .select({ at: users.driveFailedAt, reason: users.driveFailedReason })
      .from(users)
      .where(isNotNull(users.driveFailedAt))
      .orderBy(desc(users.driveFailedAt))
      .limit(1),
    previewMode ? Promise.resolve(null) : refreshTokenFor(userId),
  ]);
  const checkedAt = checked?.at ? new Date(checked.at) : null;
  const failedAt = failed?.at ?? null;
  const connected = previewMode ? null : token !== null;
  const state = driveState({ previewMode, connected, checkedAt, failedAt });
  const failure = state === "failing" && failedAt ? { at: failedAt, reason: failed?.reason ?? "تعذّر إجراء الفحص." } : null;
  return { state, previewMode, connected, checkedAt, failure };
}

export async function loadDriveStatus(userId: string): Promise<DriveStatus> {
  const weekAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000);

  const [beat, arrivals, waiting, named, recentRows, lastActs, scheduled, waitingRows] = await Promise.all([
    loadDriveHeartbeat(userId),
    db
      .select({
        total: sql<number>`count(*)::int`,
        last: sql<Date | null>`max(${documents.uploadedAt})`,
        week: sql<number>`count(*) filter (where ${documents.uploadedAt} >= ${weekAgo})::int`,
      })
      .from(documents)
      .where(isNotNull(documents.driveFileId)),
    /* العددُ نفسُه الذي في شارة «المستندات» — لا عدٌّ ثانٍ بشرطٍ آخر */
    inboxCount(),
    loadNamedDocuments(),
    db
      .select({ id: auditLogs.id, at: auditLogs.at, action: auditLogs.action, after: auditLogs.after, actor: users.name })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.actorId))
      .where(inArray(auditLogs.action, ["DRIVE_SYNCED", "DRIVE_FILE_RENAMED"]))
      .orderBy(desc(auditLogs.at))
      .limit(8),
    db
      .select({ action: auditLogs.action, at: sql<Date | null>`max(${auditLogs.at})` })
      .from(auditLogs)
      .where(inArray(auditLogs.action, ["DRIVE_SYNCED", "DRIVE_FILE_RENAMED"]))
      .groupBy(auditLogs.action),
    loadCronRun("drive").catch(() => null),
    /* الأقدمُ أوّلاً: ما طال انتظارُه يُرى قبل ما وصل للتوّ */
    db
      .select({
        id: documents.id, fileName: documents.fileName, supplier: suppliers.nameAr, status: documents.status,
        readError: documents.lastReadError, at: documents.uploadedAt, driveFileId: documents.driveFileId,
      })
      .from(documents)
      .leftJoin(suppliers, eq(suppliers.id, documents.supplierId))
      .where(inArray(documents.status, ["PENDING", "NEEDS_REVIEW"]))
      .orderBy(documents.uploadedAt)
      .limit(6),
  ]);

  /* أسماءُ ما سجّلته المزامناتُ الأخيرة — استعلامٌ واحد لكلّ الأسطر */
  const syncedIds = [...new Set(recentRows.flatMap((r) => (r.action === "DRIVE_SYNCED" ? linesOf(auditField(r.after, "المستندات")) : [])))];
  const nameRows = syncedIds.length > 0
    ? await db.select({ id: documents.id, name: documents.fileName }).from(documents).where(inArray(documents.id, syncedIds))
    : [];
  const names = new Map(nameRows.map((r) => [r.id, r.name]));
  const lastOf = (action: string) => {
    const at = lastActs.find((r) => r.action === action)?.at;
    return at ? new Date(at) : null;
  };

  const rename = renamePreview(named, await loadSilenced("drive-name"));
  const pendingRenames = rename.proposals.filter((p) => p.pending).length;
  const naming = {
    known: named.length,
    onStandard: rename.summary.onStandard,
    toRenameArchived: rename.proposals.length - pendingRenames,
    toRenamePending: pendingRenames,
    cannot: rename.summary.cannot,
  };

  const a = arrivals[0];
  return {
    ...beat,
    writesAllowed: driveWritesAllowed(process.env),
    lastFoundAt: lastOf("DRIVE_SYNCED"),
    lastRenamedAt: lastOf("DRIVE_FILE_RENAMED"),
    fromDrive: a?.total ?? 0,
    lastArrivalAt: a?.last ? new Date(a.last) : null,
    arrivedLast7Days: a?.week ?? 0,
    waitingReview: waiting,
    naming,
    recent: recentRows.map((r) => toActivity(r, names)),
    waiting: waitingRows.map((w) => ({
      id: w.id, fileName: w.fileName, supplier: w.supplier ?? null,
      status: w.status === "PENDING" ? "PENDING" as const : "NEEDS_REVIEW" as const,
      readError: w.readError, at: w.at, fromDrive: Boolean(w.driveFileId),
    })),
    rename,
    scheduled,
  };
}
