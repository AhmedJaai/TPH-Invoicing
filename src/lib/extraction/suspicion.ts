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
import { formatDay } from "@/lib/riyadh-time";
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
  /** بنودٌ لم يستقم حسابُها من خاناتها المطبوعة (`line-solver.ts` ← `PRINTED`) — كمّيّتُها تدخل الجرد خطأً */
  unsolvedLines?: readonly string[];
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

/** أيوافق مجموعُ البنود رأسَ الفاتورة؟ — صافيةً أو شاملة، قبل الخصم أو بعده، وبلا الرسوم أو بها. */
export function linesFitInvoice(
  linesMinor: number, head: Pick<SuspicionFacts, "subtotalMinor" | "totalMinor" | "discountMinor" | "chargesMinor">,
): boolean {
  const disc = head.discountMinor ?? 0;
  const charges = head.chargesMinor ?? 0;
  return [head.subtotalMinor, head.totalMinor].filter((v): v is number => v != null)
    .flatMap((v) => [v, v + disc, v - charges])
    .some((h) => Math.abs(h - linesMinor) <= TOTAL_ROUNDING_TOLERANCE_MINOR);
}

/** ورقةٌ تصل عادةً في هذا المدى من يومها — فسنةٌ تضعها فيه أرجحُ من سنةٍ تُبعدها عنه. */
const USUAL_ARRIVAL_DAYS = 45;

/**
 * اليومُ والشهرُ نفساهما بالسنة التي توافق وصول الورقة — أو `null` إن لم توافق سنة. القارئُ يُخطئ
 * السنة وحدها (نادك مرّتين: ٢٠٢٥ مكان ٢٠٢٦)، وفي يناير يطبعها المورّدُ نفسُه بالسنة الماضية.
 */
export function likelyYear(date: string, arrivedOn: string): string | null {
  const y = Number(arrivedOn.slice(0, 4));
  return [y, y - 1].map((v) => `${v}${date.slice(4)}`).find((d) => {
    const age = Math.round((Date.parse(arrivedOn) - Date.parse(d)) / 86_400_000);
    return d !== date && age >= 0 && age <= USUAL_ARRIVAL_DAYS;
  }) ?? null;
}

/** أيُسأل عن تاريخ الفاتورة؟ — بعد وصولها، أو أقدمُ منه بأشهر؛ ومعه التاريخُ الأرجح إن كانت السنةُ وحدها خطأً. */
export function dateDoubt(date: string, arrivedOn: string): string | null {
  const days = Math.round((Date.parse(arrivedOn) - Date.parse(date)) / 86_400_000);
  if (days >= 0 && days <= STALE_DAYS) return null;
  const likely = likelyYear(date, arrivedOn);
  const what = days < 0 ? `تاريخ الفاتورة ${formatDay(date)} بعد يوم وصولها` : `تاريخ الفاتورة ${formatDay(date)} أقدم من وصولها بأشهر`;
  return likely ? `${what}. الأرجح أنه ${formatDay(likely)}، فراجع السنة على الورقة` : `${what}. راجع السنة واليوم والشهر على الورقة`;
}

export function readingSuspicions(f: SuspicionFacts): string[] {
  const out: string[] = [];

  if (f.invoiceNumber) {
    /* «0059-SI» هو «SI-0059» مقلوباً بالاتّجاه — يُعدَل قبل الحكم */
    const doubt = numberDoubt(unreverseInvoiceNumber(f.invoiceNumber), f.supplierNumbers.map(unreverseInvoiceNumber), f.ownIds ?? []);
    if (doubt) out.push(doubt);
  }

  if (f.invoiceDate && f.arrivedOn) {
    const doubt = dateDoubt(f.invoiceDate, f.arrivedOn);
    if (doubt) out.push(doubt);
  }

  /* المجموعُ قد يصحّ والكمّيّةُ خطأ: سطرٌ واحد لم يُحسَم يُسأل عنه باسمه */
  const unsolved = f.unsolvedLines ?? [];
  if (unsolved.length > 0) {
    const names = unsolved.slice(0, 2).map((n) => `«${n.trim().slice(0, 30) || "بلا اسم"}»`).join(" و");
    out.push(`لا يستقيم حساب ${names}${unsolved.length > 2 ? " وغيرهما" : ""} — راجع الكمّيّة والسعر`);
  }

  const lines = f.linesTotalMinor;
  if (lines != null && f.totalMinor != null) {
    if (!linesFitInvoice(lines, f)) {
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
  lines?: readonly { lineTotal?: string | null; description?: string | null; check?: string | null }[] | null;
}): Pick<SuspicionFacts, "subtotalMinor" | "discountMinor" | "chargesMinor" | "linesTotalMinor" | "unsolvedLines"> {
  return {
    subtotalMinor: parseRiyals(x.subtotalAmount ?? ""),
    discountMinor: parseRiyals(x.discountAmount ?? ""),
    chargesMinor: parseRiyals(x.chargesAmount ?? ""),
    linesTotalMinor: sumLineTotals(Array.isArray(x.lines) ? x.lines : null, parseRiyals),
    unsolvedLines: (Array.isArray(x.lines) ? x.lines : []).filter((l) => l.check === "PRINTED").map((l) => l.description ?? ""),
  };
}
