/**
 * ما يمنع قراءةً من أن تُقيَّد **وحدها** — وإن استقام حسابُها.
 *
 * مراجعةُ ٤٦٥ فاتورةً بالعين (ديسمبر ٢٠٢٦): أكثرُ ما دخل خطأً يُكشَف بلا ذكاء — بنودٌ لا
 * توافق الفاتورة، ورقمٌ ليس رقماً («SAR135»، السجلُّ التجاريّ، «3» عند مورّدٍ أرقامُه
 * طويلة)، وتاريخٌ بسنةٍ خاطئة أو يومٍ وشهرٍ مقلوبين. لا يُصحَّح شيء ولا يُرفَض: يُسأل
 * الإنسانُ عن الخانة بعينها. دالّةٌ خالصة.
 */
import { formatRiyalsDisplay, parseRiyals, TOTAL_ROUNDING_TOLERANCE_MINOR } from "@/lib/money";
import { unreverseInvoiceNumber } from "@/lib/invoice-number";
import { sumLineTotals } from "./auto-archive";

/** أقدمُ من هذا عن يوم وصول الورقة يُسأل عنه — سنةٌ خاطئة أو يومٌ وشهرٌ مقلوبان. */
export const STALE_DAYS = 150;
/** كم رقماً سابقاً للمورّد قبل أن تُعدّ صيغتُه معروفة. */
const KNOWN_AFTER = 5;

export interface SuspicionFacts {
  invoiceNumber: string | null;
  /** YYYY-MM-DD */
  invoiceDate: string | null;
  /** أرقامُ فواتير هذا المورّد المقيَّدة */
  supplierNumbers: readonly string[];
  /** يومُ وصول الورقة (YYYY-MM-DD) */
  arrivedOn?: string | null;
  /** أرقامُنا نحن (السجلّ والرقم الضريبيّ) — ليست رقمَ فاتورة */
  ownIds?: readonly string[];
  subtotalMinor?: number | null;
  totalMinor?: number | null;
  discountMinor?: number | null;
  chargesMinor?: number | null;
  /** مجموعُ أسطر البنود كما قُرئت — `null` إن غاب أحدُها */
  linesTotalMinor?: number | null;
}

const key = (n: string) => n.replace(/[^\p{L}\p{N}]/gu, "").toUpperCase();

/** بادئةُ الحروف («CIV» · «SI») — فارغةٌ إن بدأ الرقمُ برقم. */
const prefix = (n: string) => key(n).match(/^\p{L}+/u)?.[0] ?? "";

function numberDoubt(n: string, history: readonly string[], ownIds: readonly string[]): string | null {
  const k = key(n);
  if (ownIds.some((id) => key(id) === k)) return `رقم الفاتورة «${n}» هو رقمنا نحن لا رقمُ فاتورة`;
  if (/(SAR|ريال|BOTTLE)/i.test(n)) return `«${n}» لا يشبه رقم فاتورة (مبلغٌ أو كمّيّة)`;
  if (history.length < KNOWN_AFTER) return null;
  const lengths = history.map((h) => key(h).length).sort((a, b) => a - b);
  const typical = lengths[Math.floor(lengths.length / 2)];
  if (typical >= 4 && k.length * 2 < typical) return `رقم الفاتورة «${n}» أقصرُ بكثير من أرقام هذا المورّد`;
  const usual = prefix(history[history.length - 1]);
  if (usual.length >= 2 && history.filter((h) => prefix(h) === usual).length * 10 >= history.length * 9 && prefix(n) !== usual) {
    return `أرقامُ هذا المورّد تبدأ بـ«${usual}» وهذا «${n}»`;
  }
  return null;
}

export function readingSuspicions(f: SuspicionFacts): string[] {
  const out: string[] = [];

  if (f.invoiceNumber) {
    /* «0059-SI» هو «SI-0059» مقلوباً بالاتّجاه — يُعدَل قبل الحكم */
    const doubt = numberDoubt(unreverseInvoiceNumber(f.invoiceNumber), f.supplierNumbers.map(unreverseInvoiceNumber), f.ownIds ?? []);
    if (doubt) out.push(doubt);
  }

  if (f.invoiceDate && f.arrivedOn) {
    const days = Math.round((Date.parse(f.arrivedOn) - Date.parse(f.invoiceDate)) / 86_400_000);
    if (days < 0) out.push(`تاريخ الفاتورة ${f.invoiceDate} بعد يوم وصولها`);
    else if (days > STALE_DAYS) out.push(`تاريخ الفاتورة ${f.invoiceDate} أقدمُ من وصولها بأشهر — راجع السنة واليوم والشهر`);
  }

  const lines = f.linesTotalMinor;
  if (lines != null && f.totalMinor != null) {
    const disc = f.discountMinor ?? 0;
    const charges = f.chargesMinor ?? 0;
    /* البنودُ صافيةٌ أو شاملة، قبل الخصم أو بعده، وبلا الرسوم أو بها */
    const heads = [f.subtotalMinor, f.totalMinor].filter((v): v is number => v != null)
      .flatMap((v) => [v, v + disc, v - charges]);
    if (!heads.some((h) => Math.abs(h - lines) <= TOTAL_ROUNDING_TOLERANCE_MINOR)) {
      out.push(`مجموع البنود ${formatRiyalsDisplay(lines)} لا يوافق الفاتورة — راجع البنود`);
    }
  }
  return out;
}

/** ما في القراءة ممّا يُفحَص غيرَ الرقم والتاريخ — بابٌ واحد للمزامنة والطابور ولوح المراجعة. */
export function suspicionFactsOfRead(x: {
  subtotalAmount?: string | null;
  discountAmount?: string | null;
  chargesAmount?: string | null;
  lines?: readonly { lineTotal?: string | null }[] | null;
}): Pick<SuspicionFacts, "subtotalMinor" | "discountMinor" | "chargesMinor" | "linesTotalMinor"> {
  return {
    subtotalMinor: parseRiyals(x.subtotalAmount ?? ""),
    discountMinor: parseRiyals(x.discountAmount ?? ""),
    chargesMinor: parseRiyals(x.chargesAmount ?? ""),
    linesTotalMinor: sumLineTotals(Array.isArray(x.lines) ? x.lines : null, parseRiyals),
  };
}
