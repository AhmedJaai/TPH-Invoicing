/**
 * قائمةُ الدخل الصادقة — «هل ربحتُ هذا الشهر، وكم، وما الذي ينقص الرقم؟».
 *
 *   الإيراد (ما دفعه الزبائن بلا ضريبته) − تكلفةُ المبيعات = مجملُ الربح
 *   مجملُ الربح − المصروفاتُ التشغيليّة = الربح
 *
 * والقاعدةُ الحاكمة: **ربحٌ ينقصه الإيجارُ أو الرواتب ليس ربحاً**. فالرقمُ يُسمّى بما
 * يشمله — «صافي الربح» حين لا ينقصه أساسيّ، و«الربح قبل الإيجار» حين ينقصه، و«غير
 * معروف» حين لا إيرادَ أو لا تكلفة — وكلُّ ناقصٍ باسمه وموضع إكماله.
 *
 * تكلفةُ المبيعات ثلاثُ طرقٍ تُحسَب كلُّها وتُعرَض:
 *   - **بالجرد**: مشتريات + مخزونُ أوّل الشهر − مخزونُ آخره. هي المعتمَدة حيث وُجد عدٌّ
 *     قرب طرفَي الشهر — ما خرج من الرفّ فعلاً، بيعاً وهدراً وفاقداً.
 *   - **بالمشتريات**: ما فُوتِر في الشهر. تُعتمَد حين لا عدّ، ويُقال إنّها ليست تكلفةَ ما بِيع.
 *   - **النظريّة**: الوصفات × ما بِيع. ما كان ينبغي أن يُصرَف — والفرقُ بينها وبين الجرد
 *     هو «الفرق غير المفسَّر»، سطرٌ ظاهر لا رقمٌ مدفون.
 * وكلفةُ فودكس شاهدٌ رابع يُعرَض ولا يدخل.
 *
 * نقيّ: لا قاعدةَ هنا. المال هللاتٌ صحيحة.
 */
import { DAY, countNoun } from "@/lib/arabic";
import { recognizePos } from "@/lib/bank/pos";
import { CATEGORY_LABEL, isTxCategory, type TxCategory } from "@/lib/bank/rules";
import { INVOICE_KIND_LABEL, isOperatingKind, type OperatingKind } from "./invoice-kind";
import type { SalaryAccrual } from "./salary-accrual";
import type { FixedAccrual } from "./fixed-accrual";
import { formatDay } from "@/lib/riyadh-time";

/** أبوابُ المصروف في قائمة الدخل: تصنيفُ حركة البنك، وما جاء بفاتورة (تسويق · ديكور · خدمة — ١٢٧). */
export type OpexCategory = TxCategory | OperatingKind;

export function isOpexCategory(v: string): v is OpexCategory {
  return isTxCategory(v) || isOperatingKind(v);
}

export function opexLabel(category: OpexCategory): string {
  return isTxCategory(category) ? CATEGORY_LABEL[category] : INVOICE_KIND_LABEL[category];
}

export type OpexSource = "BANK" | "INVOICE" | "MANUAL" | "SPREAD" | "OFF_BOOK" | "OWNER_PAID" | "PAYROLL";

export const OPEX_SOURCE_LABEL: Record<OpexSource, string> = {
  BANK: "من كشف البنك",
  INVOICE: "من فاتورة",
  MANUAL: "مسجّل يدوياً",
  SPREAD: "دفعة في الكشف حدّد المالك الشهر أو الأشهر التي تخصّها",
  OFF_BOOK: "خارج كشف البنك، كما أضافه المالك",
  OWNER_PAID: "فواتير مورّدين سدّدتها من مالك، محسوبة بفواتيرها",
  PAYROLL: "من الرواتب، ولم يُدفع بعد",
};

/**
 * ما سدّدتَه للمورّدين من مالك الخاصّ يُخصم من تحويلات الشهر لحسابك.
 *
 * التحويلاتُ لحساب المالك مصروف (أحمد، ١٢ أكتوبر ٢٠٢٦)، وفاتورةُ المورّد مشتريات. فما دُفع
 * منها نقداً لفاتورةٍ مقيَّدة كان يُحسب مرّتين: مصروفاً حين حُوِّل ومشترياتٍ حين قُيِّدت فاتورتُه
 * (أحمد، ٢٢ أكتوبر ٢٠٢٦: «علّم المدفوعة نقداً … ويُخصم من تحويلاتي الشخصية»). ويُخصم المبلغُ
 * كلُّه بضريبته: صافيه في المشتريات وضريبتُه تُستردّ في الإقرار، ولا شيءَ منه مصروف.
 *
 * ولا يُخصم فوق تحويلات الشهر: ما زاد دفعتَه من مالٍ لم يُحسب مصروفاً أصلاً، فلا تكرار فيه.
 */
export function ownerPaidDeduction(transfersMinor: number, ownerPaidMinor: number): { deductMinor: number; beyondMinor: number } {
  const deductMinor = Math.max(0, Math.min(transfersMinor, ownerPaidMinor));
  return { deductMinor, beyondMinor: Math.max(0, ownerPaidMinor - deductMinor) };
}

export interface OpexRow {
  category: OpexCategory;
  label: string;
  amountMinor: number;
  source: OpexSource;
}

/** ما خرج من الحساب ولماذا — يُعرَض ولا يُدفَن. */
export interface ExcludedRow {
  label: string;
  amountMinor: number;
  reason: string;
  /** ضريبةٌ (الأصل)، أو مالٌ محسوبٌ في المشتريات — أعطاه المالكُ موظّفاً ليسدّد فاتورة (084)، أو تجهيزٌ (١٢٩)، أو توزيعُ أرباح (١٣٢). */
  kind?: "TAX" | "PURCHASES" | "ASSETS" | "DIVIDEND";
}

/** ضريبةُ الرسوم مبلغُها هو الضريبة، وتُخصَم في الإقرار (`vat-return.ts`) — ليست مصروفاً. */
export const RECOVERABLE_VAT: ReadonlySet<TxCategory> = new Set<TxCategory>(["POS_VAT", "BANK_VAT"]);

/**
 * أهذا المصروفُ ضريبةَ رسومٍ تُخصم في الإقرار؟ — بابُه، أو المصنِّفُ نفسُه لسطرٍ قُيّد «رسماً».
 *
 * ضريبةُ رسوم الشبكة في صيغة `REFERENCE` (`VS` · `VM` · `VV` · `AV`) كانت تُصنَّف رسماً حتى
 * أُصلح المصنِّف (٦ أكتوبر ٢٠٢٦)، وما قُيّد قبله باقٍ «رسماً» ولا يُعاد تصنيفُه بالكتابة. الإقرارُ
 * يقرؤه بالمصنِّف (`vat-return.service.ts`) فيخصمه، وقائمةُ الدخل كانت تعدّه مصروفاً — الريالُ
 * نفسُه خُصم ضريبةً وحُسب تكلفة. قيس على نسخة الإنتاج: أغسطس ١٥٤٫٢٣ · سبتمبر ١٦٥٫٤٨ · أكتوبر ٩٫٦٠.
 */
export function isRecoverableVat(category: TxCategory, description: string | null | undefined, transactionType?: string | null): boolean {
  if (RECOVERABLE_VAT.has(category)) return true;
  if (category === "BANK_FEE" && isBankVatType(transactionType)) return true;
  return category === "POS_FEE" && recognizePos(description, "DEBIT")?.kind === "POS_VAT";
}

/**
 * نوعُ الحركة في كشف الأهليّ «ضريبة القيمة المضافة» — ضريبةُ رسمٍ بنكيّ مهما قُيّدت.
 *
 * إحدى عشرة حركةً (١٢٫٦٣ ريالاً، مايو–سبتمبر ٢٠٢٦) قُيّدت «رسماً بنكيّاً» بيد إنسان، فلم يخصمها
 * الإقرار وحسبها الربحُ مصروفاً. وكلامُ البنك نفسِه في نوع الحركة يغلب القيدَ هنا: يُقرأ ولا يُكتب.
 */
export function isBankVatType(transactionType: string | null | undefined): boolean {
  return /ضريب[ةه]\s*القيم[ةه]\s*المضاف[ةه]/.test(transactionType ?? "");
}

/** سدادٌ لهيئة الزكاة والضريبة: تسويةُ ضريبةٍ جُمعت من الزبائن، لا مصروفُ تشغيل. */
export function isTaxSettlement(...texts: (string | null | undefined)[]): boolean {
  const text = texts.filter(Boolean).join(" ").replace(/\s+/g, " ").toLowerCase();
  return /zakat,? ?tax and customs|هيئ[ةه] الزكا[ةه]/.test(text);
}

export interface StockCogs {
  minor: number;
  /** يوما العدّ اللذان حُسب بينهما. */
  openingDay: string;
  closingDay: string;
  /** أيّامٌ بين العدّ وطرف الشهر سُدّت بالاستهلاك النظريّ والمشتريات. */
  adjustedDays: number;
  /** أصنافٌ عُدّت في الطرفين (أو لم تكن هنا في أوّلهما بدليل). */
  countedItems: number;
  /** وأصنافٌ فاتها أحدُ العدَّين فقُدّر طرفُها من عدٍّ أسبق (`shelf.ts`) — غائبٌ في لقطةٍ أقدم. */
  estimatedItems?: number;
  /** ثمنُ ما وصل ولم يُعدّ بعد: ما على الرفّ منه آخرَ المدّة ناقصاً ما كان منه أوّلَها — غائبٌ في لقطةٍ أقدم. */
  arrivedMinor?: number;
  /** بسعر آخر الشهر السابق — فهو مخزونُ آخره بالهللة. */
  openingValueMinor: number;
  closingValueMinor: number;
  /**
   * ما في `minor` من فرق السعر على مخزون أوّل الشهر: قيمتُه بسعر آخر السابق ناقصاً قيمتَه بسعر هذا الشهر.
   * غائبٌ في لقطةٍ أقدم (كان الطرفان بسعر الشهر نفسِه).
   */
  repricedMinor?: number;
  /** أصنافٌ عدُّها مشكوكٌ فيه (قفزةٌ لا يفسّرها شراءٌ ولا بيع) — أُخرجت وتُسمّى. */
  suspectItems: string[];
}

/** رقمٌ محاسبيّ للعلم — يُعرض تحت الربح ولا يُطرح منه (الإهلاك). */
export interface PnlMemo { id: string; label: string; amountMinor: number }

export interface PnlInput {
  month: string;
  /** الشهرُ لم ينتهِ بعد. */
  open: boolean;
  revenue: {
    /** ما دفعه الزبائن (نقداً وبطاقةً) بعد المرتجَع، شاملاً الضريبة. */
    paidMinor: number;
    vatMinor: number;
    coveredDays: number;
    expectedDays: number;
  } | null;
  /**
   * مبيعاتٌ خارج فودكس — حوالاتٌ واردة صنّفها صاحبُ المقهى «مبيعات خارج فودكس» (أحمد،
   * ٢٤ أكتوبر ٢٠٢٦: «سبعة جرة» يشتري منّا). بمبلغها كما وصل: أفيها ضريبةٌ أم لا سؤالٌ
   * للمحاسب، فلا يُطرح منها شيءٌ هنا ويُقال ذلك بجانبها. غائبٌ في لقطةٍ أقدم.
   */
  otherSales?: { grossMinor: number; count: number } | null;
  /** «للعلم» تحت الربح — غائبٌ في لقطةٍ أقدم. */
  memos?: PnlMemo[];
  cogs: {
    purchasesMinor: number;
    purchasesInvoices: number;
    /** فواتيرُ لم يُقرأ صافيها — دخلت بإجماليّها. */
    purchasesGrossOnly: number;
    /** `null` لا وصفةَ ولا كلفةَ تكفي. */
    theoreticalMinor: number | null;
    stock: StockCogs | null;
    /** ما اشتُري ولا يقابله صنفُ مخزون (لوحةٌ، ثلاجةٌ، توصيل) — `non-stock.service.ts`. غائبٌ في لقطةٍ أقدم. */
    nonStockMinor?: number;
    /** لماذا لا طريقةَ جرد — يُقال. */
    stockMissing: string | null;
    /** كلفةُ ما صرفه فودكس بحسابه — شاهد. `null` لم يُقرأ الشهرُ كلُّه. */
    foodicsMinor: number | null;
    /** هدرٌ مسجَّل في سجلّنا مقوَّماً. */
    wasteMinor: number;
    /** مشروباتُ الموظّفين بتكلفتها — داخلةٌ في النظريّة؛ تُسمّى لأنّها استهلاكٌ بلا إيراد. */
    staffMinor: number | null;
    /**
     * مشروباتٌ حُضّرت ثمّ أُرجعت بتكلفتها — داخلةٌ في النظريّة منذ ٢٤ أكتوبر ٢٠٢٦ (كانت
     * تُنقصها). تُسمّى لأنّ الرقمَ تغيّر بقرارٍ ويُقال لماذا. غائبٌ في لقطةٍ أقدم.
     */
    returnedMinor?: number | null;
  };
  opex: readonly OpexRow[];
  excluded: readonly ExcludedRow[];
  /** فئاتٌ أقرّ المالكُ أنّها لا تلزم هذا الشهر. */
  declaredNone: readonly TxCategory[];
  /** أيّامٌ بلا كشف بنك — `null` لا كشفَ للشهر. */
  bankGapDays: number | null;
  /**
   * حساباتُ مرافقَ تُحسَب فواتيرُها بشهر استهلاكها ولم تُنسَب فاتورةٌ منها إلى هذا الشهر — لم
   * تُدفع بعدُ أو لم يُحدَّد شهرُها. غائبٌ في لقطةٍ أقدم.
   */
  pendingUtilities?: readonly string[];
  /**
   * رواتبُ ما مضى من شهرٍ لم تُدفع رواتبُه بعد (`salary-accrual.ts`) — مبلغُها سطرٌ في `opex` مصدرُه
   * `PAYROLL`، وهذا بيانُه. غائبٌ لشهرٍ خرجت رواتبُه أو جُمّد.
   */
  salaryAccrual?: SalaryAccrual | null;
  /** ما أُخِّر من إيجار الشهر الجاري واشتراكاته لأيّامه الباقية (`fixed-accrual.ts`). غائبٌ لشهرٍ انتهى. */
  fixedAccrual?: FixedAccrual | null;
}

export type PnlGapId = "NO_REVENUE" | "SALES_DAYS" | "OPEN" | "COGS_IS_PURCHASES" | "RENT" | "SALARY" | "RENT_LUMP" | "UTILITY_PENDING" | "BANK_DAYS" | "NO_BANK";

export interface PnlGap {
  id: PnlGapId;
  label: string;
  /** ما يُكمله وأين. */
  action: string;
  href: string;
}

export type PnlLineKind = "item" | "sub" | "total" | "memo";

export interface PnlLine {
  id: string;
  label: string;
  /** `null` غير معروف — و`note` يقول لماذا. */
  amountMinor: number | null;
  kind: PnlLineKind;
  note?: string;
  /** يُطرَح من المجموع (تكلفةٌ أو مصروف) — للعرض. */
  negative?: boolean;
}

export type CogsMethod = "STOCK" | "PURCHASES";

export interface Pnl {
  month: string;
  revenueMinor: number | null;
  cogsMinor: number | null;
  cogsMethod: CogsMethod | null;
  grossProfitMinor: number | null;
  grossMarginBp: number | null;
  opexMinor: number;
  profitMinor: number | null;
  netMarginBp: number | null;
  /** اسمُ الرقم بما يشمله: «صافي الربح» · «الربح قبل الإيجار» … */
  profitLabel: string;
  /** لا ينقصه أساسيّ، والتكلفةُ بالجرد، والشهرُ انتهى. */
  complete: boolean;
  gaps: PnlGap[];
  lines: PnlLine[];
  /** الجرد − النظريّة − الهدر المسجَّل: ما خرج من الرفّ ولا يفسّره بيعٌ ولا هدرٌ مكتوب. */
  unexplainedMinor: number | null;
  opexByCategory: { category: OpexCategory; label: string; amountMinor: number; sources: OpexSource[] }[];
}

const bp = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part * 10_000) / whole) : null);

export function buildPnl(input: PnlInput): Pnl {
  const { month } = input;
  const gaps: PnlGap[] = [];
  const lines: PnlLine[] = [];

  /* ── الإيراد ── */
  const foodicsNetMinor = input.revenue ? input.revenue.paidMinor - input.revenue.vatMinor : null;
  const other = input.otherSales && input.otherSales.count > 0 ? input.otherSales : null;
  /* فودكس المجهول يجعل الإيرادَ مجهولاً — والمبيعُ خارجه لا يملأ الفراغ */
  const revenueMinor = foodicsNetMinor === null ? null : foodicsNetMinor + (other?.grossMinor ?? 0);
  if (input.revenue === null) {
    gaps.push({ id: "NO_REVENUE", label: "لا مبيعات مقروءة من فودكس لهذا الشهر", action: "زامن فودكس", href: "/money/foodics" });
  } else if (!input.open && input.revenue.coveredDays < input.revenue.expectedDays) {
    const n = input.revenue.expectedDays - input.revenue.coveredDays;
    gaps.push({ id: "SALES_DAYS", label: `${countNoun(n, DAY)} من الشهر بلا مبيعات مقروءة، فالإيراد ناقص إن كان المقهى مفتوحاً فيها`, action: "راجع أيام المبيعات", href: `/finance/sales?month=${month}` });
  }
  if (input.open) gaps.push({ id: "OPEN", label: "الشهر لم ينتهِ بعد، وأرقامه حتى آخر يوم مقروء", action: "تكتمل حين ينتهي الشهر", href: `/finance?month=${month}` });

  if (other) {
    lines.push({ id: "revenue-foodics", label: "مبيعات فودكس: ما دفعه الزبائن دون الضريبة", amountMinor: foodicsNetMinor, kind: "item", note: input.revenue === null ? "لا مبيعات مقروءة" : undefined });
    lines.push({
      id: "revenue-other", label: `مبيعات خارج فودكس: حوالات واردة صنّفتها بيعاً (${other.count})، بمبلغها كما وصل`, amountMinor: other.grossMinor, kind: "item",
      note: "إن كانت فيها ضريبة فهي داخل هذا المبلغ ولم تُطرح. اسأل محاسبك عن معاملتها في الإقرار",
    });
    lines.push({ id: "revenue", label: "الإيراد", amountMinor: revenueMinor, kind: "total", note: input.revenue === null ? "مبيعات فودكس غير مقروءة" : undefined });
  } else {
    lines.push({ id: "revenue", label: "الإيراد: ما دفعه الزبائن دون الضريبة", amountMinor: revenueMinor, kind: "total", note: input.revenue === null ? "لا مبيعات مقروءة" : undefined });
  }

  /* ── تكلفةُ المبيعات ── */
  const c = input.cogs;
  const cogsMethod: CogsMethod | null = c.stock ? "STOCK" : c.purchasesInvoices > 0 ? "PURCHASES" : null;
  const cogsMinor = c.stock ? c.stock.minor : c.purchasesInvoices > 0 ? c.purchasesMinor : null;
  if (cogsMethod === "PURCHASES") {
    gaps.push({
      id: "COGS_IS_PURCHASES",
      label: `التكلفة هنا مشتريات الشهر، لا ما استُهلك منها (${c.stockMissing ?? "لا جرد يفصل المخزون"})`,
      action: "أدخل الجرد", href: "/inventory",
    });
  }
  lines.push({
    id: "cogs",
    label: cogsMethod === "STOCK" ? (input.open ? "تكلفة المبيعات بالجرد (المشتريات + مخزون أول الشهر − المخزون الآن)" : "تكلفة المبيعات بالجرد (المشتريات + مخزون أول الشهر − مخزون آخره)")
      : cogsMethod === "PURCHASES" ? "تكلفة المبيعات = مشتريات الشهر (لا جرد يفصل المخزون)" : "تكلفة المبيعات",
    amountMinor: cogsMinor, kind: "item", negative: true,
    note: cogsMethod === null ? "لا فاتورة مسجّلة ولا جرد" : c.stock
      ? `من جرد ${formatDay(c.stock.openingDay)} إلى جرد ${formatDay(c.stock.closingDay)} · أصنافٌ معدودة: ${c.stock.countedItems}${c.stock.adjustedDays > 0 ? ` · ${countNoun(c.stock.adjustedDays, DAY)} ${input.open ? "لا يغطيها جرد" : "بين الجرد ونهاية الشهر"} قُدّرت بالاستهلاك النظري` : ""}`
      : undefined,
  });
  /* النظريّةُ بسعر الشهر: فرقُ السعر على ما كان على الرفّ قبله ليس صرفاً ولا فاقداً */
  const repricedMinor = c.stock?.repricedMinor ?? 0;
  const unexplainedMinor = c.stock && c.theoreticalMinor !== null ? c.stock.minor - repricedMinor - c.theoreticalMinor - c.wasteMinor - (c.nonStockMinor ?? 0) : null;
  if (c.stock) {
    lines.push({ id: "cogs-theoretical", label: "منها ما تفسّره الوصفات (الاستهلاك النظري)", amountMinor: c.theoreticalMinor, kind: "sub", note: c.theoreticalMinor === null ? "لا وصفات ولا تكلفة" : undefined });
    lines.push({ id: "cogs-waste", label: "والهدر المسجّل", amountMinor: c.wasteMinor, kind: "sub" });
    if (repricedMinor !== 0) lines.push({ id: "cogs-repriced", label: "وفرق السعر على مخزون أول الشهر", amountMinor: repricedMinor, kind: "sub", note: "ما كان على الرف أول الشهر يُحسب بسعره في آخر الشهر السابق، لا بسعر هذا الشهر" });
    /* لوحةٌ أو ثلاجةٌ ليست هدراً: تُقال باسمها قبل أن يُقال «غير مفسَّر» */
    if (c.nonStockMinor) lines.push({ id: "cogs-nonstock", label: "ومشتريات لا يقيسها الجرد (توصيل، وأصناف لم تُجرد بعد، وما لم تُقرأ بنوده أو يُحدَّد نوعه)", amountMinor: c.nonStockMinor, kind: "sub" });
    lines.push({
      id: "cogs-unexplained",
      /* السالبُ ليس ربحاً: صُرف نظريّاً أكثر ممّا خرج من الرفّ — خطأُ بياناتٍ يُسمّى */
      label: unexplainedMinor !== null && unexplainedMinor < 0
        ? "الوصفات تقول إن المستهلك أكثر مما خرج من الرف. ربما هناك فاتورة لم تُسجَّل، أو وصفة أكبر من الواقع، أو جرد خاطئ"
        : "والباقي فرق غير مفسَّر. ربما هدر لم يُسجَّل، أو وصفة أصغر من الواقع، أو مستلزمات بلا وصفة",
      amountMinor: unexplainedMinor, kind: "sub",
    });
  }

  const grossProfitMinor = revenueMinor !== null && cogsMinor !== null ? revenueMinor - cogsMinor : null;
  lines.push({ id: "gross", label: "مجمل الربح", amountMinor: grossProfitMinor, kind: "total", note: grossProfitMinor === null ? "يحتاج إلى إيراد وتكلفة" : undefined });

  /* ── المصروفاتُ التشغيليّة ── */
  const byCategory = new Map<OpexCategory, { amountMinor: number; sources: Set<OpexSource> }>();
  for (const row of input.opex) {
    const acc = byCategory.get(row.category) ?? { amountMinor: 0, sources: new Set<OpexSource>() };
    acc.amountMinor += row.amountMinor;
    acc.sources.add(row.source);
    byCategory.set(row.category, acc);
  }
  const opexByCategory = [...byCategory]
    .map(([category, v]) => ({ category, label: opexLabel(category), amountMinor: v.amountMinor, sources: [...v.sources] }))
    .sort((a, b) => b.amountMinor - a.amountMinor);
  const opexMinor = opexByCategory.reduce((s, x) => s + x.amountMinor, 0);

  const accrual = input.salaryAccrual ?? null;
  const held = (category: OpexCategory) => input.fixedAccrual?.heldByCategory[category] ?? 0;
  /* رواتبُ أوّلِ يومٍ من الشهر معروفةٌ وإن لم يمضِ منها شيء */
  const has = (category: TxCategory) => (byCategory.get(category)?.amountMinor ?? 0) > 0 || input.declaredNone.includes(category) || held(category) > 0 || (category === "SALARY" && accrual !== null);
  const essentials: { category: TxCategory; id: PnlGapId; name: string }[] = [
    { category: "RENT", id: "RENT", name: "الإيجار" },
    { category: "SALARY", id: "SALARY", name: "الرواتب" },
  ];
  const missingEssentials = essentials.filter((e) => !has(e.category));
  for (const e of missingEssentials) {
    gaps.push({
      id: e.id,
      label: `لا ${e.name === "الإيجار" ? "إيجار" : "رواتب"} مسجّلة لهذا الشهر، لا في الكشف ولا فيما أضفته`,
      action: `أدخل ${e.name}`, href: `/finance/inputs?month=${month}&category=${e.category}`,
    });
  }
  const pendingUtilities = input.pendingUtilities ?? [];
  if (pendingUtilities.length > 0) {
    gaps.push({
      id: "UTILITY_PENDING",
      label: `${pendingUtilities.length > 2 ? `فواتير ${pendingUtilities.length} حسابات مرافق` : `فاتورة ${pendingUtilities.join(" و")}`} لهذا الشهر لم تُدفع بعد أو لم يُحدَّد شهرُها، فمرافقه ناقصة هنا`,
      action: "حدّد شهر دفعات المرافق", href: "/finance/inputs#utilities",
    });
  }
  /* إيجارٌ خرج من الكشف دفعةً ولم يُقَل كم شهراً يغطّي: شهرُه يحمله كلَّه وجيرانُه بلا إيجار */
  const rentLump = input.opex.filter((o) => o.category === "RENT" && o.source === "BANK").reduce((s, o) => s + o.amountMinor, 0);
  if (rentLump > 0) {
    gaps.push({
      id: "RENT_LUMP",
      label: "الإيجار هنا دفعة من الكشف بكامل مبلغها. إن كانت تغطي عدة أشهر فهذا الشهر يتحمّلها وحده",
      action: "حدّد كم شهراً تغطي", href: `/finance/inputs?month=${month}&category=RENT`,
    });
  }
  if (input.bankGapDays === null) gaps.push({ id: "NO_BANK", label: "لا كشف بنك لهذا الشهر، فمصروفاته من الكشف لا تظهر", action: "استورد كشفاً", href: "/bank#import" });
  else if (input.bankGapDays > 0 && !input.open) gaps.push({ id: "BANK_DAYS", label: `${countNoun(input.bankGapDays, DAY)} بلا كشف بنك، وما خرج فيها غير معروف`, action: "استورد كشفاً", href: "/bank#import" });

  for (const x of opexByCategory) {
    lines.push({
      id: `op-${x.category}`, label: x.label, amountMinor: x.amountMinor, kind: "item", negative: true,
      note: input.fixedAccrual && held(x.category) > 0 ? fixedNote(input.fixedAccrual)
        : x.sources.some((s) => s === "SPREAD" || s === "OFF_BOOK") ? "تشمل ما أضفته بنفسك"
        : x.sources.includes("PAYROLL") && accrual ? accrualNote(accrual) : undefined,
    });
  }
  for (const e of missingEssentials) {
    lines.push({ id: `op-${e.category}`, label: CATEGORY_LABEL[e.category], amountMinor: null, kind: "item", negative: true, note: "لا شيء مسجّل: القيمة غير معروفة، لا صفر" });
  }
  if (pendingUtilities.length > 0) {
    lines.push({ id: "op-UTILITY-PENDING", label: "مرافق هذا الشهر (فاتورة لم تُنسب إليه)", amountMinor: null, kind: "item", negative: true, note: "لم تُدفع أو لم يُحدَّد شهرها: القيمة غير معروفة، لا صفر" });
  }
  lines.push({ id: "opex", label: "مجموع المصروفات التشغيلية المعروفة", amountMinor: opexMinor, kind: "item", negative: true });

  /* ── الربح واسمُه ── */
  const profitMinor = grossProfitMinor !== null ? grossProfitMinor - opexMinor : null;
  const before = [...missingEssentials.map((e) => e.name), ...(pendingUtilities.length > 0 ? ["مرافق الشهر"] : [])];
  const otherGaps = gaps.some((g) => g.id === "SALES_DAYS" || g.id === "BANK_DAYS" || g.id === "NO_BANK" || g.id === "RENT_LUMP");
  const complete = profitMinor !== null && before.length === 0 && !otherGaps && !input.open && cogsMethod === "STOCK";
  /* في الشهر الجاري يُقال إنّ الرواتب طُرحت: كان الاسمُ «قبل الرواتب» إلى يوم صرفها */
  const afterSalaries = input.open && accrual !== null;
  let profitLabel = profitMinor === null ? "الربح"
    : before.length > 0 ? `${afterSalaries ? "الربح بعد الرواتب وقبل" : "الربح قبل"} ${before.join(" و")}`
    : afterSalaries ? "صافي الربح بعد الرواتب" : "صافي الربح";
  if (profitMinor !== null) {
    if (otherGaps) profitLabel += " — غير مكتمل";
    else if (cogsMethod === "PURCHASES") profitLabel += " — بتكلفة المشتريات";
    if (input.open) profitLabel += " — حتى اليوم";
  }
  lines.push({ id: "profit", label: profitLabel, amountMinor: profitMinor, kind: "total", note: profitMinor === null ? "يحتاج إلى إيراد وتكلفة" : undefined });

  /*
    ── للعلم: الإهلاك ──
    أصولُ الافتتاح دُفعت من رأس المال، فإهلاكُها رقمٌ محاسبيّ لا يُنقص الربحَ الفعليّ (أحمد، ٢٤ نوفمبر
    ٢٠٢٦: «can be an accounting figure shown below … but not deducted»). يُعرض وما بعده، ولا يمسّ الربح.
  */
  const memos = input.memos ?? [];
  if (memos.length > 0) {
    for (const m of memos) lines.push({ id: m.id, label: `${m.label} (للعلم، لا يُطرح)`, amountMinor: m.amountMinor, kind: "memo" });
    const memoTotal = memos.reduce((s, m) => s + m.amountMinor, 0);
    lines.push({ id: "profit-after-memos", label: "الربح بعد الإهلاك (رقم محاسبي)", amountMinor: profitMinor === null ? null : profitMinor - memoTotal, kind: "memo" });
  }

  /* ── للعلم: ما ليس مصروفاً ── */
  const excludedMinor = input.excluded.filter((x) => x.kind === undefined || x.kind === "TAX").reduce((s, x) => s + x.amountMinor, 0);
  if (excludedMinor > 0) lines.push({ id: "excluded", label: "ضريبة سُدّدت أو تُخصم في الإقرار، وليست مصروفاً", amountMinor: excludedMinor, kind: "memo" });
  const viaStaffMinor = input.excluded.filter((x) => x.kind === "PURCHASES").reduce((s, x) => s + x.amountMinor, 0);
  const assetsMinor = input.excluded.filter((x) => x.kind === "ASSETS").reduce((s, x) => s + x.amountMinor, 0);
  if (assetsMinor > 0) lines.push({ id: "excluded-assets", label: "تجهيزات اشتُريت هذا الشهر وتبقى سنوات، فلا تُطرح من الربح", amountMinor: assetsMinor, kind: "memo" });
  const dividendMinor = input.excluded.filter((x) => x.kind === "DIVIDEND").reduce((s, x) => s + x.amountMinor, 0);
  if (dividendMinor > 0) lines.push({ id: "excluded-dividend", label: "أرباح وزّعتها على نفسك هذا الشهر، تخرج من البنك ولا تُطرح من الربح", amountMinor: dividendMinor, kind: "memo" });
  if (viaStaffMinor > 0) lines.push({ id: "excluded-purchases", label: "مبالغ أعطيتها موظفين ليسددوا فواتير مورّدين، محسوبة في المشتريات لا في المصروفات", amountMinor: viaStaffMinor, kind: "memo" });
  if (c.staffMinor !== null && c.staffMinor > 0) lines.push({ id: "staff-drinks", label: "مشروبات الموظفين بتكلفتها، وهي داخلة في تكلفة المبيعات", amountMinor: c.staffMinor, kind: "memo" });
  if (c.returnedMinor != null && c.returnedMinor > 0) lines.push({ id: "returned-after-prep", label: "مشروبات أُرجعت وقال الكاشير إن مكوّناتها هُدرت، بتكلفتها: داخلة في تكلفة المبيعات وتُعدّ هدراً", amountMinor: c.returnedMinor, kind: "memo" });

  return {
    month,
    revenueMinor, cogsMinor, cogsMethod, grossProfitMinor,
    grossMarginBp: grossProfitMinor !== null && revenueMinor !== null ? bp(grossProfitMinor, revenueMinor) : null,
    opexMinor, profitMinor,
    netMarginBp: profitMinor !== null && revenueMinor !== null ? bp(profitMinor, revenueMinor) : null,
    profitLabel, complete, gaps, lines, unexplainedMinor, opexByCategory,
  };
}

/** «رواتب 21 يوماً من 31، ولم تُدفع بعد» — من أين جاء رقمُ الرواتب قبل صرفها. */
export function accrualNote(a: SalaryAccrual): string {
  return a.days < a.monthDays
    ? `منها رواتب ما مضى من الشهر (${countNoun(a.days, DAY)} من ${a.monthDays})، ولم تُدفع بعد`
    : "منها رواتب الشهر التي لم تُدفع بعد";
}

/** «نصيب 22 يوماً من 31» — لماذا الإيجارُ هنا أقلُّ من إيجار الشهر. */
export function fixedNote(a: FixedAccrual): string {
  return `نصيب ما مضى من الشهر (${countNoun(a.days, DAY)} من ${a.monthDays})، وباقيه مع أيامه`;
}

/** أشهرُ إقرارٍ من `from` إلى `to` شاملةً. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number);
  for (let guard = 0; guard < 240; guard++) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    if (key > to) break;
    out.push(key);
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return out;
}

/**
 * حصّةُ شهرٍ من مبلغٍ يُوزَّع على أشهر بالتساوي — والباقي من القسمة في الشهر الأخير،
 * فمجموعُ الحصص هو المبلغُ بالهللة. `0` لشهرٍ خارج المدى.
 */
export function spreadShare(amountMinor: number, from: string, to: string, month: string, days?: { fromDay: string; toDay: string } | null): number {
  if (days) return daySpreadShare(amountMinor, days.fromDay, days.toDay, month);
  const months = monthsBetween(from, to);
  const index = months.indexOf(month);
  if (index < 0) return 0;
  const each = Math.floor(amountMinor / months.length);
  return index === months.length - 1 ? amountMinor - each * (months.length - 1) : each;
}

const DAY_MS = 86_400_000;
const dayIndex = (iso: string) => Math.round(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / DAY_MS);

/**
 * حصّةُ شهرٍ من دفعةٍ تغطّي **من يومٍ إلى يوم** (الطرفان داخلان) — بأيّامه منها.
 *
 * بالتقريب التراكميّ: حصّةُ الشهر = تقريبُ (المبلغ × أيّامِ ما انتهى بنهايته ÷ الأيّام كلّها) ناقصاً
 * تقريبَ ما قبله. فمجموعُ الحصص هو المبلغُ بالهللة، ولا يتراكم كسرٌ في شهرٍ أخير.
 * والمقامُ والبسطُ أعدادٌ صحيحة؛ القسمةُ وحدها تُقرَّب (`Math.round` على الموجب).
 */
export function daySpreadShare(amountMinor: number, fromDay: string, toDay: string, month: string): number {
  const start = dayIndex(fromDay);
  const end = dayIndex(toDay);
  const total = end - start + 1;
  if (total <= 0) return 0;
  const [y, m] = month.split("-").map(Number);
  const monthStart = Math.round(Date.UTC(y, m - 1, 1) / DAY_MS);
  const monthEnd = Math.round(Date.UTC(y, m, 0) / DAY_MS);
  const lo = Math.max(start, monthStart);
  const hi = Math.min(end, monthEnd);
  if (hi < lo) return 0;
  const cum = (lastDay: number) => Math.round((amountMinor * (lastDay - start + 1)) / total);
  return cum(hi) - (lo === start ? 0 : cum(lo - 1));
}
