/**
 * خدمة المدفوعات: التسجيل والتخصيص.
 *
 * القاعدة التي يفرضها هذا الملف: **مجموع ما يُخصَّص من دفعة لا يتجاوز
 * قيمتها**. وجدنا في البيانات دفعةً بـ١٥٠٠٫٠٠ خُصّص منها ١٥٠٠٫٠١ — هللةٌ
 * واحدة، لكنّها تعني أنّ النظام يخلق مالاً لم يُدفع. فالتخصيص يُحدّ بما
 * بقي، والفائض يُعلَن ولا يُبتلَع.
 */
import { LINK_WINDOW_DAYS } from "@/lib/hand-payment-link";
import { Conflict } from "@/lib/domain-error";
import { currentMonthRiyadh, paymentMonthOf, todayInRiyadh } from "@/lib/riyadh-time";
import { and, eq, inArray, sql } from "drizzle-orm";
import { bankTransactions, invoices, paymentAllocations, payments } from "@/db/schema";
import { assertMonthsOpen } from "./month-guard";
import { resyncBankExpenses } from "./expense.service";
import { isExpenseCategory } from "@/lib/expenses";
import { planAllocations, type AllocationRequest } from "@/lib/allocation";
import {
  derivePaymentStatus, planReversal, type PaymentStatus,
} from "@/lib/payment-state";
import type { Tx } from "./types";

export type { AllocationRequest };
export type { PaymentStatus };

export interface CreatePaymentInput {
  documentId?: string | null;
  supplierId?: string | null;
  paidAt: Date;
  amountMinor: number;
  method: "BANK_TRANSFER" | "CASH" | "EMPLOYEE_ADVANCE" | "OWNER_ACCOUNT" | "CREDIT_NOTE";
  beneficiaryNameRaw?: string | null;
  appliesToMonth?: string | null;
  /**
   * رسمُ التحويل داخل المبلغ — يخرج من القسمة قبلها.
   * وبلا فصله تظهر الدفعة فائضةً ويُفتَح للمورّد رصيدٌ لا وجود له.
   */
  feeMinor?: number;
  /**
   * دفعةٌ مقدّمة أعلنها صاحبها.
   *
   * وهي غير «لم تُخصَّص بعد»: تلك تنتظر عملاً، وهذه تمّ عملها. ومن دفع
   * قبل وصول الفاتورة كانت دفعته تبقى معلّقةً إلى الأبد وكأنّها خطأ.
   */
  isAdvance?: boolean;
  /**
   * أُقِرّ أنّ دفعةً بنفس المورّد واليوم والمبلغ **واقعةٌ أخرى**.
   *
   * بلا هذا يرمي `createPayment` بـ`PaymentTwinError` إن وجد توأماً —
   * فالسؤال يقع في الموضع الذي يمرّ به كلُّ باب، لا في مسارين من ثمانية.
   * وبيكوف يُدفَع له مرّتين في اليوم حقيقةً، فهو إقرارٌ لا منع.
   */
  acknowledgeTwin?: boolean;
}

/** توأمٌ وُجد ولم يُقَرّ بأنّه واقعةٌ أخرى. */
export class PaymentTwinError extends Conflict {
  /*
    `documentId` يحمله الخطأ لأنّ من يقيّد من إيصالٍ يتبنّى التوأم إن كان
    بلا مستند — ولا يسأل عنه ثانيةً فيكرّر السؤال الذي سُئل هنا.
  */
  constructor(readonly twin: { id: string; documentId: string | null; hasBankRow: boolean; allocatedMinor: number }) {
    super("يوجد سداد مسجّل بالمورّد والمبلغ والتاريخ نفسها. افتحه قبل أن تسجّل سداداً آخر");
    this.name = "PaymentTwinError";
  }
}

/** الحركة قُيّدت بدفعةٍ بين قراءتها وكتابتها — ضغطتان أو تبويبان. */
export class AlreadyMatchedError extends Conflict {
  constructor() {
    super("سُجّلت هذه الحركة من قبل، ولم يُضف شيء جديد. افتحها في صفحة البنك لترى دفعتها");
    this.name = "AlreadyMatchedError";
  }
}

/**
 * دفعةٌ سبقتها بنفس المورّد ونفس اليوم ونفس المبلغ.
 *
 * **الريال الواحد يُسجَّل مرّتين حين يأتي من بابين.** إيصالُ السداد في
 * الدرايف يُنشئ دفعة، وحركةُ الكشف نفسُها تُنشئ أخرى، ولا فاحصَ بينهما.
 * وقِيس على قاعدة أحمد فوُجدت أربع: أفال ٨٬٤٠٢٫٧٧ · بيكوف ٩٠٠ · لافا
 * ٩٤٥ · كوهي ٨٣٣٫٧٥ — **١١٬٠٨١٫٥٢ ريالاً محسوبةً مرّتين**، تُظهر
 * المورّد مدفوعاً له أكثر ممّا أخذ فيُطالَب بردٍّ لا يستحقّه.
 *
 * والمفتاح ثلاثة: المورّد واليومُ والمبلغ. ولا يُضاف إليه المصدر —
 * فالمقصود بالضبط أن يلتقي مصدران على واقعةٍ واحدة.
 *
 * وهذا **كشفٌ لا قيد**: مورّدٌ قد يُدفع له مرّتين في اليوم بنفس المبلغ
 * حقيقةً (بيكوف يُسدَّد بمئةٍ وخمسين لكلّ فاتورة). فيُرَدّ ما وُجد
 * ويُترَك القرارُ لمن استدعى — ومن يقيّد من إيصالٍ يتبنّى، ومن يقيّد
 * من كشفٍ يُنشئ.
 */
export async function findPaymentTwin(
  tx: Tx,
  input: { supplierId: string | null; paidAt: Date; amountMinor: number },
): Promise<{
  id: string;
  documentId: string | null;
  allocatedMinor: number;
  hasBankRow: boolean;
} | null> {
  if (!input.supplierId) return null;

  /*
    قفلُ المعاملة على المورّد والمبلغ: المزامنةُ (إيصالٌ) والاستيرادُ (كشفٌ) قد
    يسألان في اللحظة نفسها فلا يرى أحدُهما الآخرَ ويكتبان دفعتين. فالثاني ينتظر
    حتّى تُكتب الأولى أو تُلغى — ثمّ يجدها.
  */
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`payment-twin:${input.supplierId}:${input.amountMinor}`}))`);

  const [row] = await tx
    .select({
      id: payments.id,
      documentId: payments.documentId,
      allocatedMinor: sql<number>`coalesce((
        select sum(pa.amount_minor)::int from payment_allocations pa
         where pa.payment_id = ${payments}.id
      ), 0)`,
      hasBankRow: sql<boolean>`exists (
        select 1 from bank_transactions bt where bt.matched_payment_id = ${payments}.id
      )`,
    })
    .from(payments)
    .where(and(
      eq(payments.supplierId, input.supplierId),
      eq(payments.amountMinor, input.amountMinor),
      /* الإشعارُ الدائن ليس مالاً خرج — لا يتبنّاه كشفٌ ولا إيصالٌ بالمبلغ نفسه */
      sql`${payments.method} <> 'CREDIT_NOTE'`,
      /* اليومُ نفسه — لا اللحظةُ نفسها: الإيصال يُؤرَّخ بيومه والكشف بوقته */
      sql`(${payments.paidAt} at time zone 'Asia/Riyadh')::date = (${input.paidAt}::timestamptz at time zone 'Asia/Riyadh')::date`,
      sql`${payments.status} not in ('REVERSED','VOID')`,
    ))
    /* ما لا حركةَ بنكٍ له أوّلاً: هو الذي يُتبنّى، وما له حركة واقعةٌ أخرى */
    .orderBy(
      sql`exists (select 1 from bank_transactions bt where bt.matched_payment_id = ${payments}.id)`,
      payments.createdAt,
    )
    .limit(1);

  return row
    ? {
        id: row.id,
        documentId: row.documentId,
        allocatedMinor: Number(row.allocatedMinor),
        hasBankRow: Boolean(row.hasBankRow),
      }
    : null;
}

export async function createPayment(tx: Tx, input: CreatePaymentInput): Promise<string> {
  /*
    الشهرُ بتوقيت الرياض: حوالةٌ في الواحدة فجراً أوّلَ الشهر هي من الشهر
    الجديد، وكان `toISOString` يحسبها في السابق فيُفحَص قفلُ شهرٍ غير شهرها.
    و`paymentMonthOf` هي `payment_month` في القاعدة — الحارسان يسألان عن شهرٍ واحد.
  */
  await assertMonthsOpen(tx, [paymentMonthOf(input.appliesToMonth, input.paidAt)]);

  /*
    ── الواقعة الواحدة لا تُقيَّد دفعتين ──

    كان `findPaymentTwin` يُسأل في مسارين من ثمانية تُنشئ دفعة، وحتى
    هناك يُنشأ ثانٍ إن كان التوأم مخصَّصاً. فبقيت لافا ٩٤٥ دفعتين على
    فاتورتين وأطلس ٥٧٥ رصيداً وهميّاً. فصار السؤال هنا، ومن أراد
    الإنشاء مع وجود التوأم يُقِرّ بذلك صراحةً.
  */
  if (input.supplierId && !input.acknowledgeTwin) {
    const twin = await findPaymentTwin(tx, {
      supplierId: input.supplierId,
      paidAt: input.paidAt,
      amountMinor: input.amountMinor,
    });
    if (twin) throw new PaymentTwinError(twin);
  }

  const [row] = await tx
    .insert(payments)
    .values({
      documentId: input.documentId ?? null,
      supplierId: input.supplierId ?? null,
      paidAt: input.paidAt,
      amountMinor: input.amountMinor,
      method: input.method,
      beneficiaryNameRaw: input.beneficiaryNameRaw ?? null,
      appliesToMonth: input.appliesToMonth ?? null,
      feeMinor: Math.max(0, Math.min(input.feeMinor ?? 0, input.amountMinor)),
      isAdvance: input.isAdvance ?? false,
      /*
        الحال يُشتقّ لا يُكتَب بالحدس: دفعةٌ بلا تخصيصٍ بعدُ إمّا منتظرة
        وإمّا مقدّمة، والفرق نيّةٌ أعلنها صاحبها.
      */
      status: input.isAdvance ? "ADVANCE" : "UNAPPLIED",
    })
    .returning({ id: payments.id });
  return row.id;
}

/**
 * سدادٌ أخذ تاريخَه من فاتورته يتبعها حين يُصحَّح تاريخُها أو مورّدُها.
 *
 * «دفعتها بنفسك» و«نقداً من الصندوق» (`markPaidByOwner`) لا يومَ لهما إلّا يومُ الفاتورة. قُرئت
 * نادك «٠٣-١٢» ١٢ مارس ثمّ صُحّحت إلى ٣ ديسمبر، وبقي سدادُها في مارس — فلم يُخصم من تحويلات
 * المالك في ديسمبر، وبدا ربحُه أقلّ (أربعةُ سداداتٍ من ١٠٦، ديسمبر ٢٠٢٦). وما له يومٌ من مصدرٍ آخر
 * — إيصالٌ، حركةُ بنك، أو سدادٌ على فواتيرَ عدّة — لا يُمسّ.
 */
export async function followInvoice(
  tx: Tx,
  input: { invoiceId: string; from: Date; to: Date; periodMonth: string; supplierId: string | null },
): Promise<string[]> {
  const born = await tx
    .select({ id: payments.id, paidAt: payments.paidAt, appliesToMonth: payments.appliesToMonth, supplierId: payments.supplierId })
    .from(payments)
    .where(and(
      sql`${payments.method} in ('OWNER_ACCOUNT', 'CASH')`,
      sql`${payments.documentId} is null`,
      sql`${payments.status} not in ('REVERSED', 'VOID')`,
      sql`(${payments.paidAt} at time zone 'UTC')::date = (${input.from.toISOString()}::timestamptz at time zone 'UTC')::date`,
      sql`exists (select 1 from payment_allocations a where a.payment_id = ${payments}.id and a.invoice_id = ${input.invoiceId})`,
      sql`not exists (select 1 from payment_allocations a where a.payment_id = ${payments}.id and a.invoice_id <> ${input.invoiceId})`,
      sql`not exists (select 1 from bank_transactions bt where bt.matched_payment_id = ${payments}.id)`,
    ))
    .for("update");
  const moving = born.filter((p) =>
    p.paidAt.getTime() !== input.to.getTime() || p.appliesToMonth !== input.periodMonth || p.supplierId !== input.supplierId);
  if (moving.length === 0) return [];
  await assertMonthsOpen(tx, [
    ...moving.map((p) => paymentMonthOf(p.appliesToMonth, p.paidAt)),
    paymentMonthOf(input.periodMonth, input.to),
  ]);
  const ids = moving.map((p) => p.id);
  await tx.update(payments)
    .set({ paidAt: input.to, appliesToMonth: input.periodMonth, supplierId: input.supplierId })
    .where(inArray(payments.id, ids));
  return ids;
}

/** قيدٌ يدويّ قريبٌ من الحوالة: بلا مستند ولا حركة بنك، للمورّد والمبلغ نفسيهما. */
export async function findManualTwin(
  tx: Tx,
  input: { supplierId: string | null; paidAt: Date; amountMinor: number },
): Promise<{ id: string; paidAt: Date } | null> {
  if (!input.supplierId) return null;
  const day = todayInRiyadh(input.paidAt);
  const [row] = await tx
    .select({ id: payments.id, paidAt: payments.paidAt })
    .from(payments)
    .where(and(
      eq(payments.supplierId, input.supplierId),
      eq(payments.amountMinor, input.amountMinor),
      /* الإشعارُ الدائن ليس مالاً خرج — لا يتبنّاه كشفٌ ولا إيصالٌ بالمبلغ نفسه */
      sql`${payments.method} <> 'CREDIT_NOTE'`,
      sql`${payments.documentId} is null`,
      sql`${payments.status} not in ('REVERSED','VOID')`,
      sql`not exists (select 1 from bank_transactions bt where bt.matched_payment_id = ${payments}.id)`,
      /*
        نافذةٌ متماثلة — نافذةُ الربط نفسُها (`LINK_WINDOW_DAYS`). كانت −14/+3،
        والسدادُ اليدويّ يُؤرَّخ يومَ قيده لا يومَ الحوالة، فقيدٌ بعد الحوالة بأربعة
        أيّام يفوت فتُكتب دفعةٌ ثانية. ويومُ الدفعة بتوقيت الرياض لا بتوقيت الجلسة.
      */
      sql`(${payments.paidAt} at time zone 'Asia/Riyadh')::date
          between ${day}::date - ${LINK_WINDOW_DAYS}::int and ${day}::date + ${LINK_WINDOW_DAYS}::int`,
    ))
    .orderBy(sql`abs((${payments.paidAt} at time zone 'Asia/Riyadh')::date - ${day}::date)`, payments.createdAt)
    .limit(1);
  return row ?? null;
}

/**
 * دفعةٌ من حركة بنك — تُتبنّى إن كانت الواقعةُ مقيَّدةً بلا حركة.
 *
 * إيصالٌ في الدرايف أو قيدٌ يدويّ سبق الكشف: هو **هذه** الحوالة، فتُربَط
 * بها ولا تُنسَخ — مخصَّصةً كانت أو لا. وكان التبنّي مشروطاً بألّا يكون
 * التوأم مخصَّصاً، فأُنشئ لأطلس ثانٍ غير مخصَّص بجانب الأوّل المخصَّص.
 * وتوأمٌ له حركةُ بنكٍ أخرى واقعةٌ أخرى، فيُنشأ مع الإقرار.
 */
/**
 * رسمُ البنك على الدفعة المتبنّاة.
 *
 * الإيصالُ لا يعرف رسمَ التحويل، والكشفُ يعرفه. كان التبنّي يُبقي رسمَ الإيصال
 * (صفراً) فيُوزَّع الرسمُ على المورّد أو يبقى «غيرَ مخصَّص» في حسابه — مالٌ ذهب
 * إلى البنك يُنسَب إليه. فيُكتب رسمُ الكشف ما لم يكن للدفعة رسم، وما دام يتّسع
 * فوق ما خُصّص منها؛ وإلّا بقي كما هو (فكُّ تخصيصٍ قائم قرارُ إنسان).
 */
function adoptedFee(feeMinor: number | null | undefined) {
  const fee = Math.max(0, Math.trunc(feeMinor ?? 0));
  if (fee === 0) return sql`${payments.feeMinor}`;
  return sql`case
    when ${payments.feeMinor} = 0
     and ${payments.amountMinor} - ${fee}::int >= coalesce((
           select sum(pa.amount_minor) from payment_allocations pa where pa.payment_id = ${payments}.id), 0)
    then ${fee}::int
    else ${payments.feeMinor} end`;
}

export async function recordBankPayment(
  tx: Tx,
  input: CreatePaymentInput,
): Promise<{ id: string; adopted: boolean }> {
  const twin = await findPaymentTwin(tx, {
    supplierId: input.supplierId ?? null,
    paidAt: input.paidAt,
    amountMinor: input.amountMinor,
  });

  /*
    والقيدُ اليدويّ («سجّل أنّها سُدّدت») لا يعرف يوم الخصم: يُؤرَّخ بيوم
    الإقرار، والحوالة في الكشف بيومها. فإن لم يُوجد توأمٌ في اليوم نفسه
    يُتبنّى قيدٌ يدويّ بلا مستند ولا حركة، للمورّد والمبلغ نفسيهما، في
    نافذة أسبوعين قبل الحوالة وثلاثة أيّام بعدها — الأقرب أوّلاً. ويُنقل
    تاريخه إلى تاريخ الكشف، فالكشف أصدق في اليوم.
  */
  if (!twin || twin.hasBankRow) {
    const manual = await findManualTwin(tx, {
      supplierId: input.supplierId ?? null,
      paidAt: input.paidAt,
      amountMinor: input.amountMinor,
    });
    if (manual) {
      await assertMonthsOpen(tx, [currentMonthRiyadh(manual.paidAt), input.appliesToMonth]);
      await tx
        .update(payments)
        .set({
          paidAt: input.paidAt,
          method: input.method,
          beneficiaryNameRaw: sql`coalesce(${payments.beneficiaryNameRaw}, ${input.beneficiaryNameRaw ?? null})`,
          appliesToMonth: sql`coalesce(${payments.appliesToMonth}, ${input.appliesToMonth ?? null})`,
          feeMinor: adoptedFee(input.feeMinor),
        })
        .where(eq(payments.id, manual.id));
      return { id: manual.id, adopted: true };
    }
  }

  if (twin && !twin.hasBankRow) {
    await assertMonthsOpen(tx, [input.appliesToMonth]);
    await tx
      .update(payments)
      .set({
        beneficiaryNameRaw: sql`coalesce(${payments.beneficiaryNameRaw}, ${input.beneficiaryNameRaw ?? null})`,
        appliesToMonth: sql`coalesce(${payments.appliesToMonth}, ${input.appliesToMonth ?? null})`,
        feeMinor: adoptedFee(input.feeMinor),
      })
      .where(eq(payments.id, twin.id));
    return { id: twin.id, adopted: true };
  }

  const id = await createPayment(tx, { ...input, acknowledgeTwin: true });
  return { id, adopted: false };
}

/**
 * يربط الحركة بدفعتها — **بشرط ألّا تكون مربوطة**، ويرمي إن لم يُكتب صفّ.
 *
 * كان الفحص قبل المعاملة والتحديثُ بالمعرّف وحده، فطلبان متزامنان
 * (ضغطتان، أو تبويبان) يمرّان كلاهما ويُنشئان دفعتين والحركةُ تشير إلى
 * الثانية. ومؤثِّر `026` يمنع تجاوز الفاتورة لا تكرار الدفعة للحركة.
 * والرمي داخل المعاملة يُلغي الدفعة وتخصيصها معاً.
 */
export async function claimBankTransaction(
  tx: Tx,
  bankTransactionId: string,
  set: Partial<typeof bankTransactions.$inferInsert> & { matchedPaymentId: string },
): Promise<void> {
  const rows = await tx
    .update(bankTransactions)
    .set(set)
    .where(and(
      eq(bankTransactions.id, bankTransactionId),
      sql`${bankTransactions.matchedPaymentId} is null`,
    ))
    .returning({ id: bankTransactions.id });
  if (rows.length === 0) throw new AlreadyMatchedError();
  /*
    حركةٌ صارت سداداً لمورّد لا يبقى عليها مصروف. كان المصروفُ المشتقّ من بابها
    السابق (رسمٌ بنكيّ، «ليست سداداً» رُدّت) يبقى حتّى يُعاد الاشتقاق في الإقفال —
    فيُحسب المبلغُ مرّتين: مشترياتٍ بالسداد ومصروفاً بالحركة.
  */
  if (set.category && !isExpenseCategory(set.category)) {
    await resyncBankExpenses(tx, null, { transactionIds: [bankTransactionId] });
  }
}

/**
 * يعيد حساب حال الدفعة من تخصيصاتها.
 *
 * ويُستدعى بعد كل تغيير في التخصيص. وبدونه يبقى الحال المحفوظ يقول
 * «مستقرّة» بعد أن فُكَّ تخصيصها — والعمود الذي يخالف الحقيقة أسوأ من
 * غيابه، لأنّه يُبحَث به ويُجمَع عليه.
 */
export async function refreshPaymentStatus(tx: Tx, paymentId: string): Promise<PaymentStatus> {
  const [row] = await tx
    .select({
      amountMinor: payments.amountMinor,
      feeMinor: payments.feeMinor,
      isAdvance: payments.isAdvance,
      reversedAt: payments.reversedAt,
      voidedAt: payments.voidedAt,
      allocated: sql<number>`coalesce((
        select sum(amount_minor)::int from payment_allocations where payment_id = ${paymentId}
      ), 0)`,
    })
    .from(payments)
    .where(eq(payments.id, paymentId))
    .limit(1);

  if (!row) return "VOID";

  const status = derivePaymentStatus({
    amountMinor: row.amountMinor,
    allocatedMinor: Number(row.allocated),
    feeMinor: row.feeMinor,
    declaredAdvance: row.isAdvance,
    reversedAt: row.reversedAt,
    voided: row.voidedAt !== null,
  });

  await tx.update(payments).set({ status }).where(eq(payments.id, paymentId));
  return status;
}

export interface ReverseInput {
  paymentId: string;
  kind: "REVERSED" | "VOID";
  reason: string;
  userId: string;
}

export interface ReverseOutcome {
  status: PaymentStatus;
  freedInvoiceIds: string[];
  freedMinor: number;
  reason: string;
  /** كانت مردودةً أو ملغاةً من قبل — لم يُكتب شيء، وبقي سببُها الأوّل ومن ردّها. */
  alreadyReversed: boolean;
  /**
   * ما كانت الدفعة تغطّيه قبل الردّ — **فاتورةً فاتورة بمبلغها**.
   *
   * وكان المردود يُحفَظ عدداً ومجموعاً: «فُكّت ٢ تخصيصات، تحرّر ٣٠٠٠».
   * وذلك يجيب «كم» ولا يجيب «أيّ» — فلا يُعرَف بعد شهرٍ أنّ هذه الدفعة
   * كانت على فاتورتَي أغسطس ٤ و١٢. والصفوف تُحذَف من `payment_allocations`
   * لأنّ خمسين استعلاماً تحسب المستحقّ منها، وإبقاءُ المردود فيها يوجب
   * تصفيتَه في كلٍّ منها — وفي مؤثِّرَي القاعدة أيضاً؛ ونسيانُ واحدٍ
   * يُنقص المستحقّ صامتاً. فيُحفَظ التفصيل في أثر القرار وسجلّ التدقيق،
   * وكلاهما لا يُحذَف منه شيء.
   */
  previousAllocations: { invoiceId: string; amountMinor: number }[];
}

/**
 * يردّ دفعةً أو يلغيها.
 *
 * والدفعة تبقى بحالها وسببها ومن ردّها — لا تُحذَف. والحذف يجعل الفاتورة
 * تعود مستحقّةً بلا سببٍ ظاهر، فيُدفَع ثمنها مرّتين. وما كانت تغطّيه
 * يخرج في `previousAllocations` كي يُقيَّد أثراً لا يُمحى.
 *
 * ── وتحرس نفسها ──
 *
 * لها سبعةُ مستدعين، وكانت الحراسةُ موزّعةً عليهم (كما كان سؤالُ التوأم قبل
 * أن ينتقل إلى `createPayment`): **ردٌّ ثانٍ لا يكتب** — كان يمحو السببَ الأوّل
 * ومَن ردّ ويقلب `REVERSED` إلى `VOID` — و**الشهرُ المقفل لا يُفكّ عن فواتيره
 * تخصيص**: يُرمى `MonthClosedError` بجملته، لا خطأُ المؤثِّر الخامّ. وربطُ
 * الحركة (`matched_payment_id`) شأنُ المستدعي: التراجعُ عن الربط غيرُ ردّ المال.
 */
export async function reversePayment(tx: Tx, input: ReverseInput): Promise<ReverseOutcome> {
  const [current] = await tx
    .select({ status: payments.status, reversalReason: payments.reversalReason })
    .from(payments)
    .where(eq(payments.id, input.paymentId))
    .for("update");
  if (!current) throw new Error(`reversePayment: لا دفعة بالمعرّف ${input.paymentId}`);
  if (current.status === "REVERSED" || current.status === "VOID") {
    return {
      status: current.status,
      freedInvoiceIds: [],
      freedMinor: 0,
      reason: current.reversalReason ?? input.reason,
      alreadyReversed: true,
      previousAllocations: [],
    };
  }

  const allocations = await tx
    .select({
      invoiceId: paymentAllocations.invoiceId,
      amountMinor: paymentAllocations.amountMinor,
      month: invoices.periodMonth,
    })
    .from(paymentAllocations)
    .innerJoin(invoices, eq(invoices.id, paymentAllocations.invoiceId))
    .where(eq(paymentAllocations.paymentId, input.paymentId));

  await assertMonthsOpen(tx, allocations.map((a) => a.month));

  const plan = planReversal(allocations, input.kind, input.reason);

  await tx.delete(paymentAllocations).where(eq(paymentAllocations.paymentId, input.paymentId));

  const now = new Date();
  await tx
    .update(payments)
    .set({
      status: plan.status,
      reversalReason: plan.reason,
      reversedById: input.userId,
      ...(input.kind === "VOID" ? { voidedAt: now, reversedAt: null } : { reversedAt: now }),
    })
    .where(eq(payments.id, input.paymentId));

  return {
    status: plan.status,
    freedInvoiceIds: plan.freedInvoiceIds,
    freedMinor: plan.freedMinor,
    reason: plan.reason,
    alreadyReversed: false,
    previousAllocations: allocations.map((a) => ({
      invoiceId: a.invoiceId,
      amountMinor: a.amountMinor,
    })),
  };
}

export interface AllocationOutcome {
  allocatedMinor: number;
  /** ما لم يُخصَّص لأنّ الدفعة نفدت */
  unallocatedMinor: number;
  count: number;
  /** ما كُتب فعلاً، فاتورةً فاتورة — لا ما طُلب */
  allocations: { invoiceId: string; amountMinor: number }[];
  /** ما كان مخصَّصاً من الدفعة قبل هذا الاستدعاء */
  previouslyAllocatedMinor: number;
  /** رسمُ الدفعة كما في القاعدة */
  feeMinor: number;
  /** ما بقي من صافي الدفعة غيرَ مخصَّص بعد الكتابة */
  remainingMinor: number;
}

/**
 * يخصّص دفعةً على فواتير.
 * الحساب في lib/allocation.ts دالةً خالصة؛ وهذه تكتب ما خطّطته.
 *
 * **مبلغُ الدفعة يُقرأ من القاعدة لا من المستدعي.** كان وسيطاً يُصدَّق، ومن
 * مرّر `amounts.get(id) ?? 0` صار القابلُ للتخصيص صفراً بصمت. فالصيغةُ
 * `allocate(tx, id, requests)`؛ والرباعيّةُ القديمة مقبولةٌ ورقمُها **لا
 * يُستعمل** — مصدرٌ واحد للرقم.
 */
export async function allocate(
  tx: Tx,
  paymentId: string,
  requests: readonly AllocationRequest[],
): Promise<AllocationOutcome>;
/** @deprecated الرقمُ الممرَّر لا يُستعمل — المبلغُ من القاعدة. اكتب `allocate(tx, id, requests)`. */
export async function allocate(
  tx: Tx,
  paymentId: string,
  ignoredAmountMinor: number,
  requests: readonly AllocationRequest[],
): Promise<AllocationOutcome>;
export async function allocate(
  tx: Tx,
  paymentId: string,
  third: number | readonly AllocationRequest[],
  fourth?: readonly AllocationRequest[],
): Promise<AllocationOutcome> {
  const requests = typeof third === "number" ? fourth ?? [] : third;
  if (requests.length > 0) {
    const months = await tx
      .select({ month: invoices.periodMonth })
      .from(invoices)
      .where(inArray(invoices.id, requests.map((r) => r.invoiceId)));
    await assertMonthsOpen(tx, months.map((m) => m.month));
  }

  const already = await tx
    .select({ sum: sql<number>`coalesce(sum(${paymentAllocations.amountMinor}), 0)::int` })
    .from(paymentAllocations)
    .where(eq(paymentAllocations.paymentId, paymentId));

  /*
    الرسم يُطرَح من القابل للتخصيص.

    كان `splitBankFee` يحسب الرسم ثمّ لا يصل إلى التخصيص — فتُقسَّم
    الدفعة كاملةً بما فيها رسمُ البنك، ويُنسَب إلى المورّد مالٌ ذهب
    إلى البنك. حسابٌ صحيح لا يصل إلى المال أسوأ من عدمه: يوهم أنّ
    الحالة معالَجة.
  */
  const [meta] = await tx
    .select({ amountMinor: payments.amountMinor, feeMinor: payments.feeMinor })
    .from(payments)
    .where(eq(payments.id, paymentId))
    .limit(1);
  if (!meta) throw new Error(`allocate: لا دفعة بالمعرّف ${paymentId}`);

  const distributable = Math.max(0, meta.amountMinor - meta.feeMinor);
  const previouslyAllocatedMinor = Number(already[0]?.sum ?? 0);
  const plan = planAllocations(distributable, previouslyAllocatedMinor, requests);

  let count = 0;
  for (const a of plan.allocations) {
    /*
      الدفعةُ نفسُها على الفاتورة نفسها مرّةً ثانية **تُضاف إلى تخصيصها** — لا تُسقَط.
      كان `onConflictDoNothing` يرمي الزيادة صامتاً ويُعيدها «خُصّصت»: رونة ٤٦٢ خُصّص
      منها ٤٣٧ على فاتورتها، فلمّا صُحّح إجماليُّها إلى ٤٦٢ لم يُضَف الـ٢٥ وبقي
      «متّزناً على الورق». والسقفُ في القاعدة (مؤثِّر ٠٠٧) يحرس التحديث كالإدراج.
    */
    const written = await tx
      .insert(paymentAllocations)
      .values({ paymentId, invoiceId: a.invoiceId, amountMinor: a.amountMinor })
      .onConflictDoUpdate({
        target: [paymentAllocations.paymentId, paymentAllocations.invoiceId],
        set: { amountMinor: sql`${paymentAllocations.amountMinor} + excluded.amount_minor` },
      })
      .returning({ id: paymentAllocations.id });
    if (written.length > 0) count++;
  }

  await refreshPaymentStatus(tx, paymentId);

  return {
    allocatedMinor: plan.allocatedMinor,
    unallocatedMinor: plan.shortfallMinor,
    count,
    allocations: plan.allocations,
    previouslyAllocatedMinor,
    feeMinor: meta.feeMinor,
    remainingMinor: plan.remainingMinor,
  };
}
