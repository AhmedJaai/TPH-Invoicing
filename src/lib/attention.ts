import type { MonthWarning } from "./finance/course-words";
import {
  BLOCKER, DAY, DOCUMENT, INVOICE, ITEM, PAYMENT, PAYMENT_RECORD, PRODUCT, SUPPLIER, TRANSACTION, TRANSFER, countNoun, countNounGen, type NounForms, EMPLOYEE, MONTH, COMPLAINT, MESSAGE, ORDER,
MORNING, ALERT, RECIPE, STOCK_COUNT } from "./arabic";
import { OVERDUE_DAYS } from "./invoice-filter";
import type { Capability } from "./permissions";
import type { StaleFoodicsCost } from "./inventory/foodics-cost";
import { pastEmptyWords, type PastEmpty } from "./inventory/past-empty";
import type { PriceMove } from "./purchase-alerts";
import { formatDay, formatMonth, formatWeekday } from "./riyadh-time";
import { settlementDeadlines } from "./payroll/settlement";
import { formatRiyalsDisplay } from "./money";
import { vatInsideGross } from "./vat";
import { schemeLabel } from "./bank/pos-watch";
import type { BankOverCause, UnusualScheme } from "./foodics/takings";
import { txHref } from "@/lib/inspector";
import { invoiceHref } from "./invoice-profile";
import { driftLine, driftMagnitude } from "./month-seal";
import { mainSegments, type Trend } from "./growth/trend";
import type { Measured } from "./growth/experiment";
import { VERDICT_LABEL, causeOf, headline, latestLine } from "./growth/words";
import type { MarketCompare } from "./market/compare";
import { marketVerdict } from "./market/words";
import { gapCauseLine, type GapCause } from "./statement-why";

/** «رقم» لما تغيّر من أرقام الشهر المقفل. */
const FIGURE: NounForms = { one: "رقم واحد", two: "رقمان", few: "أرقام", many: "رقماً" };

/** «وثيقة» لما له تاريخُ انتهاء — غيرُ «مستند» الفواتير والكشوف. */
const TASK: NounForms = { one: "مهمّة", two: "مهمّتان", few: "مهامّ", many: "مهمّةً" };
const EXPERIMENT: NounForms = { one: "تجربة", two: "تجربتان", few: "تجارب", many: "تجربةً" };
const PAPER: NounForms = { one: "وثيقة", two: "وثيقتان", few: "وثائق", many: "وثيقةً" };

/** بعد كم يوماً من آخر كشفٍ يصير وقوفُه بنداً — الكشفُ يُستورَد أسبوعيّاً. */
export const BANK_STALE_DAYS = 7;
/**
 * ما يحتاج انتباهك.
 *
 * السؤال الذي يفتح صاحب المقهى التطبيق لأجله ليس «ما السجلات الموجودة؟»
 * بل «ماذا أفعل اليوم؟». وكانت الاستثناءات موزّعة على ست صفحات: التدقيق
 * والدفعات والسداد والكشوف والإقفال واللوحة — فلا يراها إلا من فتّش عنها.
 *
 * هنا تُجمع في مكان واحد، مرتّبةً بالأهمّ، ولكلٍّ منها **مكانٌ يُعالَج فيه**.
 * والبند بلا خطوة تالية ليس تنبيهاً بل شكوى.
 *
 * دالة خالصة: تأخذ حقائق وتُرجع بنوداً.
 */

export type AttentionSeverity = "CRITICAL" | "HIGH" | "MEDIUM" | "OPPORTUNITY";

export type AttentionArea =
  | "SALES" | "INVOICES" | "VAT" | "BANK" | "PAYMENTS" | "SUPPLIERS" | "DATA";

export const AREA_LABEL: Record<AttentionArea, string> = {
  SALES: "المبيعات",
  INVOICES: "الفواتير",
  VAT: "الضريبة",
  BANK: "البنك",
  PAYMENTS: "السداد",
  SUPPLIERS: "المورّدون",
  DATA: "جودة البيانات",
};

/** «مستند مسجّل غاب ملفه» · «مستندان مسجّلان غاب ملفّاهما» · «٤ مستندات مسجّلة غابت ملفاتها» · «١٢ مستنداً مسجّلاً غابت ملفاته» */
export function missingFilesTitle(n: number): string {
  if (n === 1) return "مستند مسجّل غاب ملفه من الدرايف";
  if (n === 2) return "مستندان مسجّلان غاب ملفّاهما من الدرايف";
  const rest = n % 100;
  return rest >= 3 && rest <= 10
    ? `${n} مستندات مسجّلة غابت ملفاتها من الدرايف`
    : `${n} مستنداً مسجّلاً غابت ملفاته من الدرايف`;
}

export const SEVERITY_LABEL: Record<AttentionSeverity, string> = {
  CRITICAL: "حرج",
  HIGH: "مرتفع",
  MEDIUM: "متوسط",
  OPPORTUNITY: "فرصة",
};

export interface AttentionEvidence {
  label: string;
  sub?: string;
  amountMinor?: number;
  /** موضعُ إصلاح هذا السطر بعينه — لا الصفحةُ الجامعة. */
  href?: string;
  /** ملاحظةٌ محسوبة تُسكَت بـ«علمت» (`signal-decisions.ts`) — مفتاحُها يحمل أرقامَ الحدث */
  signalKey?: string;
  /** تنبيهٌ مانعٌ مفتوح يُتجاوز بسبب (`/api/issue-waive`) */
  issueId?: string;
}

/**
 * أثر البند بالريال — وهو ما يجعله يستحقّ الانتباه أو لا يستحقّه.
 *
 * «ارتفع السعر ١٢٪» جملة لا تُحرّك أحداً. «يكلّفك ٦٬٤٠٠ ريالاً في السنة»
 * تُحرّكه. ونوع الأثر يُذكر معه، لأنّ ريالاً قد يُسترد ليس كريالٍ
 * معرَّض للرفض وليس كريالٍ مقدَّر على سنة قادمة.
 */
export type ImpactKind =
  | "RECOVERABLE"  // مالٌ خرج وقد يُسترد
  | "AT_RISK"      // مالٌ قد يضيع إن لم يُعالَج
  | "ANNUAL"       // أثرٌ سنويّ مقدَّر لا مبلغ واقع
  | "OWED"         // مالٌ مستحقّ عليك، لا مالٌ يضيع
  | "BLOCKED"      // لا مبلغ، لكنّه يوقف عملاً
  | "SLIPPING"     // مبيعاتٌ أقلّ ممّا كانت — ليست مالاً خرج ولا ربحاً ضاع كلُّه
  | "UNATTRIBUTED"; // مبلغ معلوم لم يُنسب إلى وجهه بعد

export interface AttentionImpact {
  kind: ImpactKind;
  /** `null` حين يُعلم الأثر ولا يُعلم قدره — ولا يُفترض صفراً. */
  amountMinor: number | null;
}

export const IMPACT_LABEL: Record<ImpactKind, string> = {
  RECOVERABLE: "قد يُسترد",
  AT_RISK: "مهدد بالضياع",
  ANNUAL: "أثر سنوي مقدَّر",
  OWED: "مستحق عليك",
  BLOCKED: "يوقف عملاً",
  SLIPPING: "نقص في المبيعات",
  UNATTRIBUTED: "لم يُنسب بعد",
};

export interface AttentionItem {
  /**
   * نصّ الزرّ. الفعل يُسمّى بما يفعله لا بكلمة واحدة تصلح لكل شيء —
   * «عالِجها» لا تقول للمستخدم إلى أين يذهب ولا ماذا سيجد.
   */
  actionLabel?: string;
  id: string;
  area: AttentionArea;
  severity: AttentionSeverity;
  title: string;
  detail: string;
  action: string;
  /** الصفحة التي يُعالَج فيها — البند بلا مكان لا يُعالَج */
  href: string;
  count: number;
  amountMinor?: number;
  /** أثره بالريال — يُقدَّم على الشدّة في الترتيب حين يكون معلوماً. */
  impact: AttentionImpact;
  evidence: AttentionEvidence[];
  /** صلاحيةُ صفحته — لا يُعرض لمن لا يملكها (`work.ts`). */
  needs?: Capability;
  /**
   * عمَّ هو بعينه؟ (الربعُ · اليومُ · آخرُ ما وصل) — لما لا تقوله أدلّتُه: «علمت به» يُسكت هذا وحده، وما
   * استجدّ بعده يظهر (`attention-snooze.ts`). و`a` رقمٌ إن زاد عاد البند.
   */
  about?: readonly AboutEntry[];
}

/** `k` الشيءُ باسمه، و`a` مقدارُه (مبلغٌ أو لحظة) — `null` لا مقدارَ له. */
export interface AboutEntry { k: string; a: number | null }
const about = (...keys: (string | null)[]): AboutEntry[] => keys.map((k) => ({ k: k ?? "-", a: null }));
/** طابورٌ يُعرف بآخر ما وصله وبعدده: ما وصل بعده جديدٌ وإن بقي العددُ نفسه. */
export const ARRIVED = "آخر ما وصل";
export const QUEUED = "العدد";
const upTo = (iso: string | null | undefined, count: number): AboutEntry[] | undefined => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? [{ k: ARRIVED, a: t }, { k: QUEUED, a: count }] : undefined;
};

export interface AttentionFacts {
  /** تنبيهات مانعة مفتوحة */
  openBlockers: number;
  /** كلُّ مانعٍ مفتوح باسم ملفّه ورابطه — العددُ وحده لا يُعالَج */
  openBlockerEvidence?: AttentionEvidence[];
  /** مستندات لم يُبتّ فيها */
  pendingDocuments: number;
  /** متى وصل آخرُ ما في كلّ طابور (ISO) — به يُعرف أجَدَّ شيءٌ بعد «علمت به». */
  newest?: { documents?: string | null; captures?: string | null; heldRows?: string | null; unclassified?: string | null; withoutLines?: string | null; misplaced?: string | null; missingFiles?: string | null };
  /** صورُ فواتيرٍ ورقيّة أرسلها الفريق من روابطه وتنتظر الاعتماد (081). الغائبُ: لم يُسأل. */
  teamCaptures?: number;
  /**
   * فواتيرُ خرج مالها مرّتين في اليوم نفسه لجهةٍ واحدة.
   *
   * والمبلغُ هو **الزائد** لا المجموع: ما دُفع مرّتين يُطالَب بمرّةٍ
   * واحدة منه، لأنّ الأولى مستحقّة.
   */
  duplicatePayments: number;
  duplicatePaymentAmountMinor: number;
  duplicatePaymentEvidence: AttentionEvidence[];
  /**
   * ما طُولبت به الجهة ولم يعد بعد — بندٌ أهدأ لا يُطوى (SCN-104).
   * و«استُردّ» و«ليس ازدواجاً» لا يُعدّان أصلاً.
   */
  /**
   * كم منها يفصل بين صفّيه مرجعا سدادٍ مختلفان — أي عمليّتان قطعاً.
   * والغائبُ يُقرأ «لم يُعرَف» لا «كلّها»: فلا يُقال «لكلٍّ مرجعٌ مستقلّ»
   * إلّا حين يثبت.
   */
  duplicatePaymentsDistinct?: number;
  duplicatePaymentsClaimed?: number;
  duplicatePaymentClaimedMinor?: number;
  duplicatePaymentClaimedEvidence?: AttentionEvidence[];

  /** فواتير معلوم أنّها لا تصلح لخصم المدخلات، ومبلغ ضريبتها */
  notTaxValidCount: number;
  vatAtRiskMinor: number;
  vatAtRiskEvidence: AttentionEvidence[];

  /** فواتير لم يُقرأ تفصيلها الضريبي */
  unknownTaxCount: number;
  unknownTaxEvidence: AttentionEvidence[];

  /** مستحقّات مضى عليها ستّون يوماً فأكثر */
  overdueMinor: number;
  overdueSuppliers: AttentionEvidence[];

  /** حركات بنكية لم يُعرف مستفيدها ولم تُصنَّف */
  unclassifiedBankTx: number;
  unclassifiedBankAmountMinor: number;
  /** صفوفُ كشفٍ ملتبسة أو متضاربة لم تُقيَّد — تنتظر «هي نفسها» أو «أضِفها» (051) */
  heldBankRows: number;

  /** مورّدون يخالف آخرُ كشفٍ منهم دفترَنا (`latestStatementGaps`) — ما يطالبوننا به غيرُ ما ندين به */
  statementGaps?: { supplierName: string; slug: string; day: string; theirsMinor: number; oursMinor: number; gapMinor: number; cause?: GapCause | null; key?: string }[];
  /** فواتيرُ في آخر كشف المورّد ليست عندنا — ولو لم يُقرأ رصيدُه الختاميّ. */
  statementMissing?: { supplierName: string; slug: string; ref: string | null; day: string; amountMinor: number; unclear: boolean; key?: string }[];
  /** سدادٌ قيّدناه في مدّة آخر كشفٍ للمورّد ولم يرد فيه (`lib/statement-payments.ts`). الغائبُ: لم يُسأل. */
  statementPaidMissing?: { supplierName: string; slug: string; paymentId: string; day: string; amountMinor: number; method: string; periodTo: string; key?: string }[];
  /** بندُ فاتورةٍ في شهرٍ مفتوح سعرُ وحدته ضعفا المعتاد أو نصفُه. */
  foodicsUnconsumed?: { productId: string; name: string; boughtMinor: number; invoices: number; key?: string }[];
  qtyMisreads?: { lineId: string; invoiceId: string; invoiceNumber: string; supplierName: string; description: string; unitMinor: number; usualMinor: number; key?: string; hint?: string; href?: string }[];
  /** صيغةُ اسمٍ لم تُربَط لصنفٍ معروف عند المورّد نفسه — «بنسوم طرة» وهي «بن سومطرة». `intoProductName` الغائبُ: «ليس مخزوناً». */
  itemMisreads?: { supplierProductId?: string; supplierName: string; fromName: string; intoName: string; intoProductName: string | null; valueMinor: number; key?: string }[];
  /** سطرٌ دائنٌ في كشف المورّد لا نعرفه — إشعارٌ دائن أو سدادٌ لم نسجّله. */
  statementCreditUnrecorded?: { supplierName: string; slug: string; day: string; ref: string | null; amountMinor: number; creditNote: boolean; key?: string }[];

  /** ملفّاتٌ في مجلد شهرٍ غير شهر فاتورتها (`misplacedFiles`) — تُنقل بيد صاحبها */
  misplacedFiles?: { label: string; sub: string; href: string }[];

  /** مستنداتٌ مقيَّدة لم يعد ملفُّها في الدرايف — حُذف أو في السلّة (`missingFromDrive`) */
  /** `removable`: له فاتورةٌ مقيَّدة — فالفعلُ «حذف القيد» على صفحتها */
  missingFiles?: { label: string; sub: string; href: string; amountMinor?: number; removable?: boolean }[];
  /** فواتيرُ تاريخُها بعد اليوم — قراءةٌ أخطأت اليوم والشهر */
  futureInvoices?: AttentionEvidence[];

  /** مورّدون لهم فواتير ولم يصل كشفهم */
  suppliersMissingStatement: string[];
  /**
   * العدد الحقّ — والقائمة دليلٌ مقصوص. وكان العنوان يأخذ طول القائمة
   * المقصوصة عند ثمانية، والحقيقة ثلاثة عشر.
   */
  suppliersMissingStatementCount?: number;
  /**
   * حركاتٌ قرارُها والمالُ فيها متناقضان (`detectAnomalies`): حُسمت ولم
   * تُقيَّد، أو قُيّدت وأُعلنت ليست سداداً. كانت الدالّة تُحسب ولا تُعرض.
   */
  lifecycleAnomalies?: AttentionEvidence[];
  lifecycleAnomalyMinor?: number;
  firstAnomalyTransactionId?: string | null;
  /**
   * سدادُ مورّدٍ خرج ثمّ عاد (`findReversals`): والفاتورةُ تبدو مسدَّدةً
   * والمالُ في حساب المقهى. كانت الدالّةُ مبنيّةً ومختبَرة ولا تصل إليها
   * شاشة.
   */
  /**
   * حوالاتٌ لمورّدٍ ذهبت إلى آيبانٍ غير المعروف له (`lib/bank/iban-guard.ts`) ولم يُقَل
   * فيها «أعرفه» بعد. تنبيهٌ يُغلق بضغطة — لا منع.
   */
  ibanAlerts?: AttentionEvidence[];
  ibanAlertMinor?: number;
  /** أوّلُ حوالةٍ إلى آيبانٍ لم يُرَ من قبل، فوق الحدّ — للعلم، تُغلق بـ«أعرفه». */
  firstTransfers?: AttentionEvidence[];
  firstTransferMinor?: number;
  /**
   * أيّامُ بيعٍ معتادة لم تصل تسويةُ شبكتها (`lib/bank/pos-watch.ts`) — ووسيطُ مثلها تقديرٌ
   * لما غاب لا مبلغٌ واقع. وما أسكته صاحبُه لا يُعدّ.
   */
  missingSettlements?: { day: string; usualMinor: number | null }[];
  /**
   * فواتيرُ مبدئيّة (Proforma) لم تصل فاتورتُها الضريبيّة (`proforma-watch.service.ts`) —
   * ما يُحوَّل على أساسها لا يجد فاتورتَه فيُخصَّص على أقدم فواتير المورّد.
   */
  orphanProformas?: { supplierName: string; supplierSlug: string; number: string | null; periodMonth: string | null }[];
  /**
   * توريدٌ يبدو مقيَّداً مرّتين (`repeat-delivery.service.ts`): فاتورتان للمورّد نفسِه ببنودٍ
   * وكمّيّاتٍ واحدة بينهما أيّامٌ أقلّ من إيقاعه — ملغاةٌ وبديلتُها بقيتا معاً.
   */
  /**
   * سدادٌ قُيّد بيدٍ مرّتين فظهر «رصيداً لك» (`hand-duplicate.service.ts`) — سطرٌ لكلّ مورّد.
   * مود القهوة وجملة التقنية: نسختان من فاتورة وُسمتا «مسدّدتين» ثمّ دُمجتا.
   */
  duplicateHandPayments?: { supplierName: string; supplierSlug: string; creditMinor: number; count: number }[];
  repeatDeliveries?: {
    supplierName: string; firstNumber: string; secondNumber: string; gapDays: number;
    atStakeMinor: number; bothPaid: boolean; foodicsReceipts: number | null;
  }[];
  /**
   * ما اختلف فيه فودكس مع البنك ومع الفواتير (`services/foodics-attention.service.ts`) —
   * فودكس شاهدٌ: يُقال الفرقُ بطرفيه ولا يُسمّى ضياعاً، وما أسكته صاحبُه لا يُعدّ.
   */
  foodicsCardGaps?: { day: string; gapMinor: number; overCause?: BankOverCause | null; unusualScheme?: UnusualScheme | null }[];
  foodicsPurchaseDiffers?: { supplierName: string; invoiceNumber: string; gapMinor: number }[];
  foodicsPurchaseMissing?: { supplierName: string; invoiceNumber: string | null; totalMinor: number }[];
  /**
   * ما تقوله المساحةُ الماليّة (`services/finance-attention.service.ts`): ما ينقص ربحَ الشهر
   * ولا يُعرَف إلّا من صاحبه، وربطٌ جاهزٌ بدليل، وصندوقٌ فرقُه ظاهر، ومزامنةٌ وقفت، وصنفٌ
   * تكرّر فرقُه. كلُّها لها جوابٌ ممكن — وما أسكته صاحبُه لا يُعدّ.
   */
  financeRentLumps?: { day: string; amountMinor: number }[];
  financeLastMonthMissing?: { month: string; rent: boolean; salary: boolean } | null;
  /** الموظّفون (084): حوالاتُ رواتب لم تُوزَّع، وحضورٌ بلا شاهد، وموظّفٌ بلا راتب. */
  payroll?: {
    unlinkedSalary: { count: number; amountMinor: number }; unreviewedCheckins: number; missingRates: string[];
    owed?: { month: string; remainingMinor: number; people: number } | null;
    /** تركوا العمل وبقي لهم — تُصفّى حقوقُهم في أسبوعٍ أو أسبوعين. */
    leavers?: { id: string; name: string; leftOn: string; month: string; remainingMinor: number }[];
    /** رسائلُ «TPH Team» لم تُقرأ، ومنها الشكاوى. */
    unreadMessages?: { count: number; complaints: number };
    newest?: { checkins: string | null; messages: string | null; requests: string | null; transfers: string | null };
    /** طلباتُ الفريق تنتظر القرار. */
    pendingRequests?: number;
    /** تحويلُه لنفسه يومَ الراتب يساوي رواتبَ بعينها بالهللة (`payday-match.ts`). */
    payday?: { count: number; amountMinor: number; people: number } | null;
  };
  /** وصفاتٌ تغيّرت في فودكس معاً ولم يُقل أخطأٌ صُحّح أم تغييرٌ وقع يومَه (`recipe-batch.service.ts`). */
  recipeBatch?: { day: string; from: string; recipes: number; grossMinor: number; top: { name: string; minor: number; over: boolean }[] } | null;
  stockLinksReady?: { count: number; valueMinor: number };
  /** صنفٌ جديد (آخر ٤٥ يوماً) من مورّدٍ نشتري منه أصنافَ جرد، ولم يُربَط ولم يُقَل «ليس مخزوناً». */
  stockLinksNew?: { supplierName: string; displayName: string; firstDay: string; invoiceNumber: string; valueMinor: number }[];
  foodicsTillGaps?: { day: string; userName: string | null; varianceMinor: number; uncounted: boolean }[];
  foodicsStaleHours?: number | null;
  /** يومُ آخر مزامنةٍ ناجحة. */
  foodicsStaleSince?: string | null;
  /**
   * أرقامُ شهرٍ مقفل تغيّرت بعد إقفاله — ما وجده فحصُ الصباح (`month-seal.service.ts`) وما زال
   * قائماً على ختمه. `checkedAt` وقتُ الفحص مكتوباً («اليوم 05:31»).
   */
  sealDrift?: { checkedAt: string; findings: { month: string; figure: string; sealedMinor: number | null; nowMinor: number | null }[] } | null;
  /** رصيدُ القراءة الذكيّة دون حدّه في آخر فحص (`daily-checks.service.ts`). */
  aiBalanceLow?: { display: string; available: boolean; checkedAt: string; cents?: number } | null;
  /** أشهرٌ فيها فواتير قبل آخر شهرٍ مقفل وهي مفتوحة. الغائبُ: لم يُسأل. */
  monthsLeftOpen?: string[];
  /** سعرُ وحدةٍ من الفواتير يخالف كلفةَ الكتالوج أضعافاً — `ratio` الفواتيرُ ÷ الكتالوج (فحص الصباح، 108). */
  unitCostSuspects?: { name: string; ratio: number }[];
  /** تكلفةُ صنفٍ في فودكس غيرُ آخر ثمنٍ دُفع فيه (`lib/inventory/foodics-cost.ts`، من فحص الصباح نفسِه). */
  foodicsCostStale?: (StaleFoodicsCost & { key: string })[];
  /** آخرُ عدٍّ لصنفٍ قفز عن دفتره بلا شراء — نصوصُه جاهزةٌ للعرض (فحص الصباح والمزامنة، 128). */
  countJumps?: { productId: string; name: string; counted: string; day: string; last: string; lastDay: string }[];
  /** صنفٌ خرج منه في جرده الأخير أكثرُ من معتاده لمثل ما بيع (`lib/inventory/real-use.ts`، من فحص العدّ نفسِه). */
  beyondUsual?: { productId: string; name: string; from: string; to: string; counts: number; left: string; usual: string; beyond: string; minor: number }[];
  /** يومُ عملٍ مكتملٌ بيعُه دون معتاد يومه بكثير (`lowSalesDay`). */
  lowSalesDay?: { day: string; paidMinor: number; vsBp: number } | null;
  /** مبيعاتُ آخر أربعة أسابيع أقلُّ ولا تجربةَ قائمة (`growth.service.ts`). */
  salesSlide?: Trend | null;
  /** أصنافٌ تُباع عادةً ولم تُبع يوماً كاملاً أو أكثر (`lib/growth/absence.ts`). */
  /** تُباع ورفُّها فارغٌ في الحساب (`lib/inventory/past-empty.ts`) — حين لا مستلمَ للمشتريات في الفريق. */
  pastEmpty?: readonly (PastEmpty & { key: string })[];
  itemsAbsent?: { key: string; name: string; lastDay: string; missedMilli: number }[];
  /** أنزل السوقُ كلُّه أم المقهى وحده (`lib/market/compare.ts`) — `null` لم يُقرأ تقريرُه. */
  market?: MarketCompare | null;
  /** الشهرُ الجاري يتّجه إلى خسارة المقهى (`month-course.service.ts`، محفوظاً بعد المزامنة). */
  monthWarning?: MonthWarning | null;
  /** حوالاتٌ إلى المالك تشبه ما بقي من توزيع أرباحٍ أعلنه، وهي الآن مطروحةٌ من الربح (`dividends.ts`). */
  dividendSuspects?: { day: string; amountMinor: number }[];
  /** قال إنّه حوّله ومضى الكشفُ بعده ولم تظهر حوالتُه (`sentButMissing`). */
  dividendMissing?: { sentOn: string; leftMinor: number }[];
  /** تجاربُ اكتمل قياسُها ولم يُقل أتُبقى أم تُوقَف. */
  experimentsReady?: { id: string; title: string; measured: Measured }[];
  /** فواتيرُ كبيرةٌ لا صنفَ مخزونٍ فيها ولم يُحكم عليها (`non-stock.service.ts`). */
  equipmentQuestions?: { supplierName: string; day: string; netMinor: number; what: string | null; invoiceId: string }[];
  /** جردُ الأسبوع الماضي لم يُقفل بعد يومين من نهايته (`lateWeeklyCount`). */
  lateCount?: { weekStart: string; weekEnd: string; daysLate: number; draft: boolean } | null;
  /** أبوابٌ تجاوزت ميزانيةَ الشهر الجاري (111). */
  budgetOver?: { label: string; budgetMinor: number; actualMinor: number }[];
  /** النسخةُ الاحتياطيّة على جهاز المالك متأخّرة (`backup-status.service.ts`). الغائبُ: سليمة أو غير معروفة. */
  backupStale?: { core: boolean; lastCore: string | null; lastFull: string | null; reportedAt: string; failed: { part: string; detail: string }[] } | null;
  /** عملٌ مجدولٌ فشل آخرُ تشغيلٍ له أو توقّف (`downJobs`) — والوقتُ مكتوبٌ بتوقيت الرياض. */
  jobsDown?: { job: "drive" | "daily"; why: "failed" | "late"; at: string; result: string; month?: string }[];
  /** إشعارُ الصباح لا يصل إلى جهازٍ فعّله صاحبُه (`loadSilentPush`). الغائبُ: يصل أو لم يُفعَّل. */
  silentPush?: { failures: number; lastSentAt: string | null; why: string } | null;
  stockRecurringGaps?: { productId: string; name: string; kind: "SHORTAGE" | "OVER_AVAILABLE"; months: number; totalMinor: number; byWitness: boolean }[];
  /**
   * وثائقُ انتهت أو دخلت مهلةَ تذكيرها (`lib/obligations.ts`) — يكتبها صاحبُها بيده.
   * `daysLeft` سالبٌ بعد الانتهاء.
   */
  expiringObligations?: { title: string; kindLabel: string; expiresOn: string; daysLeft: number }[];
  /** مهامُّ القائمة التي فات موعدها أو حلّ اليوم أو حلّ تذكيرُها (`lib/tasks.ts`) — يكتبها الفريقُ بيده. */
  dueTasks?: { title: string; level: "OVERDUE" | "TODAY" | "REMINDER"; dueOn: string | null; high: boolean }[];
  /** خصمٌ متكرّر تكرّر في شهره أو ارتفع عن عادته (`lib/recurring-detect.ts`) — والمبلغُ الزائد. */
  recurringAnomalies?: { key?: string; label: string; kind: "TWICE" | "ROSE"; category?: string; amountMinor: number; day: string }[];
  bouncedPayments?: AttentionEvidence[];
  bouncedPaymentMinor?: number;
  firstBouncedTransactionId?: string | null;
  /** مورّدون لا يصدرون فواتير وبلا عقد */
  suppliersWithoutContract: string[];
  /** والمال الذي دُفع لهم بلا مستند — دليلُ البند لا أسماءٌ وحدها. */
  suppliersWithoutContractEvidence?: AttentionEvidence[];

  /** فواتير بلا بنود — تحليل الأصناف لا يراها */
  invoicesWithoutLines: number;

  /**
   * مستنداتُ فواتيرَ أُرشفت ولم تُقيَّد لها فاتورة — مالٌ لا يدخل «كم أدين»
   * ولا دفعةَ الشهر، ولا شاشةَ كانت تقوله. (ثمانيةٌ في الإنتاج يوم وُجد.)
   * ولكلٍّ ملفُّه: يُقيَّد فيه، أو يُرفض إن كان نسخةً من فاتورةٍ مقيَّدة.
   */
  unrecordedInvoices?: AttentionEvidence[];

  /**
   * مالٌ خرج إلى مورّد ولا فاتورةَ تفسّره.
   *
   * وهذا السؤال الذي كان أحمد يراجعه بيده كلّ أسبوع: «لمن دفعنا بلا
   * فاتورة؟» — ولم يكن في النظام موضعٌ يجيبه. والدفعة غير المخصَّصة
   * حالٌ صحيحة لا خطأ، لكنّها **عملٌ باقٍ**: إمّا أن تصل الفاتورة،
   * وإمّا أن يُعلَن أنّ المورّد لا يصدر فواتير فيُطلَب عقدُ توريد.
   *
   * والمقدَّمةُ المعلَنة تخرج منها: صاحبُها قال ما هي، فليست سؤالاً.
   */
  unbackedPaymentCount: number;
  unbackedPaymentMinor: number;
  unbackedPaymentEvidence: AttentionEvidence[];

  /**
   * مصروفاتٌ تصف حدثاً واحداً وصل من مصدرين.
   *
   * وتُعرَض ولا تُحذَف: القيد الآليّ كاد يمحو ثلاثة مصروفات حقيقية،
   * لكلٍّ حركتُها البنكية ببصمتها. فأيّهما الصحيح قرارُ إنسان.
   */
  duplicateExpenses: number;
  duplicateExpenseAmountMinor: number;
  duplicateExpenseEvidence: AttentionEvidence[];

  /**
   * أيامٌ لا يغطّيها كشفٌ بنكيّ.
   *
   * وهذه أخطر ما في القائمة وأخفاه: كل بندٍ آخر يصف شيئاً **موجوداً**
   * فيه خلل، وهذا يصف شيئاً **غائباً**. حركاتُ الأيام غير المغطّاة لا
   * تظهر في عدّادٍ ولا في جدول، فيبدو النظام تامّاً وهو ناقص.
   */
  bankGapDays: number;
  bankGapRanges: AttentionEvidence[];
  /** فرقٌ بين ما يقوله البنك وما تقتضيه الحركات المقروءة. */
  bankBalanceDifferenceMinor: number | null;
  /**
   * آخرُ يومٍ في آخر كشفٍ مستورَد، وكم مضى عليه. الفجوةُ تُحسب **بين**
   * الكشوف وحدها، فالكشفُ الذي وقف قبل ثلاثة أسابيع لا يراه عدّاد —
   * وكلُّ رقمٍ بعدها (ما دفعتَه، وما طابقتَه، ورصيدُ المورّد) يقف معه.
   */
  bankLastDay?: string | null;
  bankStaleDays?: number | null;

  /**
   * إقرارُ الربع المنقضي لم يُسجَّل تقديمُه — من أوّل يومٍ بعد الربع حتى «قدّمتُه».
   * `daysLeft` سالبٌ بعد فوات الموعد. وغيابُه: قُدِّم، أو لا بيانات للربع.
   */
  /** كلُّ ربعٍ انقضى ولم يُسجَّل تقديمُه — الأقدمُ أوّلاً (F4). */
  /** شهرٌ انقضى ونقدُه في فودكس لم يُكتب في إقراره — فضريبتُه خارجه حتى يُقدَّم ناقصاً. */
  vatCashUnentered?: { month: string; periodKey: string; foodicsCashMinor: number; vatMinor: number }[];
  /** أعمالُ ليلة آخر السنة التي لا تُستدرك بعدها، ومن ينقص كشفُه (`yearEndNow`). وغيابُه: ليس موسمَها أو عُملت. */
  yearEnd?: { year: number; /** كم بقي على ٣١ ديسمبر — `0` أو سالبٌ حان. */ daysLeft: number; steps: { id: string; title: string }[] } | null;
  vatReturnsDue?: { periodKey: string; label: string; deadline: string; daysLeft: number; paid?: { day: string; amountMinor: number } | null }[];

  /**
   * ردودٌ لعملاء في ربعٍ لم يُقدَّم لم يختَرها صاحبُها في الإقرار — فمبالغُها الذي دفعه الزبائنُ بالبطاقة
   * باقٍ في مبيعاته وضريبتُه تُدفع عن بيعٍ لم يقع. وغيابُه: لا شيء.
   */
  customerRefundsUnchosen?: { id: string; label: string; day: string; amountMinor: number; periodKey: string }[];

  /** أصناف ارتفع سعرها عند مورّدها */
  priceRises: AttentionEvidence[];
  priceRiseAnnualMinor: number;
  /** الارتفاعاتُ بأرقامها لا بجملها — لمسؤول المشتريات (`purchase-alerts.ts`). */
  priceMoves?: PriceMove[];
  /** من تنبيهات المشتريات: ما أعاده مسؤولُها للإدارة، وما مضى عليه أسبوعٌ عنده. الغائبُ: لا مستلمَ لها. */
  purchaseWithOwner?: { returned: number; overdue: number; ids?: readonly string[] };
}

const RANK: Record<AttentionSeverity, number> = {
  CRITICAL: 0, HIGH: 1, MEDIUM: 2, OPPORTUNITY: 3,
};

/** الفاتورةُ التي يُسأل عنها سببُ الفرق — حيث تُلغى الدفعةُ أو يُحذف القيد. */
const causeHref = (c: GapCause | null | undefined): string | null => {
  const id = c?.kind === "PAYMENT" ? c.payment.invoices[0]?.invoiceId : c?.invoice.invoiceId;
  return id ? invoiceHref(id) : null;
};
const riyals = (m: number) => formatRiyalsDisplay(Math.abs(m));

export function buildAttention(f: AttentionFacts): AttentionItem[] {
  const out: AttentionItem[] = [];

  /* ── حرج ── */

  /*
    الفجوة تسبق كل شيء.

    ما دام في الشهر يومٌ لم يُقرأ كشفُه، فكل رقمٍ بعده ناقصٌ بمقدارٍ
    مجهول — والمجهول لا يُقاس. ولذلك تُعرَض أوّلاً ولو كانت أرقامُ
    غيرها أكبر: البنود الأخرى تصف خللاً في موجود، وهذه تصف غائباً.
  */
  if (f.bankGapDays > 0) {
    out.push({
      id: "bank-coverage-gap",
      area: "BANK",
      severity: "CRITICAL",
      title: `${countNoun(f.bankGapDays, DAY)} بلا كشف بنكي`,
      detail: "حركات هذه الأيام ناقصة لا معدومة، ولا يظهر هذا النقص في أي عداد.",
      action: "استورد الكشف الذي يغطي هذه الأيام قبل أن تعتمد على أرقام الشهر.",
      actionLabel: "استورد كشفاً",
      /* الفجوة تُسدّ بالاستيراد — فيُفتَح موضعُه لا رأسُ الصفحة وفوقه ألفُ حركة */
      href: "/bank#import",
      count: f.bankGapDays,
      impact: { kind: "BLOCKED", amountMinor: null },
      evidence: f.bankGapRanges,
    });
  }

  /*
    ردٌّ لعميل لم يُختر في الإقرار. زبونٌ دفع ١٠٬٤٠٠ ريال بالبطاقة زيادةً بالغلط وأُعيدت إليه يومَه (٢٦ نوفمبر
    ٢٠٢٦): الحوالةُ مسجَّلةٌ «ردّاً لعميل» وتسويةُ الفيزا بالمبلغ كلِّه محسوبةٌ مبيعاتٍ، والردُّ لا يُخصم من نفسه
    (يختاره صاحبُه بعد أن يرى مبلغَه في تسوية فترته) — فبقيت ١٬٣٥٦٫٥٢ ريالاً ضريبةً زائدةً في الربع الرابع، ولم يقل شيءٌ.
  */
  const refundsOpen = f.customerRefundsUnchosen ?? [];
  if (refundsOpen.length > 0) {
    const total = refundsOpen.reduce((s, r) => s + r.amountMinor, 0);
    const first = refundsOpen[0];
    out.push({
      id: "customer-refund-unchosen",
      area: "VAT",
      severity: "MEDIUM",
      title: refundsOpen.length === 1
        ? `ردٌّ لعميل بـ${formatRiyalsDisplay(total)} لم يُخصم من مبيعات الإقرار`
        : `ردودٌ لعملاء (${countNoun(refundsOpen.length, TRANSACTION)}) بـ${formatRiyalsDisplay(total)} لم تُخصم من مبيعات الإقرار`,
      detail: "ما دفعه الزبون بالبطاقة محسوبٌ مبيعاتٍ في تسوية الشبكة، وما رُدّ إليه لا يُنقصها من نفسه — فضريبتُه تُدفع عن بيعٍ لم يقع.",
      action: "افتح الإقرار واختر الردّ ليُخصم من المبيعات. وإن كان ردّاً لبيعٍ من ربعٍ مقدَّم فاضغط «علمت».",
      actionLabel: "افتح الإقرار",
      href: `/close/vat?period=${first.periodKey}`,
      count: refundsOpen.length,
      amountMinor: total,
      impact: { kind: "RECOVERABLE", amountMinor: vatInsideGross(total) },
      evidence: refundsOpen.slice(0, 8).map((r) => ({
        label: r.label,
        sub: `حوالةٌ يوم ${formatDay(r.day)}`,
        amountMinor: r.amountMinor,
        href: txHref(r.id),
      })),
      needs: "amounts:view",
    });
  }

  if ((f.vatCashUnentered?.length ?? 0) > 0) {
    const cash = f.vatCashUnentered!;
    const vat = cash.reduce((s, c) => s + c.vatMinor, 0);
    out.push({
      id: "vat-cash-unentered",
      area: "VAT",
      severity: "MEDIUM",
      title: cash.length === 1
        ? `نقد ${formatMonth(cash[0].month)} لم يدخل الإقرار الضريبي بعد`
        : `نقد ${countNoun(cash.length, MONTH)} لم يدخل الإقرار الضريبي بعد`,
      detail: `قبض فودكس ${formatRiyalsDisplay(cash.reduce((s, c) => s + c.foodicsCashMinor, 0))} ريال نقداً لا تظهر في كشف البنك، وضريبتها نحو ${formatRiyalsDisplay(vat)}. وإن قُدّم الإقرار بدونها لزم تصحيحه بعد ذلك.`,
      action: "أدخلها بضغطة واحدة من صفحة الإقرار. وإن كنت أودعتها في الحساب فاكتب صفراً.",
      actionLabel: "أدخل النقد",
      href: `/close/vat?period=${cash[0].periodKey}#cash`,
      count: cash.length,
      amountMinor: vat,
      impact: { kind: "OWED", amountMinor: vat },
      evidence: cash.map((c) => ({ label: formatMonth(c.month), sub: `ضريبته نحو ${formatRiyalsDisplay(c.vatMinor)}`, amountMinor: c.foodicsCashMinor })),
      needs: "month:close",
    });
  }

  /*
    موعدُ الإقرار عند الهيئة: من لم يفتح صفحتَه لا يعلم أنّ الموعد بعد أيّام، والتأخيرُ غرامة.
    يبقى حتى يُسجَّل «قدّمتُه». والمبلغُ في صفحته — لا يُحسب هنا مع كلّ فتح.
  */
  if (f.vatReturnsDue && f.vatReturnsDue.length > 0) {
    /*
      ما سُدِّد ولم يُسجَّل بندٌ، وما لم يُسدَّد بندٌ بموعده: كان الأقدمُ يقود القائمةَ كلَّها، فإن كان مسدَّداً
      اختفى موعدُ ربعٍ بعده وشدّتُه (F12). وفي كلٍّ منهما الأقدمُ يقود ومن بعده يُسمّى فيه، فلا يسقط ربع.
    */
    const [settled, ...settledAfter] = f.vatReturnsDue.flatMap((q) => (q.paid ? [{ ...q, paid: q.paid }] : []));
    const [v, ...others] = f.vatReturnsDue.filter((q) => !q.paid);
    if (settled) {
      /* سُدِّد للهيئة في موعده ولم يُسجَّل «قدّمته»: لا غرامة تُخشى، والناقصُ تسجيلُه وأرقامُه */
      out.push({
        id: "vat-return-unrecorded",
        about: about(settled.periodKey, ...settledAfter.map((x) => x.periodKey)),
        area: "VAT",
        severity: "MEDIUM",
        title: `إقرار ضريبة ${settled.label} سُدِّد ${formatRiyalsDisplay(settled.paid.amountMinor)} ريالاً يوم ${formatDay(settled.paid.day)} ولم يُسجَّل تقديمه`,
        detail: "في كشف البنك سداد لهيئة الزكاة والضريبة والجمارك بعد نهاية الربع وقبل موعده، فالإقرار قُدّم على الأرجح. ولم يُسجَّل في النظام، فلا يُقفل الربع ولا يُعرف أيطابق ما سُدّد حسابَ الإقرار عندنا."
          + (settledAfter.length > 0 ? ` ومثله ${settledAfter.map((o) => o.label).join(" و")}.` : ""),
        action: "افتح الإقرار وقارن صافيه بما سُدّد. إن اختلفا فراجع الفرق مع المحاسب، ثم سجّل «قدّمته» بيوم السداد.",
        actionLabel: "افتح الإقرار",
        href: `/close/vat?period=${settled.periodKey}`,
        count: 1 + settledAfter.length,
        amountMinor: settled.paid.amountMinor,
        impact: { kind: "OWED", amountMinor: null },
        evidence: [],
      });
    }
    if (v) {
      const late = v.daysLeft < 0;
      out.push({
        id: "vat-return-due",
        about: about(`${v.periodKey}:${late ? "فات" : v.daysLeft <= 10 ? "قرب" : "قادم"}`, ...others.map((o) => o.periodKey)),
        area: "VAT",
        severity: late || v.daysLeft <= 10 ? "HIGH" : "MEDIUM",
        title: late
          ? `فات موعد إقرار ضريبة ${v.label} منذ ${countNounGen(-v.daysLeft, DAY)}`
          : `إقرار ضريبة ${v.label}: آخر موعد له ${formatDay(v.deadline)} (بعد ${countNounGen(v.daysLeft, DAY)})`,
        detail: (late
          ? "إن كنت قدّمته فسجّل ذلك ليختفي هذا البند، وإلا فالتأخير عليه غرامة عند الهيئة."
          : "قدّمه وسدّد المبلغ عبر بوابة هيئة الزكاة والضريبة والجمارك. حسابه وما ينقصه في صفحة الإقرار.")
          + (others.length > 0 ? ` ولم يُسجَّل بعده تقديمُ ${others.map((o) => `${o.label} (آخر موعد له ${formatDay(o.deadline)})`).join(" و")}.` : ""),
        action: "راجع الحساب وقدّمه في البوابة، ثم سجّل «قدّمته».",
        actionLabel: "افتح الإقرار",
        href: `/close/vat?period=${v.periodKey}`,
        count: 1 + others.length,
        impact: { kind: "OWED", amountMinor: null },
        evidence: [],
      });
    }
  }

  if (f.yearEnd && f.yearEnd.steps.length > 0) {
    const { year, daysLeft, steps } = f.yearEnd;
    out.push({
      id: "year-end",
      about: about(...steps.map((s) => `${year}:${s.id}:${daysLeft > 0 ? "قادم" : "حان"}`)),
      area: "DATA",
      severity: daysLeft > 0 ? "MEDIUM" : "HIGH",
      title: daysLeft > 0
        ? `تنتهي سنة ${year} بعد ${countNounGen(daysLeft, DAY)}: جهّز ما يُعدّ ليلتها`
        : `إقفال سنة ${year}: ${steps[0].title}`,
      detail: daysLeft > 0
        ? "عدّ البضاعة ونقد الصندوق ليلة 31 ديسمبر يفصل ربح السنة عن السنة الجديدة، ولا يُعرف بعد أيام إلا تقديراً."
        : steps.length > 1 ? `وبعده: ${steps.slice(1).map((s) => s.title).join("، ثم ")}.` : "بقيت هذه الخطوة وحدها مما لا يُستدرك بعد أيام.",
      action: "افتح إقفال السنة وامشِ على خطواته بمواعيدها.",
      actionLabel: "افتح إقفال السنة",
      href: "/close/year",
      needs: "month:close",
      count: steps.length,
      impact: { kind: "BLOCKED", amountMinor: null },
      evidence: steps.map((s) => ({ label: s.title })),
    });
  }

  /*
    الكشفُ الواقف: ما بعد آخر يومٍ فيه غائبٌ كالفجوة، لكنّه في آخر
    الخطّ فلا يقع بين كشفين. وأسبوعٌ مهلة: الكشفُ يُستورَد أسبوعيّاً.
  */
  if (f.bankLastDay && f.bankStaleDays != null && f.bankStaleDays > BANK_STALE_DAYS) {
    out.push({
      id: "bank-stale",
      about: about(f.bankLastDay),
      area: "BANK",
      severity: "HIGH",
      title: `كشف البنك يقف عند ${formatDay(f.bankLastDay)}`,
      detail: `مضى ${countNoun(f.bankStaleDays, DAY)} لا يعرف النظام ما دخل فيها وما خرج، فما دفعته لمورّديك وأرصدتهم لا يعكس إلا ما قبلها.`,
      action: "استورد الكشف من اليوم التالي لآخر حركة فيه إلى اليوم.",
      actionLabel: "استورد كشفاً",
      href: "/bank#import",
      count: f.bankStaleDays,
      impact: { kind: "BLOCKED", amountMinor: null },
      evidence: [],
    });
  }

  /*
    الفرق في المعادلة: البنك يقول رصيداً وحركاتُنا تقول غيره.
    وهو مالٌ لا نعرف أين ذهب — لا خطأ عرضٍ ولا خطأ مطابقة.
  */
  if (f.bankBalanceDifferenceMinor !== null && Math.abs(f.bankBalanceDifferenceMinor) > 1) {
    const diff = Math.abs(f.bankBalanceDifferenceMinor);
    /* فرقُ ريالٍ وسبعين هللة (سبتمبر ٢٠٢٦) كان «حرجاً» فوق ما يستحقّ القرار — الحِدّةُ بقدر المال */
    const small = diff < 100 * 100;
    out.push({
      id: "bank-balance-difference",
      area: "BANK",
      severity: small ? "MEDIUM" : "CRITICAL",
      title: small ? `فرق صغير بين رصيد البنك وحركاته (${formatRiyalsDisplay(diff)})` : "رصيد البنك لا يطابق حركاته المقروءة",
      detail:
        f.bankBalanceDifferenceMinor > 0
          ? `رصيد البنك أعلى بـ${formatRiyalsDisplay(diff)}. ربما توجد حركة داخلة لم تُقرأ، أو حركة خارجة قُرئت مرتين.`
          : `رصيد البنك أقل بـ${formatRiyalsDisplay(diff)}. ربما توجد حركة خارجة لم تُقرأ، أو حركة داخلة قُرئت مرتين.`,
      action: "راجع الكشف. الفرق يعني أن هناك حركات لم تصل، لا أن المطابقة خاطئة.",
      actionLabel: "اكتب رصيدي الشهر",
      /*
        الفرق يُفحَص بالمعادلة، ومكانُ كتابة الرصيدين قائمةُ الإقفال —
        وكان يفتح صفحة البنك عاريةً فلا يجد صاحبُ المقهى فيها ما يفعله.
      */
      href: "/close",
      count: 1,
      amountMinor: diff,
      impact: { kind: "BLOCKED", amountMinor: diff },
      evidence: [],
    });
  }

  if (f.duplicateExpenses > 0) {
    out.push({
      id: "duplicate-expenses",
      area: "DATA",
      severity: "HIGH",
      title: `مصروف مسجّل مرتين: ${countNoun(f.duplicateExpenses, ITEM)}`,
      detail: "المصروف الواحد يصل من كشف البنك ومن مستند مرفوع، فيُسجَّل مرتين ويرتفع مصروف الشهر.",
      action: "راجع كل مصروف واحذف المكرر بنفسك، فأنت من يقرّر أيهما الصحيح.",
      actionLabel: "احذف المكرر",
      href: "/money/expenses",
      count: f.duplicateExpenses,
      amountMinor: f.duplicateExpenseAmountMinor,
      impact: { kind: "RECOVERABLE", amountMinor: f.duplicateExpenseAmountMinor },
      evidence: f.duplicateExpenseEvidence,
    });
  }

  /*
    مالٌ خرج مرّتين — لا صفٌّ دخل مرّتين.

    وكان هذا البند لا يظهر أبداً: `duplicatePayments` **صفرٌ مكتوبٌ بيد**
    في `attention-facts`، لا محسوب. فتقول الشاشة ضمناً «لا سداد مزدوج»
    وهي دعوى لم يفحصها أحد — وفي كشف أحمد ٢٬٣٥٠٫٧٧ ريالاً سُدّدت مرّتين
    في يومٍ واحد، وجدها بمراجعةٍ يدويّة.
  */
  if (f.duplicatePayments > 0) {
    out.push({
      id: "duplicate-payments",
      area: "BANK",
      severity: "CRITICAL",
      title: `مال خرج مرتين في يوم واحد: ${countNoun(f.duplicatePayments, PAYMENT)}`,
      /*
        الجملةُ تتبع الدليل. كانت تقول «ولكلٍّ مرجعُ سدادٍ مستقلّ» دائماً،
        والدليلُ تحتها في اللوح نفسه يقول «بلا مرجعٍ يفصلهما» — فتناقض
        الشاشةُ نفسها في أخطر بنودها. وبلا مرجعين لا يُقطَع بأنّ المال
        خرج مرّتين: قد يكون الكشفُ ذكر السدادَ الواحد مرّتين.
      */
      detail:
        (f.duplicatePaymentsDistinct ?? 0) === f.duplicatePayments
          ? "خرج المال مرتين للجهة نفسها وبالمبلغ نفسه، ولكل حركة مرجع سداد مستقل،"
            + " فهما عمليتان حقيقيتان، لا نسخة مكررة من الاستيراد."
          : "خرج المال مرتين للجهة نفسها وبالمبلغ نفسه في اليوم نفسه، ولا يوجد في الكشف مرجع"
            + " يميّز بين الحركتين في بعضها، فالأرجح أنه سداد مكرر، لكن لا يمكن الجزم.",
      action:
        (f.duplicatePaymentsDistinct ?? 0) === f.duplicatePayments
          ? "طالب الجهة بردّ المبلغ الزائد، فكلما تأخرت صعب الاسترداد."
          : "راجع إيصالات السداد أو تطبيق البنك، وإن ظهر السداد مرتين فطالب الجهة بردّ الزائد.",
      actionLabel: "طالب بالردّ",
      /* الحسمُ صار في البند نفسه — ولوحُ فعله تحته، لا في صفحةٍ أخرى */
      href: "/attention?item=duplicate-payments",
      count: f.duplicatePayments,
      amountMinor: f.duplicatePaymentAmountMinor,
      impact: { kind: "RECOVERABLE", amountMinor: f.duplicatePaymentAmountMinor },
      evidence: f.duplicatePaymentEvidence,
    });
  }

  /*
    ما طُولبت به الجهة ولم يعد — لا يُحذف من القائمة ولا يبقى حرجاً.
    الحرجُ الذي يبقى بعد أن فعل صاحبه ما عليه يعلّمه تجاهلَ الحرج.
  */
  if ((f.duplicatePaymentsClaimed ?? 0) > 0) {
    const claimedMinor = f.duplicatePaymentClaimedMinor ?? 0;
    out.push({
      id: "duplicate-payments-claimed",
      area: "BANK",
      severity: "MEDIUM",
      title: `مطالبة باسترداد مال خرج مرتين، تنتظر الرد: ${countNoun(f.duplicatePaymentsClaimed ?? 0, ITEM)}`,
      detail: "طالبتَ الجهة بردّ المبلغ الزائد، ولم تسجّل أنه عاد.",
      action: "تابع الجهة، وإن عاد المال فاضغط «استُرد» عند الحركتين.",
      actionLabel: "تابع المطالبة",
      /* الحسمُ صار في البند نفسه — ولوحُ فعله تحته، لا في صفحةٍ أخرى */
      href: "/attention?item=duplicate-payments-claimed",
      count: f.duplicatePaymentsClaimed ?? 0,
      amountMinor: claimedMinor,
      impact: { kind: "RECOVERABLE", amountMinor: claimedMinor },
      evidence: f.duplicatePaymentClaimedEvidence ?? [],
    });
  }

  /*
    مالٌ خرج ولا مستندَ يفسّره.

    وهو أوّل ما يسأل عنه المحاسب، وأوّل ما يسقط في الإقرار الضريبيّ:
    مصروفٌ بلا فاتورةٍ ضريبية لا يُخصَم مدخلُه، وقد لا يُقبَل مصروفاً
    أصلاً. وكان أحمد يجمعه بيده في ورقةٍ كلّ أسبوع.
  */
  if (f.unbackedPaymentCount > 0) {
    out.push({
      id: "unbacked-payments",
      area: "PAYMENTS",
      severity: "HIGH",
      /* الاسم نفسه المعروض في «حسابات المورّدين» وفي «حركة البنك» — حرفاً بحرف */
      title: `${countNoun(f.unbackedPaymentCount, PAYMENT_RECORD)} لم تُنسب إلى فاتورة`,
      detail:
        "مال وصل إلى المورّد ولا مستند يقابله، فلا يمكن خصم ضريبة مدخلاته،"
        + " ورصيد المورّد عندنا غير مؤكد.",
      action:
        "اطلب الفاتورة من المورّد، أو سجّل أنه لا يصدر فواتير واطلب منه عقد توريد.",
      actionLabel: "اطلب الفواتير",
      /* القائمة نفسها التي عُدّت — لا جدول المورّدين العامّ (BTN-110) */
      href: "/suppliers?unbacked=1#unbacked",
      count: f.unbackedPaymentCount,
      amountMinor: f.unbackedPaymentMinor,
      impact: { kind: "UNATTRIBUTED", amountMinor: f.unbackedPaymentMinor },
      evidence: f.unbackedPaymentEvidence,
    });
  }

  if (f.openBlockers > 0) {
    out.push({
      id: "open-blockers",
      area: "DATA",
      severity: "CRITICAL",
      title: `${countNoun(f.openBlockers, BLOCKER)} لم يُعالَج`,
      detail: "يمنع إقفال الشهر. كل سطر أدناه فاتورة ومانعها.",
      action: "افتح الفاتورة وصحّحها، أو اضغط «تجاوزه» واكتب السبب إن كنت تعرف أنها سليمة.",
      actionLabel: "افتح أولها",
      href: f.openBlockerEvidence?.[0]?.href ?? "/documents",
      count: f.openBlockers,
      impact: { kind: "BLOCKED", amountMinor: null },
      evidence: f.openBlockerEvidence ?? [],
    });
  }

  /* ── عالٍ ── */
  if (f.vatAtRiskMinor > 0) {
    out.push({
      id: "vat-at-risk",
      area: "VAT",
      severity: "HIGH",
      title: "ضريبة مدخلات مهددة بالضياع",
      detail: `${countNoun(f.notTaxValidCount, INVOICE)} لا تستوفي شروط الفاتورة الضريبية، فلا يجوز خصم ضريبتها.`,
      action: "اطلب من هؤلاء المورّدين فاتورة ضريبية كاملة تحمل رقمنا الضريبي.",
      actionLabel: "اطلب فاتورة كاملة",
      href: "/purchases/invoices?tax=INVALID&withVat=1",
      count: f.notTaxValidCount,
      amountMinor: f.vatAtRiskMinor,
      impact: { kind: "AT_RISK", amountMinor: f.vatAtRiskMinor },
      evidence: f.vatAtRiskEvidence,
    });
  }

  if (f.overdueMinor > 0) {
    out.push({
      id: "overdue",
      area: "PAYMENTS",
      severity: "HIGH",
      title: `مورّدون تأخرت مستحقاتهم أكثر من ${countNounGen(OVERDUE_DAYS, DAY)}`,
      detail: "التأخر الطويل يفسد شروط التوريد ويضعف موقفك في التفاوض.",
      action: "أضفها إلى دفعة أول الشهر.",
      actionLabel: "راجع المتأخرة",
      href: "/purchases/invoices?overdue=1",
      count: f.overdueSuppliers.length,
      amountMinor: f.overdueMinor,
      impact: { kind: "OWED", amountMinor: f.overdueMinor },
      evidence: f.overdueSuppliers,
    });
  }

  if (f.unclassifiedBankTx > 0) {
    out.push({
      id: "unclassified-bank",
      about: upTo(f.newest?.unclassified, f.unclassifiedBankTx),
      area: "BANK",
      severity: "HIGH",
      title: `${countNoun(f.unclassifiedBankTx, TRANSACTION)} في البنك تنتظر قرارك`,
      detail: `بقيمة ${riyals(f.unclassifiedBankAmountMinor)} ريال. لم يُعرف تصنيفها، أو عُرف أنها سداد لمورّد ولم تُسجَّل بعد.`,
      action: "حدّد تصنيف كل حركة مرة واحدة، وسيُطبَّق على الحركات المشابهة في كل كشف قادم.",
      actionLabel: "صنّف الحركات",
      /* التصنيف في الطابور — لا أعلى صفحة البنك وألفُ حركةٍ فوقها */
      href: "/attention?item=unclassified-bank",
      count: f.unclassifiedBankTx,
      amountMinor: f.unclassifiedBankAmountMinor,
      impact: { kind: "UNATTRIBUTED", amountMinor: f.unclassifiedBankAmountMinor },
      evidence: [],
    });
  }

  if (f.heldBankRows > 0) {
    out.push({
      id: "held-bank-rows",
      about: upTo(f.newest?.heldRows, f.heldBankRows ?? 0),
      area: "BANK",
      severity: "HIGH",
      title: `${countNoun(f.heldBankRows, TRANSACTION)} في البنك تنتظر قرارك، فالأدلة وحدها لا تكفي للبتّ`,
      detail: "سطر في الكشف يشبه حركة مسجّلة ولا يُعرف أهو هي أم حركة أخرى، أو مرجعه مكرر بمبلغ مختلف، أو حركة عندنا ليست في كشف البنك الذي يغطي يومها. وبلا قرار قد تضيع حوالة حقيقية، أو تبقى حركة مكررة تفسد الرصيد.",
      action: "قرّر في كل واحدة من صفحة البنك، ويُحفظ قرارك فلا تعود الحركة عند إعادة الاستيراد.",
      actionLabel: "قرّر في صفحة البنك",
      href: "/bank#queue",
      count: f.heldBankRows,
      /* الأثرُ معلومٌ (مالٌ قد لا يُنسب) وقدرُه لا — ولا يُفترض صفراً */
      impact: { kind: "UNATTRIBUTED", amountMinor: null },
      evidence: [],
    });
  }

  if (f.priceRiseAnnualMinor > 0) {
    out.push({
      id: "price-rises",
      area: "SUPPLIERS",
      severity: f.priceRiseAnnualMinor > 100_000 ? "HIGH" : "MEDIUM",
      title: "ارتفاع أسعار المورّدين",
      /* الجملةُ بعدد ما ارتفع — كانت «فاوض على الأصناف الثلاثة» فوق صنفٍ واحد */
      detail: f.priceRises.length === 1
        ? "صنف واحد ارتفع سعره عند مورّده، والأثر محسوب على كمية ما اشتريته منه في آخر سنة."
        : `${countNoun(f.priceRises.length, PRODUCT)} ارتفعت أسعارها عند مورّديها، والأثر محسوب على كمية ما اشتريته منها في آخر سنة.`,
      action: f.priceRises.length === 1
        ? "إن تغيّر حجم العبوة فسجّله من «تغيّر الحجم؟» بجانب السعر ليُحسب صحيحاً. وإن لم يتغيّر ففاوض المورّد أو اطلب عرض سعر من مورّد بديل."
        : `إن تغيّر حجم عبوة منها فسجّله من «تغيّر الحجم؟» بجانب السعر ليُحسب صحيحاً. وما لم يتغيّر ففاوض على ${f.priceRises.length === 2 ? "الصنفين" : "الأصناف الثلاثة الأعلى أثراً"}، أو اطلب عرض سعر من مورّد بديل.`,
      actionLabel: "قارن الأسعار",
      /*
        كان يفتح `/analysis` وجدولُ ارتفاع الأسعار في `/performance` —
        فمن ضغط الزرّ وصل إلى صفحةٍ لا تحمل ما وُعد به. وقد صارتا
        واحدة، والمرساة تنزل به إلى الجدول نفسه.
      */
      href: "/analysis#price-moves",
      count: f.priceRises.length,
      amountMinor: f.priceRiseAnnualMinor,
      impact: { kind: "ANNUAL", amountMinor: f.priceRiseAnnualMinor },
      evidence: f.priceRises,
    });
  }

  if ((f.lifecycleAnomalies?.length ?? 0) > 0) {
    const n = f.lifecycleAnomalies!.length;
    out.push({
      id: "lifecycle-anomalies",
      area: "BANK",
      severity: "HIGH",
      title: `${countNoun(n, TRANSACTION)} قرارها وتسجيلها المالي متناقضان`,
      detail: "اتُّخذ فيها قرار ولم تُقيَّد بدفعة، أو قُيّدت ثم صُنّفت أنها ليست سداداً. يُعرض هذا الخلل ولا يُصحَّح آلياً، فقد يكون سببه فشلاً في الحفظ أو حذفاً يدوياً.",
      action: "افتح الحركة وحدّد أي الأمرين هو الصحيح.",
      actionLabel: "راجع الحركة",
      href: f.firstAnomalyTransactionId ? txHref(f.firstAnomalyTransactionId) : "/bank",
      count: n,
      amountMinor: f.lifecycleAnomalyMinor ?? undefined,
      impact: { kind: "UNATTRIBUTED", amountMinor: f.lifecycleAnomalyMinor ?? null },
      evidence: f.lifecycleAnomalies!.slice(0, 6),
    });
  }

  /*
    حوالةٌ إلى حسابٍ غير حساب المورّد المعروف: «غيّرنا حسابنا» أشيعُ احتيالٍ على المنشآت
    الصغيرة. حرجٌ لأنّ ما يُستردّ يُستردّ في أيّامه الأولى — ويُغلق بـ«أعرفه» إن كان حسابَه.
  */
  if ((f.ibanAlerts?.length ?? 0) > 0) {
    const n = f.ibanAlerts!.length;
    out.push({
      id: "iban-mismatch",
      area: "PAYMENTS",
      severity: "CRITICAL",
      title: n === 1
        ? "حوالة لمورّد ذهبت إلى حساب غير حسابه المعروف"
        : `${countNoun(n, SUPPLIER)} حُوّل لهم إلى حساب غير حسابهم المعروف`,
      detail: "الآيبان في كشف البنك يختلف عن المسجّل في صفحة المورّد أو عما حُوّل له من قبل. ربما للمورّد حساب آخر، وربما رسالة «غيّرنا حسابنا» مزوّرة.",
      action: "قارن بين الآيبانين. إن كنت تعرف الحساب فأغلق البند بـ«أعرفه»، وإلا فاتصل بالمورّد على رقمه المعروف وبالبنك قبل أي تحويل آخر.",
      actionLabel: "قارن الحسابين",
      href: "/attention?item=iban-mismatch",
      count: n,
      amountMinor: f.ibanAlertMinor ?? undefined,
      impact: { kind: "AT_RISK", amountMinor: f.ibanAlertMinor ?? null },
      evidence: f.ibanAlerts!.slice(0, 6),
    });
  }

  /*
    الغائبُ لا يُرى في جدول: يومٌ يصل في مثله إيداعُ الشبكة ولم يصل. تحذيرٌ لا حكم —
    قد يكون المقهى مغلقاً، فيُسكته صاحبُه في صفحته بسببه. والمبلغُ تقديرٌ فلا يُجمع أثراً.
  */
  if ((f.missingSettlements?.length ?? 0) > 0) {
    const days = f.missingSettlements!;
    out.push({
      id: "pos-missing-settlement",
      area: "BANK",
      severity: "HIGH",
      title: days.length === 1
        ? `تسوية شبكة ${formatDay(days[0].day)} لم تصل`
        : `${countNoun(days.length, DAY)} لم تصل تسوية شبكتها`,
      detail: "في مثل هذه الأيام من الأسابيع الماضية كان يصل إيداع الشبكة، ولا يوجد له إيداع في كشف البنك.",
      action: "راجع تقرير جهاز نقاط البيع لذلك اليوم، ثم كشف البنك. وإن كان المقهى مغلقاً فأسكت التنبيه من صفحته.",
      actionLabel: "افتح تسويات الشبكة",
      href: "/money/pos#missing",
      count: days.length,
      impact: { kind: "AT_RISK", amountMinor: null },
      evidence: days.slice(0, 6).map((d) => ({
        label: formatDay(d.day),
        sub: d.usualMinor === null ? "لا يوجد تقدير لمثله" : `المعتاد في مثل هذا اليوم نحو ${formatRiyalsDisplay(d.usualMinor)} (تقدير)`,
      })),
    });
  }

  /*
    توريدٌ واحد بفاتورتين: أفال ألغت 00080 وأصدرت 00084 بالبنود نفسها بعد يومين، وكشفُها
    حملهما معاً فدُفعتا — ‏١٬٩٩٨٫٧٠ لم يرها أحدٌ شهرين. سؤالٌ لا حكم: يُغلق بـ«توريدان فعلاً».
  */
  /*
    رصيدٌ «لك» عند المورّد هو دفعةٌ قُيّدت مرّتين بيد: إن بقي خُصم من فاتورته القادمة فلا
    تُدفع وهي مستحقّة. تحذيرٌ يُحسم بضغطة المالك — لا إلغاءٌ آليّ.
  */
  if ((f.duplicateHandPayments?.length ?? 0) > 0) {
    const list = f.duplicateHandPayments!;
    const total = list.reduce((s, r) => s + r.creditMinor, 0);
    out.push({
      id: "duplicate-hand-payments",
      area: "PAYMENTS",
      severity: "HIGH",
      title: list.length === 1
        ? `دفعة قُيّدت مرتين بيدك لـ${list[0].supplierName}، فيظهر لك عنده رصيد ليس لك`
        : `${countNoun(list.length, SUPPLIER)} يظهر لك عندهم رصيد من دفعات قُيّدت مرتين بيدك`,
      detail: "سجّلت الفاتورة مسدّدة بيدك، ثم سُجّلت مسدّدة مرة أخرى، أو دُمجت نسختها المسدّدة أو حُذف قيدها. لا حوالة في الكشف ولا إيصال يشهد بأن المال خرج مرتين، فالرصيد على الورق فقط، وإن بقي خُصم من فاتورة المورّد القادمة.",
      action: "افتح الدفعة وراجع سبب عدّها مكرّرة. إن كانت مكرّرة فألغِ القيد المكرّر، وإن كنت دفعت فعلاً مرتين فأبقِها رصيداً.",
      actionLabel: "ألغِ القيد المكرّر",
      href: "/attention?item=duplicate-hand-payments",
      count: list.length,
      amountMinor: total,
      impact: { kind: "AT_RISK", amountMinor: total },
      evidence: list.slice(0, 6).map((r) => ({
        label: r.supplierName.slice(0, 45),
        sub: r.count === 1 ? "دفعة واحدة بلا حوالة ولا إيصال" : `${r.count} دفعات بلا حوالة ولا إيصال`,
        amountMinor: r.creditMinor,
        href: `/suppliers/${r.supplierSlug}`,
      })),
      needs: "invoice:remove",
    });
  }

  if ((f.repeatDeliveries?.length ?? 0) > 0) {
    const list = f.repeatDeliveries!;
    const total = list.reduce((s, r) => s + r.atStakeMinor, 0);
    const paid = list.filter((r) => r.bothPaid).length;
    out.push({
      id: "repeat-delivery",
      area: "INVOICES",
      severity: paid > 0 ? "CRITICAL" : "HIGH",
      title: list.length === 1
        ? `توريد من ${list[0].supplierName} يبدو مسجّلاً مرتين`
        : `${list.length} توريدات تبدو مسجّلة مرتين`,
      detail: "فاتورتان للمورّد نفسه بالأصناف والكميات نفسها، والمدة بينهما أقصر من المعتاد في توريده. الأرجح أن إحداهما أُلغيت وصدرت الأخرى بدلاً منها، لكن الاثنتين بقيتا مسجّلتين."
        + (paid > 0 ? " وقد سُدّدت الاثنتان." : ""),
      action: paid > 0
        ? "اسأل المورّد. إن كانت إحداهما ملغاة فألغها عندنا، واطلب إشعاراً دائناً أو خصماً من الفاتورة القادمة."
        : "اسأل المورّد قبل أن تدفع. إن كانت إحداهما ملغاة فألغها عندنا.",
      actionLabel: "قارن الفاتورتين",
      href: "/purchases/foodics#repeat",
      count: list.length,
      amountMinor: total,
      impact: { kind: paid > 0 ? "RECOVERABLE" : "AT_RISK", amountMinor: total },
      evidence: list.slice(0, 6).map((r) => ({
        label: `${r.supplierName} · ${r.firstNumber} و${r.secondNumber}`,
        sub: `بينهما ${r.gapDays === 0 ? "اليوم نفسه" : r.gapDays === 1 ? "يوم" : r.gapDays === 2 ? "يومان" : countNoun(r.gapDays, DAY)}`
          + (r.foodicsReceipts === 1 ? " · وفودكس سجّل استلاماً واحداً" : r.foodicsReceipts === 0 ? " · ولا يوجد استلام في فودكس" : "")
          + (r.bothPaid ? " · سُدّدتا" : ""),
        amountMinor: r.atStakeMinor,
        href: "/purchases/foodics#repeat",
      })),
    });
  }
  /*
    تنبيهاتُ المشتريات عند مسؤولها في رابطه (`purchase-alerts.ts`) — ولا يعود منها إلى صاحب المقهى إلّا
    ما قال «هذا للإدارة»، وما بقي أسبوعاً بلا علاج. وتفصيلُها كلِّها في لوح البند.
  */
  const back = f.purchaseWithOwner;
  if (back && back.returned + back.overdue > 0) {
    const waitingText = `${countNoun(back.overdue, ALERT)} ${back.overdue === 1 ? "لم يعالجه" : back.overdue === 2 ? "لم يعالجهما" : "لم يعالجها"} مسؤول المشتريات منذ أسبوع`;
    out.push({
      id: "purchase-returned",
      about: back.ids ? about(...back.ids) : undefined,
      area: "INVOICES",
      severity: "MEDIUM",
      title: back.returned > 0 ? `مسؤول المشتريات أعاد إليك ${back.returned === 1 ? "تنبيهاً" : countNounGen(back.returned, ALERT)}` : waitingText,
      detail: back.returned > 0
        ? `كتب سبب إعادة كل تنبيه، ويحتاج قرارك.${back.overdue > 0 ? ` و${waitingText}.` : ""}`
        : "وصلته في رابطه ولم يجب عنها، والسبب الذي أظهرها ما زال قائماً.",
      action: back.returned > 0 ? "اقرأ ما كتبه، ثم عالج التنبيه أو أعده إليه أو أسكته." : "ذكّره بها، أو أسكت ما لا يحتاج عملاً.",
      actionLabel: "افتح التنبيهات",
      href: "/attention?item=purchase-returned",
      count: back.returned + back.overdue,
      impact: { kind: "BLOCKED", amountMinor: null },
      evidence: [],
      needs: "amounts:view",
    });
  }

  /*
    مبدئيّةٌ في الدرايف بلا أصلها: لا تُقيَّد ديناً ولا تُخصم ضريبتُها، وما حُوِّل على أساسها
    يُخصَّص بالأقدم أوّلاً على فاتورةٍ سابقة — فيبدو القديمُ مسدَّداً وهو ليس المقصود.
  */
  if ((f.orphanProformas?.length ?? 0) > 0) {
    const list = f.orphanProformas!;
    out.push({
      id: "proforma-without-invoice",
      area: "INVOICES",
      severity: "HIGH",
      title: list.length === 1
        ? `فاتورة مبدئية من ${list[0].supplierName} بلا فاتورتها الضريبية`
        : list.length === 2 ? "فاتورتان مبدئيتان بلا فاتورتيهما الضريبيتين"
        : list.length <= 10 ? `${list.length} فواتير مبدئية بلا فواتيرها الضريبية` : `${list.length} فاتورةً مبدئيةً بلا فواتيرها الضريبية`,
      detail: "الموجود في الدرايف فاتورة مبدئية (Proforma) لا الفاتورة الضريبية، فلا تُسجَّل ولا تُخصم ضريبتها. وما تحوّله للمورّد على أساسها يُخصَّص على أقدم فواتيره المفتوحة.",
      action: "اطلب الفاتورة الضريبية من المورّد وارفعها، ثم راجع الفواتير التي خُصّص عليها ما حوّلته له.",
      actionLabel: list.length === 1 ? "افتح حساب المورّد" : "افتح المستندات",
      href: list.length === 1 ? `/suppliers/${list[0].supplierSlug}` : "/documents",
      count: list.length,
      impact: { kind: "BLOCKED", amountMinor: null },
      evidence: list.slice(0, 6).map((p) => ({
        label: `${p.supplierName} · ${p.number ?? "بلا رقم"}`,
        sub: p.periodMonth ? `مبدئية ${formatMonth(p.periodMonth)}` : "مبدئية",
        href: `/suppliers/${p.supplierSlug}`,
      })),
    });
  }

  /*
    فودكس والبنك: دفعةٌ لم يُوجد لها مقطعٌ من بطاقات فودكس يقاربها. «وصل أقلّ» مالٌ قد
    يكون لم يصل؛ و«وصل أكثر» بيعٌ دُفع بالبطاقة وسُجّل بغيرها — يُراجَع ولا يُخاف عليه.
  */
  if ((f.foodicsCardGaps?.length ?? 0) > 0) {
    const gaps = f.foodicsCardGaps!;
    const short = gaps.filter((g) => g.gapMinor > 0);
    const shortMinor = short.reduce((s, g) => s + g.gapMinor, 0);
    out.push({
      id: "foodics-card-gap",
      about: upTo(gaps.map((g) => g.day).sort().at(-1), gaps.length),
      area: "BANK",
      severity: short.length > 0 ? "HIGH" : "MEDIUM",
      title: gaps.length === 1
        ? `دفعة شبكة ${formatDay(gaps[0].day)} لا تطابق بطاقات فودكس`
        : gaps.length === 2 ? "دفعتا شبكة لا تطابقان بطاقات فودكس"
        : gaps.length <= 10 ? `${gaps.length} دفعات شبكة لا تطابق بطاقات فودكس` : `${gaps.length} دفعةَ شبكة لا تطابق بطاقات فودكس`,
      detail: short.length > 0
        ? "في بعض الأيام سجّل فودكس بطاقات أكثر مما دخل الحساب، وفي أيام أخرى دخل الحساب أكثر مما سجّله."
        : gaps.some((g) => g.overCause === "BEYOND_CASH")
          ? "دخل الحساب من الشبكة أكثر مما سجّله فودكس بالبطاقة، وأكثر من نقد تلك الليلة كله. فليس بيعاً سُجّل نقداً: إما بيع بالبطاقة لم يُسجَّل في فودكس، فهو خارج المبيعات والإقرار الضريبي، وإما مبلغ مرّ بالجهاز وليس بيعاً."
          : "دخل الحساب من الشبكة أكثر مما سجّله فودكس بالبطاقة. ربما بيع سُجّل نقداً ودُفع بالبطاقة، أو عملية على الجهاز بلا طلب.",
      action: "افتح الدفعة، وقارن إيصالات الجهاز لتلك الليلة بطلباتها في فودكس. وإن عرفت السبب فأسكت التنبيه.",
      actionLabel: "افتح فودكس والبنك",
      href: "/money/foodics#flagged",
      count: gaps.length,
      impact: { kind: "AT_RISK", amountMinor: short.length > 0 ? shortMinor : null },
      evidence: gaps.slice(0, 6).map((g) => ({
        label: `دفعة ${formatDay(g.day)}`,
        sub: g.gapMinor > 0 ? "وصل إلى البنك أقل مما في فودكس"
          : g.unusualScheme ? `وصل أكثر، ودفعة ${schemeLabel(g.unusualScheme.code)} وحدها ${formatRiyalsDisplay(g.unusualScheme.amountMinor)} وعادتها نحو ${formatRiyalsDisplay(g.unusualScheme.usualMinor)}`
          : g.overCause === "BEYOND_CASH" ? "وصل أكثر، والفرق أكبر من نقد تلك الليلة كله"
          : g.overCause === "CASH_COVERS" ? "وصل أكثر، وربما سُجّل بيع بالبطاقة نقداً"
          : "وصل إلى البنك أكثر مما في فودكس",
        amountMinor: Math.abs(g.gapMinor),
      })),
    });
  }

  /* فاتورةٌ واحدة ومبلغان: أحدُ الطرفين قرأ أو أدخل خطأً، والمستندُ هو الحكم */
  if ((f.foodicsPurchaseDiffers?.length ?? 0) > 0) {
    const list = f.foodicsPurchaseDiffers!;
    out.push({
      id: "foodics-purchase-differs",
      area: "INVOICES",
      severity: "MEDIUM",
      title: list.length === 1
        ? `مبلغ فاتورة ${list[0].supplierName} في فودكس يختلف عما عندنا`
        : `${countNoun(list.length, INVOICE)} يختلف مبلغها في فودكس عما عندنا`,
      detail: "رقم الفاتورة واحد عند الطرفين لكن الإجمالي مختلف، فأحدهما قُرئ أو أُدخل خطأً.",
      action: "افتح المستند وقرّر: صحّح الفاتورة إن كان الخطأ في قراءتنا، أو صحّح فودكس إن كان الخطأ فيه.",
      actionLabel: "قارن في فودكس والفواتير",
      href: "/purchases/foodics#differs",
      count: list.length,
      impact: { kind: "UNATTRIBUTED", amountMinor: list.reduce((s, x) => s + Math.abs(x.gapMinor), 0) },
      evidence: list.slice(0, 6).map((x) => ({ label: `${x.supplierName} · ${x.invoiceNumber}`, sub: "الفرق بين الطرفين", amountMinor: Math.abs(x.gapMinor) })),
    });
  }

  /* بضاعةٌ أُدخلت مخزونَ فودكس لمورّدٍ نعرفه ولا فاتورةَ لها في الدرايف — مستندٌ لم يصل */
  if ((f.foodicsPurchaseMissing?.length ?? 0) > 0) {
    const list = f.foodicsPurchaseMissing!;
    out.push({
      id: "foodics-purchase-missing",
      area: "INVOICES",
      severity: "MEDIUM",
      title: list.length === 1
        ? `شراء من ${list[0].supplierName} في فودكس بلا فاتورة عندنا`
        : list.length === 2 ? "حركتا شراء في فودكس بلا فاتورة عندنا"
        : list.length <= 10 ? `${list.length} حركات شراء في فودكس بلا فاتورة عندنا` : `${list.length} حركةَ شراء في فودكس بلا فاتورة عندنا`,
      detail: "حركة شراء مرحّلة في فودكس لمورّد مربوط، ولا توجد في الدرايف فاتورة برقمها نفسه أو بتاريخها ومبلغها.",
      action: "اطلب الفاتورة من المورّد أو ارفعها. وإن لم تكن هناك فاتورة متوقعة فأسكت التنبيه من صفحته.",
      actionLabel: "افتح فودكس والفواتير",
      href: "/purchases/foodics#only-foodics",
      count: list.length,
      amountMinor: list.reduce((s, x) => s + x.totalMinor, 0),
      impact: { kind: "UNATTRIBUTED", amountMinor: list.reduce((s, x) => s + x.totalMinor, 0) },
      evidence: list.slice(0, 6).map((x) => ({ label: `${x.supplierName} · ${x.invoiceNumber ?? "بلا رقم"}`, amountMinor: x.totalMinor })),
    });
  }

  /* ── المساحةُ الماليّة ── */

  /*
    مزامنةٌ وقفت بلا أن يعلم أحد: فودكس يُقرأ حين يُفتَح التطبيق، فإن مضى يومٌ وأكثر
    فمبيعاتُ أمس وصناديقُه ليست هنا — وكلُّ رقمٍ في «المالية» ناقصٌ بقدرها.
  */
  if (f.foodicsStaleHours != null) {
    const days = Math.floor(f.foodicsStaleHours / 24);
    out.push({
      id: "foodics-stale",
      about: about(f.foodicsStaleSince ?? null),
      area: "DATA",
      severity: days >= 3 ? "HIGH" : "MEDIUM",
      title: days >= 1 ? `لم تُقرأ بيانات فودكس منذ ${countNounGen(days, DAY)}` : "لم تُقرأ بيانات فودكس منذ أكثر من يوم",
      detail: "آخر مزامنة ناجحة قديمة. مبيعات الأيام التي تلتها وصناديقها ليست في النظام، فأرقام المبيعات والربح والجرد ناقصة بقدرها.",
      action: "اضغط «زامن الآن». وإن رفض فودكس المفتاح فقد أُلغي من «Authorized Apps»، فاطلب مفتاحاً جديداً.",
      actionLabel: "زامن فودكس",
      href: "/money/foodics",
      count: 1,
      impact: { kind: "BLOCKED", amountMinor: null },
      evidence: [],
    });
  }

  /*
    الإقفالُ شهادة، وأرقامُها خُتمت يومَه. فإن قال الحسابُ الآن غيرَها — فاتورةٌ قُيّدت في شهرٍ
    قبله، أو اختيارٌ ضريبيّ، أو حركةٌ أُعيد تصنيفها — فما قيل للمحاسب لم يعد ما في الدفاتر.
    تنبيهٌ لا منع: قد يكون التغيير صحيحاً، فيُعاد الإقفالُ ليُختم من جديد، أو «علمت».
  */
  const drift = f.sealDrift?.findings ?? [];
  if (drift.length > 0) {
    const months = [...new Set(drift.map((d) => d.month))].sort();
    const first = drift[0];
    out.push({
      id: "sealed-month-drift",
      area: "DATA",
      severity: "HIGH",
      title: "أرقام شهر مقفل تغيّرت بعد إقفاله",
      detail: `${months.map(formatMonth).join(" و")}: ${first.figure} ${driftLine(first)}${drift.length > 1 ? `، و${countNoun(drift.length - 1, FIGURE)} غيره` : ""}. فحص ${f.sealDrift?.checkedAt ?? ""}.`,
      action: "افتح الشهر وانظر ما تغيّر. إن كان التغيير صحيحاً فأعد فتح الشهر ثم أقفله لتُختم أرقامه من جديد، وإن لم يكن فصحّح ما غيّره.",
      actionLabel: "افتح إقفال الشهر",
      href: "/close",
      count: drift.length,
      /* بصمةُ التغيّر: إن تحرّك رقمٌ آخر عاد البندُ بعد «علمت» */
      amountMinor: driftMagnitude(drift),
      impact: { kind: "BLOCKED", amountMinor: null },
      evidence: drift.slice(0, 8).map((d) => ({ label: `${formatMonth(d.month)} · ${d.figure}`, sub: driftLine(d) })),
      needs: "month:close",
    });
  }

  /* القراءةُ الذكيّة تقف حين ينفد رصيدُها، ولا يعلم أحدٌ حتى تسقط أوّلُ فاتورة */
  const ai = f.aiBalanceLow ?? null;
  if (ai) {
    out.push({
      id: "ai-balance-low",
      /* ينزل كلَّ يوم فلا يعود لنزوله؛ ويعود إن نفد، أو إن شُحن ثمّ قلّ ثانيةً */
      about: [{ k: ai.available ? "يقلّ" : "نفد", a: ai.cents ?? null }],
      area: "DATA",
      severity: ai.available ? "HIGH" : "CRITICAL",
      title: "رصيد القراءة الذكيّة ينفد",
      detail: ai.available
        ? `بقي ${ai.display} عند DeepSeek (فحص ${ai.checkedAt}). حين ينفد تقف قراءة الفواتير والكشوف وتنتظر المراجعة اليدوية.`
        : `يقول المزوّد إن الرصيد لا يكفي (${ai.display}، فحص ${ai.checkedAt}). قراءة الفواتير والكشوف متوقفة حتى يُشحن.`,
      action: "اشحن رصيد حساب DeepSeek من platform.deepseek.com. يُعاد الفحص كل صباح.",
      actionLabel: "اعرض الرصيد",
      href: "/settings#system",
      count: 1,
      impact: { kind: "BLOCKED", amountMinor: null },
      evidence: [],
    });
  }

  /*
    شهرٌ مفتوح بين أشهرٍ مقفلة: يُكتب فيه ويُعدَّل بلا قفل، وما بعده مختومٌ على أرقامه — يوليو ٢٠٢٦
    بقي مفتوحاً ومايو ويونيو وأغسطس وسبتمبر مقفلة. وُجد بمراجعةٍ يدويّة فصار بنداً.
  */
  const leftOpen = f.monthsLeftOpen ?? [];
  if (leftOpen.length > 0) {
    out.push({
      id: "month-left-open",
      area: "DATA",
      severity: "HIGH",
      title: leftOpen.length === 1
        ? `${formatMonth(leftOpen[0])} ما زال مفتوحاً وبعده أشهر مقفلة`
        : `${countNoun(leftOpen.length, MONTH)} ما زالت مفتوحة وبعدها أشهر مقفلة`,
      detail: `${leftOpen.map(formatMonth).join("، ")}: يمكن أن يُضاف فيه أو يُعدَّل بلا قفل، فتتغيّر أرقامه وضريبته بعد أن أُقفل ما بعده.`,
      action: "افتحه في «إقفال الشهر» وراجع فحوصه ثم أقفله. وإن كان مفتوحاً عن قصد فاتركه.",
      actionLabel: "افتح إقفاله",
      href: `/close?month=${leftOpen[0]}`,
      count: leftOpen.length,
      impact: { kind: "BLOCKED", amountMinor: null },
      evidence: leftOpen.map((m) => ({ label: formatMonth(m), href: `/close?month=${m}` })),
      needs: "month:close",
    });
  }

  /*
    سعرُ وحدةٍ من الفواتير يخالف الكتالوج أضعافاً — عبوةٌ كُتبت خطأً تدخل «الربح» تكلفةً أصغرَ أو أكبر
    بالنسبة نفسها (ماءُ أوسكا ٣٣٠ ضعفاً). وُجد بفحصٍ يدويّ فصار فحصَ صباح.
  */
  const uc = f.unitCostSuspects ?? [];
  if (uc.length > 0) {
    const fmt = (r: number) => (r >= 1 ? `${Math.round(r)} أضعاف` : `${Math.round(1 / r)} أضعاف أقل`);
    out.push({
      id: "unit-cost-suspect",
      area: "DATA",
      severity: "HIGH",
      title: uc.length === 1
        ? `سعر وحدة ${uc[0].name} من الفواتير لا يُصدَّق`
        : `${countNoun(uc.length, PRODUCT)} سعر وحدتها من الفواتير لا يُصدَّق`,
      detail: "سعر الوحدة المحسوب من فواتيرها يخالف تكلفة الكتالوج في فودكس ثلاثة أضعاف أو أكثر. الأرجح أن «ما في الوحدة» عند المورّد كُتب خطأ، فتكلفة ما بيع منه في «الربح» أصغر أو أكبر بالنسبة نفسها.",
      action: "افتح «المشترى والمباع»، وصحّح ما في الوحدة لكل صنف مورّد تحت السعر المخالف.",
      actionLabel: "صحّح العبوات",
      href: "/finance/stock#unit-cost",
      count: uc.length,
      impact: { kind: "UNATTRIBUTED", amountMinor: null },
      evidence: uc.slice(0, 8).map((x) => ({ label: x.name, sub: `سعر الفواتير ${fmt(x.ratio)} من الكتالوج`, href: "/finance/stock#unit-cost" })),
      needs: "amounts:view",
    });
  }

  /* عدٌّ قفز عن دفتر صنفه بلا شراء: «٩٬٠٠٠» وكان ٨٨. الحسابُ استبعده، وتصحيحُه في فودكس يعيده */
  const cj = f.countJumps ?? [];
  if (cj.length > 0) {
    out.push({
      id: "count-jump",
      about: about(...cj.map((x) => `${x.name}|${x.day}`)),
      area: "DATA",
      severity: "MEDIUM",
      title: cj.length === 1 ? `عدّ «${cj[0].name}» لا يُصدَّق: ${cj[0].counted}` : `${countNoun(cj.length, PRODUCT)} عدّها الأخير لا يُصدَّق`,
      detail: "قفز العدّ عن آخر عدّ قبله قفزة لا يفسّرها شراء، والأرجح خطأ في كتابة الرقم أو وحدته. لم يدخل هذا العدّ في الربح ولا في «كم بقي»، واعتُمد العدّ الذي قبله.",
      action: "صحّح الرقم في جرد فودكس، ويزول هذا السؤال بعد المزامنة التالية. وإن كان العدّ صحيحاً فالناقص فاتورة شراء لم تُسجَّل.",
      actionLabel: "افتح الصنف",
      href: cj.length === 1 ? `/inventory/items/${cj[0].productId}` : "/finance/stock",
      count: cj.length,
      impact: { kind: "UNATTRIBUTED", amountMinor: null },
      evidence: cj.slice(0, 8).map((x) => ({ label: x.name, sub: `عُدّ ${x.counted} في ${formatDay(x.day)}، وكان ${x.last} في ${formatDay(x.lastDay)}`, href: `/inventory/items/${x.productId}` })),
      needs: "inventory:count",
    });
  }

  /*
    ما خرج من الرفّ زيادةً على العادة — لا على الوصفة: ضبطُ الطحن يزيد عن الوصفة كلَّ أسبوع بالقدر نفسه،
    والسؤالُ عنه كلَّ أسبوع يُميت التنبيه. فيُقاس الجردُ على ما خرج في الجرود قبله لمثل بيعه.
  */
  const bu = f.beyondUsual ?? [];
  if (bu.length > 0) {
    out.push({
      id: "count-beyond-usual",
      about: about(...bu.map((x) => `${x.productId}|${x.to}`)),
      area: "DATA",
      severity: "MEDIUM",
      title: bu.length === 1
        ? `خرج ${bu[0].beyond} من «${bu[0].name}» زيادة على المعتاد`
        : `${countNoun(bu.length, PRODUCT)} خرج منها في الجرد الأخير أكثر من المعتاد`,
      detail: `الجرعة الزائدة عن الوصفة تتكرر كل أسبوع بالقدر نفسه وهي محسوبة في المعتاد. وهذا زاد عليها بين ${formatDay(bu[0].from)} و${formatDay(bu[0].to)}، فالأرجح هدر لم يُسجَّل، أو كيس خرج أو نُقل إلى صنف آخر، أو خطأ في العدّ.`,
      action: "اسأل من كان يعمل في تلك الأيام ما دام يتذكر، وأعد عدّ الصنف إن شككت في الرقم.",
      actionLabel: "افتح الصنف",
      href: bu.length === 1 ? `/inventory/items/${bu[0].productId}` : "/inventory/recipes#real-use",
      count: bu.length,
      impact: { kind: "AT_RISK", amountMinor: bu.reduce((s, x) => s + x.minor, 0) },
      evidence: bu.slice(0, 8).map((x) => ({
        label: x.name, sub: `خرج ${x.left}، والمعتاد لمثل ما بيع ${x.usual} (من ${countNounGen(x.counts, STOCK_COUNT)} قبله)`, amountMinor: x.minor,
        href: `/inventory/items/${x.productId}`,
      })),
      needs: "inventory:count",
    });
  }

  /* لا يُباع من رفٍّ فارغ: التقديرُ هو الخطأ — شراءٌ لم يُسجَّل أو عدٌّ ناقص، ويُحسم أمام الرفّ */
  const pe = f.pastEmpty ?? [];
  if (pe.length > 0) {
    out.push({
      id: "sold-past-empty",
      about: about(...pe.map((x) => `${x.productId}|${x.countDay}`)),
      area: "DATA",
      severity: "MEDIUM",
      title: pe.length === 1 ? `«${pe[0].name}» يُباع ورفه فارغ في الحساب` : `${countNoun(pe.length, PRODUCT)} تُباع ورفها فارغ في الحساب`,
      detail: "بيع منها أكثر مما عُدّ على الرف وما سُجّل شراؤه بعده. فإما أن شراءً وصل ولم تُسجّل فاتورته، وإما أن آخر عدّ كان ناقصاً. وحتى يُعرف، لا يُحسب كم يكفي ولا يُقترح طلبها.",
      action: "إن وصل منها شيء فصوّر فاتورته، وإلا فعُدّها من جديد.",
      actionLabel: "افتح الصنف",
      href: pe.length === 1 ? `/inventory/items/${pe[0].productId}` : "/inventory/order#recount",
      count: pe.length,
      impact: { kind: "BLOCKED", amountMinor: null },
      evidence: pe.slice(0, 12).map((x) => ({ label: x.name, sub: pastEmptyWords(x), href: `/inventory/items/${x.productId}`, signalKey: x.key })),
      needs: "inventory:view",
    });
  }

  /*
    يومٌ بيعُه دون معتاد يومه بكثير — جهازُ فودكس لم يُزامن، أو طلباتٌ لم تُسجَّل، أو ركودٌ حقيقيّ:
    كلُّها تُسأل في يومها لا آخرَ الشهر. خمسةُ أيّامٍ من مئةٍ وستّين في التاريخ.
  */
  if (f.lowSalesDay) {
    const l = f.lowSalesDay;
    out.push({
      id: "sales-day-low",
      about: about(l.day),
      area: "DATA",
      severity: "MEDIUM",
      title: `مبيعات ${formatWeekday(l.day).split(" ")[0]} ${formatDay(l.day)} أقل من معتادها بـ${Math.abs(Math.round(l.vsBp / 100))}٪`,
      detail: "أقل بكثير من متوسط اليوم نفسه في الأسابيع الأربعة السابقة. قد يكون جهاز فودكس لم يُزامن، أو طلبات لم تُسجَّل، أو ركوداً حقيقياً.",
      action: "تأكد أن أجهزة فودكس كانت متصلة وأن كل الطلبات سُجّلت، وراجع صندوق ذلك اليوم. وإن كان السبب معروفاً فأجّل البند.",
      actionLabel: "افتح المبيعات",
      href: "/finance/sales",
      count: 1,
      impact: { kind: "UNATTRIBUTED", amountMinor: null },
      evidence: [],
      needs: "amounts:view",
    });
  }

  /*
    المبيعاتُ تنزل أسابيعَ — كلُّ شاشةٍ كانت تقارن بالأسبوع الماضي، فنزلت نحو الثلث في أربعة أشهرٍ ولم
    يقلها أحد. والحكمُ أسبوعيّ فلا يتبدّل المبلغُ كلَّ صباح ولا ينفكّ تأجيلُه.
  */
  if (f.salesSlide) {
    const t = f.salesSlide;
    const falling = t.direction === "FALLING";
    const amountMinor = Math.abs(falling ? t.deltaMinor : t.vsBestMinor);
    out.push({
      id: "sales-slide",
      area: "SALES",
      severity: falling ? "HIGH" : "MEDIUM",
      title: headline(t),
      detail: [
        falling ? `آخر أربعة أسابيع مقابل الأربعة التي قبلها.` : `آخر أربعة أسابيع مقابل أفضل أربعة أسابيع بلغها المقهى.`,
        falling ? latestLine(t) : null,
        causeOf(t),
        f.market ? marketVerdict(f.market) : null,
      ].filter(Boolean).join(" "),
      action: "افتح «النموّ» لترى أي وقت نقص أكثر. غيّر فيه شيئاً واحداً وسجّله تجربة، ويقيس النظام أثره.",
      actionLabel: "افتح النموّ",
      href: "/finance/growth",
      count: 1,
      amountMinor,
      impact: { kind: "SLIPPING", amountMinor },
      evidence: falling ? mainSegments(t).map((s) => ({ label: s.label, sub: `${countNoun(s.now.orders, ORDER)} بدل ${s.before.orders}`, amountMinor: Math.abs(s.deltaMinor) })) : [],
      needs: "amounts:view",
    });
  }
  /*
    صنفٌ يُطلب كلَّ يومٍ ولم يُبع منذ أيّام: لا يقوله فودكس ولا يلاحظه من لا يقف خلف الطاولة. ولا يُجزم
    بأنّه نفد — الموقوفُ قصداً يُسكَت بضغطة، ولا يعود إلّا إن بيع ثمّ غاب من جديد.
  */
  const absent = f.itemsAbsent ?? [];
  if (absent.length > 0) {
    out.push({
      id: "items-absent",
      about: about(...absent.map((a) => a.key)),
      area: "SALES",
      severity: "MEDIUM",
      title: absent.length === 1
        ? `«${absent[0].name}» لم يُبع منذ ${formatDay(absent[0].lastDay)}`
        : `غاب عن البيع ${countNoun(absent.length, PRODUCT)} منذ أيام`,
      detail: "مرّت طلبات كان يُنتظر أن يُطلب فيها، ولم يُطلب مرة واحدة. فإما نفد، وإما أُوقف بيعه، ولا يسجّل فودكس أيهما.",
      action: "اسأل الفريق: أنفد أم أُوقف؟ إن نفد فاطلبه. وإن أُوقف بقرارك فاختر «علمت، لا تظهرها».",
      actionLabel: "ما غاب عن البيع",
      href: "/finance/menu#absent",
      count: absent.length,
      impact: { kind: "SLIPPING", amountMinor: null },
      evidence: absent.slice(0, 8).map((a) => ({
        label: a.name, sub: `آخر بيع ${formatDay(a.lastDay)} · كان يُنتظر بيع نحو ${Math.round(a.missedMilli / 1000)} منه منذ ذلك اليوم`, signalKey: a.key,
      })),
      needs: "amounts:view",
    });
  }
  if (f.monthWarning) {
    const w = f.monthWarning;
    const lossMinor = Math.abs(w.expectedMinor);
    out.push({
      id: "month-loss",
      about: about(`${w.month}:${w.kind}`),
      area: "SALES",
      severity: w.kind === "LOSS" ? "HIGH" : "MEDIUM",
      title: w.kind === "LOSS" ? `${formatMonth(w.month)} يتّجه إلى خسارة` : `${formatMonth(w.month)} قد لا يغطّي مصاريفه`,
      detail: `إن بقي البيع كمعتاده نقص نحو ${formatRiyalsDisplay(lossMinor)} ريال عن مصاريف المقهى، قبل أي تحويل لحسابك.`,
      action: w.restNeedPerDayMinor === null
        ? "افتح «هدف البيع» لترى أي مصروف أكبر من المعتاد."
        : `يلزم ${formatRiyalsDisplay(w.restNeedPerDayMinor)} ريال كل يوم حتى آخر الشهر (${countNoun(w.daysLeft, DAY)}). افتح «هدف البيع» وجرّب في «ماذا لو؟» ما يسدّ الفرق.`,
      actionLabel: "افتح هدف البيع",
      href: "/finance/target",
      count: 1,
      amountMinor: lossMinor,
      impact: { kind: "SLIPPING", amountMinor: lossMinor },
      evidence: [],
      needs: "amounts:view",
    });
  }
  const suspects = f.dividendSuspects ?? [];
  if (suspects.length > 0) {
    const total = suspects.reduce((s, x) => s + x.amountMinor, 0);
    out.push({
      id: "dividend-question",
      area: "BANK",
      severity: "MEDIUM",
      title: suspects.length === 1 ? `أهذه الحوالة من توزيع الأرباح؟ ${formatRiyalsDisplay(total)} ريال في ${formatDay(suspects[0].day)}` : "حوالات إليك تشبه ما بقي من توزيع الأرباح",
      detail: "هي الآن تحويل شخصي، فتُطرح من ربح شهرها. وإن كانت من التوزيع الذي أعلنته فلا تُطرح.",
      action: "اضغط «من توزيع الأرباح» بجانبها. وإن لم تكن منه فأجّل هذا السؤال.",
      actionLabel: "احسمها",
      href: "/money/owner#dividends",
      count: suspects.length,
      impact: { kind: "UNATTRIBUTED", amountMinor: total },
      evidence: suspects.map((x) => ({ label: formatDay(x.day), amountMinor: x.amountMinor })),
      needs: "payment:approve",
    });
  }
  const missingSent = suspects.length > 0 ? [] : f.dividendMissing ?? [];
  if (missingSent.length > 0) {
    const total = missingSent.reduce((s, x) => s + x.leftMinor, 0);
    out.push({
      id: "dividend-missing",
      about: about(...missingSent.map((x) => x.sentOn)),
      area: "BANK",
      severity: "MEDIUM",
      title: `قلت إنك حوّلت ${formatRiyalsDisplay(total)} ريال من توزيع الأرباح، ولم تظهر في الكشف`,
      detail: `سجّلت تحويلها في ${formatDay(missingSent[0].sentOn)}، والكشف المستورد يغطي ما بعده بأيام. وما دامت غير مربوطة فهي مطروحة من رصيدك المعروف.`,
      action: "إن خرجت من حساب آخر أو بمبلغ مختلف فصنّف حوالتها. وإن لم تحوّلها فاضغط «لم أحوّله».",
      actionLabel: "احسمها",
      href: "/money/owner#dividends",
      count: missingSent.length,
      impact: { kind: "UNATTRIBUTED", amountMinor: total },
      evidence: [],
      needs: "payment:approve",
    });
  }
  const ready = f.experimentsReady ?? [];
  if (ready.length > 0) {
    out.push({
      id: "experiment-ready",
      area: "SALES",
      severity: "OPPORTUNITY",
      title: ready.length === 1 ? `ظهرت نتيجة «${ready[0].title}»: ${VERDICT_LABEL[ready[0].measured.verdict]}` : `${countNoun(ready.length, EXPERIMENT)} ظهرت نتائجها`,
      detail: "اكتمل قياس الأثر على المبيعات، وبقي قرارك: تبقيها أم توقفها. تذكّر أن الرقم مبيعات لا ربح.",
      action: "اقرأ الأثر، ثم اضغط «أبقِها» أو «أوقفها».",
      actionLabel: "احسمها",
      href: ready.length === 1 ? `/finance/growth#experiment-${ready[0].id}` : "/finance/growth#experiments",
      count: ready.length,
      impact: { kind: "BLOCKED", amountMinor: null },
      evidence: ready.map((e) => ({ label: e.title, sub: VERDICT_LABEL[e.measured.verdict], href: `/finance/growth#experiment-${e.id}` })),
      needs: "growth:edit",
    });
  }

  const equipment = f.equipmentQuestions ?? [];
  if (equipment.length > 0) {
    const amountMinor = equipment.reduce((s, e) => s + e.netMinor, 0);
    out.push({
      id: "equipment-question",
      area: "INVOICES",
      severity: "MEDIUM",
      title: equipment.length === 1 ? `فاتورة ${equipment[0].supplierName}: ما نوعها؟` : `${countNoun(equipment.length, INVOICE)}: ما نوعها؟`,
      detail: "لا صنف من المخزون فيها، وهي محسوبة الآن في تكلفة المبيعات فتُنقص ربح شهرها كله. فالثلاجة والأثاث تجهيز يبقى سنوات، والتسويق والصيانة والديكور مصروف لا علاقة له بتكلفة القهوة.",
      action: "قل لكل فاتورة ما هي، مرة واحدة. ضريبتها تبقى في إقرارك أياً كان جوابك.",
      actionLabel: "أجب عنها",
      href: "/attention?item=equipment-question",
      count: equipment.length,
      amountMinor,
      impact: { kind: "UNATTRIBUTED", amountMinor },
      evidence: equipment.map((e) => ({ label: e.supplierName, sub: e.what ?? "لم تُقرأ بنودها", amountMinor: e.netMinor, href: `/purchases/invoices/${e.invoiceId}` })),
      needs: "invoice:edit",
    });
  }

  /* جردُ الأسبوع متأخّر — كلُّ يومٍ يُبعد العدَّ عن يومه فيكبر ما لا يُفسَّر من الفرق */
  if (f.lateCount) {
    const c = f.lateCount;
    /* «١٥–٢١ نوفمبر» — والشهرُ مرّةً واحدة إن لم يعبر الأسبوعُ شهرين */
    const sameMonth = c.weekStart.slice(0, 7) === c.weekEnd.slice(0, 7);
    const week = sameMonth
      ? `${Number(c.weekStart.slice(8))}–${Number(c.weekEnd.slice(8))} ${formatMonth(c.weekEnd.slice(0, 7)).replace(/\s+\d{4}$/, "")}`
      : `${formatDay(c.weekStart)} – ${formatDay(c.weekEnd)}`;
    out.push({
      id: "inventory-count-late",
      about: about(c.weekEnd),
      area: "DATA",
      severity: c.daysLate >= 5 ? "HIGH" : "MEDIUM",
      title: c.draft ? `جرد أسبوع ${week} مفتوح ولم يُقفل` : `جرد أسبوع ${week} لم يُبدأ`,
      detail: `مضى ${countNounGen(c.daysLate, DAY)} على آخر يوم فيه. كلما تأخر العدّ عن يومه اختلط بمبيعات ما بعده، فكبر الفرق الذي لا يُفسَّر.`,
      action: c.draft ? "أكمل العدّ وأقفل الجرد." : "ابدأ جرد الأسبوع وأدخل ما على الرف.",
      actionLabel: c.draft ? "أكمل الجرد" : "ابدأ الجرد",
      href: "/inventory",
      count: 1,
      impact: { kind: "UNATTRIBUTED", amountMinor: null },
      evidence: [],
    });
  }

  /* بابٌ تجاوز ميزانيةَ الشهر الجاري — حدٌّ كتبه صاحبُ المقهى لنفسه، فتجاوزُه قرارٌ يُسأل عنه */
  const bo = f.budgetOver ?? [];
  if (bo.length > 0) {
    const over = bo.reduce((s, b) => s + (b.actualMinor - b.budgetMinor), 0);
    out.push({
      id: "budget-over",
      area: "PAYMENTS",
      severity: "MEDIUM",
      title: bo.length === 1 ? `«${bo[0].label}» تجاوز ميزانية الشهر` : `${bo.length} أبواب تجاوزت ميزانية الشهر`,
      detail: "ما صُرف هذا الشهر في هذا الباب أكثر من الحد الذي كتبته له.",
      action: "افتح الميزانية في «الربح»: إن كان الصرف في محله فارفع الحد، وإلا فابحث عما زاد في مصروفات الشهر.",
      actionLabel: "افتح الميزانية",
      href: "/finance#budget",
      count: bo.length,
      amountMinor: over,
      impact: { kind: "BLOCKED", amountMinor: over },
      evidence: bo.slice(0, 8).map((b) => ({ label: b.label, amountMinor: b.actualMinor - b.budgetMinor, sub: "فوق الميزانية" })),
      needs: "amounts:view",
    });
  }

  /*
    النسخةُ الاحتياطيّة متأخّرة: تعذّرت ثلاثةً وعشرين يوماً بلا أن يعرف بها أحد — كانت تُكتب في سجلٍّ
    على الجهاز وإشعارٍ يُغلق. فصارت بنداً هنا: القاعدةُ بعد يومين، ومرآةُ الدرايف بعد أربعة.
  */
  const bk = f.backupStale ?? null;
  if (bk) {
    const drive = bk.failed.find((x) => x.part === "الدرايف");
    out.push({
      id: "backup-stale",
      about: about(bk.core ? `القاعدة:${bk.lastCore ?? "-"}` : `الدرايف:${bk.lastFull ?? "-"}`),
      area: "DATA",
      severity: bk.core ? "CRITICAL" : "MEDIUM",
      title: bk.core
        ? `النسخة الاحتياطية للقاعدة متأخرة${bk.lastCore ? `: آخرها ${bk.lastCore}` : ""}`
        : `نسخة ملفات الدرايف الاحتياطية متأخرة${bk.lastFull ? `: آخرها ${bk.lastFull}` : ""}`,
      detail: bk.core
        ? `لم تكتمل نسخة القاعدة على جهازك منذ أكثر من يومين (آخر تشغيل ${bk.reportedAt}).${bk.failed.length ? ` تعذّر: ${bk.failed.map((x) => `${x.part} (${x.detail.slice(0, 80)})`).join("، ")}.` : ""}`
        : `القاعدة والشيفرة تُنسخان كل يوم، أما مرآة ملفات الدرايف على جهازك فمتعذّرة${drive ? `: ${drive.detail.slice(0, 120)}` : ""}.`,
      action: bk.core
        ? "افتح الحاسوب واتركه متصلاً بالإنترنت ساعة، فالنسخة تُعاد كل ساعة. وإن بقيت متأخرة فافتح ~/TPH-Backups/backup.log وأرسل آخر سطوره لمن يطوّر النظام."
        : "ادخل إلى التطبيق بحساب المالك مرة واحدة ليتجدّد تفويض الدرايف، وستُستكمل المرآة في الساعة التالية.",
      actionLabel: "اعرض حال النسخة",
      href: "/settings#backup",
      count: 1,
      impact: { kind: "BLOCKED", amountMinor: null },
      evidence: [],
      needs: "audit:view",
    });
  }

  /*
    العملُ المجدول يعمل بلا صفحةٍ مفتوحة، فإن وقف لم يُر: كان بريدُ GitHub وحده يقوله. فصار بنداً.
  */
  const jd = f.jobsDown ?? [];
  if (jd.length > 0) {
    const name = { drive: "قراءة الدرايف", daily: "لقطة اليوم وفحوص الصباح" };
    const first = jd[0];
    out.push({
      id: "jobs-down",
      about: about(...jd.map((j) => `${j.job}:${j.why}:${j.why === "late" ? j.at : j.month ?? ""}`)),
      area: "DATA",
      severity: "MEDIUM",
      title: jd.length > 1 ? "العمل الآلي متوقف" : first.why === "late" ? `${name[first.job]} متوقفة منذ ${first.at}` : `تعذّرت ${name[first.job]} الآلية`,
      detail: jd.map((j) => `${name[j.job]}: ${j.why === "late" ? `لم تجرِ منذ ${j.at}` : `آخر محاولة ${j.at}، ${j.result.slice(0, 160)}`}.`).join(" "),
      action: jd.some((j) => j.job === "drive")
        ? "اضغط «زامن الآن» في صفحة الدرايف. وإن طلب التفويض فادخل من جديد بحساب المالك. وما عداه يُعاد وحده في موعده القادم."
        : "تُعاد وحدها في موعدها القادم. إن بقيت متوقفة يومين فأرسل هذا النص لمن يطوّر النظام.",
      actionLabel: jd.some((j) => j.job === "drive") ? "افتح الدرايف" : "اعرض العمل الآلي",
      href: jd.some((j) => j.job === "drive") ? "/documents/drive" : "/settings#jobs",
      count: jd.length,
      impact: { kind: "BLOCKED", amountMinor: null },
      evidence: [],
      needs: "audit:view",
    });
  }

  /* إشعارٌ فعّله صاحبُه وفشل خمسين صباحاً بلا أن يُقال له: من لا يصله شيءٌ يظنّ أنّ لا شيء ينتظره */
  const sp = f.silentPush ?? null;
  if (sp) {
    out.push({
      id: "push-silent",
      about: about(sp.lastSentAt),
      area: "DATA",
      severity: "MEDIUM",
      title: sp.lastSentAt ? `إشعار الصباح لا يصل إلى جوالك منذ ${sp.lastSentAt}` : "إشعار الصباح لم يصل إلى جوالك منذ فعّلته",
      detail: `فشل إرساله ${countNoun(sp.failures, MORNING)}. ${sp.why}`,
      action: "افتح التطبيق من أيقونته على جوالك، ثم الإعدادات، ثم «إشعار الصباح»، واضغط «أعد التفعيل». يصلك إشعار تجربة في الحال.",
      actionLabel: "افتح إشعار الصباح",
      href: "/settings#push",
      count: 1,
      impact: { kind: "BLOCKED", amountMinor: null },
      evidence: [],
      needs: "amounts:view",
    });
  }

  /*
    ربحٌ ينقصه الإيجارُ أو الرواتب ليس ربحاً — وما ينقصه لا يُعرَف إلّا من صاحبه.
    بندٌ واحد: دفعةُ إيجارٍ لم تُوزَّع، أو شهرٌ انتهى بلا إيجارٍ ولا رواتب.
  */
  const lumps = f.financeRentLumps ?? [];
  const missing = f.financeLastMonthMissing ?? null;
  if (lumps.length > 0 || missing) {
    const names = [missing?.rent ? "الإيجار" : null, missing?.salary ? "الرواتب" : null].filter((x): x is string => x !== null);
    out.push({
      id: "finance-incomplete",
      area: "DATA",
      severity: "MEDIUM",
      title: lumps.length > 0
        ? "دفعة إيجار في الكشف لم يُحدَّد عدد الأشهر التي تغطيها"
        : `ربح ${formatMonth(missing?.month ?? "")} ينقصه ${names.join(" و")}`,
      detail: lumps.length > 0
        ? `سُجّلت الدفعة كلها على شهر الدفع، فيظهر ربح الأشهر المحيطة «قبل الإيجار»${missing && names.length > 0 ? `، و${formatMonth(missing.month)} ينقصه ${names.join(" و")}` : ""}.`
        : "لا يوجد له تسجيل في الكشف ولم تضفه أنت، فالرقم «ربح قبل كذا» لا «صافي الربح».",
      action: "أضف ما لا يظهر في الكشف: عدد الأشهر التي تغطيها دفعة الإيجار، وما يُدفع نقداً أو من حساب شخصي.",
      actionLabel: "أكمل ربح الشهر",
      href: `/finance/inputs${missing ? `?month=${missing.month}` : ""}`,
      count: Math.max(1, lumps.length),
      impact: { kind: "BLOCKED", amountMinor: lumps.length > 0 ? lumps.reduce((s, l) => s + l.amountMinor, 0) : null },
      evidence: lumps.slice(0, 4).map((l) => ({ label: `إيجار خرج ${formatDay(l.day)}`, sub: "لم يُوزَّع على أشهره", amountMinor: l.amountMinor })),
    });
  }

  /* الموظّفون: ما يُكمل المسيّرَ وما يحتاج حكمَ صاحبه — للمالك وحده (`needs`) */
  const pay = f.payroll;
  /* الرواتبُ الباقية — «ماذا أحتاج أن أفعل اليوم؟» في أوّل الشهر وآخره */
  if (pay?.owed) {
    const o = pay.owed;
    out.push({
      id: "payroll-owed",
      about: [{ k: o.month, a: o.remainingMinor }],
      area: "PAYMENTS",
      severity: "HIGH",
      title: `رواتب ${formatMonth(o.month)}: باقٍ ${formatRiyalsDisplay(o.remainingMinor)} ريال لم يُحوَّل`,
      detail: `${countNoun(o.people, EMPLOYEE)} لم يصلهم مستحقهم كاملاً بعد الخصومات والسلف. وإن كنت حوّلت فالحوالة لم توزَّع على أصحابها بعد.`,
      action: "حوّل الباقي، ثم وزّع الحوالات على أصحابها من المسيّر.",
      actionLabel: "افتح المسيّر",
      href: `/payroll?month=${o.month}`,
      count: o.people,
      impact: { kind: "OWED", amountMinor: o.remainingMinor },
      evidence: [],
      needs: "payroll:view",
    });
  }
  /* من ترك العمل تُصفّى حقوقُه في أسبوعٍ أو أسبوعين (م ٨٨) — لا ينتظر يومَ الصرف */
  if (pay?.leavers && pay.leavers.length > 0) {
    const ls = pay.leavers;
    const one = ls.length === 1 ? ls[0] : null;
    const total = ls.reduce((s, l) => s + l.remainingMinor, 0);
    out.push({
      id: "payroll-leaver",
      about: ls.map((l) => ({ k: l.id, a: l.remainingMinor })),
      area: "PAYMENTS",
      severity: "HIGH",
      title: one ? `${one.name} ترك العمل ${formatDay(one.leftOn)} وبقي له ${formatRiyalsDisplay(one.remainingMinor)} ريال` : `${countNoun(ls.length, EMPLOYEE)} تركوا العمل وبقي لهم ${formatRiyalsDisplay(total)} ريال`,
      detail: one
        ? `نظام العمل يطلب صرف حقوقه خلال أسبوع إن أنهيت أنت العقد (${formatDay(settlementDeadlines(one.leftOn).employer)})، أو أسبوعين إن استقال (${formatDay(settlementDeadlines(one.leftOn).resigned)}). ولا ينتظر يوم الرواتب.`
        : "نظام العمل يطلب صرف حقوقهم خلال أسبوع من خروجهم إن أنهيت أنت العقد، أو أسبوعين إن استقالوا. ولا ينتظرون يوم الرواتب.",
      action: "راجع باقي راتبه ورصيد إجازته في صفحته، ثم حوّلها. وإن كنت حوّلتها فوزّع الحوالة عليه.",
      actionLabel: "افتح تصفيته",
      href: `/payroll/employee/${ls[0].id}?month=${ls[0].month}#settle`,
      count: ls.length,
      impact: { kind: "OWED", amountMinor: total },
      evidence: one ? [] : ls.slice(0, 4).map((l) => ({ label: l.name, sub: `ترك العمل ${formatDay(l.leftOn)}`, amountMinor: l.remainingMinor })),
      needs: "payroll:view",
    });
  }
  if (pay && pay.unreviewedCheckins > 0) {
    out.push({
      id: "payroll-checkins",
      about: upTo(pay.newest?.checkins, pay.unreviewedCheckins),
      area: "DATA",
      severity: "MEDIUM",
      title: pay.unreviewedCheckins === 1 ? "تسجيل حضور يحتاج حكمك" : `${pay.unreviewedCheckins} تسجيلات حضور تحتاج حكمك`,
      detail: "سجّل الموظف وجواله بعيد عن المقهى أو بلا موقع ولم يكن على شبكته، أو نسي حضوره فكتب وقته بعدها.",
      action: "اقبله إن كان في المقهى فعلاً، أو ردّه.",
      actionLabel: "راجع الحضور",
      href: "/payroll/attendance#review",
      count: pay.unreviewedCheckins,
      impact: { kind: "BLOCKED", amountMinor: null },
      evidence: [],
      needs: "payroll:view",
    });
  }
  /* ما أرسله الفريقُ من «TPH Team» — يُقرأ ليُعرف، والشكوى قبل الاقتراح */
  const msgs = pay?.unreadMessages;
  if (msgs && msgs.count > 0) {
    out.push({
      id: "team-messages",
      about: upTo(pay?.newest?.messages, msgs.count),
      area: "DATA",
      severity: msgs.complaints > 0 ? "HIGH" : "MEDIUM",
      title: msgs.count === 1
        ? (msgs.complaints === 1 ? "شكوى جديدة من الفريق" : "رسالة جديدة من الفريق")
        : `${msgs.count === 2 ? "رسالتان جديدتان" : `${countNoun(msgs.count, MESSAGE)} جديدة`} من الفريق${msgs.complaints > 0 ? `، منها ${countNoun(msgs.complaints, COMPLAINT)}` : ""}`,
      detail: "أرسلها موظف من تطبيق TPH Team: اقتراح أو شكوى أو طلب.",
      action: "اقرأها، ورُدّ على صاحبها فيراه في تطبيقه، وأغلقها حين تُعالَج.",
      actionLabel: "اقرأ الرسائل",
      href: "/payroll/messages",
      count: msgs.count,
      impact: { kind: "BLOCKED", amountMinor: null },
      evidence: [],
      needs: "payroll:view",
    });
  }
  if (pay?.pendingRequests && pay.pendingRequests > 0) {
    const n = pay.pendingRequests;
    out.push({
      id: "team-requests",
      about: upTo(pay?.newest?.requests, n),
      area: "DATA",
      severity: "MEDIUM",
      title: n === 1 ? "طلب من الفريق ينتظر قرارك" : n === 2 ? "طلبان من الفريق ينتظران قرارك" : `${n} طلبات من الفريق تنتظر قرارك`,
      detail: "إجازة، أو تبديل دوام مع زميل، أو تالف، أو تعديل على الوصفات والطحنات — من TPH Team.",
      action: "اعتمده فيُنفَّذ، أو ارفضه بسبب يراه صاحبه.",
      actionLabel: "افتح الطلبات",
      href: "/payroll/team#requests",
      count: n,
      impact: { kind: "BLOCKED", amountMinor: null },
      evidence: [],
      needs: "payroll:view",
    });
  }
  if (pay?.payday) {
    out.push({
      id: "payroll-payday",
      area: "DATA",
      severity: "MEDIUM",
      title: pay.payday.count === 1
        ? `تحويلك لحسابك (${formatRiyalsDisplay(pay.payday.amountMinor)} ريال) يساوي رواتب ${countNounGen(pay.payday.people, EMPLOYEE)}`
        : `${countNoun(pay.payday.count, TRANSFER)} لحسابك تساوي رواتب ${countNounGen(pay.payday.people, EMPLOYEE)}`,
      detail: "المبلغ يساوي بالهللة مجموع ما بقي لهم، ولا يساويه مجموع غيره. وحتى توزّعه يبقى في السجلات تحويلاً أخذته لنفسك، وتبقى رواتبهم غير مدفوعة في المسيّر.",
      action: "راجع الأسماء ووزّعه عليهم بضغطة واحدة، ويمكنك فكّه بعدها.",
      actionLabel: "وزّعه",
      href: "/payroll#payday",
      count: pay.payday.count,
      amountMinor: pay.payday.amountMinor,
      impact: { kind: "UNATTRIBUTED", amountMinor: pay.payday.amountMinor },
      evidence: [],
      needs: "payroll:view",
    });
  }
  if (pay && (pay.unlinkedSalary.count > 0 || pay.missingRates.length > 0)) {
    out.push({
      id: "payroll-open",
      about: [...(upTo(pay.newest?.transfers, pay.unlinkedSalary.count) ?? []), ...about(...pay.missingRates)],
      area: "DATA",
      /* عملٌ ناقص لا فرصة: بلا نسبة الحوالة لا يعرف المسيّرُ ما بقي لكلّ موظف */
      severity: "MEDIUM",
      title: pay.unlinkedSalary.count > 0
        ? `${countNoun(pay.unlinkedSalary.count, TRANSFER)} رواتب في الكشف لم تُنسب لموظف`
        : `${pay.missingRates.length === 1 ? pay.missingRates[0] : countNoun(pay.missingRates.length, EMPLOYEE)} بلا راتب مكتوب`,
      detail: [
        pay.unlinkedSalary.count > 0 ? "بدون نسبتها لا يعرف المسيّر ما حُوّل لكل موظف، ولا كم بقي له." : null,
        pay.missingRates.length > 0 ? `لم يُكتب راتب ${pay.missingRates.join("، ")} لهذا الشهر، فمستحقه غير معروف.` : null,
      ].filter(Boolean).join(" "),
      action: "انسب كل حوالة لصاحبها وغرضها (راتب، سلفة، سداد فاتورة…)، واكتب الراتب الناقص.",
      actionLabel: "افتح المسيّر",
      href: "/payroll#transfers",
      count: pay.unlinkedSalary.count + pay.missingRates.length,
      impact: { kind: "UNATTRIBUTED", amountMinor: pay.unlinkedSalary.amountMinor > 0 ? pay.unlinkedSalary.amountMinor : null },
      evidence: [],
      needs: "payroll:view",
    });
  }

  /* بنودُ فواتير اتّفق دليلُ فودكس على صنفها وعبوتها: ضغطةٌ ترفع تغطيةَ «المشترى والمباع» */
  if ((f.stockLinksReady?.count ?? 0) > 0) {
    const ready = f.stockLinksReady!;
    out.push({
      id: "stock-links-ready",
      area: "DATA",
      severity: "OPPORTUNITY",
      title: `${countNoun(ready.count, PRODUCT)} من الفواتير جاهزة للربط بأصناف المخزون`,
      detail: "كل بند منها يقابله في فودكس بند شراء للمورّد نفسه وبالمبلغ نفسه، اختار له من أدخله صنف المخزون وكميته. وبدون ربطها تبقى مشتريات هذه الأصناف «غير معروفة».",
      action: "راجعها وأكّدها بضغطة واحدة، أو عدّل ما تراه غير صحيح.",
      actionLabel: "اربط البنود",
      href: "/finance/stock/links?view=ready",
      count: ready.count,
      impact: { kind: "UNATTRIBUTED", amountMinor: ready.valueMinor },
      evidence: [],
    });
  }

  /*
    صنفٌ معروف يُقرأ بصيغةٍ جديدة يصير صنفَ مورّدٍ بلا ربط: الفاتورةُ في الدفتر ولا تدخل الجرد،
    ولا يُعرف حتى يُسأل لماذا لم تظهر (كاساتُ الكوب الذهبي، ديسمبر ٢٠٢٦).
  */
  if ((f.stockLinksNew?.length ?? 0) > 0) {
    const fresh = f.stockLinksNew!;
    const total = fresh.reduce((s, x) => s + x.valueMinor, 0);
    out.push({
      id: "stock-links-new",
      area: "DATA",
      severity: "MEDIUM",
      title: fresh.length === 1
        ? `«${fresh[0].displayName.slice(0, 40)}» من ${fresh[0].supplierName} لم يدخل الجرد`
        : `${countNoun(fresh.length, PRODUCT)} اشتريتها حديثاً من موردي المخزون لم تدخل الجرد`,
      detail: "ظهرت في فاتورة حديثة ولم تُربط بصنف من أصناف الجرد، فبقيت مشترياتها خارج «المتوقّع». وكثيراً ما يكون صنفاً تعرفه قُرئ اسمه هذه المرة بصيغة أخرى.",
      action: "اربط كل بند بصنفه وعبوته، أو قل ما هو إن لم يكن مخزوناً (منظفات أو أداة أو تجهيز) ليُحسب ثمنه في بابه.",
      actionLabel: "اربط البنود",
      href: "/finance/stock/links?view=new",
      count: fresh.length,
      amountMinor: total,
      impact: { kind: "UNATTRIBUTED", amountMinor: total },
      evidence: fresh.slice(0, 8).map((x) => ({
        label: x.displayName.slice(0, 60),
        sub: `${x.supplierName} · فاتورة ${x.invoiceNumber} · ${formatDay(x.firstDay)}`,
        amountMinor: x.valueMinor,
      })),
      needs: "amounts:view",
    });
  }

  /* صندوقٌ أُقفل بلا عدّ أو بفرقٍ فوق الفكّة — يُسأل عنه من أقفله، ولا يُسمّى ضياعاً */
  if ((f.foodicsTillGaps?.length ?? 0) > 0) {
    const tills = f.foodicsTillGaps!;
    const uncounted = tills.filter((t) => t.uncounted).length;
    out.push({
      id: "foodics-till-gap",
      about: upTo(tills.map((t) => t.day).sort().at(-1), tills.length),
      area: "BANK",
      severity: "MEDIUM",
      title: tills.length === 1
        ? (tills[0].uncounted ? `صندوق ${formatDay(tills[0].day)} أُقفل بلا عدّ` : `صندوق ${formatDay(tills[0].day)}: المعدود يختلف عن المتوقع`)
        : `${tills.length} صناديق يختلف المعدود فيها عن المتوقع`,
      detail: uncounted > 0
        ? "أُقفل صندوق والمعدود فيه صفر بينما يتوقع فودكس نقداً، أي أنه لم يُعدّ عند الإقفال. وفي غيره فرق أكبر من الفكة."
        : "النقد المعدود عند الإقفال يختلف عما يتوقعه فودكس بأكثر من الفكة. نقد المقهى لا يدخل البنك، فهذا العدّ هو الدليل الوحيد.",
      action: "اسأل من أقفل الصندوق: هل عدّ النقد؟ وهل أُخذ منه مبلغ دون تسجيله «سحباً» في فودكس؟ وإن عرفت السبب فأسكت التنبيه.",
      actionLabel: "افتح النقد والصندوق",
      href: "/finance/position#cash",
      count: tills.length,
      impact: { kind: "AT_RISK", amountMinor: tills.filter((t) => t.varianceMinor < 0).reduce((s, t) => s - t.varianceMinor, 0) || null },
      evidence: tills.slice(0, 6).map((t) => ({
        label: `صندوق ${formatDay(t.day)}${t.userName ? ` · فتحه ${t.userName}` : ""}`,
        sub: t.uncounted ? "أُقفل بلا عدّ" : t.varianceMinor < 0 ? "المعدود أقل من المتوقع" : "المعدود أكثر من المتوقع",
        amountMinor: Math.abs(t.varianceMinor),
      })),
    });
  }

  /*
    وصفاتٌ صُحّحت في فودكس: النظامُ يؤرّخها بيوم قراءتها ولا يعرف أكانت خطأً قبله — فيبقى ما قبلها
    محسوباً بالخطأ حتى يُسأل (٢٣ ديسمبر ٢٠٢٦: كيكةٌ بيعت ٦٦ مرّةً ولم تُخصم من المخزون).
  */
  if (f.recipeBatch) {
    const b = f.recipeBatch;
    out.push({
      id: "recipe-batch",
      about: about(b.day),
      area: "DATA",
      severity: "MEDIUM",
      title: `${countNoun(b.recipes, RECIPE)} تغيّرت في فودكس يوم ${formatDay(b.day)}. هل كانت خطأ قبله؟`,
      detail: `تُحسب الوصفة الجديدة من يوم قراءتها، فما بيع قبلها محسوب بالقديمة. إن كنت صحّحت خطأ فطبّقها من ${formatDay(b.from)}، فيصح الربح والمخزون، ويمكن إرجاعها. وإن تغيّر التحضير ذلك اليوم فقل ذلك ولن يُسأل عنها ثانية.`,
      action: "اختر: كانت خطأ من قبل، أو تغيّرت ذلك اليوم.",
      actionLabel: "افتح الوصفات",
      href: "/inventory/recipes#changed",
      count: b.recipes,
      impact: { kind: "UNATTRIBUTED", amountMinor: b.grossMinor },
      evidence: b.top.map((t) => ({ label: t.name, sub: t.over ? "حُسب أكثر مما خرج" : "خرج ولم يُحسب", amountMinor: t.minor, href: "/inventory/recipes#changed" })),
      needs: "recipe:edit",
    });
  }

  /*
    صنفٌ تكرّر فرقُه شهرين فأكثر — بسؤالٍ محدَّد لا بحكم: النقصُ «راجِع الوصفة أو سجِّل
    الهدر»، والاستهلاكُ فوق المتاح «فاتورةٌ ناقصة؟».
  */
  const recurring = f.stockRecurringGaps ?? [];
  const shortages = recurring.filter((g) => g.kind === "SHORTAGE");
  const overs = recurring.filter((g) => g.kind === "OVER_AVAILABLE");
  if (shortages.length > 0) {
    out.push({
      id: "stock-gap-shortage",
      area: "DATA",
      severity: "MEDIUM",
      title: shortages.length === 1
        ? `«${shortages[0].name}» يخرج من المخزون أكثر مما تفسّره وصفته، منذ ${countNounGen(shortages[0].months, MONTH)} على التوالي`
        : `${countNoun(shortages.length, PRODUCT)} تخرج من المخزون أكثر مما تفسّره وصفاتها`,
      detail: "الفرق تكرر شهرين فأكثر، فيبعد أن يكون خطأ عدّ عابراً. قد يكون هدراً غير مسجّل، أو وصفة أقل من الكمية المستخدمة فعلاً (جرعة أكبر، أو ضبط الطحن)، أو تسرّباً. والبيانات وحدها لا تحدد السبب.",
      action: "راجع الوصفة: هل تطابق الكمية المستخدمة فعلاً؟ وسجّل الهدر حين يقع ليخرج من الفرق.",
      actionLabel: "افتح المشترى والمباع",
      href: "/finance/stock#recurring",
      count: shortages.length,
      impact: { kind: "AT_RISK", amountMinor: shortages.reduce((s, g) => s + g.totalMinor, 0) },
      evidence: shortages.slice(0, 6).map((g) => ({
        label: g.name, sub: `${countNoun(g.months, MONTH)} على التوالي${g.byWitness ? " · بمشتريات فودكس" : ""}`, amountMinor: g.totalMinor,
        href: `/finance/stock/item?id=${g.productId}&month=all`,
      })),
    });
  }
  if (overs.length > 0) {
    out.push({
      id: "stock-gap-over",
      area: "INVOICES",
      severity: "MEDIUM",
      title: overs.length === 1
        ? `«${overs[0].name}» بيع منه أكثر مما اشتُري. هل هناك فاتورة ناقصة؟`
        : `${countNoun(overs.length, PRODUCT)} بيع منها أكثر مما اشتُري. هل هناك فواتير ناقصة؟`,
      detail: "الاستهلاك النظري زاد على المتاح شهرين فأكثر. وهذا ليس ربحاً، بل غالباً فاتورة شراء لم تُسجَّل أو لم تُربط بالصنف، أو وصفة تفترض كمية أكبر من المستخدمة.",
      action: "افتح الصنف وتأكد أن فواتيره كاملة ومربوطة، ثم راجع الوصفة.",
      actionLabel: "افتح المشترى والمباع",
      href: "/finance/stock#recurring",
      count: overs.length,
      impact: { kind: "UNATTRIBUTED", amountMinor: overs.reduce((s, g) => s + g.totalMinor, 0) },
      evidence: overs.slice(0, 6).map((g) => ({ label: g.name, sub: `${countNoun(g.months, MONTH)} على التوالي`, amountMinor: g.totalMinor, href: `/finance/stock/item?id=${g.productId}&month=all` })),
    });
  }

  /*
    رخصةٌ أو إقامةٌ أو عقدٌ يقترب انتهاؤه: الغرامةُ والإغلاقُ أغلى من خطأ فاتورة، ولا
    فاتورةَ تذكّر بها. المنتهي حرج، وما في أسبوعه عالٍ، وما في مهلته متوسّط.
  */
  if ((f.expiringObligations?.length ?? 0) > 0) {
    const list = f.expiringObligations!;
    const expired = list.filter((o) => o.daysLeft < 0).length;
    const soonest = Math.min(...list.map((o) => o.daysLeft));
    out.push({
      id: "obligations-expiring",
      about: about(...list.map((o) => `${o.title}|${o.expiresOn}|${o.daysLeft < 0 ? "انتهت" : "قريبة"}`)),
      area: "DATA",
      severity: expired > 0 ? "CRITICAL" : soonest <= 7 ? "HIGH" : "MEDIUM",
      title: list.length === 1
        ? `«${list[0].title.slice(0, 50)}» ${list[0].daysLeft < 0 ? "انتهت" : `تنتهي ${formatDay(list[0].expiresOn)}`}`
        : expired > 0
          ? `${countNoun(list.length, PAPER)} منتهية أو قريبة الانتهاء`
          : `${countNoun(list.length, PAPER)} يقترب انتهاؤها`,
      detail: "وثائق أدخلتها بتاريخ انتهائها، وقد انتهت أو دخلت مهلة التذكير التي حددتها لها.",
      action: "جدّدها ثم اكتب تاريخها الجديد، أو أجّل التذكير إن كان التجديد جارياً.",
      actionLabel: "افتح الوثائق",
      href: "/settings/obligations",
      count: list.length,
      impact: { kind: "AT_RISK", amountMinor: null },
      evidence: list.slice(0, 6).map((o) => ({
        label: o.title.slice(0, 45),
        sub: `${o.kindLabel} · ${o.daysLeft < 0 ? "انتهت" : "تنتهي"} ${formatDay(o.expiresOn)}`,
      })),
    });
  }

  /*
    مهامُّ كتبها الفريقُ بيده: ما فات موعدُه أو حلّ اليوم أو حلّ تذكيرُه. ليس مالاً ولا خطراً
    على المال، فلا يعلو على بنودٍ ماليّة: المتأخّر «عالٍ» وما سواه «متوسّط».
  */
  if ((f.dueTasks?.length ?? 0) > 0) {
    const list = f.dueTasks!;
    const late = list.filter((t) => t.level === "OVERDUE").length;
    out.push({
      id: "tasks-due",
      about: about(...list.map((t) => `${t.title}|${t.dueOn ?? ""}`)),
      area: "DATA",
      severity: late > 0 ? "HIGH" : "MEDIUM",
      title: list.length === 1
        ? `مهمّة «${list[0].title.slice(0, 50)}» ${list[0].level === "OVERDUE" ? "فات موعدها" : list[0].level === "TODAY" ? "موعدها اليوم" : "حلّ تذكيرها"}`
        : late > 0
          ? `${countNoun(list.length, TASK)} بانتظارك، منها ${late} متأخّرة`
          : `${countNoun(list.length, TASK)} بانتظارك اليوم`,
      detail: "مهامّ كتبتها في قائمة المهام: فات موعدها، أو موعدها اليوم، أو حلّ يوم تذكيرها.",
      action: "أنجزها من القائمة، أو غيّر موعدها، أو أسقطها إن لم تعد لازمة.",
      actionLabel: "افتح المهام",
      href: "/tasks",
      needs: "task:view",
      count: list.length,
      impact: { kind: "BLOCKED", amountMinor: null },
      evidence: list.slice(0, 6).map((t) => ({
        label: t.title.slice(0, 45),
        sub: t.level === "OVERDUE" ? `فات موعدها ${t.dueOn ? formatDay(t.dueOn) : ""}`.trim() : t.level === "TODAY" ? "موعدها اليوم" : "حلّ تذكيرها",
        href: "/tasks",
      })),
    });
  }

  /* خصمٌ شهريٌّ خرج عن عادته: مرّتين في شهره (يُطالَب به) أو ارتفع (يُسأل عنه). */
  /*
    خصمُ «راتب» زاد = زيادةُ راتب موظّفٍ باسمه — للمالك وحده (`payroll:view`)، فيُبنى بندُه
    منفصلاً بحاجته، ويبقى بندُ غيره لكلّ من يرى البنك.
  */
  const anomalyGroups: { list: NonNullable<AttentionFacts["recurringAnomalies"]>; salary: boolean }[] = [
    { list: (f.recurringAnomalies ?? []).filter((a) => a.category !== "SALARY"), salary: false },
    { list: (f.recurringAnomalies ?? []).filter((a) => a.category === "SALARY"), salary: true },
  ];
  for (const { list, salary } of anomalyGroups) {
    if (list.length === 0) continue;
    const twiceMinor = list.filter((a) => a.kind === "TWICE").reduce((s, a) => s + a.amountMinor, 0);
    out.push({
      ...(salary ? { id: "recurring-anomalies-salary", needs: "payroll:view" as const } : { id: "recurring-anomalies" }),
      area: "BANK",
      severity: "MEDIUM",
      title: list.length === 1
        ? `«${list[0].label.slice(0, 40)}» ${list[0].kind === "TWICE" ? "خُصم مرتين هذا الشهر" : "ارتفع عن المعتاد"}`
        : `${list.length} خصومات متكررة خرجت عن المعتاد`,
      detail: salary
        ? "موظف حُوّل له راتبه أكثر من مرة في الشهر نفسه."
        : "جهة يُخصم لها كل شهر مبلغ متقارب، وآخر خصم لها تكرر في الشهر نفسه أو زاد بأكثر من 10٪.",
      action: salary
        ? "قارن ما حُوّل له بما يستحقه في كشف الرواتب، أو أسكت التنبيه إن كانت الحوالة الثانية مقصودة."
        : "راجعها: طالب بما خُصم مرتين، واسأل عن الزيادة، أو أسكت التنبيه إن كانت الزيادة متفقاً عليها.",
      actionLabel: salary ? "افتح الرواتب" : "افتح المتكرر",
      href: salary ? "/payroll" : "/money/recurring",
      count: list.length,
      amountMinor: twiceMinor > 0 ? twiceMinor : undefined,
      impact: { kind: "RECOVERABLE", amountMinor: twiceMinor > 0 ? twiceMinor : null },
      evidence: list.slice(0, 6).map((a) => ({
        label: a.label.slice(0, 45),
        sub: `${a.kind === "TWICE" ? "خُصم مرتين" : "ارتفع"} · ${formatDay(a.day)}`,
        amountMinor: a.amountMinor,
        signalKey: a.key,
      })),
    });
  }

  /* مستفيدٌ جديد: للعلم لا للمنع — حين يكون للحساب مفوَّضٌ ثانٍ يرى صاحبُه كلَّ مستفيدٍ مرّة */
  if ((f.firstTransfers?.length ?? 0) > 0) {
    const n = f.firstTransfers!.length;
    out.push({
      id: "first-transfers",
      area: "BANK",
      severity: "MEDIUM",
      title: n === 1 ? "أول حوالة إلى حساب لم تحوّل له من قبل" : `أول حوالات إلى ${n} حسابات لم تحوّل لها من قبل`,
      detail: "آيبان يظهر في كشف البنك أول مرة بمبلغ فوق خمسمئة ريال. هذا للعلم فقط: إن كنت أنت من حوّل فأغلق البند.",
      action: "راجع المستفيد والمبلغ. زر «أعرفه» يغلق البند فلا يظهر مرة أخرى.",
      actionLabel: "راجع المستفيدين",
      href: "/attention?item=first-transfers",
      count: n,
      amountMinor: f.firstTransferMinor ?? undefined,
      impact: { kind: "UNATTRIBUTED", amountMinor: f.firstTransferMinor ?? null },
      evidence: f.firstTransfers!.slice(0, 6),
    });
  }

  if ((f.bouncedPayments?.length ?? 0) > 0) {
    const n = f.bouncedPayments!.length;
    out.push({
      id: "bounced-payments",
      area: "BANK",
      severity: "HIGH",
      title: n === 1 ? "حوالة لمورّد خرجت ثم عادت" : `${countNoun(n, TRANSACTION)} لمورّدين خرجت ثم عادت`,
      detail: "رجع المبلغ نفسه إلى الحساب بعد أيام، فالفاتورة التي سُجّلت عليها تبدو مسدّدة وهي غير مسدّدة.",
      action: "افتح الحركة. زر «ارتدّت» يردّ الدفعة فتعود الفاتورة مستحقة (ثم أعد التحويل)، وزر «ليست ردّاً» يغلق التنبيه.",
      actionLabel: "افتح الحركة",
      href: f.firstBouncedTransactionId ? txHref(f.firstBouncedTransactionId) : "/bank",
      count: n,
      amountMinor: f.bouncedPaymentMinor ?? undefined,
      impact: { kind: "OWED", amountMinor: f.bouncedPaymentMinor ?? null },
      evidence: f.bouncedPayments!.slice(0, 6),
    });
  }

  /*
    كشفُ المورّد يخالف دفترَنا: فاتورةٌ حُمّلت علينا ولم تُقيَّد (غاناش ٢٩–٣١ يوليو)، أو
    سدادٌ مقيَّدٌ لم يصله. كان يُكتب تنبيهاً على الكشف وحده، فلا يبلغ هذه الصفحة.
  */
  /* وفرقٌ تفسّره أسطرٌ بعينها بالهللة يقوله البندُ التالي باسم الفاتورة: «اطلب CIV-009001195» لا «يختلف بـ٣٠٣٫٦٠» */
  const missingOf = (slug: string) => (f.statementMissing ?? []).filter((m) => m.slug === slug).reduce((s, m) => s + m.amountMinor, 0);
  const gaps = (f.statementGaps ?? []).filter((g) => g.gapMinor + missingOf(g.slug) !== 0);
  if (gaps.length > 0) {
    const total = gaps.reduce((s, g) => s + Math.abs(g.gapMinor), 0);
    out.push({
      id: "statement-ledger-gap",
      area: "SUPPLIERS",
      severity: "HIGH",
      title: gaps.length === 1
        ? `كشف ${gaps[0].supplierName} يختلف عن سجلاتنا بـ${formatRiyalsDisplay(total)}`
        : `${countNoun(gaps.length, SUPPLIER)} يختلف كشفهم عن سجلاتنا`,
      /* السببُ إن سُمّي قيل بنفسه، وبابُه الفاتورةُ لا الكشف: الكشفُ أسطرُه مطابَقةٌ كلُّها */
      detail: gaps.length === 1 && gaps[0].cause
        ? gapCauseLine(gaps[0].cause)
        : "ما يطالبك به المورّد في آخر كشفه يختلف عما تدين له به في سجلاتك: فاتورة في كشفه لم تصلك، أو سداد سجّلته ولم يصله.",
      action: gaps.length === 1 && gaps[0].cause
        ? "افتح الفاتورة وتأكد من القيد."
        : "افتح الكشف. استخدم «سجّلها من الكشف» للفواتير التي ليس لها ملف، أو اطلب من المورّد ما ينقص.",
      actionLabel: gaps.length === 1 && causeHref(gaps[0].cause) ? "افتح الفاتورة" : "افتح الكشف",
      href: gaps.length === 1 ? causeHref(gaps[0].cause) ?? `/statements?supplier=${encodeURIComponent(gaps[0].slug)}` : "/statements",
      count: gaps.length,
      amountMinor: total,
      impact: { kind: "UNATTRIBUTED", amountMinor: total },
      evidence: gaps.map((g) => ({
        label: g.supplierName,
        sub: `في كشفه ${formatRiyalsDisplay(g.theirsMinor)} يوم ${formatDay(g.day)} · وفي سجلاتنا ${g.oursMinor >= 0 ? formatRiyalsDisplay(g.oursMinor) : `رصيد لنا عنده ${formatRiyalsDisplay(-g.oursMinor)}`}${g.cause && gaps.length > 1 ? ` · ${gapCauseLine(g.cause)}` : ""}`,
        amountMinor: Math.abs(g.gapMinor),
        href: causeHref(g.cause) ?? `/statements?supplier=${encodeURIComponent(g.slug)}`,
        signalKey: g.key,
      })),
    });
  }

  /*
    سطرُ الكشف لا رصيدُه: فاتورةٌ في كشف المورّد ليست عندنا — قد تكون مطالبةً ليست للمقهى.
    كشفُ لوريفا بلا رصيدٍ مقروء فلم يبلغ البندَ السابق، وفيه SI-0106 ليست لنا. وما قاله البندُ
    السابق عن مورّدٍ لا يُكرَّر هنا — وهو لا يقول إلّا فرقاً لا تفسّره هذه الأسطرُ وحدها.
  */
  const gapSlugs = new Set(gaps.map((g) => g.slug));
  const missingLines = (f.statementMissing ?? []).filter((m) => !gapSlugs.has(m.slug));
  if (missingLines.length > 0) {
    const total = missingLines.reduce((s, m) => s + m.amountMinor, 0);
    const suppliersCount = new Set(missingLines.map((m) => m.slug)).size;
    const one = missingLines[0];
    out.push({
      id: "statement-invoice-missing",
      area: "SUPPLIERS",
      severity: "HIGH",
      title: missingLines.length === 1
        ? `كشف ${one.supplierName} فيه فاتورة ليست عندك: ${one.ref ?? "بلا مرجع"} بـ${formatRiyalsDisplay(one.amountMinor)}`
        : suppliersCount === 1
          ? `كشف ${one.supplierName} فيه ${countNoun(missingLines.length, INVOICE)} ليست عندك`
          : `${countNoun(suppliersCount, SUPPLIER)} في كشوفهم فواتير ليست عندك`,
      detail: "المورّد يحسبها عليك في كشفه، ولا فاتورة بها في سجلاتك. إمّا أنّ ورقتها لم تصلك، أو أنّها ليست للمقهى أصلاً.",
      action: "افتح الكشف: إن كانت لك فاطلب ورقتها أو سجّلها من الكشف، وإن لم تكن لك فاطلب من المورّد حذفها من كشفه قبل أن تسدّد رصيده.",
      actionLabel: "افتح الكشف",
      href: suppliersCount === 1 ? `/suppliers/${encodeURIComponent(one.slug)}?tab=statements` : "/statements",
      count: missingLines.length,
      amountMinor: total,
      impact: { kind: "UNATTRIBUTED", amountMinor: total },
      evidence: missingLines.slice(0, 10).map((m) => ({
        label: `${m.supplierName} · ${m.ref ?? "بلا مرجع"}`,
        sub: `في كشفه يوم ${formatDay(m.day)}${m.unclear ? " · مرجعه غير واضح، فقد تكون عندك برقم آخر" : ""}`,
        amountMinor: m.amountMinor,
        href: `/suppliers/${encodeURIComponent(m.slug)}?tab=statements`,
        signalKey: m.key,
      })),
    });
  }

  /*
    سدادٌ خرج للمورّد في مدّة كشفه ولم يقيّده فيه: رصيدُه الذي يطالب به فيه مالٌ وصله، ومن
    يسدّد الكشفَ كما هو يدفعه مرّتين. كان الكشفُ يُقابَل بفواتيرنا وحدها، والدائنُ رصيداً واحداً.
  */
  /*
    دائنٌ في كشف المورّد لا نعرفه: إشعارٌ دائن مالٌ لك عنده لم يُخصم ممّا تدين به، وسدادٌ لم نسجّله
    يجعل ما تدين به في سجلاتنا أكبر. وُجد في «أفال» يدوياً (٢٣ نوفمبر ٢٠٢٦) فصار بنداً.
  */
  const misreads = f.qtyMisreads ?? [];
  if (misreads.length > 0) {
    const one = misreads[0];
    out.push({
      id: "line-qty-misread",
      area: "INVOICES",
      severity: "MEDIUM",
      title: misreads.length === 1
        ? `بند «${one.description.slice(0, 40)}» في فاتورة ${one.invoiceNumber} قُرئت كميته خطأً على الأرجح`
        : `${misreads.length} بنود فواتير قُرئت كمياتها أو وحداتها خطأً على الأرجح`,
      detail: "سعر الوحدة فيها ضعفا ما يدفعه المقهى عادةً لهذا الصنف عند مورّده أو نصفه. الأرجح أن القراءة الآلية أخذت عدد الكرتون مكان عدد الحبات أو العكس، فتخطئ كمية المخزون وسعر الوحدة.",
      action: "افتح الفاتورة وقارنها بالورقة، وصحّح الكمية بالقلم بجانب البند. المجموع يبقى كما هو.",
      actionLabel: "افتح الفاتورة",
      href: `/purchases/invoices/${encodeURIComponent(one.invoiceId)}#lines`,
      count: misreads.length,
      impact: { kind: "UNATTRIBUTED", amountMinor: null },
      evidence: misreads.slice(0, 10).map((m) => ({
        label: `${m.supplierName} · ${m.invoiceNumber}`,
        sub: `${m.description.slice(0, 50)} · ${formatRiyalsDisplay(m.unitMinor)} للوحدة والمعتاد ${formatRiyalsDisplay(m.usualMinor)}${m.hint ? ` · ${m.hint}` : ""}`,
        href: m.href ?? `/purchases/invoices/${encodeURIComponent(m.invoiceId)}#lines`,
        signalKey: m.key,
      })),
      needs: "amounts:view",
    });
  }

  /*
    اسمٌ قُرئ بصيغةٍ أخرى لصنفٍ معروف عند المورّد نفسه — بقي بلا ربط فخرجت مشترياتُه من الجرد، أو
    سُئل عنه وقد قُرّر من قبل. «بنسوم طرة» (١٬٨٠٠ ريال) هي «بن سومطرة» (٣ ديسمبر ٢٠٢٦).
  */
  const itemMisreads = f.itemMisreads ?? [];
  if (itemMisreads.length > 0) {
    const one = itemMisreads[0];
    const total = itemMisreads.reduce((s, m) => s + m.valueMinor, 0);
    out.push({
      id: "line-name-misread",
      area: "INVOICES",
      severity: "MEDIUM",
      title: itemMisreads.length === 1
        ? `«${one.fromName.slice(0, 40)}» عند ${one.supplierName} هو على الأرجح «${one.intoName.slice(0, 40)}»`
        : `${countNoun(itemMisreads.length, PRODUCT)} في الفواتير قُرئت أسماؤها بصيغة أخرى لأصناف معروفة`,
      detail: "القراءة الآلية كتبت اسم الصنف بصيغة لم تمرّ من قبل، فصار صنفاً جديداً بلا ربط، وخرجت مشترياته من حساب المخزون. والأصل الذي يشبهه عند المورّد نفسه مربوط من قبل، والدليل رمز الصنف أو الحروف نفسها أو الاسم القريب بالسعر نفسه.",
      action: "افتح المراجعة وقارن الاسمين. إن كانا صنفاً واحداً فاضغط «هو نفسه»، فينتقل البند إلى الأصل ويرث ربطه، وتُكتب بالأصل كل فاتورة تأتي بهذه الصيغة بعد اليوم.",
      actionLabel: "راجع الأسماء",
      href: "/finance/stock/links?view=review",
      count: itemMisreads.length,
      amountMinor: total,
      impact: { kind: "UNATTRIBUTED", amountMinor: null },
      evidence: itemMisreads.slice(0, 10).map((m) => ({
        label: `${m.supplierName} · «${m.fromName.slice(0, 40)}»`,
        sub: `الأرجح «${m.intoName.slice(0, 40)}» ${m.intoProductName ? `المربوط بـ«${m.intoProductName}»` : "الذي قيل إنه ليس مخزوناً"}`,
        amountMinor: m.valueMinor,
        href: "/finance/stock/links?view=review",
        signalKey: m.key,
      })),
      needs: "amounts:view",
    });
  }

  const unconsumed = f.foodicsUnconsumed ?? [];
  if (unconsumed.length > 0) {
    const total = unconsumed.reduce((s, u) => s + u.boughtMinor, 0);
    out.push({
      id: "foodics-unconsumed",
      area: "DATA",
      severity: "MEDIUM",
      title: unconsumed.length === 1
        ? `«${unconsumed[0].name}» يُشترى ولا يصرفه فودكس حين يُباع`
        : `${countNoun(unconsumed.length, PRODUCT)} تُشترى ولا يصرفها فودكس حين تُباع`,
      detail: `اشترى المقهى منها ${formatRiyalsDisplay(total)} ريال في ستين يوماً، ولم يصرف فودكس منها شيئاً في 45 يوماً. المنتج أو الإضافة التي تبيعها في فودكس ليس فيها هذا الصنف مكوّناً، فلا ينقص مخزونه ولا تظهر كلفته.`,
      action: "في فودكس: القائمة ← المنتجات (أو خيارات الإضافات)، افتح ما يبيع هذا الصنف وأضفه في «المكونات» بكميته، ثم «اقرأ من فودكس» في «الجرد ← الاستيراد» فيخرج من هنا. والإضافة يخرج صنفها حين يصرفه فودكس في بيع. وما لا يُباع أصلاً أسكته بسببه.",
      actionLabel: "افتح المشترى والمباع",
      href: "/finance/stock",
      count: unconsumed.length,
      impact: { kind: "UNATTRIBUTED", amountMinor: null },
      evidence: unconsumed.slice(0, 12).map((u) => ({
        label: u.name,
        sub: `اشتُري بـ${formatRiyalsDisplay(u.boughtMinor)} ريال في ${countNounGen(u.invoices, INVOICE)} · لم يُصرف في فودكس`,
        href: "/finance/stock",
        signalKey: u.key,
      })),
      needs: "amounts:view",
    });
  }

  /* فودكس لا يحدّث تكلفةَ صنفٍ من شرائه: كلُّها ثابتةٌ تُكتب باليد. كاسات ١٢ أونص رخصت وبقي سعرُها القديم */
  const oldCosts = f.foodicsCostStale ?? [];
  if (oldCosts.length > 0) {
    const monthly = oldCosts.reduce((s, c) => s + Math.abs(c.monthlyMinor), 0);
    const one = oldCosts[0];
    out.push({
      id: "foodics-cost-stale",
      area: "DATA",
      severity: "MEDIUM",
      title: oldCosts.length === 1
        ? `تكلفة «${one.name}» في فودكس تخالف آخر فاتورة`
        : `${countNoun(oldCosts.length, PRODUCT)} تكلفتها في فودكس تخالف آخر فاتورة`,
      detail: `فودكس لا يحدّث التكلفة حين تشتري بسعر جديد، فتقاريره تحسب بالسعر القديم. الفرق نحو ${formatRiyalsDisplay(monthly)} ريال في الشهر. وربحك هنا محسوب من الفواتير، فلا يتأثر.`,
      action: "في فودكس: المخزون ← الأصناف، افتح كل صنف واكتب التكلفة المذكورة أمامه. ثم «اقرأ من فودكس» في «الجرد ← الاستيراد» فيخرج من هنا.",
      actionLabel: "اقرأ من فودكس",
      href: "/inventory/import",
      count: oldCosts.length,
      /* لا مالَ ضاع ولا رقمَ عندنا ينقص — تقاريرُ فودكس وحدها */
      impact: { kind: "BLOCKED", amountMinor: null },
      evidence: oldCosts.slice(0, 12).map((c) => ({
        label: c.name,
        sub: `في فودكس ${formatRiyalsDisplay(c.foodicsMinor)} لكل ${c.packUnit} · آخر فاتورة ${formatRiyalsDisplay(c.invoiceMinor)}`,
        signalKey: c.key,
      })),
      needs: "amounts:view",
    });
  }

  const theirCredits = f.statementCreditUnrecorded ?? [];
  if (theirCredits.length > 0) {
    const total = theirCredits.reduce((s, c) => s + c.amountMinor, 0);
    const one = theirCredits[0];
    const notes = theirCredits.filter((c) => c.creditNote).length;
    out.push({
      id: "statement-credit-unrecorded",
      area: "SUPPLIERS",
      severity: "HIGH",
      title: theirCredits.length === 1
        ? `${one.creditNote ? "إشعار دائن" : "سداد"} بـ${formatRiyalsDisplay(one.amountMinor)} في كشف ${one.supplierName} لم نسجّله`
        : `${theirCredits.length} أسطر دائنة في كشوف المورّدين لم نسجّلها`,
      detail: notes > 0
        ? "المورّد كتب في كشفه إشعاراً دائناً (مرتجعاً أو إلغاء فاتورة) لا يوجد في سجلاتنا، فما تدين له به عندنا أكبر من الحقيقة، وقد تكون دفعت فاتورة ألغاها."
        : "في كشف المورّد سداد لا يقابله شيء في سجلاتنا، فما تدين له به عندنا أكبر مما يطالبك به.",
      action: "افتح صفحة المورّد: الإشعار الدائن يُسجَّل من سطره بزر «سجّله إشعاراً»، والسداد يُسجَّل دفعةً. وإن كان خطأً من المورّد فأسكته.",
      actionLabel: "افتح صفحة المورّد",
      href: `/suppliers/${encodeURIComponent(one.slug)}`,
      count: theirCredits.length,
      amountMinor: total,
      impact: { kind: "RECOVERABLE", amountMinor: total },
      evidence: theirCredits.slice(0, 10).map((c) => ({
        label: c.supplierName,
        sub: `${c.creditNote ? "إشعار دائن" : "سداد"} · ${formatDay(c.day)}${c.ref ? ` · ${c.ref}` : ""}`,
        amountMinor: c.amountMinor,
        href: `/suppliers/${encodeURIComponent(c.slug)}`,
        signalKey: c.key,
      })),
    });
  }

  const paidMissing = f.statementPaidMissing ?? [];
  if (paidMissing.length > 0) {
    const total = paidMissing.reduce((s, p) => s + p.amountMinor, 0);
    const suppliersCount = new Set(paidMissing.map((p) => p.slug)).size;
    const one = paidMissing[0];
    out.push({
      id: "statement-payment-missing",
      area: "SUPPLIERS",
      severity: "HIGH",
      title: paidMissing.length === 1
        ? `دفعت لـ${one.supplierName} ${formatRiyalsDisplay(one.amountMinor)} ولم تظهر في كشفه`
        : suppliersCount === 1
          ? `${countNoun(paidMissing.length, PAYMENT)} لـ${one.supplierName} لم تظهر في كشفه`
          : `${countNoun(paidMissing.length, PAYMENT)} لم يقيّدها مورّدوها في كشوفهم`,
      detail: "خرجت في مدة كشف المورّد ولا يقابلها سداد فيه، فرصيده الذي يطالبك به يشمل مالاً وصله. وما دفعته في آخر أسبوع من الكشف لا يُسأل عنه، فقد يكون في الطريق.",
      action: "أرسل له إيصال الحوالة واطلب أن يقيّدها، ولا تسدّد رصيد كشفه كما هو قبل ذلك.",
      actionLabel: "افتح صفحة المورّد",
      href: `/suppliers/${encodeURIComponent(one.slug)}`,
      count: paidMissing.length,
      amountMinor: total,
      impact: { kind: "UNATTRIBUTED", amountMinor: total },
      evidence: paidMissing.slice(0, 10).map((p) => ({
        label: p.supplierName,
        sub: `دُفعت ${formatDay(p.day)} · كشفه حتى ${formatDay(p.periodTo)}`,
        amountMinor: p.amountMinor,
        href: `/suppliers/${encodeURIComponent(p.slug)}`,
        signalKey: p.key,
      })),
    });
  }

  /* ── متوسّط ── */
  const misplaced = f.misplacedFiles ?? [];
  if (misplaced.length > 0) {
    out.push({
      id: "files-wrong-month",
      about: upTo(f.newest?.misplaced, misplaced.length),
      area: "DATA",
      severity: "MEDIUM",
      title: `${countNoun(misplaced.length, DOCUMENT)} في مجلد شهر غير شهر الفاتورة`,
      detail: "سُجّلت في شهرها الصحيح بحسب تاريخ الفاتورة، لكن من يبحث في الدرايف بالشهر لن يجدها. والنظام لا ينقل شيئاً في الأرشيف.",
      action: "انقلها في الدرايف إلى مجلد شهرها، وسيختفي التنبيه في المزامنة التالية.",
      actionLabel: "افتح الدرايف",
      href: "/documents/drive",
      count: misplaced.length,
      impact: { kind: "UNATTRIBUTED", amountMinor: null },
      evidence: misplaced,
    });
  }

  const futureInvoices = f.futureInvoices ?? [];
  if (futureInvoices.length > 0) {
    out.push({
      id: "future-invoices",
      area: "INVOICES",
      severity: "MEDIUM",
      title: futureInvoices.length === 1 ? "فاتورة واحدة تاريخها بعد اليوم" : `${countNoun(futureInvoices.length, INVOICE)} تاريخها بعد اليوم`,
      detail: "الأرجح أن القراءة أخطأت اليوم والشهر. فالفاتورة تُحتسب في شهر لم يأتِ، فتغيب عن ضريبة شهرها وإقفاله، وتجعل «آخر تعامل» مع المورّد يوماً لم يأتِ.",
      action: "افتحها وصحّح التاريخ كما على الورقة.",
      actionLabel: "صحّح التاريخ",
      href: futureInvoices[0].href ?? "/purchases/invoices",
      count: futureInvoices.length,
      impact: { kind: "UNATTRIBUTED", amountMinor: futureInvoices.reduce((n, e) => n + (e.amountMinor ?? 0), 0) },
      evidence: futureInvoices,
    });
  }

  const missingFiles = f.missingFiles ?? [];
  if (missingFiles.length > 0) {
    const firstEntry = missingFiles.find((m) => m.removable);
    out.push({
      id: "files-missing-in-drive",
      about: upTo(f.newest?.missingFiles, missingFiles.length),
      area: "DATA",
      severity: "MEDIUM",
      title: missingFilesTitle(missingFiles.length),
      detail: "الفاتورة مسجّلة لكن ملفها غاب. فإن حُذف لأنه مكرّر أو استُبدل بغيره، بقي قيده بسداده فيبدو أن لك رصيداً عند المورّد. وإن حُذف خطأً فالفاتورة بلا ملفها لا تثبت حقك في خصم ضريبتها.",
      action: firstEntry
        ? "إن حذفته عمداً فاحذف قيده من صفحة الفاتورة، ويعود سداده رصيداً أو ينتقل إلى الفاتورة الأخرى. وإن حُذف خطأً فاستعده من سلة الدرايف (تُفرَّغ بعد ثلاثين يوماً)."
        : "استعده من سلة الدرايف (تُفرَّغ بعد ثلاثين يوماً)، وسيختفي التنبيه في المزامنة التالية.",
      actionLabel: firstEntry ? "حذف القيد" : "افتح الدرايف",
      href: firstEntry?.href ?? "/documents/drive",
      count: missingFiles.length,
      impact: { kind: "UNATTRIBUTED", amountMinor: null },
      evidence: missingFiles.map(({ label, sub, href, amountMinor }) => ({ label, sub, href, ...(amountMinor !== undefined ? { amountMinor } : {}) })),
    });
  }

  if ((f.suppliersMissingStatementCount ?? f.suppliersMissingStatement.length) > 0) {
    const missingCount = f.suppliersMissingStatementCount ?? f.suppliersMissingStatement.length;
    out.push({
      id: "missing-statements",
      area: "SUPPLIERS",
      severity: "MEDIUM",
      /* الضميرُ يتبع العدد: «كشفُه» لواحد، و«كشفُهما» لاثنين، و«كشوفُهم» لما فوقهما */
      title: `${countNoun(missingCount, SUPPLIER)} ${missingCount === 1 ? "لم يصل كشفه" : missingCount === 2 ? "لم يصل كشفهما" : "لم تصل كشوفهم"}`,
      detail: "كشف المورّد وحده يكشف فاتورة سُجّلت عليك ولم تصلك، ولن تجد ذلك في أرشيفك مهما بحثت.",
      action: "اطلب منهم الكشف الشهري، ثم طابقه.",
      actionLabel: "اطلب الكشوف",
      /* تسمّي الغائبين — والصفحة بلا مرشِّح تعرض ما وصل لا ما غاب (BTN-110) */
      href: "/statements?missing=1",
      count: missingCount,
      impact: { kind: "UNATTRIBUTED", amountMinor: null },
      evidence: f.suppliersMissingStatement.map((name) => ({ label: name })),
    });
  }

  if (f.unknownTaxCount > 0) {
    out.push({
      id: "unknown-tax",
      area: "DATA",
      severity: "MEDIUM",
      title: `${countNoun(f.unknownTaxCount, INVOICE)} لم يُقرأ تفصيلها الضريبي`,
      // الفرق عن «غير صالحة» مقصود: هذه تُقرأ، وتلك يُطالَب مورّدها
      detail: "حالتها الضريبية غير معروفة، لا غير صالحة. لا تطالب مورّدها قبل قراءتها.",
      action: "اقرأ محتواها من صفحة المستندات.",
      actionLabel: "اقرأ تفصيلها",
      href: "/purchases/invoices?tax=UNKNOWN",
      count: f.unknownTaxCount,
      impact: { kind: "UNATTRIBUTED", amountMinor: null },
      evidence: f.unknownTaxEvidence,
    });
  }

  const unrecorded = f.unrecordedInvoices ?? [];
  if (unrecorded.length > 0) {
    const known = unrecorded.filter((e) => e.amountMinor !== undefined);
    out.push({
      id: "unrecorded-invoices",
      area: "INVOICES",
      severity: "HIGH",
      title: `${countNoun(unrecorded.length, INVOICE)} أُرشفت ولم تُسجَّل`,
      detail: "مستندات فواتير في الأرشيف ليست لها فاتورة مسجّلة، فلا تدخل في «كم أدين» ولا في دفعة الشهر، والمستحق أقل من حقيقته بقدرها.",
      action: "افتح كل مستند: سجّله بضغطة إن كان فاتورة، أو ارفضه إن كان نسخة من فاتورة مسجّلة.",
      actionLabel: "سجّلها أو ارفضها",
      href: unrecorded[0].href ?? "/documents",
      count: unrecorded.length,
      impact: {
        kind: "OWED",
        amountMinor: known.length === unrecorded.length ? known.reduce((n, e) => n + (e.amountMinor ?? 0), 0) : null,
      },
      evidence: unrecorded,
    });
  }

  if (f.invoicesWithoutLines > 0) {
    out.push({
      id: "no-lines",
      about: upTo(f.newest?.withoutLines, f.invoicesWithoutLines),
      area: "DATA",
      severity: "MEDIUM",
      title: `${countNoun(f.invoicesWithoutLines, INVOICE)} بلا بنود`,
      detail: "تحليل الأصناف والأسعار لا يشملها، فأرقامه ناقصة بقدرها.",
      action: "اقرأ محتواها ليكتمل التحليل.",
      actionLabel: "اقرأ بنودها",
      href: "/purchases/invoices?noLines=1",
      count: f.invoicesWithoutLines,
      impact: { kind: "UNATTRIBUTED", amountMinor: null },
      evidence: [],
    });
  }

  /*
    الباريستا صوّر الفاتورة عند الباب — وما لم تُعتمد فليست في الدفاتر ولا في
    الدرايف. والورقةُ قد تضيع بعدها، فالصورةُ هي الأصل حتّى تُؤرشَف.
  */
  if ((f.teamCaptures ?? 0) > 0) {
    const n = f.teamCaptures ?? 0;
    out.push({
      id: "team-captures",
      about: upTo(f.newest?.captures, f.teamCaptures ?? 0),
      area: "INVOICES",
      severity: "MEDIUM",
      title: n === 1 ? "فاتورة صوّرها الفريق تنتظر اعتمادك" : n === 2 ? "فاتورتان صوّرهما الفريق تنتظران اعتمادك" : `${n} ${n <= 10 ? "فواتير" : "فاتورة"} صوّرها الفريق تنتظر اعتمادك`,
      detail: "لن تدخل الدفاتر ولا الدرايف حتى تعتمدها، وقد قرأها النظام عند وصولها.",
      action: "راجع كل صورة في القارئ ثم اعتمدها، أو ارفضها بسبب يراه من صوّرها.",
      actionLabel: "راجعها",
      href: "/upload#team",
      count: n,
      impact: { kind: "BLOCKED", amountMinor: null },
      evidence: [],
    });
  }

  if (f.pendingDocuments > 0) {
    out.push({
      id: "pending-documents",
      about: upTo(f.newest?.documents, f.pendingDocuments),
      area: "INVOICES",
      severity: "MEDIUM",
      title: `${countNoun(f.pendingDocuments, DOCUMENT)} لم يُقرَّر فيه`,
      detail: "مرفوع، ولم يُعتمد ولم يُرفض بعد.",
      action: "راجعه واعتمده أو ارفضه.",
      actionLabel: "اعتمدها أو ارفضها",
      href: "/documents?status=NEEDS_REVIEW",
      count: f.pendingDocuments,
      impact: { kind: "BLOCKED", amountMinor: null },
      evidence: [],
    });
  }

  if (f.suppliersWithoutContract.length > 0) {
    out.push({
      id: "no-contract",
      area: "SUPPLIERS",
      severity: "MEDIUM",
      title: `${countNoun(f.suppliersWithoutContract.length, SUPPLIER)} لا يصدر فواتير وليس له عقد`,
      detail: `${f.suppliersWithoutContract.join(" · ")}: بلا عقد لا يمكن خصم الضريبة ولا إثبات المصروف.`,
      action: "وقّع معه عقد توريد مكتوباً، أو استبدل به مورّداً يصدر فواتير ضريبية.",
      actionLabel: "حدّد سياسة مستنداتهم",
      href: "/suppliers#no-contract",
      count: f.suppliersWithoutContract.length,
      impact: { kind: "AT_RISK", amountMinor: null },
      evidence: f.suppliersWithoutContractEvidence ?? f.suppliersWithoutContract.map((name) => ({ label: name })),
    });
  }

  return out.sort(
    (a, b) => RANK[a.severity] - RANK[b.severity] || (b.amountMinor ?? 0) - (a.amountMinor ?? 0),
  );
}

/**
 * أهمّ ثلاثة، ثمّ الباقي.
 *
 * أربعة عشر بنداً معروضة دفعةً واحدة ليست أولويّة بل قائمة. والترتيب
 * بالشدّة وحدها يضع «فرصة توفير ٦٬٤٠٠ سنويّاً» تحت «مستند لم يُقرأ»،
 * فيُقدَّم الأثر المعلوم على الشدّة حين يكون كبيراً.
 *
 * البند بلا مبلغ لا يُدفع إلى الذيل: قد يكون مانعاً لإقفال شهر.
 */
export function prioritize(
  items: readonly AttentionItem[],
  limit = 3,
): { top: AttentionItem[]; rest: AttentionItem[] } {
  const sorted = [...items].sort(
    (a, b) =>
      RANK[a.severity] - RANK[b.severity] ||
      (b.impact.amountMinor ?? 0) - (a.impact.amountMinor ?? 0) ||
      a.id.localeCompare(b.id),
  );
  return { top: sorted.slice(0, limit), rest: sorted.slice(limit) };
}

/**
 * مجموع الأثر بحسب نوعه.
 *
 * لا تُجمع الأنواع بعضها إلى بعض: ريالٌ قد يُسترد ليس كريالٍ معرَّض
 * للرفض وليس كتقديرٍ سنويّ. وجمعها يُنتج رقماً ضخماً لا معنى له.
 */
export function impactByKind(
  items: readonly AttentionItem[],
): Partial<Record<ImpactKind, { amountMinor: number; count: number }>> {
  const out: Partial<Record<ImpactKind, { amountMinor: number; count: number }>> = {};
  for (const i of items) {
    const bucket = (out[i.impact.kind] ??= { amountMinor: 0, count: 0 });
    bucket.count++;
    bucket.amountMinor += i.impact.amountMinor ?? 0;
  }
  return out;
}

/** عدّ سريع للعرض في القائمة العلوية. */
export function countBySeverity(items: readonly AttentionItem[]): Record<AttentionSeverity, number> {
  const out: Record<AttentionSeverity, number> = {
    CRITICAL: 0, HIGH: 0, MEDIUM: 0, OPPORTUNITY: 0,
  };
  for (const i of items) out[i.severity]++;
  return out;
}
