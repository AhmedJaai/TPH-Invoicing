/**
 * أهذا المستندُ فاتورةٌ مقيَّدةٌ من قبل؟ — السؤالُ قبل كلّ قيدٍ آليّ.
 *
 * القاعدةُ تمنع (المورّد، الرقم) مكرَّراً حرفاً بحرف (`invoice_supplier_number_year_uniq`)،
 * لكنّ الرقم نفسه يُقرأ بصيغٍ: «INV-2026-05297» و«INV/2026/05297» و«inv 2026 05297».
 * فيُقارَن بمفتاحٍ لا يعرف الفواصل ولا حالة الحروف. ونسخةٌ رقمُها لم يُقرأ
 * كما قُرئ في أختها تُعرف بيومها ومبلغها معاً — فتُترك للإنسان ولا تُقيَّد.
 */
import { latinDigits } from "./digits";
import { renumbered, unreverseInvoiceNumber } from "./invoice-number";
import { readingSuspicions, type SuspicionFacts } from "./extraction/suspicion";
import { formatDay } from "./riyadh-time";

export interface RecordedInvoice {
  id: string;
  supplierId: string;
  invoiceNumber: string;
  /** YYYY-MM-DD */
  invoiceDate: string | null;
  totalMinor: number | null;
}

export type InvoiceTwin =
  | { kind: "same-number"; invoice: RecordedInvoice }
  | { kind: "same-day-and-total"; invoice: RecordedInvoice };

/**
 * الرقمُ بلا فواصل ولا حالة حروف — «INV/2026/05297» و«inv-2026-05297» واحد،
 * و«٠٥٢٩٧» هو «05297». والأصفارُ البادئة تبقى (انظر `invoice-number.ts`).
 */
export function invoiceNumberKey(n: string): string {
  return latinDigits(unreverseInvoiceNumber(n.normalize("NFKC").trim())).replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
}

export function findInvoiceTwin(
  recorded: readonly RecordedInvoice[],
  candidate: { supplierId: string; invoiceNumber: string | null; invoiceDate: string | null; totalMinor: number | null },
): InvoiceTwin | null {
  const mine = recorded.filter((r) => r.supplierId === candidate.supplierId);
  const key = candidate.invoiceNumber ? invoiceNumberKey(candidate.invoiceNumber) : "";
  if (key) {
    const paper = { date: candidate.invoiceDate, totalMinor: candidate.totalMinor };
    const hit = mine.find((r) => invoiceNumberKey(r.invoiceNumber) === key && !renumbered(r.invoiceNumber, { date: r.invoiceDate, totalMinor: r.totalMinor }, paper));
    if (hit) return { kind: "same-number", invoice: hit };
  }
  if (candidate.invoiceDate && candidate.totalMinor !== null) {
    const hit = mine.find((r) => r.invoiceDate === candidate.invoiceDate && r.totalMinor === candidate.totalMinor);
    if (hit) return { kind: "same-day-and-total", invoice: hit };
  }
  return null;
}

/**
 * أيُقيَّد هذا المستندُ فاتورةً **آلياً**؟ — بابٌ واحد لكلّ مسارٍ يقيّد بلا إنسان
 * (طابورُ الأرشفة، مزامنةُ الدرايف). كانت المزامنةُ تسأل `canCreateInvoice` وحده:
 * فاتورةُ بيعٍ أو فاتورةٌ لغيرنا صارت ديناً، ورقمٌ بصيغةٍ ثانية صار فاتورةً ثانية.
 *
 * يُرجع الأسباب — والفراغُ «يُقيَّد».
 */
export function autoRecordRefusal(input: {
  blockers: readonly { message: string }[];
  supplier: { id: string; nameAr: string };
  recorded: readonly RecordedInvoice[];
  invoiceNumber: string | null;
  invoiceDate: string | null;
  totalMinor: number | null;
  /** ما في القراءة غيرَ ذلك — به تُفحَص (`extraction/suspicion.ts`) */
  reading?: Omit<SuspicionFacts, "invoiceNumber" | "invoiceDate" | "supplierNumbers" | "totalMinor">;
}): string[] {
  if (input.blockers.length > 0) return input.blockers.map((b) => b.message);
  /*
    «المورّدُ المعروف» مَن قُيِّدت له فاتورةٌ من قبل. أوّلُ فاتورةٍ من اسمٍ
    جديد تُقيَّد بيد — «سبعة جرة» عميلٌ سُجّل مورّداً، وكادت تُقيَّد عليه
    فاتورةُ بيعٍ مشترياتٍ بـ١٬١٠٠ ريال.
  */
  if (!input.recorded.some((r) => r.supplierId === input.supplier.id)) {
    return [`${input.supplier.nameAr}: لم تُسجَّل له فاتورة من قبل، وأول فاتورة من مورّد جديد تُسجَّل يدوياً`];
  }
  const twin = findInvoiceTwin(input.recorded, {
    supplierId: input.supplier.id, invoiceNumber: input.invoiceNumber, invoiceDate: input.invoiceDate, totalMinor: input.totalMinor,
  });
  if (twin) return [twinReason(twin)];
  /* الرقمُ نفسُه من سنةٍ أخرى: ترقيمٌ جديد أو يومٌ قُرئ خطأً — يفصل فيه إنسانٌ والورقةُ أمامه */
  const key = input.invoiceNumber ? invoiceNumberKey(input.invoiceNumber) : "";
  const older = key ? input.recorded.find((r) => r.supplierId === input.supplier.id && invoiceNumberKey(r.invoiceNumber) === key) : undefined;
  if (older) {
    return [`الرقم ${older.invoiceNumber} مسجّل لفاتورة أخرى من ${input.supplier.nameAr}${older.invoiceDate ? ` بتاريخ ${formatDay(older.invoiceDate)}` : ""}. إن بدأ المورّد ترقيمه من جديد فسجّلها بيدك`];
  }
  return readingSuspicions({
    ...input.reading,
    invoiceNumber: input.invoiceNumber,
    invoiceDate: input.invoiceDate,
    totalMinor: input.totalMinor,
    supplierNumbers: supplierNumbers(input.recorded, input.supplier.id),
  });
}

/** أرقامُ فواتير المورّد من الأقدم إلى الأحدث — آخرُها أحدثُ صيغةٍ له. */
export function supplierNumbers(recorded: readonly RecordedInvoice[], supplierId: string): string[] {
  return recorded.filter((r) => r.supplierId === supplierId)
    .sort((a, b) => (a.invoiceDate ?? "").localeCompare(b.invoiceDate ?? ""))
    .map((r) => r.invoiceNumber);
}

/** الجملةُ التي تُقال تحت المستند حين يُترك لأنّه يشبه مقيَّداً. */
export function twinReason(t: InvoiceTwin): string {
  return t.kind === "same-number"
    ? `نسخة من الفاتورة ${t.invoice.invoiceNumber} المسجّلة. ارفضها ولا تسجّلها`
    : `يشبه الفاتورة ${t.invoice.invoiceNumber} المسجّلة (التاريخ والمبلغ نفسهما)، فافتحه وقرّر`;
}
