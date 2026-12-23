/**
 * مراجعةُ الرفع بعد تعديل الإنسان — الحكمُ نفسُه على القراءة نفسها، بما صحّحه.
 *
 * كان الحكمُ (`canArchive` والاسمُ والمجلدُ والشهر) يُبنى مرّةً حين يُقرأ الملفّ ولا يُعاد.
 * فكشفُ أوراق الزيتون (٣ أكتوبر ٢٠٢٦) لم يُقرأ تاريخُه، فكتبه أحمد بيده — وبقي الزرُّ
 * مقفلاً، والشهرُ «يُحدَّد من التاريخ» فارغاً، ولا طريقَ إلى الأرشفة. فتُعاد هنا
 * `runPipeline` على ما قرأه الخادم (`extraction_cache`، لا ما يرسله المتصفّح) بعد أن
 * يُكتب فوقه ما صحّحه الإنسان: المورّدُ المختار، والرقم، والتاريخ، والضريبة، والإجمالي.
 * بلا نموذجٍ ثانٍ — والأرشفةُ تعيد الحكم كعادتها.
 */
import { and, asc, eq, gt, inArray } from "drizzle-orm";
import { db } from "@/db";
import { isoDay, todayInRiyadh } from "@/lib/riyadh-time";
import type { RecordedNumber } from "@/lib/invoice-number";
import { documents, extractionCache, invoices, statementLines, statements, supplierAliases, suppliers } from "@/db/schema";
import { STATEMENT_LINE_ORIGIN } from "./invoice.service";
import { companyConfig } from "@/config/drive";
import { runPipeline, type PipelineResult } from "@/lib/extraction/pipeline";
import type { ExtractionResult } from "@/lib/extraction/schema";
import { applyEdits, type ReviewEdits } from "@/lib/extraction/apply-edits";
import { matchSupplier, type SupplierMatch, type SupplierRecord } from "@/lib/supplier-match";

export async function loadSupplierRecords(): Promise<SupplierRecord[]> {
  const rows = await db
    .select({
      id: suppliers.id,
      slug: suppliers.slug,
      nameAr: suppliers.nameAr,
      nameEn: suppliers.nameEn,
      driveFolderName: suppliers.driveFolderName,
      vatNumber: suppliers.vatNumber,
      issuesInvoices: suppliers.issuesInvoices,
      contractOnFile: suppliers.contractOnFile,
    })
    .from(suppliers)
    .where(eq(suppliers.isActive, true));

  const ids = rows.map((r) => r.id);
  const aliasRows = ids.length
    ? await db
        .select({ supplierId: supplierAliases.supplierId, normalized: supplierAliases.normalized })
        .from(supplierAliases)
        .where(inArray(supplierAliases.supplierId, ids))
    : [];

  return rows.map((r) => ({
    ...r,
    aliases: aliasRows.filter((a) => a.supplierId === r.id).map((a) => ({ normalized: a.normalized })),
  }));
}

/**
 * أرقامُ فواتير المورّد: ما له ملفٌّ (تكرارُه يُمنع) وما قُيِّد من كشفه بلا ملفّ (ينتظر ملفَّه،
 * فيتبنّاه — 057). بابٌ واحد للرفع ولمراجعته، وحكمُ الخادم (`validation.service`) بالقسمة نفسها.
 */
export async function invoiceNumbersOf(supplierId: string | undefined): Promise<{ existing: RecordedNumber[]; awaitingFile: RecordedNumber[] }> {
  if (!supplierId) return { existing: [], awaitingFile: [] };
  const rows = await db
    .select({ n: invoices.invoiceNumber, at: invoices.invoiceDate, total: invoices.totalMinor, origin: documents.origin })
    .from(invoices)
    .innerJoin(documents, eq(documents.id, invoices.documentId))
    .where(eq(invoices.supplierId, supplierId));
  const recorded = (r: (typeof rows)[number]): RecordedNumber => ({ number: r.n, date: isoDay(r.at), totalMinor: r.total });
  return {
    existing: rows.filter((r) => r.origin !== STATEMENT_LINE_ORIGIN).map(recorded),
    awaitingFile: rows.filter((r) => r.origin === STATEMENT_LINE_ORIGIN).map(recorded),
  };
}

/**
 * مراجعُ فواتير المورّد كما كتبها هو في كشوفه (الأسطرُ المدينة)، الأقدمُ أوّلاً — بها تُعرف
 * صيغةُ أرقامه (`supplier-numbering.ts`)، فلا تُقيَّد ورقةُ طلبٍ فاتورةً.
 */
export async function statementInvoiceRefsOf(supplierId: string | null | undefined): Promise<string[]> {
  if (!supplierId) return [];
  const rows = await db
    .select({ ref: statementLines.ref })
    .from(statementLines)
    .innerJoin(statements, eq(statements.id, statementLines.statementId))
    .where(and(eq(statements.supplierId, supplierId), gt(statementLines.debitMinor, 0)))
    .orderBy(asc(statementLines.date));
  return rows.map((r) => r.ref).filter((r): r is string => Boolean(r));
}

/** مراجعُ كشوف كلّ مورّد دفعةً واحدة — لمساري القيد الآليّ (المزامنة والطابور). */
export async function statementInvoiceRefsBySupplier(): Promise<Map<string, string[]>> {
  const rows = await db
    .select({ supplierId: statements.supplierId, ref: statementLines.ref })
    .from(statementLines)
    .innerJoin(statements, eq(statements.id, statementLines.statementId))
    .where(gt(statementLines.debitMinor, 0))
    .orderBy(asc(statementLines.date));
  const out = new Map<string, string[]>();
  for (const r of rows) {
    if (!r.ref) continue;
    const list = out.get(r.supplierId) ?? [];
    list.push(r.ref);
    out.set(r.supplierId, list);
  }
  return out;
}

export async function numbersForPipeline(supplierId: string | undefined) {
  const [n, statementInvoiceRefs] = await Promise.all([invoiceNumbersOf(supplierId), statementInvoiceRefsOf(supplierId)]);
  return { existingInvoiceNumbers: n.existing, awaitingFileNumbers: n.awaitingFile, statementInvoiceRefs };
}

export class UploadReviewMissing extends Error {}

export async function reviewUpload(sha256: string, originalFileName: string, edits: ReviewEdits): Promise<PipelineResult> {
  const [cached] = await db.select({ extraction: extractionCache.extraction }).from(extractionCache)
    .where(eq(extractionCache.sha256, sha256)).limit(1);
  if (!cached) throw new UploadReviewMissing("لم تُحفظ قراءة هذا الملف. احذفه وارفعه مرة أخرى");
  const x = applyEdits(cached.extraction as ExtractionResult, edits);

  const list = await loadSupplierRecords();
  const picked = edits.supplierId ? list.find((s) => s.id === edits.supplierId) : undefined;
  const auto = matchSupplier(list, { sellerVatNumber: x.sellerVatNumber, supplierNameAr: x.supplierNameAr, supplierNameEn: x.supplierNameEn });
  /* المورّدُ الذي اختاره الإنسان قرارُه — لا يُعاد تخمينُه */
  const match: SupplierMatch = picked ? { supplier: picked, method: auto.method, confidence: 1, candidates: auto.candidates } : auto;
  if (picked) x.confidence = { ...x.confidence, supplierName: 1 };

  return runPipeline({
    extraction: x,
    match,
    companyVat: companyConfig.vatNumber,
    originalFileName,
    ...(await numbersForPipeline(match.supplier?.id)),
    fileAlreadyUploaded: false,
    arrivedOn: todayInRiyadh(),
  });
}
