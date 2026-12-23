/**
 * خدمة التحقّق: الخادم هو صاحب القرار.
 *
 * كانت واجهة الأرشفة تأخذ «هل الفاتورة ضريبية صحيحة» وقائمة التنبيهات كما
 * يرسلها المتصفّح. فكان المتصفّح هو من يقرّر، ومن يرسل قائمة فارغة يتجاوز
 * كل قاعدة مانعة. هنا يُعاد الحساب من القيم المعتمدة وحدها.
 *
 * ومخرجات النموذج تُعامَل معاملة مُدخَل غير موثوق مثلها مثل المتصفّح:
 * تُقرأ، وتُفحص، ولا يُبنى عليها قرار مالي بلا إعادة حساب.
 */
import { renumbered, sameInvoiceNumber } from "@/lib/invoice-number";
import { isoDay } from "@/lib/riyadh-time";
import { Conflict } from "@/lib/domain-error";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { documents, invoices, monthCloses } from "@/db/schema";
import { OVERRIDABLE_BLOCKERS, reviewConfirmed, type ConfirmedFields, type ConfirmReview } from "@/lib/confirm";
import { ISSUE_TEXT } from "@/lib/issue-codes";
import { companyConfig } from "@/config/drive";
import { supplierContext, type SupplierContext } from "./supplier.service";
import { statementInvoiceRefsOf } from "./upload-review.service";

/** خطأ يُترجم إلى ٤٠٩: مانعٌ يمنع الأرشفة. */
export class BlockedError extends Error {
  readonly blockers: string[];
  constructor(blockers: string[]) {
    super(`لا يمكن الأرشفة قبل معالجة ما يلي: ${blockers[0]}`);
    this.name = "BlockedError";
    this.blockers = blockers;
  }
}

/** خطأ يُترجم إلى ٤٠٩: الشهر مقفل. */
export class MonthClosedError extends Conflict {
  constructor(month: string) {
    super(`شهر ${month} مقفل. أعد فتحه من صفحة الإقفال إن كانت هذه فاتورة متأخرة.`);
    this.name = "MonthClosedError";
  }
}

/** خطأ يُترجم إلى ٤٠٠. */
export class InvalidInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidInputError";
  }
}

/**
 * الشهر المقفل مقفل فعلاً.
 * إقفالٌ يمكن أن يُضاف إليه بعده ليس إقفالاً، والتقارير المبنيّة عليه تصير
 * كاذبة بأثر رجعي.
 */
export async function assertMonthOpen(month: string): Promise<void> {
  const [closed] = await db
    .select({ status: monthCloses.status })
    .from(monthCloses)
    .where(eq(monthCloses.month, month))
    .limit(1);
  if (closed?.status === "CLOSED") throw new MonthClosedError(month);
}

export interface ReviewResult extends ConfirmReview {
  /** موانعُ تُجووزت بإقرار الإنسان — تُسجَّل في التدقيق مع الأرشفة */
  overridden: ConfirmReview["blockers"];
  supplier: SupplierContext | null;
}

/**
 * يفحص المستند المعتمَد فحصاً كاملاً على الخادم.
 * يرمي عند وجود مانع؛ ويرجع الحالة الضريبية المحسوبة هنا لا المرسلة.
 */
const INVOICE_KINDS = new Set(["TAX_INVOICE", "SIMPLIFIED_INVOICE", "UTILITY"]);

/**
 * `acknowledged`: موانعُ أقرّ بها الإنسانُ صراحةً — تُتجاوز إن كانت ممّا يُتجاوز
 * (`OVERRIDABLE_BLOCKERS`) وحده، وتُعاد في `overridden` ليُسجَّل الإقرارُ في التدقيق.
 */
export async function reviewForArchive(fields: ConfirmedFields, acknowledged: readonly string[] = []): Promise<ReviewResult> {
  const supplier = await supplierContext(fields.supplierId);
  if (fields.supplierId && !supplier) throw new InvalidInputError("المورّد المحدد غير موجود");

  /*
    نوعٌ لم يُعرف لا يُؤرشف: بلا نوعٍ لا فاتورةَ تُقيَّد، والمستخدمُ يقرأ «أُرشف» وقد كتب رقمها
    ومبلغها (وكالة شباك، ٦ ديسمبر ٢٠٢٦). والخادمُ يمنع ولو أرسل متصفّحٌ قديمٌ غيرَ ما تمنعه البطاقة.
  */
  if (fields.documentKind === "UNKNOWN") {
    throw new BlockedError([ISSUE_TEXT.UNKNOWN_DOCUMENT_KIND.message]);
  }

  /*
    الإجماليّ صفرٌ أو سالب لا يُقيَّد فاتورة.

    كان يمرّ الفحص فيُرفع الملفّ إلى الدرايف ثمّ يردّه قيدُ القاعدة
    (`invoices_total_positive`) بـ500 — فيبقى في الأرشيف ملفٌّ لا سجلّ له.
    والإجماليّ الصفر أوّلُ ما يطلبه موجِّهٌ محقون في مستند.
  */
  if (
    INVOICE_KINDS.has(fields.documentKind) &&
    fields.totalMinor !== null && fields.totalMinor !== undefined &&
    fields.totalMinor <= 0
  ) {
    throw new BlockedError(["الإجمالي صفر أو سالب، ولا تُسجَّل فاتورة بلا مبلغ. صحّحه من المستند نفسه"]);
  }

  /*
    «مسجّلة مسبقاً» بالرقم موحَّداً لا حرفيّاً: «04» و«4» فاتورةٌ واحدة
    (`invoice-number.ts`). والمقارنة في الشيفرة لأنّ القيد في القاعدة حرفيّ.
  */
  const trimmedNumber = fields.invoiceNumber?.trim();
  const duplicateInvoiceNumber =
    Boolean(fields.supplierId && trimmedNumber) &&
    (
      await db
        .select({ number: invoices.invoiceNumber, at: invoices.invoiceDate, totalMinor: invoices.totalMinor })
        .from(invoices)
        /* فاتورةٌ قُيِّدت من الكشف بلا ملفّ ليست أصلاً يُكرَّر — ملفُّها حين يصل يتبنّاها (057) */
        .innerJoin(documents, and(eq(documents.id, invoices.documentId), isNull(documents.origin)))
        .where(eq(invoices.supplierId, fields.supplierId!))
    ).some((r) => sameInvoiceNumber(r.number, trimmedNumber)
      && !renumbered(r.number, { date: isoDay(r.at), totalMinor: r.totalMinor }, { date: fields.invoiceDate, totalMinor: fields.totalMinor }));

  const review = reviewConfirmed(fields, {
    companyVat: companyConfig.vatNumber,
    supplierIssuesInvoices: supplier?.issuesInvoices,
    supplierContractOnFile: supplier?.contractOnFile,
    duplicateFile: false, // تُفحص بالبصمة في DocumentService
    duplicateInvoiceNumber,
    statementInvoiceRefs: trimmedNumber ? await statementInvoiceRefsOf(fields.supplierId) : [],
  });

  const waived = (code: string) => OVERRIDABLE_BLOCKERS.has(code) && acknowledged.includes(code);
  const remaining = review.blockers.filter((b) => !waived(b.code));
  if (remaining.length > 0) {
    throw new BlockedError(remaining.map((b) => b.message));
  }

  return { ...review, supplier, overridden: review.blockers.filter((b) => waived(b.code)) };
}
