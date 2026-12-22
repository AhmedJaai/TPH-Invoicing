/**
 * المستنداتُ التي تنتظر المراجعة — وحكمُ الشروط الأربعة على كلٍّ منها.
 *
 * مصدرٌ واحد للّوح الذي يشرح، وللفعل الذي يعتمد ما اجتمعت فيه الشروط:
 * فلا يعدّ اللوحُ «٧ تجتمع فيها» ثمّ يعتمد الفعلُ خمسة.
 */

import { parseEvidence, qrArchiveFacts } from "@/lib/extraction/evidence";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { documents, invoices, statements, suppliers } from "@/db/schema";
import type { DriveClient } from "@/lib/drive";
import { autoArchive, sumLineTotals, type AutoArchiveVerdict } from "@/lib/extraction/auto-archive";
import { factsFromFileName } from "@/lib/extraction/filename-facts";
import { recordAudit } from "@/lib/audit";
import { applySupplierCredit } from "@/services/supplier-credit.service";
import { SETTLEMENT_FORWARD_DAYS } from "@/lib/allocation";
import { driveWritesAllowed } from "@/lib/drive-readonly";
import { renameArchived } from "@/services/drive-rename.service";
import { autoRereadGaps } from "@/services/document-reread.service";
import { loadRecordedInvoices, missingFromReading, recordFromStoredReadings } from "@/services/document-backlog.service";
import { supplierNumbers } from "@/lib/invoice-twin";
import { readingSuspicions, suspicionFactsOfRead } from "@/lib/extraction/suspicion";
import { companyConfig } from "@/config/drive";
import { isoDay } from "@/lib/riyadh-time";
import { normalizeDocumentDate } from "@/lib/document-date";
import { parseRiyals } from "@/lib/money";
import type { AutoWorkItem } from "@/lib/auto-work";

export async function loadPendingReview(limit = 200) {
  const rows = await db
    .select({
      id: documents.id,
      fileName: documents.fileName,
      driveFileId: documents.driveFileId,
      periodMonth: documents.periodMonth,
      status: documents.status,
      kind: documents.kind,
      textSource: documents.textSource,
      invoiceId: invoices.id,
      totalMinor: invoices.totalMinor,
      subtotalMinor: invoices.subtotalMinor,
      discountMinor: invoices.discountMinor,
      chargesMinor: invoices.chargesMinor,
      vatMinor: invoices.vatMinor,
      invoiceDate: invoices.invoiceDate,
      invoiceNumber: invoices.invoiceNumber,
      sellerVat: invoices.sellerVat,
      supplierId: suppliers.id,
      supplierVat: suppliers.vatNumber,
      supplierName: suppliers.nameAr,
      /*
        ما يُحتاج من القراءة وحده — لا عمودُها كلُّه. كان يُجلَب لخمسمئة مستندٍ
        كلَّ عشر دقائق (الاستدراكُ الآليّ) وفي صفحة المستندات، والمستعمَلُ منه
        خمسةُ مفاتيح. والفراغُ فراغ: المستندُ بلا قراءةٍ يبقى `null`.
      */
      reading: sql<unknown>`case when ${documents.extractionJson} is null then null else jsonb_build_object(
        'documentKind', ${documents.extractionJson}->'documentKind',
        'invoiceNumber', ${documents.extractionJson}->'invoiceNumber',
        'invoiceDate', ${documents.extractionJson}->'invoiceDate',
        'totalAmount', ${documents.extractionJson}->'totalAmount',
        'subtotalAmount', ${documents.extractionJson}->'subtotalAmount',
        'discountAmount', ${documents.extractionJson}->'discountAmount',
        'chargesAmount', ${documents.extractionJson}->'chargesAmount',
        'lines', (select coalesce(jsonb_agg(jsonb_build_object('lineTotal', l->'lineTotal')), '[]'::jsonb)
                    from jsonb_array_elements(case when jsonb_typeof(${documents.extractionJson}->'lines') = 'array'
                                                   then ${documents.extractionJson}->'lines' else '[]'::jsonb end) l)
      ) end`,
      statementId: statements.id,
      evidence: documents.extractionEvidence,
      uploadedAt: documents.uploadedAt,
    })
    .from(documents)
    .leftJoin(suppliers, eq(suppliers.id, documents.supplierId))
    .leftJoin(invoices, eq(invoices.documentId, documents.id))
    .leftJoin(statements, eq(statements.documentId, documents.id))
    .where(inArray(documents.status, ["PENDING", "NEEDS_REVIEW"]))
    .orderBy(asc(documents.periodMonth))
    .limit(limit);

  const known = await loadRecordedInvoices();
  return rows.map(({ reading, evidence, uploadedAt, ...d }) => {
    const x = (reading ?? {}) as { documentKind?: string; lines?: { lineTotal?: string }[] };
    const readKind = x.documentKind ?? d.kind;
    const isStatement = readKind === "STATEMENT" || d.kind === "STATEMENT";
    const recorded = d.invoiceId !== null || d.statementId !== null;
    const gaps = recorded ? [] : missingFor(reading, d.supplierId !== null, d.fileName, isStatement);
    /* القراءةُ كاملةٌ ويُشكّ فيها: يُقال ما المشكوك، فالاستدراكُ لن يقيّدها وحده */
    const missing = recorded || isStatement || gaps.length > 0 || d.supplierId === null
      ? gaps
      : doubtsFor(reading, d.fileName, supplierNumbers(known, d.supplierId), uploadedAt);
    return {
      ...d,
      /* ما نقص بعينه حين لم يُقيَّد شيء — من القراءة المحفوظة واسم الملفّ */
      missing,
      /* لا قيدَ له وقراءتُه كاملة — يُقيَّد عند الاستدراك */
      recordable: !recorded
        && (isStatement || ["TAX_INVOICE", "SIMPLIFIED_INVOICE"].includes(readKind ?? ""))
        && missing.length === 0,
      verdict: autoArchive({
        kind: isStatement ? "STATEMENT" : d.kind,
        invoiceRecorded: d.invoiceId !== null,
        statementRecorded: d.statementId !== null,
        textSource: d.textSource,
        supplierKnown: d.supplierId !== null,
        subtotalMinor: d.subtotalMinor,
        vatMinor: d.vatMinor,
        totalMinor: d.totalMinor,
        discountMinor: d.discountMinor,
        chargesMinor: d.chargesMinor,
        invoiceNumber: d.invoiceNumber,
        fileName: d.fileName,
        linesTotalMinor: sumLineTotals(x.lines, (v) => parseRiyals(v)),
        /* رمزُ الفاتورة وما تبدّل عند إعادة السؤال — كما حُكم بهما لحظةَ القراءة، فلا يُدخله الاستدراكُ وقد مُنع */
        ...qrArchiveFacts(parseEvidence(evidence)),
      }) as AutoArchiveVerdict,
    };
  });
}

function missingFor(reading: unknown, supplierKnown: boolean, fileName: string, isStatement: boolean): string[] {
  if (isStatement) return supplierKnown ? [] : ["المورّد: لم يتعرّف النظام عليه من الاسم المقروء"];
  const x = (reading ?? {}) as { invoiceNumber?: string; invoiceDate?: string; totalAmount?: string };
  const fromName = factsFromFileName(fileName);
  return missingFromReading({
    supplierKnown,
    invoiceNumber: x.invoiceNumber?.trim() || fromName.invoiceNumber,
    invoiceDate: normalizeDocumentDate(x.invoiceDate) ?? fromName.date,
    totalMinor: parseRiyals(x.totalAmount ?? "") ?? fromName.totalMinor,
    rawDate: x.invoiceDate?.trim() || null,
  });
}

function doubtsFor(reading: unknown, fileName: string, history: string[], uploadedAt: Date): string[] {
  const x = (reading ?? {}) as Parameters<typeof suspicionFactsOfRead>[0]
    & { invoiceNumber?: string; invoiceDate?: string; totalAmount?: string };
  const fromName = factsFromFileName(fileName);
  return readingSuspicions({
    ...suspicionFactsOfRead(x),
    invoiceNumber: x.invoiceNumber?.trim() || fromName.invoiceNumber,
    invoiceDate: normalizeDocumentDate(x.invoiceDate) ?? fromName.date,
    totalMinor: parseRiyals(x.totalAmount ?? "") ?? fromName.totalMinor,
    supplierNumbers: history,
    arrivedOn: isoDay(uploadedAt),
    ownIds: [companyConfig.vatNumber, companyConfig.crNumber].filter(Boolean),
  });
}

/**
 * يعتمد كلَّ ما ينتظر وتجتمع فيه الشروط — كالاعتماد اليدويّ تماماً:
 * خصمُ رصيد المورّد، وأثرٌ في السجلّ بسببه. والحكمُ من القيد الآن.
 */
export async function approveEligible(actorId: string, limit = 80): Promise<{
  approved: number; driveFileIds: string[]; failed: string[]; remaining: number;
  /** ما اعتُمد بعينه — يُقال لصاحبه ولا يتبدّل طابورُه بصمت. */
  done: AutoWorkItem[];
}> {
  const eligible = (await loadPendingReview(500)).filter((d) => d.status === "NEEDS_REVIEW" && d.verdict.auto);
  const driveFileIds: string[] = [];
  const failed: string[] = [];
  const done: AutoWorkItem[] = [];
  let approved = 0;
  for (const d of eligible.slice(0, limit)) {
    try {
      const ok = await db.transaction(async (t) => {
        const rows = await t.update(documents).set({ status: "ARCHIVED" })
          .where(and(eq(documents.id, d.id), eq(documents.status, "NEEDS_REVIEW")))
          .returning({ id: documents.id });
        if (rows.length === 0) return false;
        await recordAudit({
          actorId,
          action: "DOCUMENT_STATUS_CHANGED",
          entityType: "document",
          entityId: d.id,
          before: { الحال: "ينتظر المراجعة" },
          after: { الملف: d.fileName, الحال: "مؤرشف", السبب: "اجتمعت فيه شروط الأرشفة الآليّة" },
        }, t);
        if (d.supplierId) await applySupplierCredit(t, d.supplierId, { forwardDays: SETTLEMENT_FORWARD_DAYS });
        return true;
      });
      if (ok) {
        approved++;
        done.push({ documentId: d.id, fileName: d.fileName, supplierName: d.supplierName, what: "approved", totalMinor: d.totalMinor });
        if (d.driveFileId) driveFileIds.push(d.driveFileId);
      }
    } catch (e) {
      failed.push(`${d.fileName}: ${(e as Error).message.slice(0, 80)}`);
    }
  }
  return { approved, driveFileIds, failed, remaining: Math.max(0, eligible.length - limit), done };
}

/**
 * استدراكُ ما تراكم — ثلاثُ خطواتٍ بترتيبها:
 *   ١. تُقيَّد فواتيرُ ما رُمي تاريخُه، من قراءته المحفوظة.
 *   ٢. يُعتمَد ما تجتمع فيه الشروط (ومنه ما قُيِّد للتوّ).
 *   ٣. يُسمّى كلُّ ما أُرشِف ويخالف اسمُه الصيغة — لا ما أُرشِف اليوم وحده.
 * والثالثةُ في الإنتاج وحده وبتفويض الدرايف؛ وإلّا تُترَك وتُقترَح.
 */
export async function processDocumentBacklog(
  actorId: string,
  drive: DriveClient | null,
): Promise<{
  recorded: number; approved: number; renamed: { from: string; to: string }[]; reread: number; notes: string[];
  /** ما قُيِّد وما اعتُمد بأعيانه ومبالغه — ما يحرّك رقماً يُقال (`lib/auto-work.ts`). */
  done: AutoWorkItem[];
}> {
  const notes: string[] = [];
  const { recorded, items } = await recordFromStoredReadings(actorId);
  const approval = await approveEligible(actorId);
  notes.push(...approval.failed);

  /*
    دفعةٌ سبقت فاتورتَها تُخصم منها حين تصل — والفاتورةُ قد تصل من طريقٍ لا
    يمرّ بالخصم (قيدٌ قديم، أو اعتمادٌ جماعيّ سبق). فيمرّ الخصمُ على كلّ
    مورّدٍ له مالٌ غيرُ مخصَّص، بالسياسة نفسها (الأقدمُ أوّلاً، وسبعةُ أيّام).
    أحمد: «كوهي وأطلس فواتيرهم موجودة على الغالب».
  */
  const creditApplied = await applyCreditEverywhere(notes);
  if (creditApplied > 0) notes.push(`وُزّعت ${creditApplied} دفعة على فواتيرها`);
  let renamed: { from: string; to: string }[] = [];
  let reread = 0;
  if (drive) {
    /* ما نقص تفصيلُه الضريبيّ أو بنودُه يُقرأ من جديد — واحدٌ في كلّ مرّة (نداءٌ مدفوع) */
    const r = await autoRereadGaps(actorId, drive, 1).catch((e: Error) => ({ reread: 0, notes: [e.message] }));
    reread = r.reread;
    notes.push(...r.notes);
  }
  if (drive && driveWritesAllowed(process.env)) {
    const outcome = await renameArchived(drive, null, actorId, "الاستدراك");
    renamed = outcome.done;
    notes.push(...outcome.failed.map((f) => `${f.from}: ${f.error}`));
  }
  /* ما قُيِّد ثمّ اعتُمد في المرّة نفسها يُقال «قُيِّد» — هو الذي زاد ما عليك */
  const recordedDocs = new Set(items.map((i) => i.documentId));
  const done: AutoWorkItem[] = [
    ...items.filter((i) => i.kind === "INVOICE").map((i): AutoWorkItem => ({
      documentId: i.documentId, fileName: i.fileName, supplierName: i.supplierName, what: "recorded", totalMinor: i.totalMinor,
    })),
    ...approval.done.filter((d) => !recordedDocs.has(d.documentId)),
  ];
  return { recorded, approved: approval.approved, renamed, reread, notes, done };
}

/**
 * خصمُ رصيد كلّ مورّدٍ له مالٌ غيرُ مخصَّص — بالسياسة نفسها (الأقدمُ أوّلاً،
 * وسبعةُ أيّام). يُعيد عددَ ما نُسب، وما تعذّر يُقال في `notes`.
 */
export async function applyCreditEverywhere(notes: string[]): Promise<number> {
  const withCredit = await db.execute<{ supplier_id: string }>(sql`
    select distinct p.supplier_id from payments p
     where p.supplier_id is not null and p.status not in ('REVERSED','VOID','ADVANCE')
       and p.amount_minor - p.fee_minor
           - coalesce((select sum(a.amount_minor) from payment_allocations a where a.payment_id = p.id), 0) > 0
  `);
  let creditApplied = 0;
  for (const { supplier_id } of withCredit.rows) {
    try {
      const out = await db.transaction((t) => applySupplierCredit(t, supplier_id, { forwardDays: SETTLEMENT_FORWARD_DAYS }));
      creditApplied += out.allocations.length;
    } catch (e) {
      notes.push(`تعذّر خصم الرصيد: ${(e as Error).message.slice(0, 80)}`);
    }
  }
  return creditApplied;
}
