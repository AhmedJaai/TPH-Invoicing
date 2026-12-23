/**
 * من المستند الخام إلى قرار كامل: أي مورد، وأي نوع، وأي اسم، وأي مجلد،
 * وما التنبيهات التي يجب أن يراها المستخدم قبل أن يعتمد.
 *
 * دالة خالصة عمداً — لا تلمس الشبكة ولا قاعدة البيانات، فتُختبر كلها.
 */
import { renumbered, sameInvoiceNumber, unreverseInvoiceNumber, type RecordedNumber } from "@/lib/invoice-number";
import { OVERRIDABLE_BLOCKERS } from "@/lib/confirm";
import { notSupplierInvoiceNumber } from "@/lib/supplier-numbering";
import { isFutureLine } from "./statement-extras";
import { parseRiyals } from "@/lib/money";
import { drivePathFor, monthOf, resolveReceiptFiling } from "@/lib/filing";
import {
  buildCashFileName,
  buildDeliveryNoteFileName, buildInvoiceFileName,
  buildReceiptFileName,
  buildStatementFileName,
} from "@/lib/naming";
import {
  validateInvoice,
  type Finding, type InputVatStatus, type TaxStatus,
} from "@/lib/validation";
import { ISSUE, ISSUE_TEXT } from "@/lib/issue-codes";
import { SERVICE_FOLDERS } from "@/config/drive";
import type { ExtractionResult } from "./schema";
import type { SupplierMatch, SupplierRecord } from "@/lib/supplier-match";
import { isCalendarDate } from "./validate-extraction";
import { formatDay } from "@/lib/riyadh-time";
import { settlePreVatDiscount, type PreVatDiscount } from "./discount";
import { dateDoubt } from "./suspicion";

export interface PipelineInput {
  extraction: ExtractionResult;
  match: SupplierMatch;
  companyVat: string;
  originalFileName: string;
  /** أرقام فواتير هذا المورد الموجودة مسبقاً، لكشف التكرار */
  existingInvoiceNumbers?: readonly RecordedNumber[];
  /**
   * أرقامُ فواتيره المقيَّدة من كشفه بلا ملفّ (057) — ليست تكراراً: هذا الملفُّ ملفُّها،
   * يتبنّى قيدَها عند الأرشفة (`createInvoice`). فلا تُمنع، ويُقال إنّها ستُربط.
   */
  awaitingFileNumbers?: readonly RecordedNumber[];
  /** يومُ وصول الورقة (YYYY-MM-DD) — ما بعده من أسطر الكشف قُرئ خطأً */
  arrivedOn?: string;
  /** مراجعُ فواتيره في أسطر كشوفه المدينة — صيغةُ أرقامه (`supplier-numbering.ts`) */
  statementInvoiceRefs?: string[];
  /** بصمات الملفات المرفوعة سابقاً */
  fileAlreadyUploaded?: boolean;
  confidenceThreshold?: number;
}

export interface PipelineResult {
  documentKind: ExtractionResult["documentKind"];
  supplier?: SupplierRecord;
  supplierCandidates: SupplierRecord[];
  invoiceNumber?: string;
  invoiceDate?: string;
  periodMonth?: string;
  subtotalMinor?: number;
  vatMinor?: number;
  totalMinor?: number;
  sellerVat?: string;
  buyerVat?: string;
  beneficiary?: string;
  /** الاسم الجديد المقترح للملف */
  proposedFileName?: string;
  /** مسار المجلد في الدرايف */
  proposedFolderPath?: string;
  proposedFolderName?: string;
  taxStatus: TaxStatus;
  inputVatStatus: InputVatStatus;
  isFixedAsset: boolean;
  findings: Finding[];
  lowConfidenceFields: string[];
  /** هل يمكن الرفع؟ يمنعه أي تنبيه من درجة BLOCKER */
  canArchive: boolean;
  /** موانعُه كلُّها ممّا يتجاوزه الإنسانُ بإقرار — لا الأرشفةُ الآليّة */
  canArchiveWithAck: boolean;
  /** يكمل فاتورةً مقيَّدةً من كشف المورّد بلا ملفّ — رقمُها كما قُيِّد */
  completesStatementInvoice?: string;
  /** خصمٌ قبل الضريبة: المجموعُ قبله والخصم — والوعاءُ (`subtotalMinor`) بعده */
  preVatDiscount?: PreVatDiscount;
}


function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return dot > 0 ? fileName.slice(dot + 1).toLowerCase() : "pdf";
}

/**
 * رمز آمن لاسم الملف.
 *
 * الأسماء اللاتينية تُدمج بحروف كبيرة في أوائل الكلمات (MaqamAlThiqa)،
 * والعربية تبقى عربية بمسافاتها. حذف الحروف العربية هنا كان يُفقد اسم
 * المستفيد بصمت، وهو أسوأ من اسم ملف فيه عربية — والمستخدم يعدّله في المعاينة.
 */
function toSlugToken(value: string): string {
  const words = value
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (words.length === 0) return "";

  const isLatin = /^[A-Za-z0-9\s]+$/.test(words.join(" "));
  const token = isLatin
    ? words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join("")
    : words.join(" ");

  return token.slice(0, 40);
}

export function runPipeline(input: PipelineInput): PipelineResult {
  const { match } = input;
  /* خصمٌ قبل الضريبة قُرئ مجموعُه قبله: الوعاءُ بعده (`discount.ts`) — ولقراءاتٍ حُفظت قبل التصحيح */
  const settled = settlePreVatDiscount(input.extraction);
  const x = settled.value;
  const findings: Finding[] = [];

  const subtotalMinor = parseRiyals(x.subtotalAmount) ?? undefined;
  const vatMinor = parseRiyals(x.vatAmount) ?? undefined;
  /*
    الكشفُ لا يُطلب له «تاريخُ المستند» ولا «إجماليّ» (`schemas-by-kind`) — يُقرأ أسطرُه
    ورصيداه. فكان التاريخُ فارغاً في كلّ كشفٍ يُرفع، و«لم يُقرأ تاريخ المستند» يقفل الأرشفة
    (أوراق الزيتون، ٣ أكتوبر ٢٠٢٦). فتاريخُه آخرُ أيّام أسطره، ومبلغُ اسمه رصيدُه الختاميّ.
  */
  const isStatement = x.documentKind === "STATEMENT";
  const statementEnd = isStatement
    /* سطرٌ بتاريخٍ لم يأتِ بعد قُرئ خطأً — لا يصير آخرَ الفترة ولا اسمَ الكشف (`isFutureLine`) */
    ? (x.statementLines ?? []).map((l) => l.date).filter(isCalendarDate).filter((d) => !isFutureLine(d, input.arrivedOn)).sort().at(-1)
    : undefined;
  const totalMinor = parseRiyals(x.totalAmount) ?? (isStatement ? parseRiyals(x.closingBalance ?? "") : null) ?? undefined;
  const invoiceDate = isCalendarDate(x.invoiceDate) ? x.invoiceDate : statementEnd;
  /* «0059-SI» قُرئ مقلوباً من سطرٍ يمينيّ — يُكتب «SI-0059» في القيد والاسم */
  const invoiceNumber = unreverseInvoiceNumber(x.invoiceNumber.trim()) || undefined;

  const isPaymentDoc = x.documentKind === "RECEIPT" || x.documentKind === "CASH_RECEIPT";

  // ── الفحص الضريبي والمحاسبي ──
  const validation = validateInvoice(
    {
      kind:
        x.documentKind === "TAX_INVOICE" ||
        x.documentKind === "SIMPLIFIED_INVOICE" ||
        x.documentKind === "QUOTATION" ||
        x.documentKind === "PROFORMA" ||
        x.documentKind === "DELIVERY_NOTE" ||
        x.documentKind === "STATEMENT"
          ? x.documentKind
          : "UNKNOWN",
      invoiceNumber,
      sellerVat: x.sellerVatNumber || null,
      buyerVat: x.buyerVatNumber || null,
      subtotalMinor,
      vatMinor,
      totalMinor,
      discountMinor: parseRiyals(x.discountAmount),
      chargesMinor: parseRiyals(x.chargesAmount),
      fieldConfidence: {
        النوع: x.confidence.documentKind,
        المورد: x.confidence.supplierName,
        "رقم الفاتورة": x.confidence.invoiceNumber,
        التاريخ: x.confidence.invoiceDate,
        المبالغ: x.confidence.amounts,
        "الأرقام الضريبية": x.confidence.vatNumbers,
      },
    },
    {
      companyVat: input.companyVat,
      supplierIssuesInvoices: match.supplier?.issuesInvoices,
      supplierContractOnFile: match.supplier?.contractOnFile,
      confidenceThreshold: input.confidenceThreshold,
    },
  );

  // الفواتير وحدها تخضع للفحص الضريبي؛ الإيصال والكشف لهما منطق آخر.
  if (!isPaymentDoc && x.documentKind !== "STATEMENT") {
    findings.push(...validation.findings);
  } else {
    findings.push(...validation.findings.filter((f) => f.code === ISSUE.LOW_CONFIDENCE_FIELD));
  }

  if (input.fileAlreadyUploaded) {
    findings.push({ code: ISSUE.DUPLICATE_FILE, ...ISSUE_TEXT.DUPLICATE_FILE });
  }

  /*
    نوعٌ لم يُعرف يُؤرشف ولا فاتورةَ له: كان من يكتب الرقمَ والمبلغَ بيده يقرأ «أُرشف» والفاتورةُ
    لم تُسجَّل ولا مكانَ يُقال له فيه (وكالة شباك، ٦ ديسمبر ٢٠٢٦). فيُسأل عن النوع قبل الأرشفة.
  */
  if (x.documentKind === "UNKNOWN") {
    findings.push({ code: ISSUE.UNKNOWN_DOCUMENT_KIND, ...ISSUE_TEXT.UNKNOWN_DOCUMENT_KIND });
  }

  /* الرقمُ نفسُه من سنةٍ أخرى بمبلغٍ آخر فاتورةٌ أخرى (`renumbered`) */
  const isThisPaper = (r: RecordedNumber) =>
    sameInvoiceNumber(r.number, invoiceNumber) && !renumbered(r.number, r, { date: invoiceDate, totalMinor });
  const olderWithNumber = [...(input.existingInvoiceNumbers ?? []), ...(input.awaitingFileNumbers ?? [])]
    .find((r) => sameInvoiceNumber(r.number, invoiceNumber) && !isThisPaper(r));
  const completesStatementInvoice = invoiceNumber ? input.awaitingFileNumbers?.find(isThisPaper)?.number : undefined;

  if (!completesStatementInvoice && invoiceNumber && input.existingInvoiceNumbers?.some(isThisPaper)) {
    findings.push({
      code: ISSUE.DUPLICATE_INVOICE,
      ...ISSUE_TEXT.DUPLICATE_INVOICE,
      message: `الفاتورة رقم ${invoiceNumber} مسجّلة مسبقاً لهذا المورد`,
    });
  }

  /* ستُسجَّل فاتورةً جديدة — ويُقال، فيومٌ قُرئ خطأً يُرى قبل أن يصير ديناً ثانياً */
  if (olderWithNumber?.date) {
    findings.push({
      code: ISSUE.LOW_CONFIDENCE_FIELD,
      severity: "WARN",
      message: `للمورّد فاتورة سابقة بالرقم ${olderWithNumber.number} بتاريخ ${formatDay(olderWithNumber.date)} وبمبلغ آخر. تُسجَّل هذه فاتورة جديدة إن كان تاريخها صحيحاً`,
    });
  }

  /*
    ورقةُ طلبٍ قُرئت فاتورة ورقمُها رقمُ طلب (ZED: «S16742» وفواتيرُه «INV/…») — تُمنع قبل أن
    تُقيَّد فتُعدّ التوريدةُ مرّتين حين تصل فاتورتُها. ويُقرّ بها من يراها فاتورةً.
  */
  if (x.documentKind === "TAX_INVOICE" || x.documentKind === "SIMPLIFIED_INVOICE") {
    const notTheirs = notSupplierInvoiceNumber(invoiceNumber, input.statementInvoiceRefs ?? []);
    if (notTheirs) findings.push({ code: ISSUE.NOT_SUPPLIER_INVOICE_NUMBER, severity: "BLOCKER", message: notTheirs });
  }

  /*
    «TPH-…» صيغةُ رقمٍ اختلقه النموذج بثقة ١٫٠٠ من قبل — ولا مورّد يرقّم
    فواتيره باسم المقهى. فيُنبَّه قبل الأرشفة: يُنقل من الورقة لا من القراءة.
  */
  if (invoiceNumber && /^TPH[-_\s]?\d/i.test(invoiceNumber)) {
    findings.push({
      code: ISSUE.LOW_CONFIDENCE_FIELD,
      severity: "WARN",
      message: "رقم الفاتورة بصيغة «TPH-…» — صيغةٌ اختلقها النموذج من قبل. انقله من الورقة نفسها",
    });
  }

  if (!match.supplier) {
    findings.push({
      code: ISSUE.LOW_CONFIDENCE_FIELD,
      severity: "BLOCKER",
      message:
        match.candidates.length > 0
          ? "لم نتعرّف على المورد بثقة كافية — اختره من المرشّحين"
          : "مورد غير مسجّل — أنشئه أولاً مع سجله التجاري وشهادته الضريبية",
    });
  }

  // ── الاسم والمجلد ──
  const amountForName = totalMinor;
  const ext = extensionOf(input.originalFileName);
  let proposedFileName: string | undefined;
  let proposedFolderName: string | undefined;
  let periodMonth: string | undefined;

  if (invoiceDate && amountForName !== undefined) {
    const date = new Date(`${invoiceDate}T00:00:00Z`);

    if (isPaymentDoc) {
      periodMonth = resolveReceiptFiling({ paidAt: date });
      if (x.documentKind === "CASH_RECEIPT") {
        proposedFolderName = SERVICE_FOLDERS.CASH;
        proposedFileName = buildCashFileName({
          date: invoiceDate,
          description: toSlugToken(x.supplierNameEn || x.supplierNameAr || "Cash") || "Cash",
          amountMinor: amountForName,
          extension: ext === "pdf" ? "jpg" : ext,
        });
      } else {
        proposedFolderName = SERVICE_FOLDERS.RECEIPTS;
        const slug = match.supplier?.slug ?? toSlugToken(x.supplierNameEn || x.supplierNameAr);
        if (slug) {
          proposedFileName = buildReceiptFileName({
            date: invoiceDate,
            slug,
            beneficiary: x.beneficiaryName ? toSlugToken(x.beneficiaryName) : undefined,
            amountMinor: amountForName,
            extension: ext,
          });
        }
      }
    } else {
      periodMonth = monthOf(date);
      proposedFolderName = match.supplier?.driveFolderName ?? SERVICE_FOLDERS.OTHER;
      const slug = match.supplier?.slug ?? toSlugToken(x.supplierNameEn || x.supplierNameAr);

      if (x.documentKind === "STATEMENT" && slug) {
        proposedFileName = buildStatementFileName({
          date: invoiceDate,
          slug,
          amountMinor: amountForName,
          extension: ext,
        });
      } else if (slug && invoiceNumber && x.documentKind === "DELIVERY_NOTE") {
        proposedFileName = buildDeliveryNoteFileName({ date: invoiceDate, slug, invoiceNumber, amountMinor: amountForName, extension: ext });
      } else if (slug && invoiceNumber) {
        proposedFileName = buildInvoiceFileName({
          date: invoiceDate,
          slug,
          invoiceNumber,
          amountMinor: amountForName,
          extension: ext,
        });
      }
    }
  } else if (invoiceDate && x.documentKind === "STATEMENT") {
    /*
      الكشف يُقيَّد ولو لم يُقرأ رصيده — هويّته مورّدُه وفترتُه. كان
      الرفع يمنعه ومسار الدرايف يقبله، فيظهر المورّد في «لم يصل كشفه».
    */
    const date = new Date(`${invoiceDate}T00:00:00Z`);
    periodMonth = monthOf(date);
    proposedFolderName = match.supplier?.driveFolderName ?? SERVICE_FOLDERS.OTHER;
    const slug = match.supplier?.slug ?? toSlugToken(x.supplierNameEn || x.supplierNameAr);
    if (slug) {
      proposedFileName = buildStatementFileName({ date: invoiceDate, slug, extension: ext });
    }
  }

  if (!invoiceDate) {
    findings.push({
      code: ISSUE.LOW_CONFIDENCE_FIELD,
      severity: "BLOCKER",
      message: "لم يُقرأ تاريخ المستند — لا يمكن تحديد الشهر بدونه",
    });
  } else if (input.arrivedOn && x.documentKind !== "STATEMENT") {
    /* الكشفُ يصل بعد فترته بأشهرٍ أحياناً — والفاتورةُ لا */
    const doubt = dateDoubt(invoiceDate, input.arrivedOn);
    if (doubt) findings.push({ code: ISSUE.LOW_CONFIDENCE_FIELD, severity: "WARN", message: `${doubt}.` });
  }
  if (amountForName === undefined && x.documentKind !== "STATEMENT") {
    findings.push({
      code: ISSUE.LOW_CONFIDENCE_FIELD,
      severity: "BLOCKER",
      message: "لم يُقرأ المبلغ الإجمالي — لا يمكن تسمية الملف بدونه",
    });
  }

  /*
    لا يُقفَل الزرُّ بلا سببٍ مكتوب: فاتورةٌ لم يُقرأ رقمُها لا يُبنى لها اسم، فكانت
    `canArchive` كاذبةً ولا مانعَ معروض (أوراق الزيتون، ٣ أكتوبر ٢٠٢٦ — رقمٌ مطبوعٌ بلا عنوان
    يتركه النموذج). فيُقال ما ينقص، والحقلُ يُكتب والحكمُ يُعاد.
  */
  if (!proposedFileName && invoiceDate && amountForName !== undefined && !findings.some((f) => f.severity === "BLOCKER")) {
    findings.push({
      code: ISSUE.LOW_CONFIDENCE_FIELD,
      severity: "BLOCKER",
      message: !invoiceNumber && !isPaymentDoc && !isStatement
        ? "لم يُقرأ رقم الفاتورة — اكتبه من الورقة"
        : "لا يُبنى له اسم في الأرشيف — اختر المورّد أو أكمِل الناقص",
    });
  }

  const proposedFolderPath =
    periodMonth && proposedFolderName ? drivePathFor(periodMonth, proposedFolderName) : undefined;

  return {
    documentKind: x.documentKind,
    supplier: match.supplier,
    supplierCandidates: match.candidates,
    invoiceNumber,
    invoiceDate,
    periodMonth,
    subtotalMinor,
    vatMinor,
    totalMinor,
    sellerVat: x.sellerVatNumber || undefined,
    buyerVat: x.buyerVatNumber || undefined,
    beneficiary: x.beneficiaryName || undefined,
    proposedFileName,
    proposedFolderPath,
    proposedFolderName,
    completesStatementInvoice,
    preVatDiscount: settled.discount ?? undefined,
    taxStatus: validation.taxStatus,
    inputVatStatus: validation.inputVatStatus,
    isFixedAsset: validation.isFixedAsset,
    findings,
    lowConfidenceFields: validation.lowConfidenceFields,
    canArchive:
      Boolean(proposedFileName) &&
      Boolean(proposedFolderPath) &&
      !findings.some((f) => f.severity === "BLOCKER"),
    /* تمنعها موانعُ كلُّها ممّا يُقرّ به الإنسان (`OVERRIDABLE_BLOCKERS`) — فتُعتمد بإقراره */
    canArchiveWithAck:
      Boolean(proposedFileName) &&
      Boolean(proposedFolderPath) &&
      findings.some((f) => f.severity === "BLOCKER") &&
      findings.filter((f) => f.severity === "BLOCKER").every((f) => OVERRIDABLE_BLOCKERS.has(f.code)),
  };
}
