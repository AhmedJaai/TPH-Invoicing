/**
 * أوسكا IN030131-00615 (يوليو ٢٠٢٦): «19 × 23 = 345» والفاتورةُ تطبع الخصم صفراً — خمسةَ عشرَ كرتوناً
 * لا تسعةَ عشر «مخصومة» ٢١٪ (`packQuantity`، ٢١ ديسمبر ٢٠٢٦). يوليو مقفل: يُفتح، وتُعاد بنودُ الفاتورة
 * بمسار الاستيراد من قراءتها المحفوظة (الصافي ٤١٤ لا يتغيّر)، ثمّ يُقفل ويُجمَّد ربحُه ويُختم.
 * لا يُمسّ يوليو إن كان فيه فرقٌ عن ختمه قبل الإصلاح — يُترك لصاحبه. بطلب أحمد (نفّذه Claude).
 *
 * أكتوبر (مختبرات القهوة V405912) لا يُفتح: كمّيّةُ Oatly فيه صحيحة (٦ لترات بربطها لتراً لتراً)، وفيه
 * فرقٌ عن ختمه ينتظر قرار أحمد مع المحاسب — وإعادةُ إقفاله تبتلعه.
 *
 *   npx tsx --env-file=.env scripts/repair-2026-12-21-osca-july.ts [--i-know-this-is-production]
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { invoiceLines, invoices, documents, monthCloses } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { buildMonthClose } from "@/lib/month-close";
import { gatherMonthFacts } from "@/lib/month-close-facts";
import { parseRiyals } from "@/lib/money";
import type { ReadLine } from "@/lib/line-pricing";
import { checkSealedMonths, sealMonth } from "@/services/month-seal.service";
import { lockMonthForClose } from "@/services/month-guard";
import { freezePnl } from "@/services/profit.service";
import { replaceLines } from "@/services/invoice.service";
import { writeAllowed } from "./lib/guard-write";

const OWNER = "04c5e101-08a2-434e-8817-b6c3f518ad2c";
const MONTH = "2026-07";
const NUMBER = "IN030131-00615";
const WHY = "الفاتورة تطبع الخصم صفراً و345 ÷ 23 = 15 كرتوناً لا 19 — بطلب أحمد، ٢١ ديسمبر ٢٠٢٦ (نفّذه Claude)";

async function main() {
  const [inv] = await db.select({ id: invoices.id, supplierId: invoices.supplierId, date: invoices.invoiceDate, sub: invoices.subtotalMinor, month: invoices.periodMonth, x: documents.extractionJson })
    .from(invoices).innerJoin(documents, eq(documents.id, invoices.documentId)).where(eq(invoices.invoiceNumber, NUMBER));
  if (!inv || inv.month !== MONTH) throw new Error("الفاتورة ليست في يوليو");
  const x = inv.x as { lines?: ReadLine[]; discountAmount?: string } | null;
  if (parseRiyals(x?.discountAmount ?? "") !== 0 || !x?.lines) throw new Error("القراءة لا تطبع الخصم صفراً");

  const cols = { d: invoiceLines.description, q: invoiceLines.qty, u: invoiceLines.unitPriceMinor, total: invoiceLines.lineTotalMinor, disc: invoiceLines.discountMinor, basis: invoiceLines.pricingBasis };
  const before = await db.select(cols).from(invoiceLines).where(eq(invoiceLines.invoiceId, inv.id));
  console.table(before);
  if (before.every((b) => b.basis !== "DISCOUNTED")) { console.log("مصحّحة من قبل"); return; }

  const drift = await checkSealedMonths();
  if (drift.findings.some((f) => f.month === MONTH)) throw new Error("يوليو فيه فرقٌ عن ختمه قبل الإصلاح — يُترك لأحمد");
  if (!writeAllowed()) { console.log("تجربة: لا شيء كُتب. أضف --i-know-this-is-production للكتابة."); return; }

  await db.transaction(async (t) => {
    await lockMonthForClose(t, MONTH);
    await t.update(monthCloses).set({ status: "OPEN", closedAt: null, closedById: null }).where(and(eq(monthCloses.month, MONTH), eq(monthCloses.status, "CLOSED")));
    await recordAudit({ actorId: OWNER, action: "MONTH_REOPENED", entityType: "month_close", entityId: MONTH, before: { الحالة: "CLOSED" }, after: { الحالة: "OPEN", السبب: WHY } }, t);
  });

  await db.transaction(async (t) => {
    await replaceLines(t, { invoiceId: inv.id, supplierId: inv.supplierId, invoiceDate: inv.date, subtotalMinor: inv.sub, discountReadMinor: 0, lines: x.lines! });
    const after = await t.select(cols).from(invoiceLines).where(eq(invoiceLines.invoiceId, inv.id));
    if (after.reduce((s, a) => s + a.total, 0) !== inv.sub) throw new Error("البنود لا تساوي الصافي — أُلغي");
    await recordAudit({ actorId: OWNER, action: "INVOICE_LINE_CORRECTED", entityType: "invoice", entityId: inv.id, before: { البنود: before }, after: { البنود: after, السبب: WHY } }, t);
    console.table(after);
  });

  const facts = await gatherMonthFacts(MONTH);
  const report = buildMonthClose(facts);
  if (!report.canClose) { console.error("مانعُ إقفال — بقي يوليو مفتوحاً:", report.blockers.map((b) => b.detail)); return; }
  const checklist = { بنود: report.items.map((i) => ({ البند: i.label, الحالة: i.state, التفصيل: i.detail })), تنبيهات_أُقرَّت: report.warnings.length, ملاحظة: WHY };
  await db.transaction(async (t) => {
    await lockMonthForClose(t, MONTH);
    await t.insert(monthCloses).values({ month: MONTH, status: "CLOSED", checklist: checklist as never, closedById: OWNER, closedAt: new Date() })
      .onConflictDoUpdate({ target: monthCloses.month, set: { status: "CLOSED", checklist: checklist as never, closedById: OWNER, closedAt: new Date() }, setWhere: sql`${monthCloses.status} <> 'CLOSED'` });
    await recordAudit({ actorId: OWNER, action: "MONTH_CLOSED", entityType: "month_close", entityId: MONTH, after: { ...checklist, حقائق: facts, السبب: WHY } }, t);
  });
  await freezePnl(MONTH, OWNER);
  await sealMonth(MONTH, { actorId: OWNER, origin: "CLOSE" });
  console.log("أُقفل يوليو وجُمّد ربحُه وخُتم");
}

main().then(() => process.exit(0), (e) => { console.error("✕", e instanceof Error ? e.message : e); process.exit(1); });
