/**
 * إعادةُ قراءة مستندٍ مؤرشف — للزرّ وللاستدراك الآليّ معاً.
 *
 * ── «طلع لي كود لما ضغطت أقرّ هذه القراءة» (أحمد، ٢٤ سبتمبر ٢٠٢٦) ──
 *
 * قرأ النموذجُ «الصافي ٩٠٠ · الضريبة ١٣٥ · الإجمالي ١٠٦٠». و٩٠٠ + ١٣٥ =
 * ١٠٣٥ لا ١٠٦٠ — ولعلّ في الفاتورة رسمَ توصيلٍ لم يُقرأ. فكتبها المسارُ
 * بلا سؤال، فردّها قيدُ القاعدة (`007`: الصافي + الضريبة = الإجمالي
 * بتسامح ريال) — وخرج نصُّ الاستعلام الخامّ إلى الشاشة. **والقيدُ أصاب**:
 * قراءةٌ لا تستقيم لا تُكتَب. والخطأ أنّ السؤال لم يُسأل قبل الكتابة، ولم
 * يُقَل الجوابُ بلغة صاحبه.
 *
 * فصار يُحسَب قبل الكتابة: ما يستقيم يُكتَب، وما لا يستقيم يُقال بأرقامه —
 * «٩٠٠ + ١٣٥ = ١٬٠٣٥ والإجمالي ١٬٠٦٠ — فرقُ ٢٥» — ولا تُكتَب مبالغُه،
 * وتُكتَب البنودُ وحدها إن وُجدت. **والإجماليُّ المقيَّد لا يُكتَب فوقه**
 * بقراءةٍ تخالفه: هو ما دُفع عليه.
 *
 * ── وما لا يُقرأ من ذاته يُقرأ وحده ──
 *
 * «ما أدري ليش ما قرأ كل الملفات واستخرج المطلوب من نفسه». فالاستدراكُ
 * يعيد قراءةَ ما نقص تفصيلُه الضريبيّ أو بنودُه — قليلاً في كلّ مرّة لأنّ
 * القراءة نداءٌ مدفوع — ويكتب ما يستقيم وحده. ولا يُعاد ما أُعيد في
 * الأيّام السبعة الأخيرة: قراءةٌ لم تستقم لا تستقيم بتكرارها.
 *
 * ولا يُستدرَك ما ليس ناقصاً (٢٤ ديسمبر ٢٠٢٦): كان كلُّ ما بلا ضريبةٍ «ينقصه شيء»، فأُعيدت قراءةُ
 * فواتير مورّدٍ لا يحسب الضريبةَ أصلاً كلَّ أسبوع، وأكثرُها في شهرٍ مقفل تُدفع قراءتُه ثمّ يُردّ حفظُه:
 * ١٦١ قراءةً في شهرٍ لم تُصلح واحدة. فالناقصُ في `rereadGaps`، وما أتمّ قراءتَه القارئُ نفسُه لا يعيدها.
 */
import type { DriveClient } from "@/lib/drive";
import { and, eq, gte, isNotNull, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs, documents, invoiceLines, invoices, monthCloses, suppliers } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { downloadFile, isDriveAuthError } from "@/lib/drive";
import { fillFromFileName } from "@/lib/extraction/filename-facts";
import { matchSupplier } from "@/lib/supplier-match";
import { loadSupplierRecords } from "./upload-review.service";
import { isSupportedUpload } from "@/lib/extraction";
import { PROMPT_VERSION } from "@/lib/extraction/versions";
import { readDocument } from "./read-document.service";
import { companyConfig } from "@/config/drive";
import { InvoiceLinesRefused, replaceLines } from "@/services/invoice.service";
import { assertMonthsOpen } from "@/services/month-guard";
import type { Conn } from "./types";
import { reviewConfirmed } from "@/lib/confirm";
import { TOTAL_ROUNDING_TOLERANCE_MINOR, checkInvoiceTotals, formatRiyalsDisplay, parseRiyals, type PostVatAdjustments } from "@/lib/money";
import { isoDay } from "@/lib/riyadh-time";

export interface RereadRead {
  subtotalMinor: number | null;
  vatMinor: number | null;
  totalMinor: number | null;
  /** خصمٌ مطبوعٌ بعد الضريبة — يُقبل إن سدّ الفرق وحده */
  discountMinor: number | null;
  /** رسومٌ مطبوعةٌ بعد الضريبة (توصيل · شحن) — كالخصم */
  chargesMinor: number | null;
  sellerVat: string | null;
  buyerVat: string | null;
  lineCount: number;
  lines: { description: string; quantity: string; unitPrice: string; lineTotal: string }[];
}

export type RereadOutcome =
  | { ok: false; status: number; error: string }
  | { ok: true; applied: false; model: string; fileName: string; read: RereadRead; note: string; problem: string | null }
  | { ok: true; applied: true; model: string; linesWritten: number; taxStatus: string; amountsWritten: boolean; problem: string | null;
      /** حُفظت القراءةُ على مستندٍ بلا فاتورة — يُقيَّد بها من ملفّه */
      savedForRecording?: boolean };

/** أيستقيم الثلاثيّ؟ — والجوابُ جملةٌ بأرقامها إن لم يستقم. */
export function amountsProblem(subtotal: number | null, vat: number | null, total: number | null, postVat: PostVatAdjustments = {}): string | null {
  if (subtotal === null || vat === null || total === null) return null;
  const diff = subtotal + vat - total;
  if (checkInvoiceTotals(subtotal, vat, total, postVat).verdict !== "MISMATCH") return null;
  return `الصافي ${formatRiyalsDisplay(subtotal)} + الضريبة ${formatRiyalsDisplay(vat)} = `
    + `${formatRiyalsDisplay(subtotal + vat)}، والإجمالي ${formatRiyalsDisplay(total)}. `
    + `الفرق ${formatRiyalsDisplay(Math.abs(diff))} غير مقبول. ربما في الفاتورة رسم توصيل أو خصم لم يُقرأ، `
    + "لذلك لم تُحفظ المبالغ. صحّحها بنفسك عند الحاجة.";
}

export async function rereadDocument(opts: {
  documentId: string;
  actorId: string;
  drive: DriveClient;
  apply: boolean;
  auto?: boolean;
}): Promise<RereadOutcome> {
  const [doc] = await db
    .select({
      id: documents.id,
      driveFileId: documents.driveFileId,
      fileName: documents.fileName,
      kind: documents.kind,
      supplierId: documents.supplierId,
      invoiceId: invoices.id,
      invoiceNumber: invoices.invoiceNumber,
      invoiceDate: invoices.invoiceDate,
      periodMonth: invoices.periodMonth,
      storedTotal: invoices.totalMinor,
      storedSubtotal: invoices.subtotalMinor,
      storedVat: invoices.vatMinor,
      storedDiscount: invoices.discountMinor,
      storedCharges: invoices.chargesMinor,
      storedSellerVat: invoices.sellerVat,
      storedBuyerVat: invoices.buyerVat,
      issuesInvoices: suppliers.issuesInvoices,
      contractOnFile: suppliers.contractOnFile,
    })
    .from(documents)
    .leftJoin(invoices, eq(invoices.documentId, documents.id))
    .leftJoin(suppliers, eq(suppliers.id, documents.supplierId))
    .where(eq(documents.id, opts.documentId))
    .limit(1);

  if (!doc) return { ok: false, status: 404, error: "لا مستند بهذا المعرّف" };
  if (!doc.driveFileId) {
    return { ok: false, status: 409, error: "هذا المستند ليس له ملف في الدرايف، فلا يمكن إعادة قراءته." };
  }

  let data: Buffer;
  let mimeType: string;
  try {
    ({ data, mimeType } = await downloadFile(opts.drive, doc.driveFileId));
  } catch (e) {
    if (isDriveAuthError(e)) {
      return { ok: false, status: 401, error: "انتهت صلاحية ربط الدرايف. سجّل الخروج ثم ادخل بحساب جوجل، وأعد المحاولة." };
    }
    return { ok: false, status: 502, error: "تعذّر تنزيل الملف من الدرايف." };
  }
  if (!isSupportedUpload(mimeType)) {
    return { ok: false, status: 415, error: `نوع الملفّ «${mimeType}» لا يمكن قراءته آلياً. صحّح الحقول بنفسك.` };
  }

  const outcome = await readDocument({ data, mimeType, documentId: doc.id });
  if (!outcome.ok) return { ok: false, status: 502, error: `تعذّرت القراءة: ${outcome.reason}` };

  const x = outcome.value;
  const read: RereadRead = {
    subtotalMinor: parseRiyals(x.subtotalAmount) ?? null,
    vatMinor: parseRiyals(x.vatAmount) ?? null,
    totalMinor: parseRiyals(x.totalAmount) ?? null,
    discountMinor: parseRiyals(x.discountAmount) ?? null,
    chargesMinor: parseRiyals(x.chargesAmount) ?? null,
    sellerVat: x.sellerVatNumber?.trim() || null,
    buyerVat: x.buyerVatNumber?.trim() || null,
    lineCount: x.lines.length,
    lines: x.lines.slice(0, 40).map((l) => ({
      description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, lineTotal: l.lineTotal, lineDiscount: l.lineDiscount,
    })),
  };

  /*
    الإجماليُّ المقيَّد هو ما دُفع عليه — فإن خالفته القراءةُ فالمعتمَدُ هو،
    ويُحكَم على الصافي والضريبة به.
  */
  const total = doc.storedTotal ?? read.totalMinor;
  const totalConflict = doc.storedTotal !== null && read.totalMinor !== null
    && Math.abs(doc.storedTotal - read.totalMinor) > TOTAL_ROUNDING_TOLERANCE_MINOR;
  const problem = amountsProblem(read.subtotalMinor, read.vatMinor, total, read)
    ?? (totalConflict
      ? `الإجمالي المقروء ${formatRiyalsDisplay(read.totalMinor!)} يختلف عن المسجّل ${formatRiyalsDisplay(doc.storedTotal!)}، فبقي المسجّل كما هو.`
      : null);
  const amountsOk = amountsProblem(read.subtotalMinor, read.vatMinor, total, read) === null;
  /* الخصمُ والرسومُ يُكتبان مع الصافي والضريبة أو لا يُكتبان — والقيدُ 055 يزنها معاً */
  const checked = amountsOk && read.subtotalMinor !== null && read.vatMinor !== null && total !== null
    ? checkInvoiceTotals(read.subtotalMinor, read.vatMinor, total, read)
    : null;
  const postVatToWrite = checked ? { discountMinor: checked.discountMinor, chargesMinor: checked.chargesMinor } : {};

  if (!opts.apply) {
    return {
      ok: true, applied: false, model: outcome.model, fileName: doc.fileName, read, problem,
      note: "هذه قراءة جديدة لم تُحفظ بعد. قارنها بالملف ثم أكّدها. ورقم الفاتورة لا يتغيّر، فهو لا يُؤخذ من القراءة الجديدة.",
    };
  }

  /*
    ولا فاتورةَ له بعد: القراءةُ تُكتب على المستند نفسه — نوعُه وقراءتُه ومورّدُه — ثمّ يُقيَّد
    من «عاينها وقيّدها» بها. كان يُقال «لا موضعَ تُكتب فيه» فيبقى ما لم يُقرأ لا يُقرأ أبداً
    (زاكوباك 3068: أُرسم الـPDF فقُرئ كاملاً، ولا سبيلَ إلى حفظ قراءته).
  */
  if (!doc.invoiceId) {
    fillFromFileName(x, doc.fileName, outcome.evidence?.provenance);
    const list = await loadSupplierRecords();
    const matched = matchSupplier(list, { sellerVatNumber: x.sellerVatNumber, supplierNameAr: x.supplierNameAr, supplierNameEn: x.supplierNameEn });
    const kind = (["TAX_INVOICE", "SIMPLIFIED_INVOICE", "STATEMENT", "QUOTATION", "PROFORMA", "DELIVERY_NOTE", "RECEIPT", "CASH_RECEIPT"] as const)
      .find((k) => k === x.documentKind) ?? "UNKNOWN";
    await db.transaction(async (t) => {
      await t.update(documents).set({
        extractionJson: x as never, extractionModel: outcome.model, textSource: outcome.textSource ?? null, kind,
        extractionEvidence: outcome.evidence ?? null, extractionPromptVersion: outcome.evidence?.promptVersion ?? null,
        supplierId: doc.supplierId ?? matched.supplier?.id ?? null,
        /* المؤرشفُ بلا قيدٍ يعود إلى المراجعة — لا يبقى مؤرشفاً بلا شيء */
        status: "NEEDS_REVIEW",
      }).where(eq(documents.id, doc.id));
      await recordAudit({
        actorId: opts.actorId, action: "DOCUMENT_REREAD", entityType: "document", entityId: doc.id,
        after: { الملف: doc.fileName, النوع: kind, المورّد: matched.supplier?.nameAr ?? null, الإجمالي: x.totalAmount, المصدر: outcome.textSource ?? null,
          السبب: "قُرئ من جديد وليست له فاتورة، فحُفظت قراءته ليُسجَّل بها" },
      }, t);
    });
    return { ok: true, applied: true, model: outcome.model, linesWritten: 0, taxStatus: "UNKNOWN", amountsWritten: false, problem, savedForRecording: true };
  }
  if (!doc.supplierId) {
    return { ok: false, status: 409, error: "لا مورّد لهذا المستند. اختره ثم أعد القراءة." };
  }

  /*
    الحالُ الضريبيّة تُحسب على ما سيبقى في الصفّ بعد الكتابة — لا على القراءة وحدها.
    ما لم يُقرأ لا يمحو المحفوظ (`?? undefined` أدناه)، فكان الحكمُ على قراءةٍ فاتها
    رقمُ المشتري يكتب «ينقصها ركن» على فاتورةٍ أركانُها في صفّها: ستُّ فواتير في الإنتاج
    (الغربية · أفال · مختبرات القهوة) «غير صالحة» وصفحتُها لا تجد ما ينقص.
  */
  const after = {
    subtotalMinor: amountsOk ? read.subtotalMinor ?? doc.storedSubtotal : doc.storedSubtotal,
    vatMinor: amountsOk ? read.vatMinor ?? doc.storedVat : doc.storedVat,
    discountMinor: "discountMinor" in postVatToWrite ? postVatToWrite.discountMinor : doc.storedDiscount,
    chargesMinor: "chargesMinor" in postVatToWrite ? postVatToWrite.chargesMinor : doc.storedCharges,
    sellerVat: read.sellerVat ?? doc.storedSellerVat,
    buyerVat: read.buyerVat ?? doc.storedBuyerVat,
  };
  const review = reviewConfirmed(
    {
      documentKind: doc.kind,
      supplierId: doc.supplierId,
      invoiceNumber: doc.invoiceNumber,
      invoiceDate: doc.invoiceDate ? isoDay(doc.invoiceDate) : null,
      subtotalMinor: after.subtotalMinor,
      vatMinor: after.vatMinor,
      totalMinor: total,
      discountMinor: after.discountMinor,
      chargesMinor: after.chargesMinor,
      sellerVat: after.sellerVat,
      buyerVat: after.buyerVat,
    },
    {
      companyVat: companyConfig.vatNumber,
      supplierIssuesInvoices: doc.issuesInvoices ?? undefined,
      supplierContractOnFile: doc.contractOnFile ?? undefined,
    },
  );

  let written = 0;
  try {
    await db.transaction(async (t) => {
      if (doc.periodMonth) await assertMonthsOpen(t, [doc.periodMonth]);
      await t
        .update(invoices)
        .set({
          /* ما لا يستقيم لا يُكتَب — ويبقى ما كان */
          ...(amountsOk ? {
            subtotalMinor: read.subtotalMinor ?? undefined,
            vatMinor: read.vatMinor ?? undefined,
            ...postVatToWrite,
            ...(doc.storedTotal === null && read.totalMinor !== null ? { totalMinor: read.totalMinor } : {}),
          } : {}),
          /* والحكمُ على الصفّ كما سيبقى — فيُكتب ولو لم تُكتب المبالغ: رقمُ البائع قد تغيّر */
          taxStatus: review.taxStatus,
          inputVatStatus: review.inputVatStatus,
          sellerVat: read.sellerVat ?? undefined,
          buyerVat: read.buyerVat ?? undefined,
        })
        .where(eq(invoices.id, doc.invoiceId!));

      if (x.lines.length > 0) {
        written = await replaceLines(t, {
          invoiceId: doc.invoiceId!,
          supplierId: doc.supplierId!,
          invoiceDate: doc.invoiceDate,
          subtotalMinor: amountsOk ? read.subtotalMinor : null,
          discountReadMinor: parseRiyals(x.discountAmount),
          lines: x.lines,
        });
      }

      await recordAudit({
        actorId: opts.actorId,
        action: "DOCUMENT_REREAD",
        entityType: "document",
        entityId: doc.id,
        before: { invoiceId: doc.invoiceId },
        after: {
          ...read, lines: undefined, linesWritten: written, model: outcome.model,
          taxStatus: review.taxStatus, problem, auto: opts.auto === true, reader: PROMPT_VERSION,
        },
      }, t);
    });
  } catch (e) {
    const msg = (e as Error).message;
    /* ما ردّه منّا سببٌ مسمّى (بندٌ مربوطٌ باستلام · شهرٌ مقفل · أسبوعُ جردٍ مقفَل) يُقال بنصّه */
    const cause = (e as { cause?: { message?: string } }).cause?.message ?? "";
    return {
      ok: false, status: 409,
      error: e instanceof InvoiceLinesRefused || /month|شهر/i.test(msg)
        ? msg
        : /مقفَل/.test(cause)
          ? cause
        : "لم تُحفظ القراءة لأن قواعد المبالغ في قاعدة البيانات رفضتها، والأرجح أن مبالغها لا تتفق مع ما سُدّد. صحّح الحقول بنفسك.",
    };
  }

  return {
    ok: true, applied: true, model: outcome.model, linesWritten: written,
    taxStatus: amountsOk ? review.taxStatus : "UNKNOWN", amountsWritten: amountsOk, problem,
  };
}

/**
 * يعيد قراءةَ ما نقص تفصيلُه الضريبيّ أو بنودُه — `limit` في كلّ مرّة،
 * ولا يعيد ما أُعيد في الأيّام السبعة الأخيرة.
 */
/**
 * ما ينقصه شيءٌ في الورقة نفسها: لم يُحكَم على ضريبتها، أو بلا بنود، أو بلا ضريبةٍ وصاحبُها **مسجَّلٌ فيها**
 * (له رقمٌ ضريبيّ). ومن لا رقمَ له لا يحسبها، فغيابُها في ورقته تمامُ القراءة لا نقصُها.
 */
export const rereadGaps = (): SQL => sql`(
  ${invoices.taxStatus} = 'UNKNOWN'
  or not exists (select 1 from ${invoiceLines} l where l.invoice_id = ${invoices}.id)
  or (${invoices.vatMinor} is null and exists (select 1 from ${suppliers} s where s.id = ${invoices}.supplier_id and s.vat_number is not null))
)`;

/** المرشّحاتُ للاستدراك الآن — الشهرُ المقفل لا يُحفظ فيه، فلا تُدفع قراءتُه. */
export async function rereadCandidates(limit: number, conn: Conn = db): Promise<{ documentId: string; fileName: string }[]> {
  /* حُفظت قراءتُه بهذا القارئ، أو جُرّب قبل أسبوع — والقارئُ الجديد يفتح البابَ من جديد */
  const tried = conn
    .select({ id: auditLogs.entityId })
    .from(auditLogs)
    .where(and(
      eq(auditLogs.action, "DOCUMENT_REREAD"),
      or(gte(auditLogs.at, sql`now() - interval '7 days'`), sql`${auditLogs.after}->>'reader' = ${PROMPT_VERSION}`),
    ));
  return conn
    .select({ documentId: documents.id, fileName: documents.fileName })
    .from(invoices)
    .innerJoin(documents, eq(documents.id, invoices.documentId))
    .where(and(
      eq(documents.status, "ARCHIVED"),
      isNotNull(documents.driveFileId),
      rereadGaps(),
      sql`not exists (select 1 from ${monthCloses} m where m.month = ${invoices}.period_month and m.status = 'CLOSED')`,
      sql`${documents.id} not in (${tried})`,
    ))
    .limit(limit);
}

export async function autoRereadGaps(actorId: string, drive: DriveClient, limit = 2): Promise<{ reread: number; notes: string[] }> {
  const candidates = await rereadCandidates(limit);

  const notes: string[] = [];
  let reread = 0;
  for (const c of candidates) {
    const r = await rereadDocument({ documentId: c.documentId, actorId, drive, apply: true, auto: true });
    if (r.ok && r.applied) {
      reread++;
      if (r.problem) notes.push(`${c.fileName}: ${r.problem}`);
    } else if (!r.ok) {
      notes.push(`${c.fileName}: ${r.error}`);
      /* ما فشل يُكتَب أثرُه كي لا يُعاد في كلّ مرّة ويُدفَع ثمنُه */
      await recordAudit({
        actorId,
        action: "DOCUMENT_REREAD",
        entityType: "document",
        entityId: c.documentId,
        after: { الملف: c.fileName, فشل: r.error, auto: true },
      });
    }
  }
  return { reread, notes };
}

