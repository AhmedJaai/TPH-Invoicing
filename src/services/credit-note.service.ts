/**
 * الإشعارُ الدائن — مرتجعٌ أو خصمٌ من المورّد على فاتورةٍ بعينها.
 *
 * فاتورةٌ بخمسة آلاف وإشعارٌ بسبعمئة: المستحقّ **٤٬٣٠٠**. ولم يكن للإشعار في
 * القاعدة موضع — يُذكَر في كشف المورّد ولا يُغيّر شيئاً عندنا، فيُطالَب المقهى
 * بما ليس عليه ويبدو الفرقُ «اختلافاً» (`lib/credit-notes.ts`).
 *
 * فصار دفعةً بطريقة `CREDIT_NOTE` (049) تُخصَّص على فاتورتها بالآلة نفسها:
 * حدودُ التخصيص في القاعدة، وقفلُ الشهر، والتراجع. ولا تمرّ ببنك — لا يتبنّاها
 * كشفٌ ولا إيصال، ولا تُعدّ مالاً خرج.
 */
import { eq, sql } from "drizzle-orm";
import { invoices, products, suppliers } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { CREDIT_NOTE_LABEL_PREFIX, SUPPLIER_RETURN_NOTE_PREFIX } from "@/lib/credit-notes";
import { formatRiyalsDisplay } from "@/lib/money";
import { formatDay } from "@/lib/riyadh-time";
import { allocate, createPayment } from "./payment.service";
import { applySupplierCredit } from "./supplier-credit.service";
import { MovementRefused, recordMovement } from "./inventory-movement.service";
import { milliToDecimal } from "@/lib/inventory/units";
import { storedUnitLabel } from "@/lib/unit-conversion";
import { db } from "@/db";
import type { Conn, Tx } from "./types";

/**
 * من أين جاء الإشعار حين لا يُكتب بيد — سطرُ كشف المورّد بنصّه. يُحفظ مع القيد في سجلّ التدقيق
 * دليلاً، كما تُحفظ أدلّةُ المطابقة بنصّها مع قرارها.
 */
export interface CreditNoteOrigin {
  statementId: string;
  statementLineId: string;
  /** نصُّ السطر كما في الكشف: تاريخُه ومرجعُه ووصفُه ومبلغُه. */
  lineText: string;
}

export class CreditNoteRefused extends Error {
  /** `duplicate`: يشبه إشعاراً مقيَّداً على الفاتورة — يُسأل ويمضي بإقرار، لا يُمنَع. */
  constructor(message: string, readonly duplicate = false) {
    super(message);
    this.name = "CreditNoteRefused";
  }
}

/** الاسمُ الذي يُحفظ به الإشعار على دفعته — ومنه يُعرف مرجعُه عند السؤال عن تكراره. */
export function creditNoteLabel(reference: string | null): string {
  return reference ? `${CREDIT_NOTE_LABEL_PREFIX} ${reference}` : CREDIT_NOTE_LABEL_PREFIX;
}

/**
 * بضاعةٌ رُدّت للمورّد مع الإشعار — تخرج من المخزون بحركة «تسوية بالنقص».
 *
 * كان الإشعارُ مالاً فقط: الحليبُ المنتهي يُردّ ويُخصم ثمنُه، ويبقى في الجرد
 * «مشترىً» لم يُبَع ولم يُهدَر — فيظهر في «الفرق غير المفسَّر» ناقصاً. والكمّيّةُ
 * بوحدة الصنف المخزّنة، وتُكتب في معاملة الإشعار نفسِها: يُحفظان معاً أو لا شيء.
 */
interface ReturnedGoods {
  productId: string;
  quantityMilli: number;
}

async function takeOutReturned(
  tx: Tx, returned: ReturnedGoods, issuedOn: string, label: string, actorId: string,
): Promise<{ product: string; quantity: string }> {
  const [product] = await tx.select({ nameAr: products.nameAr, baseUnit: products.baseUnit })
    .from(products).where(eq(products.id, returned.productId)).limit(1);
  if (!product) throw new CreditNoteRefused("الصنف المرتجع غير موجود. حدّث الصفحة");
  try {
    await recordMovement({
      productId: returned.productId, kind: "ADJUST_OUT", quantityMilli: returned.quantityMilli,
      unit: product.baseUnit, occurredOn: issuedOn, note: `${SUPPLIER_RETURN_NOTE_PREFIX}${label}`, actorId,
    }, tx);
  } catch (e) {
    if (e instanceof MovementRefused) throw new CreditNoteRefused(e.message);
    throw e;
  }
  return { product: product.nameAr, quantity: `${milliToDecimal(returned.quantityMilli)} ${storedUnitLabel(product.baseUnit)}` };
}

/** أصنافُ المورّد المخزّنة — ما يُختار منه المرتجعُ في نموذج الإشعار. */
export async function returnableProducts(
  supplierId: string, conn: Conn = db,
): Promise<{ id: string; name: string; unitLabel: string }[]> {
  const rows = (await conn.execute<{ id: string; name: string; unit: "KG" | "G" | "L" | "ML" | "PIECE" | "PACK" }>(sql`
    select distinct p.id, p.name_ar as name, p.base_unit::text as unit
      from supplier_products sp join products p on p.id = sp.product_id
     where sp.supplier_id = ${supplierId} and p.is_stock_item
     order by p.name_ar
  `)).rows;
  return rows.map((r) => ({ id: r.id, name: r.name, unitLabel: storedUnitLabel(r.unit) }));
}

export async function recordCreditNote(
  tx: Tx,
  input: {
    invoiceId: string; amountMinor: number; issuedOn: string; reference: string | null; reason: string | null;
    /** أُقِرّ أنّه إشعارٌ آخر غيرُ المقيَّد الذي يشبهه. */
    acknowledgeDuplicate?: boolean;
    origin?: CreditNoteOrigin;
    returned?: ReturnedGoods;
  },
  actorId: string,
): Promise<{ paymentId: string; remainingMinor: number }> {
  if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
    throw new CreditNoteRefused("يجب أن يكون مبلغ الإشعار أكبر من صفر");
  }
  const [inv] = await tx
    .select({
      id: invoices.id, supplierId: invoices.supplierId, number: invoices.invoiceNumber,
      totalMinor: invoices.totalMinor, periodMonth: invoices.periodMonth,
    })
    .from(invoices).where(eq(invoices.id, input.invoiceId)).for("update");
  if (!inv) throw new CreditNoteRefused("الفاتورة غير موجودة. حدّث الصفحة");
  if (!inv.supplierId) throw new CreditNoteRefused("الفاتورة بلا مورّد، فلا يوجد حساب يُخصم منه الإشعار");

  const [{ allocated }] = (await tx.execute<{ allocated: number }>(sql`
    select coalesce(sum(amount_minor), 0)::int as allocated from payment_allocations where invoice_id = ${inv.id}
  `)).rows;
  const outstanding = inv.totalMinor - Number(allocated);
  if (input.amountMinor > outstanding) {
    throw new CreditNoteRefused(
      outstanding <= 0
        ? `فاتورة ${inv.number} مسدّدة بالكامل، فيصير الإشعار رصيداً لك عند المورّد. إن كان الإشعار قبل السداد فألغِ سدادها أولاً`
        : `الإشعار (${formatRiyalsDisplay(input.amountMinor)}) أكبر من المتبقي على فاتورة ${inv.number} (${formatRiyalsDisplay(outstanding)})`,
    );
  }

  /*
    ضغطتان تقيّدان الإشعارَ مرّتين ما دام مجموعُهما دون المتبقّي: `findPaymentTwin`
    يستثني الإشعار عمداً (لا يتبنّاه كشف). فيُسأل هنا عن إشعارٍ على **هذه الفاتورة**
    بالمرجع نفسه، أو بالمبلغ واليوم نفسيهما. كشفٌ لا قيد: مرتجعان متساويان في يومٍ
    واحد ممكنان، فيمضي الثاني بإقرار.
  */
  if (!input.acknowledgeDuplicate) {
    const label = creditNoteLabel(input.reference);
    const [same] = (await tx.execute<{ amount_minor: number; day: string; label: string | null }>(sql`
      select p.amount_minor, to_char(p.paid_at at time zone 'UTC', 'YYYY-MM-DD') as day, p.beneficiary_name_raw as label
        from payments p
        join payment_allocations pa on pa.payment_id = p.id
       where pa.invoice_id = ${inv.id}
         and p.method = 'CREDIT_NOTE'
         and p.status not in ('REVERSED', 'VOID')
         and (
           (${input.reference}::text is not null and p.beneficiary_name_raw = ${label})
           or (p.amount_minor = ${input.amountMinor} and p.paid_at = ${`${input.issuedOn}T00:00:00Z`}::timestamptz)
         )
       limit 1
    `)).rows;
    if (same) {
      throw new CreditNoteRefused(
        `على فاتورة ${inv.number} إشعار مسجّل يشبهه (${formatRiyalsDisplay(Number(same.amount_minor))} بتاريخ ${formatDay(same.day)}`
        + `${same.label && same.label !== "إشعار دائن" ? ` · ${same.label}` : ""})، وإن كان هذا إشعاراً آخر فأكّد ذلك ثم سجّله`,
        true,
      );
    }
  }

  const paymentId = await createPayment(tx, {
    supplierId: inv.supplierId,
    paidAt: new Date(`${input.issuedOn}T00:00:00Z`),
    amountMinor: input.amountMinor,
    method: "CREDIT_NOTE",
    beneficiaryNameRaw: creditNoteLabel(input.reference),
    /* يسوّي فاتورتَه — فشهرُه شهرُها، وقفلُه قفلُها */
    appliesToMonth: inv.periodMonth,
    acknowledgeTwin: true,
  });
  const out = await allocate(tx, paymentId, [{ invoiceId: inv.id, amountMinor: input.amountMinor }]);
  if (out.allocatedMinor !== input.amountMinor) {
    throw new CreditNoteRefused("تعذّر توزيع الإشعار كله على الفاتورة، فلم يُسجَّل شيء");
  }
  const returned = input.returned
    ? await takeOutReturned(tx, input.returned, input.issuedOn, `${creditNoteLabel(input.reference)} على فاتورة ${inv.number}`, actorId)
    : null;

  await recordAudit({
    actorId,
    action: "PAYMENT_CREDIT_NOTE_RECORDED",
    entityType: "invoice",
    entityId: inv.id,
    before: { "المتبقّي بالهللات": outstanding },
    after: {
      الفاتورة: inv.number,
      "الإشعار بالهللات": input.amountMinor,
      المرجع: input.reference,
      السبب: input.reason,
      التاريخ: input.issuedOn,
      الدفعة: paymentId,
      ...(input.origin ? { "من كشف المورّد": input.origin } : {}),
      ...(returned ? { "بضاعة مرتجعة": returned } : {}),
    },
  }, tx);
  return { paymentId, remainingMinor: outstanding - input.amountMinor };
}

/**
 * إشعارٌ دائن على حساب المورّد — لا على فاتورةٍ بعينها.
 *
 * مرتجعُ بضاعةٍ من أكثر من فاتورة، أو خصمُ كمّيّةٍ على الشهر، أو تعويضٌ عن تالف: المورّدُ يُصدر إشعاراً
 * واحداً على الحساب. وكان لا يُقيَّد إلّا على فاتورة (`recordCreditNote`) — «وما لا يُخصَّص منه لم يُبنَ
 * بعد» — فيبقى المستحقُّ أعلى ممّا يطالب به المورّدُ نفسُه.
 *
 * دفعةٌ بطريقة `CREDIT_NOTE` بلا فاتورة، ثمّ تُخصم من فواتيره المفتوحة **بالأقدم أوّلاً** (`applySupplierCredit`
 * بقرار إنسان)، وما بقي «رصيدٌ لك عنده» يُخصم من فاتورته القادمة. ولا يُعدّ مالاً خرج ولا ينتظر بنكاً.
 */
export async function recordAccountCreditNote(
  tx: Tx,
  input: {
    supplierId: string; amountMinor: number; issuedOn: string; reference: string | null; reason: string | null;
    acknowledgeDuplicate?: boolean;
    origin?: CreditNoteOrigin;
    returned?: ReturnedGoods;
  },
  actorId: string,
): Promise<{ paymentId: string; appliedMinor: number; creditLeftMinor: number }> {
  if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
    throw new CreditNoteRefused("يجب أن يكون مبلغ الإشعار أكبر من صفر");
  }
  const [sup] = await tx
    .select({ id: suppliers.id, name: suppliers.nameAr, mergedInto: suppliers.mergedIntoId })
    .from(suppliers).where(eq(suppliers.id, input.supplierId)).for("update");
  if (!sup) throw new CreditNoteRefused("المورّد غير موجود. حدّث الصفحة");
  if (sup.mergedInto) throw new CreditNoteRefused("هذا المورّد دُمج في غيره، فسجّل الإشعار على المورّد الباقي");

  /* إشعارٌ يشبهه على حساب المورّد نفسه — بمرجعه، أو بمبلغه ويومه. يُسأل ويمضي بإقرار. */
  if (!input.acknowledgeDuplicate) {
    const label = creditNoteLabel(input.reference);
    const [same] = (await tx.execute<{ amount_minor: number; day: string; label: string | null }>(sql`
      select p.amount_minor, to_char(p.paid_at at time zone 'UTC', 'YYYY-MM-DD') as day, p.beneficiary_name_raw as label
        from payments p
       where p.supplier_id = ${sup.id}
         and p.method = 'CREDIT_NOTE'
         and p.status not in ('REVERSED', 'VOID')
         and (
           (${input.reference}::text is not null and p.beneficiary_name_raw = ${label})
           or (p.amount_minor = ${input.amountMinor} and p.paid_at = ${`${input.issuedOn}T00:00:00Z`}::timestamptz)
         )
       limit 1
    `)).rows;
    if (same) {
      throw new CreditNoteRefused(
        `على حساب ${sup.name} إشعار مسجّل يشبهه (${formatRiyalsDisplay(Number(same.amount_minor))} بتاريخ ${formatDay(same.day)}`
        + `${same.label && same.label !== "إشعار دائن" ? ` · ${same.label}` : ""})، وإن كان هذا إشعاراً آخر فأكّد ذلك ثم سجّله`,
        true,
      );
    }
  }

  const paymentId = await createPayment(tx, {
    supplierId: sup.id,
    paidAt: new Date(`${input.issuedOn}T00:00:00Z`),
    amountMinor: input.amountMinor,
    method: "CREDIT_NOTE",
    beneficiaryNameRaw: creditNoteLabel(input.reference),
    appliesToMonth: input.issuedOn.slice(0, 7),
    acknowledgeTwin: true,
  });
  const out = await applySupplierCredit(tx, sup.id, { forwardDays: null, paymentIds: [paymentId] });
  const creditLeftMinor = input.amountMinor - out.appliedMinor;
  const returned = input.returned
    ? await takeOutReturned(tx, input.returned, input.issuedOn, `${creditNoteLabel(input.reference)} على حساب ${sup.name}`, actorId)
    : null;

  await recordAudit({
    actorId,
    action: "PAYMENT_CREDIT_NOTE_RECORDED",
    entityType: "supplier",
    entityId: sup.id,
    before: null,
    after: {
      المورّد: sup.name,
      "الإشعار بالهللات": input.amountMinor,
      "خُصم من فواتيره بالهللات": out.appliedMinor,
      "بقي رصيداً لك بالهللات": creditLeftMinor,
      المرجع: input.reference,
      السبب: input.reason,
      التاريخ: input.issuedOn,
      الدفعة: paymentId,
      ...(input.origin ? { "من كشف المورّد": input.origin } : {}),
      ...(returned ? { "بضاعة مرتجعة": returned } : {}),
    },
  }, tx);
  return { paymentId, appliedMinor: out.appliedMinor, creditLeftMinor };
}
