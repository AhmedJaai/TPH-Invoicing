/**
 * سبعُ فواتير أصنافُها مسجّلةٌ بغير ما في ورقتها — كشفها قياسُ القراءة الجديدة على ٤٩٨ فاتورة
 * (٢٢ ديسمبر ٢٠٢٦)، وفُتحت ورقةُ كلٍّ منها بالعين. القيدُ هو الخطأ لا القراءة:
 *   · لوريفا ٣: خصمُ الصنف المطبوع لم يُطرح (٣٣٠ وهي ٢٧٠).
 *   · الخردوات ٣: مبلغٌ شاملُ الضريبة بين أصنافٍ قبلها، وخصمُ العرض صنفاً بالسالب.
 *   · أوسكا ٣٠ مايو: ١٠ و٢ بسعر ٣٤٫٥٠، والورقةُ ١٥ عاديّاً و٣ فوّاراً بسعر ٢٣.
 *
 * رأسُ الفاتورة (الصافي والضريبة والإجماليّ) لا يُمسّ — فلا يتغيّر «عليك» ولا الإقرارُ ولا دفعة. والأصنافُ
 * تُكتب بمسار الاستيراد نفسِه (`replaceLines`) وبعلامة اليد، فلا يبدّلها السعرُ المعتاد، ولا تُحفظ إلّا إن
 * ساوى مجموعُها الصافي بالهللة. وما تغيّر قيدُه منذ عُرض على أحمد يوقف النصَّ كلَّه.
 *
 * والشهرُ المقفل يُفتح ويُصحَّح ويُقفل ويُجمَّد ربحُه ويُختم — إلّا إن كان فيه قبل التصحيح فرقٌ عن ختمه، أو
 * فرقٌ في ربحه فوق ريال، أو مانعُ إقفال: فيُترك لصاحبه. ويُعطي النتيجةَ نفسها إن شُغّل مرّتين.
 *
 *   npx tsx --env-file=.env scripts/repair-2026-12-22-seven-invoice-lines.ts [--i-know-this-is-production]
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs, invoiceLines, invoices, monthCloses } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import type { ReadLine } from "@/lib/line-pricing";
import { buildMonthClose } from "@/lib/month-close";
import { gatherMonthFacts } from "@/lib/month-close-facts";
import { formatRiyals } from "@/lib/money";
import { replaceLines } from "@/services/invoice.service";
import { lockMonthForClose } from "@/services/month-guard";
import { checkSealedMonths, sealMonth } from "@/services/month-seal.service";
import { freezePnl, loadLivePnl, loadPnl } from "@/services/profit.service";
import { writeAllowed } from "./lib/guard-write";

const OWNER = "04c5e101-08a2-434e-8817-b6c3f518ad2c";
const WHY = "أصنافٌ مسجّلة بغير ما في الورقة — راجعها أحمد وأذِن، ٢٢ ديسمبر ٢٠٢٦ (نفّذه Claude)";
/** فرقٌ في الربح المجمَّد قبل التصحيح أكبرُ من هذا يُترك لصاحبه: إعادةُ الإقفال تبتلعه. */
const PROFIT_SLACK_MINOR = 100;

/** «الكمّيّة×المجموع» لكلّ صنف، مرتّبةً — به يُعرف القيدُ قبلُ وبعدُ. */
type Mark = `${string}×${number}`;
interface Fix { id: string; number: string; month: string; was: Mark[]; becomes: Mark[]; lines: ReadLine[] }

/** كما تطبعه الورقة: السعرُ ثمّ المبلغُ بعد خصمه. */
const line = (description: string, quantity: string, unitPrice: string, lineTotal: string, lineDiscount?: string): ReadLine =>
  ({ description, quantity, unitPrice, lineTotal, lineDiscount, byHand: true });

const FIXES: readonly Fix[] = [
  {
    id: "5bc8e2e8-77a2-40a4-9a7e-833e67c09b56", number: "IN003215/25", month: "2026-05",
    was: ["10×34500", "2×6900"], becomes: ["15×34500", "3×6900"],
    lines: [line("اوسكا 24*330مل زجاج-عادي-كرتون", "15", "23.00", "345.00"), line("اوسكا 24*330 مل زجاج-فوار-كرتون", "3", "23.00", "69.00")],
  },
  {
    id: "777d257a-44ac-4f18-b0c0-ebb3fdfd666d", number: "SI-0071", month: "2026-09",
    was: ["3×33000"], becomes: ["3×27000"],
    lines: [line("تشيز كيك مدريد صينية * 1", "3", "110.00", "270.00", "60.00")],
  },
  {
    id: "e8077cd3-3a30-45de-9e1a-c422bfc7dcb8", number: "SI-0077", month: "2026-09",
    was: ["2×22000"], becomes: ["2×21000"],
    lines: [line("تشيز كيك مدريد صينية * 1", "2", "110.00", "210.00", "10.00")],
  },
  {
    id: "8a37677b-43c6-4a2f-97e2-ac8c9f9e857a", number: "SI-0089", month: "2026-10",
    was: ["1×17500", "2×22000", "5×5665"], becomes: ["1×17500", "2×22000", "5×1665"],
    lines: [
      line("تشيز كيك الربتزل صينية *", "1", "175.00", "175.00"), line("تشيز كيك مدريد صينية *", "2", "110.00", "220.00"),
      line("ترافل مانجو قطعة *", "5", "11.33", "16.65", "40.00"),
    ],
  },
  {
    id: "dcc7b104-ea02-4214-88e4-b9122730fa81", number: "836897", month: "2026-11",
    was: ["2×1840", "؟×-100"], becomes: ["2×1461"],
    lines: [line("اكياس تسالي بنكهة كمون وليمون", "2", "9.20", "16.80", "1.60")],
  },
  {
    /* «حبه» في اسم السكّر والورقةُ «خيشه»: يبقى كما هو — به رُبط بصنف «سكر» في الجرد */
    id: "bcc98244-13ad-4502-9fb2-634f68e9948a", number: "211110039670", month: "2026-11",
    was: ["1×2685", "2×2774"], becomes: ["1×2604", "2×2774"],
    lines: [line("سكر الاسرة 5 كيلو حبه", "2", "15.95", "31.90"), line("كريمة الخفق 1 لتر المراعي", "1", "29.95", "29.95")],
  },
  {
    id: "ed8cbc6f-a36f-4c4e-9e98-52428cd4c518", number: "211110044574", month: "2026-12",
    was: ["1×3474", "2×2774", "2×3590", "4×10416"], becomes: ["1×3474", "2×2774", "2×3122", "4×10417"],
    lines: [
      line("شاي الكبوس 454 غرام", "2", "15.95", "31.90"), line("كريمة الخفق 1 لتر المراعي", "4", "29.95", "119.80"),
      line("سكر الاسرة 5 كيلو خيشه", "2", "17.95", "35.90"), line("عسل الشفاء 1 كيلو", "1", "39.95", "39.95"),
    ],
  },
];

const cols = {
  الصنف: invoiceLines.description, الكمية: invoiceLines.qty, الوحدة: invoiceLines.unitPriceMinor, المجموع: invoiceLines.lineTotalMinor,
  القائمة: invoiceLines.listUnitPriceMinor, الخصم: invoiceLines.discountMinor, الأساس: invoiceLines.pricingBasis,
};
type Conn = Pick<typeof db, "select">;
const recorded = (conn: Conn, id: string) => conn.select(cols).from(invoiceLines).where(eq(invoiceLines.invoiceId, id)).orderBy(invoiceLines.description, invoiceLines.lineTotalMinor);
const markOf = (rows: Awaited<ReturnType<typeof recorded>>) =>
  rows.map((r): Mark => `${r.الكمية === null ? "؟" : Number(r.الكمية)}×${r.المجموع}`).sort().join(" ");
const isMark = (rows: Awaited<ReturnType<typeof recorded>>, marks: readonly Mark[]) => markOf(rows) === [...marks].sort().join(" ");

const statusOf = async (month: string) => (await db.select({ s: monthCloses.status }).from(monthCloses).where(eq(monthCloses.month, month)))[0]?.s ?? "OPEN";

/** فتحناه نحن ولم يُقفل (انقطع النصُّ في وسطه) — يُكمَل إقفالُه. وما فتحه أحمد لا يُقفَل عنه. */
async function reopenedHere(month: string): Promise<boolean> {
  const [last] = await db.select({ after: auditLogs.after }).from(auditLogs)
    .where(and(eq(auditLogs.action, "MONTH_REOPENED"), eq(auditLogs.entityId, month))).orderBy(desc(auditLogs.at)).limit(1);
  return (last?.after as { السبب?: string } | null)?.السبب === WHY;
}

async function correct(fix: Fix): Promise<void> {
  await db.transaction(async (t) => {
    const [inv] = await t.select().from(invoices).where(eq(invoices.id, fix.id)).for("update");
    const before = await recorded(t, fix.id);
    if (!isMark(before, fix.was)) throw new Error(`${fix.number}: القيد تغيّر أثناء التصحيح — أُلغي`);
    await replaceLines(t, { invoiceId: inv.id, supplierId: inv.supplierId, invoiceDate: inv.invoiceDate, subtotalMinor: inv.subtotalMinor, lines: fix.lines });
    const after = await recorded(t, fix.id);
    if (!isMark(after, fix.becomes)) throw new Error(`${fix.number}: خرجت الأصناف «${markOf(after)}» — أُلغي`);
    if (after.reduce((s, a) => s + a.المجموع, 0) !== inv.subtotalMinor) throw new Error(`${fix.number}: الأصناف لا تساوي الصافي — أُلغي`);
    await recordAudit({ actorId: OWNER, action: "INVOICE_LINE_CORRECTED", entityType: "invoice", entityId: inv.id, before: { البنود: before }, after: { البنود: after, السبب: WHY } }, t);
    console.log(`✓ ${fix.number}`);
    console.table(after);
  });
}

async function reopen(month: string): Promise<void> {
  await db.transaction(async (t) => {
    await lockMonthForClose(t, month);
    await t.update(monthCloses).set({ status: "OPEN", closedAt: null, closedById: null }).where(and(eq(monthCloses.month, month), eq(monthCloses.status, "CLOSED")));
    await recordAudit({ actorId: OWNER, action: "MONTH_REOPENED", entityType: "month_close", entityId: month, before: { الحالة: "CLOSED" }, after: { الحالة: "OPEN", السبب: WHY } }, t);
  });
}

async function close(month: string): Promise<void> {
  const facts = await gatherMonthFacts(month);
  const report = buildMonthClose(facts);
  if (!report.canClose) throw new Error(`${month}: مانعُ إقفال، وبقي مفتوحاً — ${report.blockers.map((b) => b.detail).join(" · ")}`);
  const checklist = { بنود: report.items.map((i) => ({ البند: i.label, الحالة: i.state, التفصيل: i.detail })), تنبيهات_أُقرَّت: report.warnings.length, ملاحظة: WHY };
  await db.transaction(async (t) => {
    await lockMonthForClose(t, month);
    await t.insert(monthCloses).values({ month, status: "CLOSED", checklist: checklist as never, closedById: OWNER, closedAt: new Date() })
      .onConflictDoUpdate({ target: monthCloses.month, set: { status: "CLOSED", checklist: checklist as never, closedById: OWNER, closedAt: new Date() }, setWhere: sql`${monthCloses.status} <> 'CLOSED'` });
    await recordAudit({ actorId: OWNER, action: "MONTH_CLOSED", entityType: "month_close", entityId: month, after: { ...checklist, حقائق: facts, السبب: WHY } }, t);
  });
  await freezePnl(month, OWNER);
  await sealMonth(month, { actorId: OWNER, origin: "CLOSE" });
}

const riyals = (v: number | null) => (v === null ? "؟" : formatRiyals(v));

async function main() {
  console.log("المضيف:", new URL(process.env.DATABASE_URL ?? "postgres://?").host);

  /* الفحصُ كلُّه قبل أوّل كتابة: قيدٌ واحد تغيّر منذ عُرض يوقف السبعَ */
  const pending: Fix[] = [];
  for (const fix of FIXES) {
    const [inv] = await db.select().from(invoices).where(eq(invoices.id, fix.id));
    if (!inv || inv.invoiceNumber !== fix.number || inv.periodMonth !== fix.month) throw new Error(`${fix.number}: ليست الفاتورة المعروضة — لا يُكتب شيء`);
    const now = await recorded(db, fix.id);
    if (isMark(now, fix.becomes)) { console.log(`= ${fix.number}: مصحّحةٌ من قبل`); continue; }
    if (!isMark(now, fix.was)) throw new Error(`${fix.number}: قيدُها «${markOf(now)}» غيرُ ما عُرض — لا يُكتب شيء`);
    console.log(`· ${fix.number} (${fix.month}) الصافي ${riyals(inv.subtotalMinor)}: ${markOf(now)} ← ${[...fix.becomes].sort().join(" ")}`);
    pending.push(fix);
  }

  const months = [...new Set(FIXES.map((f) => f.month))];
  const closed = new Set<string>();
  const profit = new Map<string, number | null>();
  const drift = pending.length > 0 ? await checkSealedMonths() : null;
  for (const month of months) {
    if (!pending.some((f) => f.month === month)) continue;
    if (await statusOf(month) !== "CLOSED") { console.log(`${month}: مفتوح — يُصحَّح ويبقى مفتوحاً`); continue; }
    closed.add(month);
    const [{ pnl: frozen }, { pnl: live }] = [await loadPnl(month), await loadLivePnl(month)];
    profit.set(month, live.profitMinor);
    const gap = frozen.profitMinor === null || live.profitMinor === null ? null : live.profitMinor - frozen.profitMinor;
    console.log(`${month}: مقفل — ربحُه المجمَّد ${riyals(frozen.profitMinor)} والآن ${riyals(live.profitMinor)}`);
    if (drift?.findings.some((f) => f.month === month)) throw new Error(`${month}: فيه فرقٌ عن ختمه قبل التصحيح — يُترك لأحمد`);
    if (gap === null || Math.abs(gap) > PROFIT_SLACK_MINOR) throw new Error(`${month}: ربحُه تغيّر منذ إقفاله (${riyals(gap)}) — يُترك لأحمد`);
    const report = buildMonthClose(await gatherMonthFacts(month));
    if (!report.canClose) throw new Error(`${month}: لو فُتح لما أُقفل — ${report.blockers.map((b) => b.detail).join(" · ")}`);
  }

  if (!writeAllowed()) { console.log("\nتجربة: لا شيء كُتب. أضف --i-know-this-is-production للكتابة."); return; }

  for (const month of months) {
    const here = pending.filter((f) => f.month === month);
    if (closed.has(month)) await reopen(month);
    for (const fix of here) await correct(fix);
    if (closed.has(month) || (await statusOf(month) !== "CLOSED" && await reopenedHere(month))) {
      await close(month);
      const { pnl } = await loadPnl(month);
      console.log(`✓ ${month} أُقفل وجُمّد وخُتم — الربح ${riyals(profit.get(month) ?? null)} ← ${riyals(pnl.profitMinor)}`);
    }
  }
}

main().then(() => process.exit(0), (e) => { console.error("✕", e instanceof Error ? e.message : e); process.exit(1); });
