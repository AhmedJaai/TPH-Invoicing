/**
 * مخطّطٌ لكل نوع مستند.
 *
 * كان مخطّطٌ واحد ضخم يُطلَب لكلّ شيء: حقول الفاتورة، وأرصدة الكشف،
 * وسطوره، واسم المستفيد في الإيصال — ثلاثون حقلاً يُطلَب من النموذج أن
 * يفكّر فيها كلّها وهو يقرأ فاتورة فيها ستّة.
 *
 * وهذا يُضعف الدقّة من وجهين: يُشتّت انتباه النموذج، ويجعل الحقل
 * الفارغ غامضاً — أفارغٌ لأنّه غير موجود، أم لأنّه لم يُقرأ؟
 *
 * فصار المسار على مرحلتين: **يُصنَّف المستند أوّلاً**، ثمّ يُطلَب مخطّط
 * نوعه وحده. والتصنيف رخيص لأنّه سؤالٌ واحد.
 */
import { normalizeDocumentDate } from "@/lib/document-date";
import { z } from "zod";
import {
  DOCUMENT_KINDS, askedLineSchema, confidenceScore, extractionSchema, moneyString, statementLineSchema,
  type ExtractionResult,
} from "./schema";
import { linesFromCells, solveReading, tidyMoney, tidyStatement } from "./solve-reading";

export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

/** المرحلة الأولى: ما هذا المستند، وممّن؟ — والبائعُ يُسأل عنه ليُستحضَر ما نعرفه عنه (`supplier-memory.ts`) */
export const classifierSchema = z.object({
  documentKind: z.enum(DOCUMENT_KINDS).describe("نوع المستند"),
  confidence: confidenceScore.describe("ثقتك في التصنيف بين 0 و 1"),
  reason: z.string().describe("لماذا صنّفته هكذا، بجملة قصيرة"),
  supplierNameAr: z.string().describe("اسم البائع بالعربية كما ورد، أو فارغ").default(""),
  supplierNameEn: z.string().describe("اسم البائع بالإنجليزية كما ورد، أو فارغ").default(""),
  sellerVatNumber: z.string().describe("الرقم الضريبي للبائع، ١٥ رقماً، أو فارغ").default(""),
});

const partiesShape = {
  supplierNameAr: z.string().describe("اسم المورد بالعربية كما ورد، أو فارغ"),
  supplierNameEn: z.string().describe("اسم المورد بالإنجليزية كما ورد، أو فارغ"),
  sellerVatNumber: z.string().describe("الرقم الضريبي للبائع، ١٥ رقماً، أو فارغ"),
  sellerCrNumber: z.string().describe("السجل التجاري للبائع، أو فارغ"),
};

const confidenceShape = {
  confidence: z
    .object({
      supplierName: confidenceScore,
      invoiceNumber: confidenceScore,
      invoiceDate: confidenceScore,
      amounts: confidenceScore,
      vatNumbers: confidenceScore,
    })
    .describe("ثقتك في كل مجموعة بين 0 و 1. كن صادقاً: الحقل غير الواضح ثقته منخفضة."),
  notes: z.string().describe("ملاحظة قصيرة عن أي غموض أو تلف، أو فارغ"),
};

const askedLines = z.array(askedLineSchema).describe(
  "بنود الفاتورة، صفّاً صفّاً، كلُّ خانةٍ من عمودها. لا تُدخل صفوف المجاميع ولا الخصم العام، ولا بنداً ملغىً أو مشطوباً. فارغة إن لم تُقرأ",
);

/** الفاتورة الضريبية والمبسّطة — ولا يُسأل عن أرصدة كشفٍ ولا سطوره. */
export const invoiceExtractionSchema = z.object({
  ...partiesShape,
  buyerNameAr: z.string().describe("اسم المشتري كما ورد، أو فارغ"),
  buyerVatNumber: z.string().describe("الرقم الضريبي للمشتري، ١٥ رقماً، أو فارغ"),
  invoiceNumber: z.string().describe("رقم الفاتورة كما ورد، أو فارغ"),
  invoiceDate: z.string().describe("تاريخ الفاتورة YYYY-MM-DD ميلادية، أو فارغ"),
  subtotalAmount: moneyString.describe("صافي المبلغ الخاضع للضريبة بعد الخصم الذي يخفض الوعاء، كما هو مطبوع"),
  vatAmount: moneyString.describe("مبلغ ضريبة القيمة المضافة كما هو مطبوع"),
  discountAmount: moneyString.describe("الخصم على مستوى الفاتورة كما هو مطبوع، أو فارغ إذا لا يوجد"),
  chargesAmount: moneyString.describe("رسوم بعد الضريبة غير داخلة في الصافي (توصيل أو شحن أو خدمة) كما هي مطبوعة، أو فارغ إذا لا يوجد. ولا تُنقل إلى البنود"),
  totalAmount: moneyString.describe("المبلغ النهائي المستحق أو المدفوع بعد الخصم، كما هو مطبوع"),
  tableColumns: z.string().describe("عناوين أعمدة جدول البنود كما طُبعت بترتيبها، مفصولةً بـ« | »، أو فارغ إن لا جدول"),
  lines: askedLines,
  ...confidenceShape,
});

/** كشف حساب المورّد — ولا يُسأل عن بنود فاتورة ولا مشترٍ. */
export const statementExtractionSchema = z.object({
  ...partiesShape,
  statementDate: z.string().describe("تاريخ الكشف YYYY-MM-DD، أو فارغ"),
  /*
    ولا يُسأل عن فترة الكشف.

    كانت `periodStart` و`periodEnd` تُطلَبان من النموذج ثمّ يُسقطهما
    `widen()` — فلا تصلان `extractionSchema` ولا القاعدة. والفترة
    تُشتقّ من تواريخ الأسطر عمداً لا من قولٍ في رأس الكشف: كشفُ أوراق
    الزيتون كان تراكمياً (مايو–أغسطس) فأنتج ما قاله رأسُه ستّاً وثلاثين
    فاتورةً «مفقودة» كذباً.

    وسؤالُ النموذج عمّا يُطرَح جوابُه ليس حياداً: يُشتّت انتباهه عمّا
    يُقرأ فعلاً، ويُوهم قارئ الشيفرة أنّ الحقل مستعمَل.
  */
  openingBalance: moneyString.describe("الرصيد الافتتاحي"),
  closingBalance: moneyString.describe("الرصيد الختامي"),
  statementLines: z
    .array(statementLineSchema)
    .describe("سطور الكشف كما وردت. انسخ ولا تحسب مجموعاً ولا رصيداً."),
  ...confidenceShape,
});

/** إيصال التحويل — المستفيد فيه يخالف اسم المورّد غالباً. */
export const receiptExtractionSchema = z.object({
  beneficiaryName: z.string().describe("اسم المستفيد كما ورد في الإيصال"),
  /*
    ولا يُسأل عن حساب المستفيد ولا عن اسم المحوِّل — اليوم.

    كلاهما كان يُطلَب ثمّ يُسقطه `widen()`، فلا يبلغ القاعدة ولا يقرؤه
    أحد. وحسابُ المستفيد **دليلٌ قاطع** على الجهة — أقوى من الاسم بكثير،
    وهو ما تقوم عليه ذاكرة المستفيدين. فإن أُريد فالطريق أن يُضاف إلى
    المخطّط المشترك ويُوصَل بـ`counterparty_evidence`، لا أن يُسأل عنه
    ويُرمى. وحتى ذلك الحين لا يُسأل: السؤالُ عمّا يُطرَح جوابُه يُشتّت
    النموذج ويُوهم القارئ أنّ الحقل مستعمَل.
  */
  referenceNumber: z.string().describe("رقم العملية أو المرجع، أو فارغ"),
  transferDate: z.string().describe("تاريخ التحويل YYYY-MM-DD، أو فارغ"),
  totalAmount: moneyString.describe("المبلغ المحوَّل"),
  ...confidenceShape,
});

/**
 * أيّ مخطّط لأيّ نوع.
 *
 * وعرض السعر والمبدئية تُقرآن بمخطّط الفاتورة: شكلهما شكلها، والفرق
 * أنّهما لا تُقيَّدان — وذلك حكمٌ يُتَّخذ بعد القراءة لا قبلها.
 */
export function schemaFor(kind: DocumentKind) {
  switch (kind) {
    case "STATEMENT":
      return statementExtractionSchema;
    case "RECEIPT":
    case "CASH_RECEIPT":
      return receiptExtractionSchema;
    default:
      return invoiceExtractionSchema;
  }
}

/** حين يتعذّر التصنيف: المخطّطُ الجامع، وبنودُه بخاناتها كما في الفاتورة. */
export const unclassifiedExtractionSchema = extractionSchema.extend({ lines: askedLines });

/** أيُقرأ هذا النوع ببنودٍ؟ — له تُكبَّر الصورة ويُستحضَر المورّد. وما لم يُصنَّف قد يكون فاتورة. */
export function hasInvoiceLines(kind: DocumentKind | null): boolean {
  return kind === null || schemaFor(kind) === invoiceExtractionSchema;
}

/** عدد الحقول المطلوبة لكل نوع — يُبيّن كم اختصر التخصيص. */
export function fieldCount(kind: DocumentKind): number {
  return Object.keys(schemaFor(kind).shape).length;
}

/* ─────────────── من المخطّط الضيّق إلى النتيجة الكاملة ─────────────── */

/**
 * حقولٌ **لا وجود لها في هذا النوع** — لا حقولٌ لم تُقرأ.
 *
 * وهذا هو الفرق الذي بُني عليه التخصيص كلّه: الحقل الفارغ في المخطّط
 * الواحد الضخم غامض — أفارغٌ لأنّ المستند لا يحمله، أم لأنّ النموذج لم
 * يقرأه؟ وبعد التخصيص صار الجواب معلوماً بالبناء: ما لم يُسأل عنه
 * أصلاً غيرُ موجود في هذا النوع، وما سُئل عنه وعاد فارغاً لم يُقرأ.
 *
 * ويُحفَظ هذا في `notes` كي لا يضيع بعد التوسيع.
 */
export function absentFieldsFor(kind: DocumentKind): string[] {
  const asked = new Set(Object.keys(schemaFor(kind).shape));
  const all = [
    "supplierNameAr", "supplierNameEn", "sellerVatNumber", "sellerCrNumber",
    "buyerNameAr", "buyerVatNumber", "invoiceNumber", "invoiceDate",
    "subtotalAmount", "vatAmount", "discountAmount", "chargesAmount", "totalAmount", "beneficiaryName",
    "lines", "openingBalance", "closingBalance", "statementLines",
  ];
  return all.filter((f) => !asked.has(f));
}

/**
 * يوسّع النتيجة الضيّقة إلى شكل `ExtractionResult` الكامل.
 *
 * والغرض أن يبقى ما بعده — `pipeline.ts` وما يليه — بلا تغيير: هو
 * يقرأ شكلاً واحداً، والتخصيص شأنُ الاستخراج وحده.
 *
 * ولا يخترع شيئاً: ما لم يُسأل عنه يبقى فارغاً، ويُذكَر أنّه لم يُسأل.
 */
/**
 * أسماءٌ يسمّيها النوعُ بلغته ثمّ يترجمها `widen` إلى الحقل المشترك.
 *
 * فالكشف يسمّي تاريخه `statementDate`، والإيصال `transferDate`، وكلاهما
 * يصير `invoiceDate`. وهذه ليست حقولاً ضائعة — لها مترجم. وما ليس فيها
 * ولا في المخطّط المشترك **يُسأل عنه ثمّ يُطرَح**، وذلك ما يمنعه اختبار
 * التكافؤ.
 */
export const NARROW_ALIASES = ["statementDate", "transferDate", "referenceNumber"] as const;

/**
 * يُسأل عنه لأثره في القراءة لا لجوابه: عناوينُ الأعمدة تُكتب **قبل** البنود، فيعرف
 * النموذجُ أين كلُّ خانةٍ قبل أن ينقلها. ولا مكان لها في النتيجة.
 */
export const SCAFFOLD_FIELDS = ["tableColumns"] as const;

export function widen(
  kind: DocumentKind,
  narrow: Record<string, unknown>,
  classifierConfidence: number,
): Record<string, unknown> {
  const str = (k: string): string => {
    const v = narrow[k];
    return typeof v === "string" ? v : "";
  };
  const arr = (k: string): unknown[] => (Array.isArray(narrow[k]) ? (narrow[k] as unknown[]) : []);
  const conf = (narrow.confidence ?? {}) as Record<string, number>;

  const absent = absentFieldsFor(kind);
  const note = str("notes");

  return {
    documentKind: kind,
    supplierNameAr: str("supplierNameAr"),
    supplierNameEn: str("supplierNameEn"),
    sellerVatNumber: str("sellerVatNumber"),
    sellerCrNumber: str("sellerCrNumber"),
    buyerNameAr: str("buyerNameAr"),
    buyerVatNumber: str("buyerVatNumber"),
    invoiceNumber: str("invoiceNumber") || str("referenceNumber"),
    /* الإيصال يسمّي تاريخه `transferDate`، والكشف `statementDate` */
    /*
      والتاريخُ يُوحَّد هنا مرّةً لكلّ مستهلك: النموذجُ يعيد ما على الورقة
      («13/09/2026»)، والقيدُ يطلب `YYYY-MM-DD` — فكان التاريخُ المقروء
      يُرمى ولا تُقيَّد الفاتورة. وما لا يُفهَم يبقى فارغاً: مجهولٌ لا مخمَّن.
    */
    invoiceDate: normalizeDocumentDate(str("invoiceDate") || str("transferDate") || str("statementDate")) ?? "",
    subtotalAmount: tidyMoney(str("subtotalAmount")),
    vatAmount: tidyMoney(str("vatAmount")),
    discountAmount: tidyMoney(str("discountAmount")),
    chargesAmount: tidyMoney(str("chargesAmount")),
    totalAmount: tidyMoney(str("totalAmount")),
    beneficiaryName: str("beneficiaryName"),
    lines: linesFromCells(arr("lines")),
    ...tidyStatement(str("openingBalance"), str("closingBalance"), arr("statementLines")),
    confidence: {
      /* ثقة التصنيف من المرحلة الأولى — لا يخمّنها مخطّطُ النوع */
      documentKind: classifierConfidence,
      supplierName: conf.supplierName ?? 0,
      invoiceNumber: conf.invoiceNumber ?? 0,
      invoiceDate: conf.invoiceDate ?? 0,
      amounts: conf.amounts ?? 0,
      vatNumbers: conf.vatNumbers ?? 0,
    },
    notes:
      absent.length === 0
        ? note
        : [note, `حقولٌ لا يحملها هذا النوع فلم تُطلَب: ${absent.join("، ")}`]
            .filter(Boolean)
            .join(" · "),
  };
}

/**
 * جوابُ النموذج إلى نتيجةٍ كاملة محسومة البنود — بابٌ واحد لكلّ مزوّدٍ يسأل بمخطّط النوع.
 * يرمي إن خالف الشكلَ الجامع (كما كان `extractionSchema.parse`).
 */
export function readingFrom(kind: DocumentKind | null, narrow: Record<string, unknown>, classifierConfidence: number): ExtractionResult {
  const wide = kind
    ? widen(kind, narrow, classifierConfidence)
    : { ...narrow, lines: linesFromCells(Array.isArray(narrow.lines) ? narrow.lines : []) };
  return solveReading(extractionSchema.parse(wide));
}
