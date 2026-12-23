/**
 * الأرشفة: يرفع الملف إلى الدرايف بصلاحية المستخدم، ويسجّله في القاعدة.
 *
 * الواجهة رقيقة عمداً: تستقبل الطلب، وتترجم أخطاء الخدمات إلى رموز HTTP،
 * وتردّ. والمنطق كلّه في src/services — فكان هذا الملف يحمل أربع عشرة
 * مسؤولية في دالة واحدة، فصار ما يجري فيه غير قابل للقراءة ولا للاختبار.
 *
 * ولا يُستدعى إلا بعد تأكيد بشري صريح في شاشة المعاينة.
 */
import { signatureMatches } from "@/lib/file-signature";
import { z } from "zod";
import { readJson } from "@/lib/request-body";
import { normalizeDocumentDate } from "@/lib/document-date";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { isAuthBypassed } from "@/lib/session";
import { guard, respondTo } from "@/services/guard";
import { monthOf } from "@/lib/filing";
import { parseRiyals } from "@/lib/money";
import { diffCorrections, recordAudit } from "@/lib/audit";
import {
  assertNotDuplicate, createDocument, DuplicateDocumentError,
  md5Of, recordFindings, recordUploadOrphan, sha256Of,
} from "@/services/document.service";
import {
  archiveToDrive, DriveUnavailableError, NoDriveAuthorizationError, UnknownYearError,
} from "@/services/drive.service";
import {
  assertMonthOpen, BlockedError, InvalidInputError, MonthClosedError, reviewForArchive,
} from "@/services/validation.service";
import { attachFileToStatementInvoice, createInvoice, createStatement, invoiceAwaitingFile, replaceLines } from "@/services/invoice.service";
import { firstClosedMonth } from "@/services/month-guard";
import { adoptionInClosedMonth } from "@/lib/statement-adoption";
import { parseStatementExtras } from "@/lib/extraction/statement-extras";
import { todayInRiyadh } from "@/lib/riyadh-time";
import { createPayment, findPaymentTwin } from "@/services/payment.service";
import { extractionCache, payments } from "@/db/schema";
import { parseEvidence } from "@/lib/extraction/evidence";
import { can, ForbiddenError } from "@/lib/permissions";
import { eq } from "drizzle-orm";
import { applySupplierCredit, CreditError, markPaidByOwner } from "@/services/supplier-credit.service";
import { SETTLEMENT_FORWARD_DAYS } from "@/lib/allocation";
import { loadCaptureFile, settleCapture, settleCaptureBySha } from "@/services/capture.service";
import { discardStaged, readStaged, StagedFileError } from "@/lib/blob-staging";
import { MAX_STAGED_BYTES } from "@/lib/blob-staging-policy";
import { MAX_INLINE_ARCHIVE_BYTES, archiveMaxBytes } from "@/lib/capture-limits";

export const runtime = "nodejs";

/**
 * حدٌّ للحجم ونوعٌ من قائمة سماح.
 *
 * كانت القراءة تحدّ بخمسة وعشرين ميجابايت والأرشفة تقبل أي base64 —
 * فيمرّ ما لم يُقرأ أصلاً. والنوع كان يُصدَّق من المتصفّح ويُمرَّر إلى
 * درايف كما هو، فيمكن أن يُحفظ ملفٌ بنوعٍ يخالف محتواه.
 */
/*
  الملفّ يُرسَل base64 داخل JSON (زيادة الثلث)، وحدّ المنصّة للجسم ٤٫٥
  ميجابايت. فالحدّ ٣ ميجابايت للملفّ، ويُفحَص طولُ الجسم قبل تحليله.
*/
const MAX_ARCHIVE_BYTES = MAX_INLINE_ARCHIVE_BYTES;
const MAX_BODY_BYTES = Math.ceil(MAX_ARCHIVE_BYTES * 1.4) + 256 * 1024;

/** اسمٌ لا يصعد مجلّداً ولا يُنشئ مسارات. */
const SAFE_NAME = /^(?!\.{1,2}$)[^/\\\u0000-\u001f]{1,160}$/;

const ARCHIVABLE_TYPES: readonly string[] = [
  "application/pdf",
  "image/jpeg", "image/png", "image/gif", "image/webp",
  "image/heic", "image/heif",
];
export const maxDuration = 60;

const Text = (n: number) => z.string().max(n);
/** ما يُرسله المتصفّح فارغاً (`null`) أو غائباً سواء — «غير معروف» */
const Opt = (n: number) => z.string().max(n).nullish().transform((v) => v ?? undefined);
/** بندٌ كما قرأه النموذج: قد يكون الرقمُ رقماً أو نصّاً أو فراغاً — يُحمل نصّاً */
const Cell = z.union([z.string().max(500), z.number()]).nullish().transform((v) => (v == null ? undefined : String(v)));
const ArchiveBody = z.object({
  fileName: Text(300),
  folderName: Text(300),
  periodMonth: Text(7),
  mimeType: Text(120),
  /**
   * الملفُّ نفسُه — سقفُه فوق حدّ طلب المنصّة، فلا يُردّ رفعٌ صحيح. ويغيب لصورة الفريق
   * (`captureId`): بايتاتُها في القاعدة، فتُؤخذ منها لا من المتصفّح.
   */
  fileBase64: z.string().max(12_000_000).optional(),
  /**
   * ملفٌّ كبير في المحطّة المؤقّتة (Vercel Blob) بدلاً من `fileBase64` — يُقرأ هنا بمفتاح
   * الخادم ويُحذف منها بعد الأرشفة أو الرفض (`blob-staging.ts`). والأرشيفُ الدرايف وحده.
   */
  blobUrl: z.string().max(1000).optional(),
  documentKind: Text(40),
  supplierId: Opt(64),
  invoiceNumber: Opt(120),
  invoiceDate: Opt(40),
  subtotal: Opt(40),
  vat: Opt(40),
  total: Opt(40),
  sellerVat: Opt(40),
  buyerVat: Opt(40),
  beneficiary: Opt(300),
  /** ما استخرجه النموذج قبل أي تعديل، للمقارنة والتدقيق — يُحفظ ولا يُعمل به */
  rawExtraction: z.record(z.string(), z.unknown()).nullish().transform((v) => v ?? undefined),
  extractionModel: Opt(120),
  /** تُقرأ للاطّلاع ولا يُعمل بها — الخادم يعيد حساب المانع بنفسه */
  findings: z.array(z.object({ code: Text(80), severity: Text(20), message: Text(500) })).max(100).nullish()
    .transform((v) => v ?? undefined),
  lines: z.array(z.object({ description: Cell, quantity: Cell, unitPrice: Cell, lineTotal: Cell, lineDiscount: Cell, byHand: z.boolean().optional() })).max(500).nullish()
    .transform((v) => v ?? undefined),
  /** صورةٌ من الفريق تُعتمد بهذه الأرشفة — تصير مستنداً في المعاملة نفسها */
  captureId: Opt(64),
  /**
   * سدّدها المالكُ نقداً بماله: `TRANSFERS` من تحويلات المقهى إليه (فتُخصم منها في قائمة
   * الدخل)، و`PERSONAL` من ماله الخاصّ (لا تُخصم). وغيابُه: لم تُسدَّد بعد، أو بحوالة المقهى.
   */
  paidByOwner: z.enum(["TRANSFERS", "PERSONAL"]).optional(),
  /**
   * موانعُ أقرّ بها صاحبُ العمل وهو يرى الفاتورة («الفاتورة لنا رغم اختلاف رقم المشتري»).
   * لا يُتجاوز بها إلّا ما في `OVERRIDABLE_BLOCKERS`، والإقرارُ يُسجَّل باسمه.
   */
  acknowledgedBlockers: z.array(z.string().max(40)).max(5).optional(),
});
type ArchiveBody = z.infer<typeof ArchiveBody>;

const MONTH_RE = /^\d{4}-\d{2}$/;
const PAYMENT_KINDS = new Set(["RECEIPT", "CASH_RECEIPT"]);

/** يترجم أخطاء الخدمات إلى ردود HTTP — الترجمة وحدها مسؤولية الواجهة. */
function toResponse(e: unknown): NextResponse | null {
  const guarded = respondTo(e);
  if (guarded) return guarded;
  if (e instanceof InvalidInputError) return NextResponse.json({ error: e.message }, { status: 400 });
  if (e instanceof StagedFileError) return NextResponse.json({ error: e.message }, { status: 400 });
  if (e instanceof UnknownYearError) return NextResponse.json({ error: e.message }, { status: 400 });
  if (e instanceof DuplicateDocumentError) return NextResponse.json({ error: e.message }, { status: 409 });
  if (e instanceof MonthClosedError) return NextResponse.json({ error: e.message }, { status: 409 });
  /* «سدّدتها بمالي» تعذّر — والمعاملةُ كلُّها رُدّت: لا مستندَ ولا فاتورة بلا سدادها المقصود */
  if (e instanceof CreditError) return NextResponse.json({ error: e.message }, { status: e.status });
  if (e instanceof BlockedError) {
    return NextResponse.json({ error: e.message, blockers: e.blockers }, { status: 409 });
  }
  if (e instanceof NoDriveAuthorizationError) {
    return NextResponse.json(
      {
        error: isAuthBypassed()
          ? "وضع التجربة لا يرفع الملفات إلى الدرايف، فالرفع يحتاج حساب جوجل حقيقياً. أما التحليل والقراءة فيعملان."
          : e.message,
      },
      { status: 428 },
    );
  }
  if (e instanceof DriveUnavailableError) return NextResponse.json({ error: e.message }, { status: 502 });
  /* سباقُ رفعين للملفّ نفسه: القيدُ الفريد ردّ الثاني — خبرٌ لا عطب */
  const code = (e as { code?: string; cause?: { code?: string } }).code ?? (e as { cause?: { code?: string } }).cause?.code;
  if (code === "23505") {
    return NextResponse.json({ error: "رُفع هذا الملف أو هذه الفاتورة قبل لحظات من نافذة أخرى، فلم يُسجَّل مرة ثانية." }, { status: 409 });
  }
  /* قيودُ المال في القاعدة تُقال لقارئها — لا ٥٠٠ بجسمٍ فارغ */
  if (code === "23514" || code === "23503") {
    return NextResponse.json({ error: "رفضت قاعدة البيانات هذه القيم، ولم يُسجَّل شيء. راجع المبالغ والمورّد." }, { status: 409 });
  }
  if (code === "22003") {
    return NextResponse.json({ error: "المبلغ أكبر من المعقول، راجع الأصفار." }, { status: 400 });
  }
  return null;
}

export async function POST(request: Request) {
  /*
    الملفُّ في المحطّة يُحذف حين يُحسم: أُرشف، أو رُفض رفضاً لا تُصلحه إعادة (نوعٌ أو
    بصمةٌ أو حجمٌ أو تكرار). وما رُدّ لمانعٍ يُصلَح (شهرٌ مقفل، مبلغٌ يُراجَع) يبقى لإعادة
    الضغط، والكنسُ يلتقط ما تُرك بعد يوم.
  */
  let stagedUrl: string | undefined;
  try {
    const res = await archive(request, (url) => { stagedUrl = url; });
    if (res.status === 200) await discardStaged(stagedUrl);
    return res;
  } catch (e) {
    if (e instanceof InvalidInputError || e instanceof DuplicateDocumentError || e instanceof StagedFileError) {
      await discardStaged(stagedUrl);
    }
    const mapped = toResponse(e);
    if (mapped) return mapped;
    throw e;
  }
}

async function archive(request: Request, staged: (url: string) => void): Promise<NextResponse> {
  {
    const user = await guard("archive", "document:upload");

    /* يُردّ الجسم الكبير قبل أن يُحلَّل كلّه في الذاكرة */
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (declared > MAX_BODY_BYTES) {
      throw new InvalidInputError(`الملف أكبر من ${MAX_ARCHIVE_BYTES / (1024 * 1024)} ميجابايت. صغّره ثم أعد المحاولة.`);
    }

    const read = await readJson(request, ArchiveBody);
    if (!read.ok) return read.response;
    const body: ArchiveBody = read.body;

    if (!body.fileName || !body.folderName || !MONTH_RE.test(body.periodMonth ?? "")) {
      throw new InvalidInputError("الاسم أو المجلد أو الشهر ناقص");
    }

    /*
      صورةُ الفريق بلا ملفٍّ مرفوع: بايتاتُها من صفّها المنتظِر نفسه، ونوعُها نوعُه — فما
      يُؤرشف هو ما صوّره الباريستا بعينه، لا نسخةٌ مرّت بالمتصفّح.
    */
    let data: Buffer;
    let maxBytes = archiveMaxBytes("inline", MAX_STAGED_BYTES);
    if (body.blobUrl) {
      staged(body.blobUrl);
      data = await readStaged(body.blobUrl);
      maxBytes = archiveMaxBytes("staged", MAX_STAGED_BYTES);
    } else if (body.fileBase64) {
      /* `Buffer.from(…, "base64")` لا يرمي أبداً — فالتحقّق بالبايتات لا بـ`try` */
      data = Buffer.from(body.fileBase64, "base64");
    } else if (body.captureId) {
      const capture = await loadCaptureFile(body.captureId);
      if (!capture) throw new InvalidInputError("هذه الصورة لم تعد تنتظر: اعتُمدت أو رُفضت. حدّث الصفحة.");
      data = capture.data;
      body.mimeType = capture.mimeType;
      /* بايتاتُها من القاعدة لا من جسم الطلب — فحدُّها حدُّ الالتقاط الذي قبلها (٤) لا حدُّ الملفّ المرفوع (٣) */
      maxBytes = archiveMaxBytes("capture", MAX_STAGED_BYTES);
    } else {
      throw new InvalidInputError("لم يصل الملف");
    }

    if (!ARCHIVABLE_TYPES.includes(body.mimeType)) {
      throw new InvalidInputError(`نوع الملف غير مقبول: ${body.mimeType}`);
    }

    if (!SAFE_NAME.test(body.fileName) || !SAFE_NAME.test(body.folderName)) {
      throw new InvalidInputError("اسم الملف أو المجلد فيه رموز غير مقبولة");
    }

    /* «سدّدتها بمالي» ينشئ دفعة — كتابةُ مالٍ بصلاحية السداد لا الرفع وحده */
    if (body.paidByOwner && !can(user.role, "payment:approve")) throw new ForbiddenError("payment:approve");

    if (data.length === 0) throw new InvalidInputError("الملف فارغ");
    if (!signatureMatches(body.mimeType, data)) {
      throw new InvalidInputError("محتوى الملف لا يطابق نوعه المعلن");
    }

    /*
      إيصالُ السداد يُنشئ دفعة — كتابةُ مالٍ بصلاحية الرفع وحدها. ومدير
      المشتريات مُنع من الأرقام في كلّ شاشة ثمّ يُنشئ دفعةً من هنا.
    */
    if (PAYMENT_KINDS.has(body.documentKind) && !can(user.role, "payment:approve")) {
      throw new ForbiddenError("payment:approve");
    }
    if (data.length > maxBytes) {
      throw new InvalidInputError(
        `الملف أكبر من ${maxBytes / (1024 * 1024)} ميجابايت`,
      );
    }

    /*
      ── الشهر يُشتقّ في الخادم، ولا يُؤخَذ كما أرسله المتصفّح ──

      وهذا الملفّ وقع فيه هذا الخطأ مرّتين. الأولى في `isTaxValid`،
      وأُصلحت بـ`reviewConfirmed()`. والثانية هنا: `periodMonth` يُقرأ
      من الجسم ويُفحَص شكلُه (`YYYY-MM`) ثمّ يُكتَب في المستند والفاتورة
      والدفعة — بلا أن يُقابَل بتاريخ الفاتورة نفسه.

      وكشفه تدقيقُ الحقيقة على بيانات حقيقية: ستّ فواتير مؤرَّخة في
      أغسطس ٢٠٢٦ محفوظةٌ في سبتمبر — وهو **شهر رفعها**. فأغسطس ناقصٌ
      بقيمتها وسبتمبر زائد، وإقفالُ أغسطس يمرّ وهو لا يراها.

      والقاعدة مكتوبة في `CLAUDE.md` منذ البداية: «الشهر المحاسبي مشتقٌّ
      من تاريخ الفاتورة لا تاريخ الرفع». والقاعدة التي لا يفرضها الكود
      وصيّةٌ لا قاعدة.
    */
    /* ما كُتب «13/09/2026» يُوحَّد ولا يُرمى — كما في المراجعة */
    const isoDate = normalizeDocumentDate(body.invoiceDate);
    if (isoDate) body.invoiceDate = isoDate;
    const invoiceDate = isoDate ? new Date(`${isoDate}T00:00:00Z`) : null;

    const derivedMonth =
      invoiceDate !== null && !Number.isNaN(invoiceDate.getTime())
        ? monthOf(invoiceDate)
        /*
          وما لا تاريخ له — إيصالٌ نقديّ أو كشفٌ بلا تاريخ مقروء — يبقى
          على ما اختاره صاحبه: هو أدرى، ولا يُخترَع له شهر.
        */
        : body.periodMonth;

    const periodMonth = derivedMonth;

    /* والاختلاف يُسجَّل لا يُبتلَع: من يراجع بعد شهرٍ يعرف لِمَ تغيّر. */
    const monthCorrected =
      body.periodMonth !== periodMonth ? { أرسله: body.periodMonth, واشتُقّ: periodMonth } : null;

    // ── فحوص تسبق أي كتابة ──
    const sha256 = sha256Of(data);
    await assertNotDuplicate(sha256);

    /*
      ما قرأه النموذج من الخادم لا من المتصفّح: أسطر الكشف ورصيده و«ما
      عُدِّل يدوياً» في التدقيق تُبنى منه. وإن غاب (ملفٌّ لم يُقرأ في هذا
      الخادم) فلا أسطر ولا دعوى — لا يُصدَّق ما أُرسل بدلاً منه.
    */
    const [cached] = await db
      .select({ extraction: extractionCache.extraction, model: extractionCache.model, textSource: extractionCache.textSource, evidence: extractionCache.evidence })
      .from(extractionCache)
      .where(eq(extractionCache.sha256, sha256))
      .limit(1);
    const serverRaw = (cached?.extraction ?? null) as Record<string, unknown> | null;

    const subtotalMinor = parseRiyals(body.subtotal ?? "");
    const vatMinor = parseRiyals(body.vat ?? "");
    const totalMinor = parseRiyals(body.total ?? "");

    /*
      ملفُّ فاتورةٍ قُيِّدت من كشف المورّد بلا ملفّ وشهرُها مقفل: يُربط بقيدها ولا يُغيَّر
      رقم (`statement-adoption.ts`) — فلا يُسأل عن فتح الشهر. وما خالف إجماليُّه القيدَ يُردّ
      قبل الدرايف. وفي الشهر المفتوح يتبنّاها `createInvoice` كاملةً كما كان.
    */
    const isInvoiceKind = body.documentKind !== "STATEMENT" && !PAYMENT_KINDS.has(body.documentKind);
    const awaiting = isInvoiceKind && body.supplierId && body.invoiceNumber?.trim()
      ? await invoiceAwaitingFile(db, body.supplierId, body.invoiceNumber.trim(), { date: body.invoiceDate, totalMinor })
      : null;
    const attachOnly = awaiting && (await firstClosedMonth(db, [awaiting.periodMonth])) ? awaiting : null;
    if (attachOnly) {
      const verdict = adoptionInClosedMonth({
        month: attachOnly.periodMonth, invoiceNumber: attachOnly.invoiceNumber,
        recordedTotalMinor: attachOnly.totalMinor, fileTotalMinor: totalMinor,
      });
      if (!verdict.ok) throw new BlockedError([verdict.message]);
    } else {
      await assertMonthOpen(periodMonth);
    }
    /* الخصمُ بعد الضريبة ممّا قرأه الخادم — يُقبل إن سدّ فرقَ ما أقرّه الإنسان وحده */
    const discountReadMinor = typeof serverRaw?.discountAmount === "string" ? parseRiyals(serverRaw.discountAmount) : null;
    const chargesReadMinor = typeof serverRaw?.chargesAmount === "string" ? parseRiyals(serverRaw.chargesAmount) : null;

    const review = await reviewForArchive({
      documentKind: body.documentKind,
      supplierId: body.supplierId,
      invoiceNumber: body.invoiceNumber,
      invoiceDate: body.invoiceDate,
      subtotalMinor,
      vatMinor,
      totalMinor,
      discountMinor: discountReadMinor,
      chargesMinor: chargesReadMinor,
      sellerVat: body.sellerVat,
      buyerVat: body.buyerVat,
    }, body.acknowledgedBlockers ?? []);

    // ── الدرايف ──
    const uploaded = await archiveToDrive({
      userId: user.id,
      periodMonth,
      folderName: body.folderName,
      fileName: body.fileName,
      mimeType: body.mimeType,
      data,
    });

    /*
      من لا يرى المبالغ لا يُقِرّها.

      مدير المشتريات يرفع — ومبالغُ ما يرفعه تُكتب كما في الورقة، لكنّها
      إقرارٌ بمالٍ مستحقّ لم يره صاحبه. فكانت فاتورتُه تُقيَّد مؤرشفة وتدخل
      ملفّ التحويلات. فتُقيَّد «تنتظر المراجعة» (يحجزها ملفّ التحويلات)،
      ولا يُخصم عليها رصيد المورّد حتى يؤكّدها من يرى المبالغ.
    */
    const needsReview = !can(user.role, "amounts:view");

    // ── القاعدة ──
    const driveMd5 = md5Of(data);
    const corrections = diffCorrections(serverRaw ?? {}, {
      invoiceNumber: body.invoiceNumber ?? "",
      invoiceDate: body.invoiceDate ?? "",
      totalAmount: body.total ?? "",
      vatAmount: body.vat ?? "",
    });
    let ownerPaid: { amountMinor: number; fromTransfers: boolean } | null = null;
    /* قُيِّدت فاتورةٌ (أو رُبط الملفُّ بقيدٍ سابق)؟ — ما يقوله الردّ لمن يقرأ «أُرشف» */
    let invoiceRecorded = false;
    const documentId = await db.transaction(async (tx) => {
      const docId = await createDocument(tx, {
        driveFileId: uploaded.fileId,
        driveFolderId: uploaded.folderId,
        fileName: uploaded.fileName,
        mimeType: body.mimeType,
        sizeBytes: data.length,
        sha256,
        driveMd5,
        kind: body.documentKind,
        periodMonth,
        supplierId: body.supplierId,
        rawExtraction: serverRaw ?? undefined,
        extractionModel: cached?.model ?? undefined,
        extractionEvidence: parseEvidence(cached?.evidence),
        textSource: cached?.textSource ?? undefined,
        fieldConfidence: (serverRaw as { confidence?: unknown } | null)?.confidence,
        uploadedById: user.id,
        status: needsReview ? "NEEDS_REVIEW" : "ARCHIVED",
      });

      /* مانعٌ تجاوزه صاحبُ العمل بإقراره — يُسجَّل باسمه مع الأرشفة نفسها */
      if (review.overridden.length > 0) {
        await recordAudit({
          actorId: user.id,
          action: "DOCUMENT_BLOCKER_OVERRIDDEN",
          entityType: "document",
          entityId: docId,
          after: {
            المانع: review.overridden.map((b) => b.message).join("؛ "),
            رقم_المشتري_على_الفاتورة: body.buyerVat ?? null,
            الحال_الضريبية: review.taxStatus,
            الأثر: "قُيّدت الفاتورة ولا تُخصم ضريبتها في الإقرار",
          },
        }, tx);
      }

      if (body.captureId) await settleCapture(tx, body.captureId, docId, user.id);
      else await settleCaptureBySha(tx, sha256, docId, user.id);

      if (attachOnly) {
        await attachFileToStatementInvoice(tx, attachOnly, docId);
        invoiceRecorded = true;
      } else if (review.canCreateInvoice && body.supplierId && invoiceDate && totalMinor !== null) {
        const invoiceId = await createInvoice(tx, {
          documentId: docId,
          supplierId: body.supplierId,
          invoiceNumber: body.invoiceNumber!.trim(),
          invoiceDate,
          periodMonth,
          subtotalMinor,
          vatMinor,
          totalMinor,
          discountReadMinor,
          chargesReadMinor,
          sellerVat: body.sellerVat,
          buyerVat: body.buyerVat,
          taxStatus: review.taxStatus,
          inputVatStatus: review.inputVatStatus,
          isFixedAsset: review.isFixedAsset,
        });

        if (invoiceId) {
          invoiceRecorded = true;
          await replaceLines(tx, {
            invoiceId,
            supplierId: body.supplierId,
            invoiceDate,
            subtotalMinor,
            discountReadMinor,
            lines: body.lines ?? [],
          });

          /*
            سدّدها المالكُ نقداً بماله: دفعةٌ منه تُخصَّص عليها في المعاملة نفسها — قبل رصيد
            المورّد، فلا تُنسب إليها حوالةٌ لم تكن لها. والخصمُ من التحويلات لما قاله وحده.
          */
          if (body.paidByOwner) {
            const out = await markPaidByOwner(tx, invoiceId, { fromTransfers: body.paidByOwner === "TRANSFERS" });
            ownerPaid = { amountMinor: out.ownerPaymentMinor, fromTransfers: body.paidByOwner === "TRANSFERS" };
            await recordAudit({
              actorId: user.id,
              action: "INVOICE_PAID_BY_OWNER",
              entityType: "invoice",
              entityId: invoiceId,
              after: {
                الفاتورة: out.invoiceNumber,
                سداد_المالك_بالهللات: out.ownerPaymentMinor,
                مصدر_السداد: body.paidByOwner === "TRANSFERS"
                  ? "نقداً من تحويلات المقهى إلى المالك — يُخصم منها في قائمة الدخل"
                  : "من مال المالك الخاصّ — لا يُخصم من التحويلات",
              },
            }, tx);
          }

          /*
            مالٌ دفعتَه لهذا المورّد قبل وصول فاتورته يُخصم منها الآن.
            وكان لا يُخصم أبداً: الحوالة تُوزَّع يوم قيدها على ما هو مفتوح
            يومئذٍ، فتصل الفاتورة بعدها «مستحقّة» والمال عند المورّد.
            والنافذة سبعة أيّام — ما جاوزها قرارُ إنسان.
          */
          if (!needsReview) {
            await applySupplierCredit(tx, body.supplierId, { forwardDays: SETTLEMENT_FORWARD_DAYS });
          }
        }
      }

      if (body.documentKind === "STATEMENT" && body.supplierId && invoiceDate) {
        /*
          الأسطر والرصيد الافتتاحيّ يُقرآن من مخرَج النموذج الخام لا من
          حقلٍ يرسله المتصفّح: هي القاعدة نفسها التي في `reviewConfirmed()`
          — الخادم يشتقّ الرقم المالي ولا يصدّق ما يُملى عليه.

          وكانا يُهمَلان تماماً، فيُحفَظ الكشف برصيدٍ ختاميّ وحده وبلا
          سطر — فلا يُطابَق أبداً.
        */
        const parsed = parseStatementExtras(serverRaw, { notAfter: todayInRiyadh() });
        await createStatement(tx, {
          documentId: docId,
          supplierId: body.supplierId,
          periodEnd: invoiceDate,
          openingBalanceMinor: parsed.openingBalanceMinor,
          closingBalanceMinor: totalMinor ?? parsed.closingBalanceMinor,
          lines: parsed.lines,
        });
      }

      if (PAYMENT_KINDS.has(body.documentKind) && invoiceDate && totalMinor !== null) {
        /*
          الإيصالُ دليلٌ على دفعة، لا دفعةٌ ثانية — كما في المزامنة.
          فإن كانت الواقعةُ مقيَّدة (من الكشف أو بيد) عُلِّق عليها إن لم
          يكن لها مستند، ولم تُنشأ أخرى.
        */
        const twin = await findPaymentTwin(tx, {
          supplierId: body.supplierId ?? null,
          paidAt: invoiceDate,
          amountMinor: totalMinor,
        });
        if (twin === null) {
          await createPayment(tx, {
            documentId: docId,
            supplierId: body.supplierId,
            paidAt: invoiceDate,
            amountMinor: totalMinor,
            method: body.documentKind === "CASH_RECEIPT" ? "CASH" : "BANK_TRANSFER",
            beneficiaryNameRaw: body.beneficiary,
            appliesToMonth: periodMonth,
            acknowledgeTwin: true,
          });
        } else if (twin.documentId === null) {
          await tx.update(payments).set({ documentId: docId }).where(eq(payments.id, twin.id));
        }
      }

      /*
       * التنبيهات المسجَّلة من الخادم، ويُضاف من المتصفّح ما لا يستطيع
       * الخادم حسابه وحده: ثقة النموذج في كل حقل — وهي معلومة لا مانعة.
       */
      await recordFindings(tx, docId, [
        ...review.findings,
        ...(body.findings ?? [])
          .filter((f) => f.code === "LOW_CONFIDENCE_FIELD")
          .map((f) => ({ code: f.code as never, severity: "WARN" as const, message: f.message })),
      ], review.overridden.length > 0
        ? { codes: review.overridden.map((b) => b.code), actorId: user.id, reason: "أقرّ صاحب العمل عند الأرشفة أن الفاتورة له رغم المانع" }
        : undefined);

      /* أثرُ الأرشفة في المعاملة نفسها — كان بعدها، فإن سقط بقي مستندٌ بلا سطرِ من رفعه */
      await recordAudit({
        actorId: user.id,
        action: "DOCUMENT_ARCHIVED",
        entityType: "document",
        entityId: docId,
        before: serverRaw,
        after: {
          fileName: uploaded.fileName,
          driveFileId: uploaded.fileId,
          folderName: body.folderName,
          periodMonth,
          /* الشهر المصحَّح يُسجَّل بطرفيه — لا يُبتلَع */
          ...(monthCorrected ? { الشهر_صُحّح: monthCorrected } : {}),
          الحالة_الضريبية: review.taxStatus,
          خصم_المدخلات: review.inputVatStatus,
          manualCorrections: corrections,
        },
      }, tx);

      return docId;
    }).catch(async (e: unknown) => {
      /*
        الملفُّ في الدرايف والقيدُ رُدّ — ولا يُحذف من الأرشيف شيء. فيُحفظ له صفٌّ مرفوضٌ
        بسببه كي لا تقيّده المزامنةُ التالية من اسمه (`recordUploadOrphan`). وتعذُّرُ هذا
        الصفّ لا يحجب الخطأ الأصليّ: هو ما يُقال لصاحبه.
      */
      const code = (e as { code?: string; cause?: { code?: string } }).code ?? (e as { cause?: { code?: string } }).cause?.code;
      await recordUploadOrphan({
        driveFileId: uploaded.fileId,
        driveFolderId: uploaded.folderId,
        fileName: uploaded.fileName,
        mimeType: body.mimeType,
        sizeBytes: data.length,
        driveMd5,
        periodMonth,
        uploadedById: user.id,
        reason: e instanceof MonthClosedError ? e.message : code ? `رفضت قاعدة البيانات التسجيل (${code})` : "تعذّر التسجيل",
      }).catch(() => undefined);
      throw e;
    });

    return NextResponse.json({
      ok: true,
      documentId,
      fileName: uploaded.fileName,
      renamed: uploaded.renamed,
      driveFileId: uploaded.fileId,
      webViewLink: uploaded.webViewLink,
      taxStatus: review.taxStatus,
      needsReview,
      /*
        ملفُّ فاتورةٍ أُرشف ولم تُقيَّد له فاتورة — يُقال للشاشة كي لا يقرأ صاحبُه «أُرشف» وكفى.
        كان هذا صامتاً: المستندُ يصير مؤرشفاً بلا فاتورة فلا يجده في المورّدين ولا في المستحقّات.
      */
      invoiceMissing: (body.documentKind === "TAX_INVOICE" || body.documentKind === "SIMPLIFIED_INVOICE") && !invoiceRecorded,
      correctedFields: Object.keys(corrections),
      /* ويُعاد إلى الشاشة كي يراه من رفع، لا يُصحَّح خلف ظهره */
      periodMonth,
      monthCorrected,
      /* «سدّدتها بمالي» وقع أم لا — ولا يقع إلّا لفاتورةٍ قُيِّدت هنا (لا لملفٍّ رُبط بقيدٍ في شهرٍ مقفل) */
      ownerPaid,
      ownerPaidSkipped: Boolean(body.paidByOwner) && ownerPaid === null,
    });
  }
}
