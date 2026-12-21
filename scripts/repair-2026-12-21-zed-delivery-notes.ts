/**
 * ZED زد — دفترُنا على كشفه (٢١ ديسمبر ٢٠٢٦، بإذن أحمد: «Yes, fix it»).
 *
 * أوراقُ الطلب (`S…`) قُيّدت فواتيرَ، فكشفُ ZED (١٬٥١١٫١٠) يخالف دفترَنا (١٬٥٢٩٫٥٠) بـ١٨٫٤٠:
 * - **S16742** (٩٢) مكرّرة: فاتورتُها الضريبيّة (INV/2026/03175 أو 03177) مقيَّدة. تُرفع، وورقتُها
 *   تبقى في الدرايف سندَ تسليمٍ مرفوضاً.
 * - **INV/2026/03052** (٧٣٫٦٠) ناقصة: ورقتُها S16325 رُفضت «ألغاها المورّد» ولم يُلغها. تُقيَّد من الكشف.
 * - أربعُ فواتير برقم الطلب لا رقمِها: S15908 ← 02955 · S16392 ← 03067 · S17050 ← 03397 · S17167 ← 03398.
 *   المبلغُ والضريبةُ والبنودُ هي نفسُها في الكشف وفي الفاتورة — يُصحَّح الرقمُ وحده.
 * - كشفُ ٢١ ديسمبر قُرئت فواتيرُ أكتوبر الثماني فيه بتواريخ ديسمبر (صيغة شهر/يوم): تُعاد كما طُبعت.
 * ثمّ تُطابَق أسطرُ كشوفه الثلاثة بالرقم، ويُوزَّع ما تحرّر من حوالة ٧١٧٫٦٠ بالأقدم أوّلاً
 * (03052 ثمّ 03067 — كما وزّعه ZED). والنتيجةُ المنتظرة: عليك ١٨٤٫٠٠ = 03397 + 03398.
 *
 * أكتوبر ونوفمبر مقفلان فيُفتحان. أكتوبر يُقفل ويُختم من جديد؛ ونوفمبر يبقى مفتوحاً — في ختمه
 * فرقٌ سابقٌ لا شأن له بـZED (ضريبة المدخلات) ينتظر قرار أحمد، وإعادةُ إقفاله تبتلعه.
 *
 * يُعطي النتيجةَ نفسها إن شُغّل مرّتين. وبلا العلم يقرأ ولا يكتب.
 *   npx tsx --env-file=.env scripts/repair-2026-12-21-zed-delivery-notes.ts [--i-know-this-is-production]
 */
import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { documents, invoices, monthCloses, paymentAllocations, statementLines, statements } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { invoiceNumberKey } from "@/lib/invoice-twin";
import { buildMonthClose } from "@/lib/month-close";
import { gatherMonthFacts } from "@/lib/month-close-facts";
import { checkSealedMonths, sealMonth } from "@/services/month-seal.service";
import { lockMonthForClose } from "@/services/month-guard";
import { freezePnl } from "@/services/profit.service";
import { refreshPaymentStatus } from "@/services/payment.service";
import { applySupplierCredit } from "@/services/supplier-credit.service";
import { recordStatementOnlyInvoices } from "@/services/statement-invoices.service";
import { refreshStatementFindings } from "@/services/statement-reconcile.service";
import { loadSupplierBalances } from "@/services/supplier-balance.service";
import { writeAllowed } from "./lib/guard-write";

const OWNER = "04c5e101-08a2-434e-8817-b6c3f518ad2c";
const ZED = "62ab254b-fae8-405a-95bb-6fff7d4cd8d8";
const MONTHS = ["2026-10", "2026-11"] as const;
const WHY = "دفترُ ZED على كشفه: أوراقُ طلبٍ (S…) قُيّدت فواتير — بطلب أحمد، ٢١ ديسمبر ٢٠٢٦ (نفّذه Claude)";
/** الرصيدُ الذي يطالب به كشفُ ZED في ٢١ ديسمبر */
const EXPECTED_BALANCE_MINOR = 18_400;

const RENUMBER: readonly [string, string][] = [
  ["S15908", "INV/2026/02955"],
  ["S16392", "INV/2026/03067"],
  ["S17050", "INV/2026/03397"],
  ["S17167", "INV/2026/03398"],
];
const DUPLICATE = "S16742";
/** كشفُ ٢١ ديسمبر — المرجعُ وتاريخُه كما طُبع (MM/DD/YYYY في الورقة) */
const LATEST_STATEMENT_DOC = "c2b21f29-2385-4100-8053-d89519b1f3c7";
const PRINTED_DATES: Record<string, string> = {
  "INV/2026/02955": "2026-10-12", "INV/2026/02956": "2026-10-17", "INV/2026/02957": "2026-10-19",
  "INV/2026/02996": "2026-10-27", "INV/2026/02997": "2026-10-27", "INV/2026/02998": "2026-10-27",
  "INV/2026/03052": "2026-10-28", "INV/2026/03067": "2026-10-31",
};
/* أسطرُ الكشف تُخزَّن منتصفَ ليل UTC لليوم المطبوع (`parseStatementExtras`) */
const printedDay = (day: string) => new Date(`${day}T00:00:00.000Z`);

async function balance(): Promise<number | null> {
  const b = (await loadSupplierBalances(db, ZED))[0];
  return b ? b.owedMinor : null;
}

async function main() {
  console.log("المضيف:", new URL(process.env.DATABASE_URL ?? "postgres://?").host);
  console.log("رصيدُ ZED قبل:", await balance(), "· المنتظر:", EXPECTED_BALANCE_MINOR);

  const ours = await db.select({ id: invoices.id, n: invoices.invoiceNumber, docId: invoices.documentId, month: invoices.periodMonth, total: invoices.totalMinor })
    .from(invoices).where(eq(invoices.supplierId, ZED));
  const byNumber = new Map(ours.map((o) => [o.n, o]));
  for (const [from, to] of RENUMBER) console.log(`رقم: ${from} ← ${to}`, byNumber.has(from) ? "" : byNumber.has(to) ? "(صُحّح من قبل)" : "✕ غير موجود");
  console.log(`مكرّرة: ${DUPLICATE}`, byNumber.has(DUPLICATE) ? `(${byNumber.get(DUPLICATE)!.total / 100})` : "(رُفعت من قبل)");

  const before = await checkSealedMonths();
  for (const f of before.findings) console.log(`ختمٌ قبل: ${f.month} · ${f.figure} · ${f.sealedMinor} → ${f.nowMinor}`);

  if (!writeAllowed()) { console.log("تجربة: لا شيء كُتب. أضف --i-know-this-is-production للكتابة."); return; }

  /* ١ — فتحُ الشهرين */
  for (const month of MONTHS) {
    await db.transaction(async (t) => {
      await lockMonthForClose(t, month);
      const rows = await t.update(monthCloses).set({ status: "OPEN", closedAt: null, closedById: null })
        .where(and(eq(monthCloses.month, month), eq(monthCloses.status, "CLOSED"))).returning({ id: monthCloses.id });
      if (rows.length > 0) {
        await recordAudit({ actorId: OWNER, action: "MONTH_REOPENED", entityType: "month_close", entityId: month,
          before: { الحالة: "CLOSED" }, after: { الحالة: "OPEN", السبب: WHY } }, t);
        console.log(`فُتح ${month}`);
      }
    });
  }

  /* ٢ — الإصلاحُ كلُّه في معاملةٍ واحدة */
  await db.transaction(async (t) => {
    for (const [from, to] of RENUMBER) {
      const row = byNumber.get(from);
      if (!row) continue;
      await t.update(invoices).set({ invoiceNumber: to, updatedAt: new Date() }).where(eq(invoices.id, row.id));
      await recordAudit({ actorId: OWNER, action: "INVOICE_FIELDS_CORRECTED", entityType: "invoice", entityId: row.id,
        before: { الرقم: from }, after: { الرقم: to, السبب: `${from} رقمُ ورقة الطلب، و${to} رقمُ فاتورتها الضريبيّة في كشف ZED (المبلغ نفسه)`, المصدر: WHY } }, t);
    }

    const dup = byNumber.get(DUPLICATE);
    if (dup) {
      const alloc = await t.select({ paymentId: paymentAllocations.paymentId, amount: paymentAllocations.amountMinor })
        .from(paymentAllocations).where(eq(paymentAllocations.invoiceId, dup.id));
      await t.delete(invoices).where(eq(invoices.id, dup.id)); // البنودُ والتخصيصُ يتبعانها (cascade)
      await t.update(documents).set({
        kind: "DELIVERY_NOTE", status: "REJECTED", updatedAt: new Date(),
        statusNote: "سند تسليم (Order # S16742) لا فاتورة — فاتورتُه الضريبيّة INV/2026/03175 أو 03177 مقيَّدة",
      }).where(eq(documents.id, dup.docId));
      for (const a of alloc) await refreshPaymentStatus(t, a.paymentId);
      await recordAudit({ actorId: OWNER, action: "INVOICE_ENTRY_REMOVED", entityType: "invoice", entityId: dup.id,
        before: { الرقم: DUPLICATE, الإجمالي: dup.total, الشهر: dup.month, التخصيص: alloc },
        after: { السبب: "ورقةُ طلبٍ قُيّدت فاتورة ثمّ قُيّدت فاتورتُها الضريبيّة — التوريدةُ عُدّت مرّتين. الورقةُ باقيةٌ في الدرايف سندَ تسليم", المصدر: WHY } }, t);
    }

    /* سندُ S17050 أخذ من حوالة ٧١٧٫٦٠ ما ليس له — ZED لم يحسبه فيها (03397 باقيةٌ عليك) */
    const s17050 = byNumber.get("S17050") ?? byNumber.get("INV/2026/03397");
    if (s17050) {
      const freed = await t.delete(paymentAllocations).where(eq(paymentAllocations.invoiceId, s17050.id))
        .returning({ paymentId: paymentAllocations.paymentId, amount: paymentAllocations.amountMinor });
      for (const f of freed) await refreshPaymentStatus(t, f.paymentId);
      if (freed.length > 0) await recordAudit({ actorId: OWNER, action: "PAYMENT_REALLOCATED", entityType: "invoice", entityId: s17050.id,
        before: { الفاتورة: "INV/2026/03397", التخصيص: freed }, after: { السبب: "كشفُ ZED يُبقي 03397 عليك؛ حوالةُ ٧١٧٫٦٠ سدّدت 03052 و03067", المصدر: WHY } }, t);
    }

    /* تواريخُ كشف ٢١ ديسمبر كما طُبعت */
    const [st] = await t.select({ id: statements.id }).from(statements).where(eq(statements.documentId, LATEST_STATEMENT_DOC));
    if (!st) throw new Error("كشفُ ٢١ ديسمبر غير موجود");
    for (const [ref, day] of Object.entries(PRINTED_DATES)) {
      await t.update(statementLines).set({ date: printedDay(day) })
        .where(and(eq(statementLines.statementId, st.id), eq(statementLines.ref, ref)));
    }
    await t.update(statements).set({ periodStart: printedDay("2026-10-12"), periodEnd: printedDay("2026-12-06") })
      .where(eq(statements.id, st.id));

    /* مطابقةُ أسطر كشوفه الثلاثة بالرقم */
    const zedStatements = (await t.select({ id: statements.id }).from(statements).where(eq(statements.supplierId, ZED))).map((s) => s.id);
    const now = await t.select({ id: invoices.id, n: invoices.invoiceNumber }).from(invoices).where(eq(invoices.supplierId, ZED));
    const byKey = new Map(now.map((o) => [invoiceNumberKey(o.n), o.id]));
    const lines = await t.select({ id: statementLines.id, ref: statementLines.ref, matched: statementLines.matchedInvoiceId, status: statementLines.matchStatus })
      .from(statementLines).where(and(inArray(statementLines.statementId, zedStatements), gt(statementLines.debitMinor, 0)));
    for (const l of lines) {
      const hit = l.ref ? byKey.get(invoiceNumberKey(l.ref)) : undefined;
      /* كشفُ ٢١ ديسمبر ربط 02996–02998 بفواتيرها وأبقاها «غير مطابقة» لفرق التاريخ الخاطئ */
      if (hit && (l.matched !== hit || l.status !== "MATCHED")) await t.update(statementLines).set({ matchedInvoiceId: hit, matchStatus: "MATCHED" }).where(eq(statementLines.id, l.id));
    }

    /* 03052 من الكشف، ثمّ يُوزَّع الرصيدُ بالأقدم أوّلاً */
    const recorded = await recordStatementOnlyInvoices(t, st.id, OWNER);
    console.log("قُيّد من الكشف:", recorded.created, "· ملتبس:", recorded.ambiguous, "· شهرٌ مقفل:", recorded.closedMonth);
    const n03052 = (await t.select({ id: invoices.id }).from(invoices).where(and(eq(invoices.supplierId, ZED), eq(invoices.invoiceNumber, "INV/2026/03052"))))[0];
    if (n03052) {
      await t.update(statementLines).set({ matchedInvoiceId: n03052.id, matchStatus: "MATCHED" })
        .where(and(inArray(statementLines.statementId, zedStatements), eq(statementLines.ref, "INV/2026/03052")));
    }
    await applySupplierCredit(t, ZED, { forwardDays: null });
    for (const s of zedStatements) await refreshStatementFindings(t, s);

    /* الحارس: الرصيدُ رصيدُ الكشف، وإلّا لا شيء يُكتب */
    const bal = (await loadSupplierBalances(t, ZED))[0];
    const after = bal?.owedMinor ?? null;
    const unmatched = await t.select({ ref: statementLines.ref, st: statementLines.matchStatus, inv: statementLines.matchedInvoiceId }).from(statementLines)
      .where(and(eq(statementLines.statementId, st.id), gt(statementLines.debitMinor, 0), sql`${statementLines.matchStatus} <> 'MATCHED'`));
    console.log("رصيدُ ZED بعد:", after, "· أسطرُ فواتير بلا مطابقة في كشف ٢١ ديسمبر:", unmatched);
    if (after !== EXPECTED_BALANCE_MINOR || (bal?.creditLeftMinor ?? 0) !== 0 || unmatched.length !== 0) throw new Error("الدفترُ لا يوافق الكشف بعد الإصلاح — أُلغي كلُّ شيء");
  });

  /*
    ٣ — أكتوبر يُقفل ويُجمَّد ربحُه ويُختم (لا فرقَ فيه قبل الإصلاح). ونوفمبر يبقى مفتوحاً:
    إعادةُ إقفاله تُسقط ختمَه، وفحصُ الصباح يختمه بأرقام اليوم — فيبتلع فرقَ ضريبة المدخلات
    السابق الذي ينتظر قرار أحمد. فيُقفله أحمد بعد قراره.
  */
  if (before.findings.some((f) => f.month === "2026-10")) {
    console.log("أكتوبر كان فيه فرقٌ قبل الإصلاح — يبقى مفتوحاً لنظر أحمد");
  } else {
    const month = "2026-10";
    const facts = await gatherMonthFacts(month);
    const report = buildMonthClose(facts);
    if (!report.canClose) {
      console.error(`${month}: مانعُ إقفال — بقي مفتوحاً:`, report.blockers.map((b) => b.detail));
    } else {
      const checklist = { بنود: report.items.map((i) => ({ البند: i.label, الحالة: i.state, التفصيل: i.detail })), تنبيهات_أُقرَّت: report.warnings.length, ملاحظة: WHY };
      await db.transaction(async (t) => {
        await lockMonthForClose(t, month);
        await t.insert(monthCloses).values({ month, status: "CLOSED", checklist: checklist as never, closedById: OWNER, closedAt: new Date() })
          .onConflictDoUpdate({ target: monthCloses.month, set: { status: "CLOSED", checklist: checklist as never, closedById: OWNER, closedAt: new Date() },
            setWhere: sql`${monthCloses.status} <> 'CLOSED'` });
        await recordAudit({ actorId: OWNER, action: "MONTH_CLOSED", entityType: "month_close", entityId: month, after: { ...checklist, حقائق: facts, السبب: WHY } }, t);
      });
      await freezePnl(month, OWNER);
      await sealMonth(month, { actorId: OWNER, origin: "CLOSE" });
      console.log(`أُقفل ${month} وجُمّد ربحُه وخُتم`);
    }
  }
  console.log("نوفمبر مفتوح — يُقفله أحمد بعد قراره في فرق ضريبة المدخلات");
  console.log("رصيدُ ZED النهائيّ:", await balance());
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
