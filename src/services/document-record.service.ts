/**
 * قيدُ فاتورةٍ من مستندٍ بيد الإنسان — حين لم تُقيَّد من القراءة.
 *
 * مستندٌ فاتورةٌ في حقيقته ولم يُقيَّد له صفّ: التاريخُ لم يُقرأ، أو
 * المورّدُ غيرُ مسجَّل، أو صنّفه النموذجُ «عرض سعر». كان لا سبيلَ إليه إلّا
 * الرفعُ من جديد. فيُكمل الإنسانُ ما نقص، ويقيّده الخادم **بالمسار نفسه**
 * الذي يقيّد به الاستدراكُ والرفع: `reviewConfirmed` يحكم (والمتصفّحُ لا
 * يقرّر حالَ الضريبة)، و`createInvoice` يكتب (وفيه `assertMonthsOpen`)،
 * والبنودُ من القراءة المحفوظة كما هي.
 *
 * - المعاينةُ أوّلاً ولا تكتب (`preview`) — والقيدُ بإقرارٍ بعدها.
 * - مستندٌ له فاتورةٌ أو كشفٌ لا يُقيَّد ثانيةً: تُصحَّح الفاتورةُ من ملفّها.
 * - المرفوضُ لا يُقيَّد: يُعاد إلى المراجعة أوّلاً.
 * - المؤرشَفُ يُخصم من فاتورته رصيدُ المورّد كما في الاعتماد
 *   (`applySupplierCredit`)؛ وما ينتظر المراجعة يُخصم منه حين يُعتمَد.
 * - ويُكتب في السجلّ بما كُتب بيدٍ وما جاء من القراءة.
 */
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { documents, invoices, statements, suppliers } from "@/db/schema";
import { OVERRIDABLE_BLOCKERS, reviewConfirmed, type ConfirmReview } from "@/lib/confirm";
import { normalizeDocumentDate } from "@/lib/document-date";
import { parseRiyals } from "@/lib/money";
import { companyConfig } from "@/config/drive";
import { createInvoice, replaceLines, findInvoiceConflict } from "@/services/invoice.service";
import { applySupplierCredit } from "@/services/supplier-credit.service";
import { SETTLEMENT_FORWARD_DAYS } from "@/lib/allocation";
import { recordAudit } from "@/lib/audit";
import type { StoredReading } from "@/services/document-backlog.service";
import type { Conn } from "@/services/types";
import { invoiceNumberKey } from "@/lib/invoice-twin";
import { renumbered } from "@/lib/invoice-number";
import { isoDay } from "@/lib/riyadh-time";

export interface RecordByHandInput {
  documentId: string;
  kind: "TAX_INVOICE" | "SIMPLIFIED_INVOICE";
  supplierId: string;
  invoiceNumber: string;
  /** كما كُتب — `normalizeDocumentDate` يوحّده. */
  invoiceDate: string;
  /** المبالغُ نصّاً كما كُتبت — والخادمُ يحوّلها هللات. */
  subtotal?: string;
  vat?: string;
  total: string;
  sellerVat?: string;
  buyerVat?: string;
  /**
   * «قيّدها رغم ذلك» — سببٌ يكتبه الإنسان لتجاوز مانعٍ يحتمل الخطأ (`OVERRIDABLE`).
   * والفاتورةُ تُقيَّد بحكمها كما هو: ركنٌ لم يثبت فلا تُخصم مدخلاتُها.
   */
  override?: string;
}

/*
  ما يجوز تجاوزُه بإقرارٍ مكتوب: رقمُ المشتري يخالف رقمَنا — قد تُخطئ القراءةُ خانة،
  أو يُخطئ المورّدُ الطباعة والفاتورةُ لنا. أمّا المكرَّرة وعرضُ السعر فلا: الأولى مالٌ
  مرّتين، والثاني ليس ديناً.
*/
const OVERRIDABLE = OVERRIDABLE_BLOCKERS;
/** سببٌ يُقرأ — لا حرفٌ يُكتب ليمرّ */
const MIN_OVERRIDE_REASON = 8;

export class RecordRefused extends Error {
  constructor(message: string, readonly status = 409) {
    super(message);
    this.name = "RecordRefused";
  }
}

export interface RecordOutcome {
  review: ConfirmReview;
  /** المانعُ كلُّه ممّا يُتجاوز بسببٍ مكتوب */
  overridable: boolean;
  month: string;
  /** للمعاينة: ما سيُكتب بالهللات، ليُعرض كما يُحفظ. */
  totalMinor: number;
  invoiceId: string | null;
}

export async function recordDocumentByHand(
  actorId: string,
  input: RecordByHandInput,
  preview: boolean,
  /* معاملةُ المستدعي في الاختبار (`withRollback`) — والكتابةُ داخلها نقطةُ حفظ */
  conn: Conn = db,
): Promise<RecordOutcome> {
  const [doc] = await conn
    .select({
      id: documents.id,
      fileName: documents.fileName,
      status: documents.status,
      kind: documents.kind,
      supplierId: documents.supplierId,
      periodMonth: documents.periodMonth,
      reading: documents.extractionJson,
      invoiceId: invoices.id,
      statementId: statements.id,
    })
    .from(documents)
    .leftJoin(invoices, eq(invoices.documentId, documents.id))
    .leftJoin(statements, eq(statements.documentId, documents.id))
    .where(eq(documents.id, input.documentId))
    .limit(1);

  if (!doc) throw new RecordRefused("المستند غير موجود", 404);
  if (doc.invoiceId) throw new RecordRefused("لهذا المستند فاتورة مسجّلة. صحّحها من صفحتها بدلاً من تسجيلها مرة ثانية");
  if (doc.statementId) throw new RecordRefused("هذا المستند مسجّل كشفَ حساب، فلا يُسجَّل فاتورة");
  if (doc.status === "REJECTED") throw new RecordRefused("المستند مرفوض. أعده إلى المراجعة أولاً");

  const [supplier] = await conn
    .select({ id: suppliers.id, issuesInvoices: suppliers.issuesInvoices, contractOnFile: suppliers.contractOnFile })
    .from(suppliers)
    .where(eq(suppliers.id, input.supplierId))
    .limit(1);
  if (!supplier) throw new RecordRefused("المورّد غير موجود. اختره من القائمة أو أنشئه", 400);

  const date = normalizeDocumentDate(input.invoiceDate);
  const number = input.invoiceNumber.trim();
  const totalMinor = parseRiyals(input.total);
  const subtotalMinor = input.subtotal?.trim() ? parseRiyals(input.subtotal) : null;
  const vatMinor = input.vat?.trim() ? parseRiyals(input.vat) : null;
  if (totalMinor === null) throw new RecordRefused("الإجمالي ليس مبلغاً صالحاً", 400);
  if (input.subtotal?.trim() && subtotalMinor === null) throw new RecordRefused("الصافي ليس مبلغاً صالحاً", 400);
  if (input.vat?.trim() && vatMinor === null) throw new RecordRefused("الضريبة ليست مبلغاً صالحاً", 400);

  /* الرقمُ نفسه بأيّ صيغة — «INV/2026/05297» هو «INV-2026-05297» */
  const key = number ? invoiceNumberKey(number) : "";
  const dupe = key
    ? (await conn.select({ id: invoices.id, number: invoices.invoiceNumber, at: invoices.invoiceDate, totalMinor: invoices.totalMinor }).from(invoices)
        /* فاتورةٌ قُيِّدت من الكشف بلا ملفّ ليست أصلاً يُكرَّر — ملفُّها حين يصل يتبنّاها (057) */
        .innerJoin(documents, and(eq(documents.id, invoices.documentId), isNull(documents.origin)))
        .where(eq(invoices.supplierId, supplier.id)))
        .find((r) => invoiceNumberKey(r.number ?? "") === key && !renumbered(number, { date: isoDay(r.at), totalMinor: r.totalMinor }, { date, totalMinor }))
    : undefined;

  /* الخصمُ من القراءة المحفوظة لا من المتصفّح — ويُقبل إن سدّ فرقَ ما كُتب وحده */
  const stored = (doc.reading ?? null) as StoredReading | null;
  const discountReadMinor = parseRiyals(stored?.discountAmount ?? "");
  const chargesReadMinor = parseRiyals(stored?.chargesAmount ?? "");
  const review = reviewConfirmed(
    {
      documentKind: input.kind,
      supplierId: supplier.id,
      invoiceNumber: number,
      invoiceDate: date,
      subtotalMinor,
      vatMinor,
      totalMinor,
      discountMinor: discountReadMinor,
      chargesMinor: chargesReadMinor,
      sellerVat: input.sellerVat?.trim() || null,
      buyerVat: input.buyerVat?.trim() || null,
    },
    {
      companyVat: companyConfig.vatNumber,
      supplierIssuesInvoices: supplier.issuesInvoices,
      supplierContractOnFile: supplier.contractOnFile,
      duplicateInvoiceNumber: Boolean(dupe),
    },
  );
  const month = date ? date.slice(0, 7) : doc.periodMonth ?? "";

  const overridable = review.blockers.length > 0 && review.blockers.every((b) => OVERRIDABLE.has(b.code));
  const reason = input.override?.trim() ?? "";
  if (reason && !overridable) {
    throw new RecordRefused("لا يمكن تجاوز هذا المانع: الفاتورة مكررة، أو المستند ليس فاتورة. عالج المشكلة أو ارفض المستند.", 400);
  }
  if (reason && reason.length < MIN_OVERRIDE_REASON) {
    throw new RecordRefused("اكتب سبباً يبقى مفهوماً بعد شهر: لماذا تسجّل الفاتورة مع وجود المانع؟", 400);
  }
  const overriding = overridable && reason.length >= MIN_OVERRIDE_REASON;

  if (preview || !review.canCreateInvoice || (review.blockers.length > 0 && !overriding) || !date) {
    return { review, month, totalMinor, invoiceId: null, overridable };
  }

  const reading = (doc.reading ?? null) as StoredReading | null;
  const invoiceId = await conn.transaction(async (tx) => {
    const invoiceDate = new Date(`${date}T00:00:00Z`);
    const id = await createInvoice(tx, {
      documentId: doc.id,
      supplierId: supplier.id,
      invoiceNumber: number,
      invoiceDate,
      periodMonth: doc.periodMonth || month,
      subtotalMinor,
      vatMinor,
      totalMinor,
      discountReadMinor,
      chargesReadMinor,
      sellerVat: input.sellerVat?.trim() || null,
      buyerVat: input.buyerVat?.trim() || null,
      taxStatus: review.taxStatus,
      inputVatStatus: review.inputVatStatus,
      isFixedAsset: review.isFixedAsset,
    });
    if (!id) {
      /* التعارضُ يُقال باسمه: على هذا المستند، أم رقمٌ مقيَّدٌ للمورّد من ملفٍّ آخر */
      const clash = await findInvoiceConflict(tx, { documentId: doc.id, supplierId: supplier.id, invoiceNumber: number });
      throw new RecordRefused(
        clash?.by === "NUMBER"
          ? `فاتورة ${clash.invoiceNumber} مسجّلة لهذا المورّد من ملف آخر، فلم تُسجَّل مرة ثانية. افتحها من فواتيره، وإن كان هذا نسخة منها فارفضه بسبب «مكررة»`
          : "سُجّلت فاتورة لهذا المستند للتو. حدّث الصفحة",
      );
    }
    await replaceLines(tx, {
      invoiceId: id,
      supplierId: supplier.id,
      invoiceDate,
      subtotalMinor,
      discountReadMinor,
      lines: reading?.lines ?? [],
    });
    await tx.update(documents)
      .set({ supplierId: supplier.id, kind: input.kind, periodMonth: doc.periodMonth || month })
      .where(eq(documents.id, doc.id));
    await recordAudit({
      actorId,
      action: "DOCUMENT_RECORDED_BY_HAND",
      entityType: "document",
      entityId: doc.id,
      before: { النوع: doc.kind, المورّد: doc.supplierId ?? "غير معروف" },
      after: {
        الملف: doc.fileName,
        النوع: input.kind,
        رقم_الفاتورة: number,
        التاريخ: date,
        الإجمالي: input.total,
        الحال_الضريبية: review.taxStatus,
        السبب: overriding
          ? `قُيّدت رغم المانع: ${review.blockers.map((b) => b.message).join("؛ ")} — لأنّ: ${reason}`
          : "أكمل المستخدم ما لم يُقرأ وقُيّدت الفاتورة",
      },
    }, tx);
    /* المؤرشَفُ اعتُمد من قبل — فيُخصم رصيدُ المورّد كما في الاعتماد */
    if (doc.status === "ARCHIVED") {
      await applySupplierCredit(tx, supplier.id, { forwardDays: SETTLEMENT_FORWARD_DAYS });
    }
    return id;
  });

  return { review, month, totalMinor, invoiceId, overridable };
}
