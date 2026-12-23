/**
 * مطابقة كشف حساب المورّد بفواتيرنا.
 *
 * هذه أهمّ مطابقة في النظام كلّه، لأنّها وحدها تكشف ما لا يكشفه شيء آخر:
 * **فاتورة حمّلها المورّد على حسابنا ولم تصلنا قطّ**. الفاتورة الناقصة لا
 * تُرى في أرشيفنا مهما فتّشناه — لأنّها ليست فيه. ولا تظهر إلا حين نقابل
 * ما عندنا بما عنده.
 *
 * دوال خالصة: تأخذ سطوراً وتُرجع نتيجة. لا شبكة ولا قاعدة بيانات.
 */
import { ISSUE, ISSUE_TEXT } from "./issue-codes";
import type { Finding } from "./validation";
import { HALALA_TOLERANCE_MINOR, formatRiyalsDisplay } from "@/lib/money";
import { classifyCredit, type CreditNoteReconciliation } from "./credit-notes";
import { formatDay, MS_PER_DAY, isoDay } from "./riyadh-time";

export interface StatementLineInput {
  date: Date;
  /** المرجع كما كتبه المورّد — رقم فاتورة غالباً */
  ref?: string | null;
  description?: string | null;
  /** ما حمّله علينا */
  debitMinor: number;
  /** ما سدّدناه */
  creditMinor: number;
}

export interface OurInvoice {
  invoiceId: string;
  invoiceNumber: string;
  invoiceDate: Date;
  totalMinor: number;
  /**
   * قبل الضريبة — بعضُ الكشوف تكتب المبلغ قبلها (لوريفا: ٤٥١٫٦٥ وفاتورتُنا ٥١٩٫٤٠ = ×١٫١٥)،
   * فالمساواةُ به مطابقةٌ لا «فرقُ مبلغ». والمجهولُ لا يُقابَل.
   */
  subtotalMinor?: number | null;
  /**
   * مجموعُ بنودها قبل الخصم — ولوريفا يكتب في كشفه المبلغَ قبل خصم المنتج (SI-0071:
   * ٣٣٠ وبعد الخصم ٢٧٠)، وختاميُّه يطابق دفترنا. فهو بابٌ ثالث للمساواة لا فرق.
   */
  grossMinor?: number | null;
}

/**
 * حالات سطر الكشف.
 *
 * كانت أربعاً، فكل ما لم يُطابَق «مفقود من الأرشيف» — والحال أغنى:
 * السطر قد يكون مكرّراً في كشف المورّد نفسه، أو إشعاراً دائناً، أو
 * سداداً لم يُنسَب، أو مطابقاً بمرجعٍ يتنازعه سطران. وكلٌّ يحتاج فعلاً
 * مختلفاً، فتسميتها كلّها «مفقودة» يُخفي ما يجب أن يُرى.
 */
export type LineStatus =
  | "MATCHED"
  | "AMOUNT_MISMATCH"
  | "DATE_MISMATCH"
  | "MISSING_FROM_ARCHIVE"
  | "DUPLICATE_LINE"
  | "REFERENCE_CONFLICT"
  | "CREDIT_NOTE"
  | "PAYMENT"
  /** طابقه حلٌّ تقريبيّ — نفدت ميزانيّة البحث فلم يُثبَت أنّه الأفضل */
  | "APPROXIMATE"
  /**
   * مرجعُه لا يطابق شيئاً، وعندنا من المورّد أكثرُ من فاتورةٍ باليوم والمبلغ نفسيهما (أو
   * يتنازع فاتورتَه سطرٌ آخر) — ليس «ناقصاً» ولا يُقيَّد، يختار الإنسانُ من `candidates`.
   */
  | "AMBIGUOUS";

export interface LineMatch {
  line: StatementLineInput;
  status: LineStatus;
  invoice?: OurInvoice;
  /** كشفه ناقص عنّا موجب، وزائد سالب */
  differenceMinor?: number;
  /** كيف طوبق: بالرقم أوثق من بالمبلغ */
  method?: "REF" | "AMOUNT_DATE";
  /** درجة الترجيح من مئة — ليست يقيناً. */
  score?: number;
  /** لماذا طوبق هكذا، بنصّه. */
  why?: string[];
  /** مرجعُه مقروءٌ خطأً فطوبق بالمبلغ واليوم (بيكوف ٢٦ أغسطس: «000285لـ#» وهي 00346) */
  misreadRef?: boolean;
  /** في المرجع حروفٌ عربيّة — القارئ أخذه من نصٍّ مجاور غالباً: «مرجعٌ مقروءٌ ملتبس» */
  refFlag?: string;
  /** فواتيرُ اليوم والمبلغ نفسيهما لسطرٍ ملتبس (`AMBIGUOUS`) */
  candidates?: OurInvoice[];
}

/** نصُّ الدليل حين يُطابَق سطرٌ مرجعُه مقروءٌ خطأً — يُحفظ ويُعرض بنصّه. */
export const MISREAD_REF_EVIDENCE = "المرجع مقروءٌ خطأً — طابق بالمبلغ واليوم";
export const AMBIGUOUS_REF_FLAG = "مرجعٌ مقروءٌ ملتبس";

const ARABIC_LETTERS = /[ء-ي]/;
const ANY_DIGIT = /[0-9٠-٩۰-۹]/;

/** في المرجع حروفٌ عربيّة — «000285لـ#»، «فاتورة»: ليس رقمَ فاتورةٍ نظيفاً. */
export function refLooksMisread(ref: string | null | undefined): boolean {
  return ARABIC_LETTERS.test(ref ?? "");
}

/**
 * ما ألصقه القارئ بالرقم من العربيّة: «000285لـ#» ← «000285 #»، «رقم123» ← «123».
 * لا يمسّ ما لا رقمَ فيه — «عملية الدفع» تبقى نصّاً.
 */
export function stripArabicGlue(value: string): string {
  if (!ANY_DIGIT.test(value)) return value;
  return value
    .replace(/رقم/g, " ")
    .replace(/(?<=[0-9٠-٩۰-۹#])[ء-يـ]+/g, " ")
    .replace(/[ء-يـ]+(?=[0-9٠-٩۰-۹#])/g, " ");
}

export interface Reconciliation {
  lines: LineMatch[];
  /** حمّلها علينا وليست في أرشيفنا — الأهمّ */
  missingFromArchive: LineMatch[];
  /** مرجعُه لا يطابق ولها عندنا أكثرُ من فاتورةٍ باليوم والمبلغ — يختار إنسان، ولا تُقيَّد */
  ambiguous: LineMatch[];
  /** عندنا ولم ترد في كشفه */
  notInStatement: OurInvoice[];
  amountMismatches: LineMatch[];
  matchedCount: number;

  theirBilledMinor: number;
  theirPaidMinor: number;
  ourBilledMinor: number;
  /** كشفه ناقصاً عنّا موجب */
  billedDifferenceMinor: number;

  /** فحص حسابي على كشفه نفسه: افتتاحي + مدين − دائن = ختامي */
  balanceArithmeticOk: boolean | null;
  computedClosingMinor: number | null;

  findings: Finding[];
}

import { reconcile, type Claim } from "./bank/optimizer";
import { latinDigits } from "./digits";
import { renumbered, unreverseInvoiceNumber } from "./invoice-number";
import { INVOICE, countNoun } from "./arabic";

/** توحيد رقم الفاتورة للمقارنة: بلا رموز ولا فراغ، بحروف كبيرة. */
export function normalizeRef(value: string | null | undefined): string {
  return stripArabicGlue(latinDigits(unreverseInvoiceNumber((value ?? "").trim()))).replace(/[^\p{L}\p{N}]+/gu, "").toUpperCase();
}

/**
 * هل يدلّ مرجع الكشف على هذه الفاتورة؟
 *
 * المورّد يكتب المرجع ناقصاً أو بزيادة: «INV CIV-008205250 - توريد» مقابل
 * «CIV-008205250» عندنا. فالاحتواء في أيّ الاتجاهين يكفي، بشرط ألّا يكون
 * الرقم قصيراً فيطابق كل شيء.
 */
function refMatches(theirs: string, ours: string): boolean {
  if (!theirs || !ours) return false;
  if (theirs === ours) return true;
  if (ours.length < 4) return false;
  return theirs.includes(ours) || ours.includes(theirs);
}


/** أفي سطورٍ مطابَقةٍ من كشفٍ ما يثبت أنّ المورّد يكتب أرقامَ فواتيرنا مرجعاً؟ */
export function refsNameInvoices(
  matched: readonly { ref: string | null; description: string | null; invoiceNumber: string }[],
): boolean {
  return matched.some((m) => refMatches(normalizeRef(m.ref ?? m.description), normalizeRef(m.invoiceNumber)));
}

/**
 * مبلغُ سطر الكشف يساوي فاتورتَنا — بأيّ صيغةٍ كتبها المورّد: بالضريبة، أو قبلها
 * (لوريفا ٤٥١٫٦٥ = ٥١٩٫٤٠ ÷ ١٫١٥)، أو قبل الخصم (SI-0071: ٣٣٠ وبعده ٢٧٠).
 * والمجهولُ من الثلاثة لا يُقابَل.
 */
export function amountAgrees(
  o: Pick<OurInvoice, "totalMinor" | "subtotalMinor" | "grossMinor">,
  amountMinor: number,
  tolerance = HALALA_TOLERANCE_MINOR,
): boolean {
  return [o.totalMinor, o.subtotalMinor, o.grossMinor].some((v) => v != null && Math.abs(v - amountMinor) <= tolerance);
}

/**
 * رقمان مختلفان قد يكونان رقماً واحداً أخطأت قراءتُه — خانةٌ أو خانتان بالطول نفسه
 * («CIV-008593996» في كشف غاناش و«CIV-008599396» عندنا). وما زاد فرقمان.
 */
function nearRef(a: string, b: string): boolean {
  if (a.length !== b.length || a.length < 6) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && ++diff > 2) return false;
  return true;
}

/** رقمان مقروءان، كلٌّ منهما رقمُ فاتورة، وليسا واحداً ولا واحداً أُخطئت قراءتُه. */
function differentNumbers(theirs: string, ours: string): boolean {
  const looksNumbered = (r: string) => r.length >= 4 && /\d{3}/.test(r);
  return !refMatches(theirs, ours) && looksNumbered(theirs) && looksNumbered(ours) && !nearRef(theirs, ours);
}

export interface MatchedLine {
  ref: string | null;
  description: string | null;
  date: Date;
  invoiceId: string | null;
  invoiceNumber: string | null;
  invoiceDate: Date | null;
}

/**
 * أسطرٌ محفوظةٌ «مطابَقة» لفاتورةٍ رقمُها غيرُ رقم السطر، في كشفٍ مراجعُه أرقامُ فواتيرنا.
 *
 * القاعدةُ في `reconcileStatement` تمنعها اليوم، وبقي ما طُوبق قبلها: كشفُ غاناش ٢٨ نوفمبر ٢٠٢٦ أخذ
 * سطرَ CIV-009001195 لفاتورة CIV-009014859 (٣ ديسمبر، المبلغُ نفسُه)، فقال «طوبق ٩ من ٩» وغاب أنّ الأولى
 * لم تصل، وبقي في الدفتر فرقٌ ٣٠٣٫٦٠ بلا سبب. فما خالف القاعدةَ يُقرأ «غير مطابَق».
 * ولا يدخلها ما ثبت من غير الرقم: يومُه يومُ الفاتورة (مرجعٌ قُرئ خطأً)، أو فاتورةٌ جامعة لأسطر.
 */
export function misnumberedMatches<T extends MatchedLine>(lines: readonly T[]): Set<T> {
  const matched = lines.filter((l) => l.invoiceId && l.invoiceNumber && l.invoiceDate);
  const theirs = (l: T) => normalizeRef(l.ref ?? l.description);
  const ours = (l: T) => normalizeRef(l.invoiceNumber);
  if (!matched.some((l) => refMatches(theirs(l), ours(l)))) return new Set();
  return new Set(matched.filter((l) =>
    differentNumbers(theirs(l), ours(l))
    && isoDay(l.date) !== isoDay(l.invoiceDate!)
    && matched.filter((o) => o.invoiceId === l.invoiceId).length === 1));
}

export interface ReconcileOptions {
  /** تسامح فرق المبلغ بالهللات */
  toleranceMinor?: number;
  /**
   * ثبت من سطورٍ أخرى في الكشف نفسِه أنّ مراجعَه أرقامُ فواتيرنا (`refsNameInvoices`) — لمن
   * يسأل عن بعض السطور أو فاتورةٍ واحدة (`statement-late-match.service.ts`) فلا يرى الدليلَ بنفسه.
   */
  refsAreOurNumbers?: boolean;
  /** أقصى فارق أيام حين تُطابَق بالمبلغ والتاريخ */
  dateWindowDays?: number;
  openingBalanceMinor?: number;
  closingBalanceMinor?: number;
  /** مدّةُ الكشف — ما خارجها من فواتيرنا لا يُقال «لم يرد فيه»: قبلها في رصيده الافتتاحيّ
   *  أو كشفٍ سبقه (لوريفا: فواتيرُ أغسطس وكشفُه من ١ سبتمبر)، وبعدها لم يصدر بعد */
  periodStart?: Date;
  periodEnd?: Date;
  /** فواتيرُ طابقها كشفٌ آخر من المورّد — وردت هناك، فلا يُقال «لم ترد» (أسبوعُ ما قبل الكشف) */
  inOtherStatements?: ReadonlySet<string>;
}

/**
 * نافذةُ التاريخ بين سطر الكشف وفاتورتنا: سبعةُ أيّام. والاستعلامُ الذي يجلب فواتيرَنا
 * يُوسَّع بها من الطرفين (`statement-reconcile` · `statement-invoices`) — فلا تُخفى
 * فاتورةٌ يراها المطابِق. رقمٌ واحد: لو وُسّعت هنا وحدها لطابق ما لا يُجلَب.
 */
export const STATEMENT_DATE_WINDOW_DAYS = 7;

export function reconcileStatement(
  statementLines: readonly StatementLineInput[],
  ourInvoices: readonly OurInvoice[],
  options: ReconcileOptions = {},
): Reconciliation {
  const tolerance = options.toleranceMinor ?? HALALA_TOLERANCE_MINOR;
  const windowMs = (options.dateWindowDays ?? STATEMENT_DATE_WINDOW_DAYS) * MS_PER_DAY;

  const ourByRef = ourInvoices.map((i) => ({ invoice: i, ref: normalizeRef(i.invoiceNumber) }));

  /*
    ── النواة المشتركة ──

    كان هنا `claimed` جشعٌ: أوّل سطر يجد فاتورةً يحجزها، فيُحرَم سطرٌ
    لاحقٌ أولى بها. وهي عين المشكلة التي عولجت في محرّك البنك — فلا
    يصحّ أن يُصلَح أحدهما ويُترك الآخر، ولا أن يُكتَب مطابقان مختلفان
    لعملٍ واحد.

    فتُولَّد المطالبات كلّها أوّلاً، ثمّ تُوزَّع بالدرجة عبر الكشف كلّه
    في `reconcile()` نفسها التي يستعملها البنك.
  */
  const debitLines = statementLines.filter((l) => l.debitMinor > 0);
  const claims: Claim[] = [];
  /*
    أمراجعُ هذا الكشف أرقامُ فواتيرنا؟ — يثبت ذلك سطرٌ واحد يطابق رقماً عندنا. فإن ثبت
    فرقمٌ مختلف فاتورةٌ أخرى ولو تساوى المبلغ (غاناش). وإن لم يثبت فالمرجعُ ترقيمٌ آخر
    عند المورّد (طلبٌ أو تسليم — زاكوباك، أفال أغسطس) والمبلغُ والتاريخُ هما الدليل.
  */
  const refsAreOurNumbers = options.refsAreOurNumbers === true || debitLines.some((line) => {
    const theirRef = normalizeRef(line.ref ?? line.description);
    return theirRef.length > 0 && ourByRef.some((o) => refMatches(theirRef, o.ref));
  });

  debitLines.forEach((line, lineIndex) => {
    const key = `line-${lineIndex}`;
    const theirRef = normalizeRef(line.ref ?? line.description);

    for (const o of ourByRef) {
      const byRef = theirRef.length > 0 && refMatches(theirRef, o.ref);
      const amountClose = amountAgrees(o.invoice, line.debitMinor, tolerance);
      const dateClose =
        Math.abs(o.invoice.invoiceDate.getTime() - line.date.getTime()) <= windowMs;

      if (!byRef && !(amountClose && dateClose)) continue;
      /* سطرُ ٢٠٢٧ برقمٍ من ٢٠٢٦ بمبلغٍ آخر: بدأ المورّدُ ترقيمَه من جديد، وفاتورتُه لم تصل */
      if (!amountClose && renumbered(
        o.invoice.invoiceNumber,
        { date: isoDay(line.date), totalMinor: line.debitMinor },
        { date: isoDay(o.invoice.invoiceDate), totalMinor: o.invoice.totalMinor },
      )) continue;
      /*
        رقمان مقروءان مختلفان ليسا فاتورةً واحدة لأنّ المبلغ واحد: كلُّ فواتير غاناش ٤٥٥٫٤٠
        أو ١٬٠٣٠٫٤٠، فطابق «CIV-008578381» فاتورتَنا «CIV-008599396» بالمبلغ وغاب أصلُه.
      */
      if (refsAreOurNumbers && differentNumbers(theirRef, o.ref)) continue;

      /*
        المرجع أوثق دليل: المورّد كتب رقم فاتورتنا بنفسه. والمبلغ
        والتاريخ معاً أضعف — قد يجتمعان بالمصادفة في كشفٍ فيه عشرات
        الأسطر المتقاربة.
      */
      const score = byRef ? (amountClose ? 1 : 0.9) : 0.7;
      const why: string[] = [];
      if (byRef) why.push(`المرجع في الكشف يطابق رقم فاتورتنا ${o.invoice.invoiceNumber}`);
      if (amountClose) why.push("المبلغ يطابق");
      else why.push(`فرق المبلغ ${formatRiyalsDisplay(Math.abs(o.invoice.totalMinor - line.debitMinor))} ريالاً`);
      if (dateClose) why.push("التاريخ ضمن المدة المسموحة");
      else why.push("التاريخ خارج المدة المسموحة");

      claims.push({
        transactionId: key,
        candidate: {
          invoiceIds: [o.invoice.invoiceId],
          outcome: amountClose ? "EXACT_INVOICE" : "AMOUNT_MISMATCH",
          allocatedMinor: line.debitMinor,
          parts: {
            supplier: 1,
            amount: amountClose ? 1 : 0,
            date: dateClose ? 1 : 0,
            reference: byRef ? 1 : 0,
          },
          score,
          evidence: why,
        },
      });
    }
  });

  const resolved = reconcile(claims);
  /*
    سطرُ الكشف فاتورةٌ واحدة، والفاتورةُ سطرٌ واحد — لا كالبنك حيث تُسدَّد الفاتورةُ بحوالتين.
    كانت الفاتورةُ تُطابَق بسطرين (غاناش: «CIV-008417397» بسطرها وبسطر «CIV-008444320»)
    فيبدو الكشفُ مكتملاً وفاتورتُه غائبة. فالأقوى دليلاً يأخذها والباقي «لا ملفَّ له».
  */
  const takenInvoice = new Set<string>();
  const oneToOne = [...resolved.assigned]
    .sort((a, b) => b.candidate.score - a.candidate.score || a.transactionId.localeCompare(b.transactionId))
    .filter((a) => {
      const id = a.candidate.invoiceIds[0];
      if (takenInvoice.has(id)) return false;
      takenInvoice.add(id);
      return true;
    });
  const byLineKey = new Map(oneToOne.map((a) => [a.transactionId, a]));
  const invoiceById = new Map(ourInvoices.map((i) => [i.invoiceId, i]));
  const claimedIds = takenInvoice;
  const fingerprintOf = (line: StatementLineInput) => `${isoDay(line.date)}|${line.debitMinor}|${normalizeRef(line.ref ?? line.description)}`;

  /*
    ── المرجعُ المقروءُ خطأً ──
    بيكوف ٢٦ أغسطس: القراءةُ الثالثة أخذت مرجعَ سطر الفاتورة من سطر السداد المجاور
    («000285لـ#») فضاع رقمُها 00346، فعُرض «فاتورة في الكشف بلا ملف» وقُيِّدت ثانيةً.
    فسطرٌ مرجعُه لا يطابق فاتورةً، ولنا من المورّد فاتورةٌ **واحدة** باليوم والمبلغ نفسيهما
    لم يطابقها سطرٌ آخر من هذا الكشف — هي هو. وإن كانت أكثرَ من واحدة (أو تنازعها سطران)
    فهو «ملتبس» بمرشّحيه: لا يُطابَق تلقائياً، ولا يُقال «ناقص» فيُقيَّد.
  */
  const fallback = new Map<number, OurInvoice[]>();
  const seenPre = new Set<string>();
  debitLines.forEach((line, i) => {
    const fp = fingerprintOf(line);
    if (seenPre.has(fp)) return;
    seenPre.add(fp);
    if (byLineKey.has(`line-${i}`)) return;
    const theirRef = normalizeRef(line.ref ?? line.description);
    if (theirRef && ourByRef.some((o) => refMatches(theirRef, o.ref))) return;
    const day = isoDay(line.date);
    const c = ourInvoices.filter((o) => !takenInvoice.has(o.invoiceId) && isoDay(o.invoiceDate) === day && amountAgrees(o, line.debitMinor, tolerance));
    if (c.length > 0) fallback.set(i, c);
  });
  const fallbackClaims = new Map<string, number>();
  for (const c of fallback.values()) for (const o of c) fallbackClaims.set(o.invoiceId, (fallbackClaims.get(o.invoiceId) ?? 0) + 1);

  const lines: LineMatch[] = [];
  let debitIndex = -1;
  /** يكشف تكرار السطر داخل كشف المورّد نفسه. */
  const seenLines = new Set<string>();

  for (const line of statementLines) {
    if (line.debitMinor <= 0) {
      /*
        الدائن ليس دائماً سداداً: قد يكون إشعاراً دائناً — مرتجَعاً أو
        خصماً — وهو يغيّر ما علينا لا ما دفعناه. ويُفصَل بوصفه، **بالقاعدة
        الواحدة** (`classifyCredit`): كان هنا تعبيرٌ منسوخ أضيقُ منها، فسطرُ
        «مردود بضاعة» سدادٌ في المطابقة وإشعارٌ في حساب المورّد.
      */
      const kind = classifyCredit({
        id: "", date: line.date, amountMinor: line.creditMinor,
        description: line.description ?? null, reference: line.ref ?? null,
      });
      lines.push({ line, status: kind });
      continue;
    }

    debitIndex++;
    const fingerprint = fingerprintOf(line);
    if (seenLines.has(fingerprint)) {
      lines.push({ line, status: "DUPLICATE_LINE" });
      continue;
    }
    seenLines.add(fingerprint);

    const hit = byLineKey.get(`line-${debitIndex}`);
    const refFlag = refLooksMisread(line.ref) ? AMBIGUOUS_REF_FLAG : undefined;
    if (!hit) {
      const cands = fallback.get(debitIndex);
      if (cands && cands.length === 1 && fallbackClaims.get(cands[0].invoiceId) === 1) {
        const invoice = cands[0];
        claimedIds.add(invoice.invoiceId);
        lines.push({
          line, invoice, status: "MATCHED", method: "AMOUNT_DATE", differenceMinor: 0, score: 70, misreadRef: true, refFlag,
          why: [MISREAD_REF_EVIDENCE, `فاتورتنا ${invoice.invoiceNumber} باليوم والمبلغ نفسيهما، ولم يطابقها سطر آخر من الكشف`],
        });
      } else if (cands) {
        lines.push({
          line, status: "AMBIGUOUS", candidates: cands, refFlag,
          why: [`المرجع لا يطابق فاتورة، وعندنا ${countNoun(cands.length, INVOICE)} باليوم والمبلغ نفسيهما${cands.length === 1 ? " يطابقها سطر آخر ملتبس" : ""}. اختر منها ولا تقيّده فاتورة جديدة`],
        });
      } else {
        lines.push({ line, status: "MISSING_FROM_ARCHIVE", refFlag, why: refFlag ? [`${AMBIGUOUS_REF_FLAG}: قارنه بورقة الكشف قبل أن تقيّده`] : undefined });
      }
      continue;
    }

    const invoice = invoiceById.get(hit.candidate.invoiceIds[0])!;
    /* كشفٌ يكتب المبلغ قبل الضريبة يُقابَل بصافينا — فالضريبةُ ليست «فرقاً» */
    const difference = amountAgrees(invoice, line.debitMinor, tolerance) ? 0 : line.debitMinor - invoice.totalMinor;
    const byRef = hit.candidate.parts.reference === 1;
    const dateClose = hit.candidate.parts.date === 1;

    /*
      مرشّحان متقاربان في المرجع تنازعٌ يُعلَن، لا يُحسم بصمت: قد يكون
      المورّد كرّر رقماً أو كرّرنا نحن فاتورة.
    */
    const contested =
      hit.runnerUpScore !== null && hit.candidate.score - hit.runnerUpScore < 0.05;

    const status: LineStatus =
      contested ? "REFERENCE_CONFLICT"
      : Math.abs(difference) > tolerance ? "AMOUNT_MISMATCH"
      : !dateClose ? "DATE_MISMATCH"
      /* الحلّ التقريبيّ لا يُطابَق تلقائياً — يُعرَض ولا يُحفَظ «مطابَقاً» */
      : !resolved.exact ? "APPROXIMATE"
      : "MATCHED";

    lines.push({
      line,
      invoice,
      method: byRef ? "REF" : "AMOUNT_DATE",
      differenceMinor: difference,
      score: Math.round(hit.candidate.score * 100),
      why: hit.candidate.evidence,
      status,
    });
  }

  const missingFromArchive = lines.filter((l) => l.status === "MISSING_FROM_ARCHIVE");
  const ambiguous = lines.filter((l) => l.status === "AMBIGUOUS");
  const amountMismatches = lines.filter((l) => l.status === "AMOUNT_MISMATCH");
  /*
    وما بعد آخر أيّامه لا يُدّعى عليه: النافذةُ الموسَّعة أسبوعاً للمطابقة لا للدعوى —
    كانت فواتيرُ الأسبوع بعد الكشف تُعدّ «لم ترد فيه» (لوريفا ثلاث، وأوراق الزيتون).
  */
  const firstDay = options.periodStart?.getTime() ?? -Infinity;
  const lastDay = options.periodEnd?.getTime() ?? Infinity;
  const notInStatement = ourInvoices.filter((i) =>
    !claimedIds.has(i.invoiceId) && i.invoiceDate.getTime() >= firstDay && i.invoiceDate.getTime() <= lastDay
    && !options.inOtherStatements?.has(i.invoiceId));

  const theirBilledMinor = statementLines.reduce((s, l) => s + Math.max(0, l.debitMinor), 0);
  const theirPaidMinor = statementLines.reduce((s, l) => s + Math.max(0, l.creditMinor), 0);
  const ourBilledMinor = ourInvoices.reduce((s, i) => s + i.totalMinor, 0);

  /*
    معادلة الكشف: افتتاحي + مدين − دائن = ختامي.

    ولا تُحسَب إلّا إذا عُرف طرفاها. كان الافتتاحيّ المجهول يُفترَض صفراً،
    فتُحسَب المعادلة على رقمٍ لم يُقرأ، ثمّ يُقال للمستخدم «حساب الكشف
    نفسه لا يستقيم» — فيُتَّهم المورّد بخطأٍ مصدره أنّنا لم نقرأ سطراً.
    والمجهول يُعلَن مجهولاً: `null` تعني «لم تُفحَص»، لا «فُحصت فنجحت».
  */
  let balanceArithmeticOk: boolean | null = null;
  let computedClosingMinor: number | null = null;
  if (options.closingBalanceMinor !== undefined && options.openingBalanceMinor !== undefined) {
    computedClosingMinor =
      options.openingBalanceMinor + theirBilledMinor - theirPaidMinor;
    balanceArithmeticOk =
      Math.abs(computedClosingMinor - options.closingBalanceMinor) <= tolerance;
  }

  const findings: Finding[] = [];

  if (missingFromArchive.length > 0) {
    const total = missingFromArchive.reduce((s, l) => s + l.line.debitMinor, 0);
    findings.push({
      code: ISSUE.INVOICE_IN_STATEMENT_NOT_ARCHIVED,
      severity: "WARN",
      message: `${countNoun(missingFromArchive.length, INVOICE)} في كشف المورّد بقيمة ${formatRiyalsDisplay(total)} ريال، وليس لها ملف عندنا. اطلبها منه`,
    });
  }

  if (ambiguous.length > 0) {
    findings.push({
      code: ISSUE.STATEMENT_LINE_AMBIGUOUS,
      severity: "WARN",
      message: `${countNoun(ambiguous.length, INVOICE)} في الكشف مرجعها لا يطابق فاتورة، ولها عندنا أكثر من فاتورة باليوم والمبلغ نفسيهما. ربما قُرئ المرجع خطأً، فقارنها بورقة الكشف ولا تقيّدها فاتورة جديدة`,
    });
  }

  if (amountMismatches.length > 0) {
    findings.push({
      code: ISSUE.STATEMENT_AMOUNT_MISMATCH,
      severity: "WARN",
      message: `${countNoun(amountMismatches.length, INVOICE)} يخالف مبلغها في الكشف ما سجّلناه عندنا`,
    });
  }

  if (notInStatement.length > 0) {
    findings.push({
      code: ISSUE.INVOICE_NOT_IN_STATEMENT,
      ...ISSUE_TEXT.INVOICE_NOT_IN_STATEMENT,
      message: `${countNoun(notInStatement.length, INVOICE)} عندنا لم ترد في كشفه. تأكد أنها ليست مكررة، ولا تخص مورّداً آخر`,
    });
  }

  if (balanceArithmeticOk === false) {
    findings.push({
      code: ISSUE.STATEMENT_AMOUNT_MISMATCH,
      severity: "WARN",
      message: `حساب الكشف نفسه لا يستقيم: الرصيد الافتتاحي مع الحركات يساوي ${formatRiyalsDisplay(computedClosingMinor!)}، بينما الرصيد الختامي المكتوب ${formatRiyalsDisplay(options.closingBalanceMinor!)}`,
    });
  }

  return {
    lines,
    missingFromArchive,
    ambiguous,
    notInStatement,
    amountMismatches,
    matchedCount: lines.filter((l) => l.status === "MATCHED").length,
    theirBilledMinor,
    theirPaidMinor,
    ourBilledMinor,
    billedDifferenceMinor: theirBilledMinor - ourBilledMinor,
    balanceArithmeticOk,
    computedClosingMinor,
    findings,
  };
}

/** مذكّرة فروق جاهزة للإرسال إلى المورّد. */
export function buildDiscrepancyMemo(
  supplierName: string,
  periodLabel: string,
  r: Reconciliation,
  /** إشعاراتُ الكشف مقابلَ ما قيّدناه (`matchCreditNotes`) — ما قيّدناه ولم يرد في كشفه يُطلب منه */
  credits?: Pick<CreditNoteReconciliation, "notInStatement">,
): string {
  /* من الهللات نصّاً — لا قسمةَ عشريّة في رسالةٍ تُرسَل إلى مورّد */
  const riyals = formatRiyalsDisplay;
  const out: string[] = [
    `السلام عليكم ${supplierName}،`,
    ``,
    `راجعنا كشف حسابكم عن ${periodLabel} وقارنّاه بسجلاتنا:`,
    ``,
    `• إجمالي ما حمّلتموه علينا: ${riyals(r.theirBilledMinor)} ريال`,
    `• إجمالي فواتيركم عندنا: ${riyals(r.ourBilledMinor)} ريال`,
  ];

  if (r.billedDifferenceMinor !== 0) {
    const more = r.billedDifferenceMinor > 0;
    out.push(
      `• الفرق: ${riyals(Math.abs(r.billedDifferenceMinor))} ريال ${more ? "أكثر في كشفكم" : "أكثر في سجلاتنا"}`,
    );
  }

  if (r.missingFromArchive.length > 0) {
    out.push(``, `فواتير في كشفكم لم تصلنا نسخها، نرجو إرسالها:`);
    for (const l of r.missingFromArchive) {
      out.push(
        `  - ${formatDay(l.line.date)} · ${l.line.ref || l.line.description || "بلا مرجع"} · ${riyals(l.line.debitMinor)} ريال`,
      );
    }
  }

  if (r.amountMismatches.length > 0) {
    out.push(``, `فواتير يختلف مبلغها بين كشفكم وسجلاتنا:`);
    for (const l of r.amountMismatches) {
      out.push(
        `  - ${l.invoice!.invoiceNumber} · عندكم ${riyals(l.line.debitMinor)} · عندنا ${riyals(l.invoice!.totalMinor)}`,
      );
    }
  }

  if (r.notInStatement.length > 0) {
    out.push(``, `فواتير عندنا لم ترد في كشفكم:`);
    for (const i of r.notInStatement) {
      out.push(`  - ${i.invoiceNumber} · ${formatDay(i.invoiceDate)} · ${riyals(i.totalMinor)} ريال`);
    }
  }

  if (credits && credits.notInStatement.length > 0) {
    out.push(``, `إشعارات دائنة منكم سجّلناها ولم ترد في كشفكم، نرجو قيدها:`);
    for (const n of credits.notInStatement) {
      out.push(`  - ${n.reference ?? "بلا رقم"} · ${formatDay(n.day)} · ${riyals(n.amountMinor)} ريال`);
    }
  }

  out.push(``, `نشكر لكم تعاونكم.`);
  return out.join("\n");
}
