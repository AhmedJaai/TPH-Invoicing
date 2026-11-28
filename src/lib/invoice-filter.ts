/**
 * مُرشِّحات قائمة الفواتير.
 *
 * كان التنبيه يقول «٦٥ فاتورة ينقصها ركن» ثمّ يرسل إلى صفحة عامّة يبحث
 * فيها المستخدم من جديد — وهذا نقضٌ لمعنى التنبيه. فصار لكل حالة رابطٌ
 * يفتح **تلك الفواتير بعينها**.
 *
 * والمُرشِّحات هنا دوالّ خالصة تُبنى منها الروابط وتُقرأ منها، فلا
 * يُكتب اسم مُرشِّح في مكانين ويُنسى أحدهما.
 */
import { DAY, countNoun } from "./arabic";
import { formatRiyals, parseRiyals } from "./money";

export type TaxFilter = "VALID" | "INVALID" | "UNKNOWN" | "NOT_APPLICABLE";
/**
 * `OPEN` = ما بقي عليه أكثر من هللة، مسدَّداً جزئياً كان أو لم يُسدَّد.
 * وكان «المستحقّ عليك» يفتح `UNPAID` (لا تخصيص أصلاً) فتسقط منه الفواتير
 * المسدَّدة جزئياً — رقمٌ في التنقّل غيرُ الرقم في الرئيسية.
 */
export type PaidFilter = "OPEN" | "UNPAID" | "PARTIAL" | "PAID";

export interface InvoiceFilters {
  month?: string;
  supplier?: string;
  tax?: TaxFilter;
  paid?: PaidFilter;
  /** فواتير بلا بنود مقروءة */
  noLines?: boolean;
  /** قُيِّدت من سطر كشف المورّد ولا ملفَّ لها عندنا — اطلبها من المورّد أو ابحث عنها (057) */
  noFile?: boolean;
  /** مضى على استحقاقها أكثر من الحدّ */
  overdue?: boolean;
  /** فيها ضريبةٌ مقروءة — «معرّضة للضياع» ما فيه ضريبة وحده */
  withVat?: boolean;
  /** فوق حدّ الرسملة — «أصلٌ ثابت» كما وسمها الفحصُ عند القيد */
  fixedAsset?: boolean;
  /**
   * بحثٌ في **كلّ** الفواتير لا في الصفحة المعروضة: اسمُ المورّد، ورقمُ
   * الفاتورة، والمبلغ. كان البحثُ يرشّح الأربعين المعروضة وحدها، فمن كتب
   * مبلغَ فاتورةٍ في الصفحة الخامسة قيل له «لا نتيجة».
   */
  q?: string;
  /** الترتيب — الأحدثُ افتراضاً */
  sort?: InvoiceSort;
  page: number;
}

export type InvoiceSort = "oldest" | "amount" | "remaining";
const SORT_VALUES: readonly string[] = ["oldest", "amount", "remaining"];
export const SORT_LABEL: Record<InvoiceSort | "newest", string> = {
  newest: "الأحدث أولاً",
  oldest: "الأقدم أولاً",
  amount: "الأكبر مبلغاً",
  remaining: "الأكبر متبقياً",
};
const MAX_QUERY = 80;

export const OVERDUE_DAYS = 60;
export const PAGE_SIZE = 40;

const TAX_VALUES: readonly string[] = ["VALID", "INVALID", "UNKNOWN", "NOT_APPLICABLE"];
const PAID_VALUES: readonly string[] = ["OPEN", "UNPAID", "PARTIAL", "PAID"];
const MONTH_RE = /^\d{4}-\d{2}$/;

export function parseFilters(raw: Record<string, string | undefined>): InvoiceFilters {
  const page = Number(raw.page);
  return {
    month: raw.month && MONTH_RE.test(raw.month) ? raw.month : undefined,
    supplier: raw.supplier?.trim() || undefined,
    tax: TAX_VALUES.includes(raw.tax ?? "") ? (raw.tax as TaxFilter) : undefined,
    paid: PAID_VALUES.includes(raw.paid ?? "") ? (raw.paid as PaidFilter) : undefined,
    noLines: raw.noLines === "1",
    noFile: raw.noFile === "1",
    overdue: raw.overdue === "1",
    withVat: raw.withVat === "1",
    fixedAsset: raw.asset === "1",
    q: raw.q?.trim().slice(0, MAX_QUERY) || undefined,
    sort: SORT_VALUES.includes(raw.sort ?? "") ? (raw.sort as InvoiceSort) : undefined,
    page: Number.isFinite(page) && page > 0 ? Math.floor(page) : 1,
  };
}

/** يبني رابطاً بتعديلٍ على المُرشِّحات القائمة. الصفحة تعود إلى الأولى. */
export function linkTo(
  current: InvoiceFilters,
  patch: Partial<InvoiceFilters>,
  base = "/purchases/invoices",
): string {
  const next = { ...current, ...patch };
  const params = new URLSearchParams();

  if (next.month) params.set("month", next.month);
  if (next.supplier) params.set("supplier", next.supplier);
  if (next.tax) params.set("tax", next.tax);
  if (next.paid) params.set("paid", next.paid);
  if (next.noLines) params.set("noLines", "1");
  if (next.noFile) params.set("noFile", "1");
  if (next.overdue) params.set("overdue", "1");
  if (next.withVat) params.set("withVat", "1");
  if (next.fixedAsset) params.set("asset", "1");
  if (next.q) params.set("q", next.q);
  if (next.sort) params.set("sort", next.sort);

  const page = patch.page ?? 1;
  if (page > 1) params.set("page", String(page));

  const q = params.toString();
  return q ? `${base}?${q}` : base;
}

/** هل من مُرشِّح فعّال؟ يُستعمل لعرض زرّ «امسح الترشيح». */
export function hasFilters(f: InvoiceFilters): boolean {
  return Boolean(f.month || f.supplier || f.tax || f.paid || f.noLines || f.noFile || f.overdue || f.withVat || f.fixedAsset || f.q);
}

export const TAX_LABEL: Record<TaxFilter, string> = {
  VALID: "بياناتها الضريبية مكتملة",
  INVALID: "بياناتها الضريبية ناقصة",
  UNKNOWN: "لم تُقرأ ضريبتها",
  NOT_APPLICABLE: "لا تُسجَّل فاتورةً",
};

export const PAID_LABEL: Record<PaidFilter, string> = {
  OPEN: "عليها رصيد",
  UNPAID: "غير مسدّدة",
  PARTIAL: "مسدّدة جزئياً",
  PAID: "مسدّدة",
};

/**
 * وصف ما يُعرَض الآن، بجملةٍ تُقرأ.
 *
 * العنوان «الفواتير» فوق قائمةٍ مُرشَّحة يخدع — فيقال ما الذي يُعرض.
 */
export function describe(f: InvoiceFilters, supplierName?: string | null, monthLabel?: (m: string) => string): string {
  const parts: string[] = [];
  /* قائمةٌ مرشَّحةٌ بمورّد كانت تقول «كل الفواتير» فوق فواتير مورّدٍ واحد */
  if (f.supplier) parts.push(`من ${supplierName ?? f.supplier}`);
  if (f.tax) parts.push(TAX_LABEL[f.tax]);
  if (f.paid) parts.push(PAID_LABEL[f.paid]);
  if (f.overdue) parts.push(`مضى على استحقاقها ${countNoun(OVERDUE_DAYS, DAY)}`);
  if (f.noLines) parts.push("بلا بنود مقروءة");
  if (f.noFile) parts.push("من كشف المورّد بلا ملف");
  if (f.withVat) parts.push("فيها ضريبة");
  if (f.fixedAsset) parts.push("أصول ثابتة (فوق حد الرسملة)");
  if (f.month) parts.push(`في ${monthLabel ? monthLabel(f.month) : f.month}`);
  if (f.q) parts.push(`تطابق «${f.q}»`);
  return parts.length === 0 ? "كل الفواتير" : parts.join(" · ");
}

/**
 * المبلغُ في نصّ البحث — «303.6» و«1,500.75» و«١٥٠٠» تُقرأ هللات،
 * فيُطابَق الإجماليّ أو المتبقّي **بالضبط**. وما ليس مبلغاً يُردّ `null`
 * فيُبحث به في الاسم والرقم وحدهما.
 */
export function queryAmountMinor(q: string | undefined): number | null {
  if (!q) return null;
  const minor = parseRiyals(q);
  return minor !== null && minor > 0 ? minor : null;
}

export interface FilterChip {
  key: string;
  label: string;
  /** الرابطُ نفسُه بلا هذا المرشِّح */
  removeHref: string;
}

/**
 * المرشِّحاتُ الفعّالة رقاقاتٍ تُزال كلٌّ بضغطة — كما في سجلّ البنك.
 * كان الإلغاءُ «أزل التصفية» كلَّها، فمن أراد أن يرفع الشهرَ ويبقي
 * المورّدَ بدأ من جديد.
 */
export function filterChips(
  f: InvoiceFilters,
  supplierName?: string | null,
  monthLabel?: (m: string) => string,
): FilterChip[] {
  const chips: FilterChip[] = [];
  const add = (key: string, label: string, patch: Partial<InvoiceFilters>) =>
    chips.push({ key, label, removeHref: linkTo(f, patch) });
  if (f.q) {
    const minor = queryAmountMinor(f.q);
    add("q", minor !== null ? `المبلغ ${formatRiyals(minor)}` : `«${f.q}»`, { q: undefined });
  }
  if (f.supplier) add("supplier", supplierName ?? f.supplier, { supplier: undefined });
  if (f.month) add("month", monthLabel ? monthLabel(f.month) : f.month, { month: undefined });
  if (f.paid) add("paid", PAID_LABEL[f.paid], { paid: undefined });
  if (f.tax) add("tax", TAX_LABEL[f.tax], { tax: undefined });
  if (f.overdue) add("overdue", `متأخرة أكثر من ${OVERDUE_DAYS} يوماً`, { overdue: false });
  if (f.noLines) add("noLines", "بلا بنود", { noLines: false });
  if (f.noFile) add("noFile", "من الكشف بلا ملف", { noFile: false });
  if (f.withVat) add("withVat", "فيها ضريبة", { withVat: false });
  if (f.fixedAsset) add("asset", "أصول ثابتة", { fixedAsset: false });
  return chips;
}
