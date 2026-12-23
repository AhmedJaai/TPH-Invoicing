/**
 * لوريفا SI-0204: دفعةٌ «من حساب المالك» بـ٢٥٣ ريالاً لم تقع — تُلغى وتعود الحوالةُ إلى فاتورتها.
 *
 * غطّت حوالةُ ٥ ديسمبر (٤٬١٧٤٫٠٠) كشفَ نوفمبر (٤٬١٧٤٫٥٠) إلّا نصفَ ريال، فضُغط «دفعتها من حسابي» لإغلاق النصف
 * فقُيّدت الفاتورةُ كلُّها وانتقل ٢٥٢٫٥٠ من الحوالة إلى SI-0214. وكشفُ المورّد (٢٢ ديسمبر) لا يعرف هذه الدفعة، ولا
 * حركةَ بها في البنك. وقال أحمد (٢٣ ديسمبر ٢٠٢٦): «إذا ما كانت في كشف البنك فغير مسددة».
 *
 * الدفعةُ لا تُحذف: تبقى ملغاةً بسببها. ولا يعمل إلّا على القيد كما فُحص، ويُعطي النتيجةَ نفسها إن شُغّل مرّتين.
 *
 *   npx tsx --conditions=react-server --env-file=.env scripts/repair-2026-12-23-loreva-owner-paid.ts [--i-know-this-is-production]
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { paymentAllocations, payments } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { formatRiyals } from "@/lib/money";
import { assertMonthsOpen } from "@/services/month-guard";
import { allocate, reversePayment } from "@/services/payment.service";
import { loadBalanceTotals } from "@/services/supplier-balance.service";
import { writeAllowed } from "./lib/guard-write";

const OWNER = "04c5e101-08a2-434e-8817-b6c3f518ad2c";
const SUPPLIER = "29e08df3-8619-44a9-be9d-2a2977a31cbd";
const OWNER_PAYMENT = "ab1765f8-3687-461d-9583-9378ba05557b";
const TRANSFER = "835d12aa-d8b9-4145-868f-af095e156127";
const SI_0204 = "1f95d4af-3e8a-4368-9e0d-74ac4ba3e2f2";
const SI_0214 = "63a57569-0c31-45d9-bd5c-a9686219db55";
const PAID_MINOR = 253_00;
const MOVED_MINOR = 252_50;
const WHY = "دفعةٌ لم تقع: لا حركة بها في كشف البنك ولا يعرفها كشف المورّد — قاله أحمد، ٢٣ ديسمبر ٢٠٢٦ (نفّذه Claude)";

const allocationsOf = (conn: Pick<typeof db, "select">, paymentId: string) =>
  conn.select({ invoiceId: paymentAllocations.invoiceId, amountMinor: paymentAllocations.amountMinor }).from(paymentAllocations).where(eq(paymentAllocations.paymentId, paymentId));
const owed = async () => (await loadBalanceTotals()).rows.find((r) => r.supplierId === SUPPLIER)?.owedMinor ?? 0;

async function main(): Promise<void> {
  const write = writeAllowed();
  console.log(`المستحقّ للمورّد قبل: ${formatRiyals(await owed())}`);
  await db.transaction(async (t) => {
    const [p] = await t.select().from(payments).where(eq(payments.id, OWNER_PAYMENT)).for("update");
    const transfer = await allocationsOf(t, TRANSFER);
    const on = (id: string) => transfer.find((a) => a.invoiceId === id)?.amountMinor ?? 0;
    if (p?.status === "VOID" && on(SI_0204) === MOVED_MINOR && on(SI_0214) === 0) { console.log("صُحّح من قبل — لا شيء يُكتب"); return; }

    const mine = await allocationsOf(t, OWNER_PAYMENT);
    if (p?.status !== "APPLIED" || p.amountMinor !== PAID_MINOR || p.method !== "OWNER_ACCOUNT" || mine.length !== 1 || mine[0].invoiceId !== SI_0204
      || on(SI_0204) !== 0 || on(SI_0214) !== MOVED_MINOR) throw new Error("تغيّر القيدُ منذ فُحص — توقّف النصّ ولم يُكتب شيء");
    const bank = await t.execute<{ n: number }>(sql`
      select count(*)::int as n from bank_transactions
       where direction = 'DEBIT' and amount_minor = ${PAID_MINOR} and value_date >= '2026-11-20' and value_date < '2026-12-24'`);
    if (Number(bank.rows[0]?.n) !== 0) throw new Error("في البنك حركةٌ بهذا المبلغ — تُراجع باليد");
    await assertMonthsOpen(t, ["2026-11", "2026-12"]);

    await reversePayment(t, { paymentId: OWNER_PAYMENT, kind: "VOID", reason: WHY, userId: OWNER });
    await t.delete(paymentAllocations).where(and(eq(paymentAllocations.paymentId, TRANSFER), eq(paymentAllocations.invoiceId, SI_0214)));
    const back = await allocate(t, TRANSFER, [{ invoiceId: SI_0204, amountMinor: MOVED_MINOR }]);
    if (back.allocatedMinor !== MOVED_MINOR) throw new Error("لم تعد الحوالةُ إلى فاتورتها كاملة");
    await recordAudit({
      actorId: OWNER, action: "PAYMENT_VOIDED", entityType: "payment", entityId: OWNER_PAYMENT,
      before: { الفاتورة: "SI-0204", المبلغ_بالهللات: PAID_MINOR, الحوالة_كانت_على: "SI-0214" },
      after: { السبب: WHY, عادت_الحوالة_إلى: "SI-0204", بالهللات: MOVED_MINOR },
    }, t);
    console.log("أُلغيت دفعة 253.00 على SI-0204، وعاد 252.50 من حوالة 5 ديسمبر من SI-0214 إلى SI-0204");
    if (!write) { console.log("قراءةٌ وحدها: لم يُكتب شيء"); t.rollback(); }
  }).catch((e: unknown) => { if (write || !(e instanceof Error && /rollback/i.test(e.name + e.message))) throw e; });
  console.log(`المستحقّ للمورّد بعد: ${formatRiyals(await owed())}`);
}

main().then(() => process.exit(0), (e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
