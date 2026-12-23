/**
 * لماذا يختلف كشفُ المورّد عن سجلاتنا؟ — القيدُ الواحد الذي يساوي الفرق.
 *
 * كان الفرقُ رقماً وحده حين تطابق كلُّ أسطر الكشف (٢٣ ديسمبر ٢٠٢٦، مرّتان في يوم): لوريفا ينقصنا ٢٥٣ ولا فاتورةَ
 * ناقصة — دفعةٌ «من حساب المالك» لم تقع؛ وأفال يزيدنا ٨٨٠٫٠٤ — فاتورةٌ أُعيد إصدارُها برقمٍ آخر فقُيّدت الاثنتان.
 * والفرقُ نفسُه هو الدليل: مبلغٌ يساويه بالريال، ولا يساويه غيرُه.
 *
 * ولا يُسمّى سببٌ إلّا واحداً: مبلغان يساويان الفرق سؤالٌ لا جواب، فلا يُقال شيء.
 */
import { TOTAL_ROUNDING_TOLERANCE_MINOR, formatRiyalsDisplay } from "@/lib/money";
import { daysBetween, formatDay } from "@/lib/riyadh-time";
import { PAYMENT_METHOD_LABEL } from "@/lib/statement-payments";

/** المصحَّحةُ تصدر بعد أصلها بأيّام — فوقها توريدٌ آخر. */
export const REISSUE_WINDOW_DAYS = 14;

export interface WhyPayment {
  paymentId: string;
  day: string;
  amountMinor: number;
  method: string;
  inBank: boolean;
  invoices: { invoiceId: string; invoiceNumber: string }[];
}

export interface WhyInvoice {
  invoiceId: string;
  invoiceNumber: string;
  day: string;
  totalMinor: number;
  /** إشعاراتٌ دائنة قُيّدت عليها — المصحَّحةُ تساوي ما بقي بعدها */
  creditedMinor: number;
  /** ذكرها كشفٌ من كشوف المورّد، هذا أو غيره */
  inStatement: boolean;
}

export type GapCause =
  | { kind: "PAYMENT"; payment: WhyPayment }
  | { kind: "INVOICE"; invoice: WhyInvoice; reissuedAs: WhyInvoice | null };

const same = (a: number, b: number) => Math.abs(a - b) <= TOTAL_ROUNDING_TOLERANCE_MINOR;
const only = <T,>(xs: readonly T[]): T | null => (xs.length === 1 ? xs[0] : null);

/** فاتورةٌ في كشفه صدرت بعد `old` بأيّامٍ وتساوي ما بقي منها — بديلتُها على الأرجح. */
export function reissueOf(old: WhyInvoice, listed: readonly WhyInvoice[]): WhyInvoice | null {
  if (old.inStatement) return null;
  return only(listed.filter((n) => {
    const later = daysBetween(old.day, n.day);
    return n.invoiceId !== old.invoiceId && later >= 0 && later <= REISSUE_WINDOW_DAYS
      && (n.totalMinor === old.totalMinor || (old.creditedMinor > 0 && n.totalMinor === old.totalMinor - old.creditedMinor));
  }));
}

/** `gapMinor` = ما في سجلاتنا − ما في كشفه. */
export function explainGap(gapMinor: number, payments: readonly WhyPayment[], invoices: readonly WhyInvoice[]): GapCause | null {
  if (Math.abs(gapMinor) <= TOTAL_ROUNDING_TOLERANCE_MINOR) return null;
  if (gapMinor < 0) {
    const equal = payments.filter((p) => same(p.amountMinor, -gapMinor));
    /* ما لا حركةَ له في البنك أولى بالسؤال: الحوالةُ خرجت يقيناً */
    const payment = only(equal.filter((p) => !p.inBank)) ?? only(equal);
    return payment ? { kind: "PAYMENT", payment } : null;
  }
  const absent = invoices.filter((i) => !i.inStatement);
  const invoice = only(absent.filter((i) => same(i.totalMinor, gapMinor) || same(i.totalMinor - i.creditedMinor, gapMinor)));
  return invoice ? { kind: "INVOICE", invoice, reissuedAs: reissueOf(invoice, invoices.filter((i) => i.inStatement)) } : null;
}

export function gapCauseLine(c: GapCause): string {
  if (c.kind === "PAYMENT") {
    const p = c.payment;
    const on = p.invoices.length === 1 ? ` على فاتورة ${p.invoices[0].invoiceNumber}` : "";
    const what = `الفرق يساوي دفعة ${formatRiyalsDisplay(p.amountMinor)} ${PAYMENT_METHOD_LABEL[p.method] ?? ""} يوم ${formatDay(p.day)}${on}`;
    return p.inBank
      ? `${what}. خرجت من البنك ولم يحسبها في كشفه، فأرسل له إيصالها.`
      : `${what}، ولا حركة لها في كشف البنك. إن لم تدفعها فألغِها من صفحة الفاتورة، وإن دفعتها فأرسل له إيصالها.`;
  }
  /* بعد إشعارٍ دائن يصير الفرقُ ما بقي منها — فيُقال الرقمان وإلّا بدا «يساوي» خطأً */
  const left = c.invoice.creditedMinor > 0 ? ` (بقي منها ${formatRiyalsDisplay(c.invoice.totalMinor - c.invoice.creditedMinor)} بعد إشعار دائن)` : "";
  const what = `الفرق يساوي فاتورة ${c.invoice.invoiceNumber} بمبلغ ${formatRiyalsDisplay(c.invoice.totalMinor)}${left} يوم ${formatDay(c.invoice.day)}، وليست في كشفه`;
  return c.reissuedAs
    ? `${what}. وفي كشفه ${c.reissuedAs.invoiceNumber} بمبلغ ${formatRiyalsDisplay(c.reissuedAs.totalMinor)} يوم ${formatDay(c.reissuedAs.day)}، فالأرجح أنها صدرت بدلاً عنها والشراء واحد. اسأله، ثم احذف القيد القديم.`
    : `${what}. اسأله هل ألغاها، أو أرسلها له ليحسبها.`;
}
