/**
 * ثماني فواتير لمود القهوة سُجّلت أسعارُ أصنافها قبل الخصم (٢٢ ديسمبر ٢٠٢٦): عمودُ «المجموع» في ورقتها مطبوعٌ قبله،
 * فزاد مجموعُ البنود على الصافي بالخصم كلِّه، وظهر كيسُ الديكاف بـ٥١٫٣٠ وقد دُفع فيه ٤٦٫١٧ أو ٣٨٫٤٨.
 *
 * خصمُ كلّ سطرٍ من الورقة، وما طُبع أسفلَها وحده (85803 و35422) يتوزّع بنسبة البنود (`discountShares`) — وضريبةُ
 * أسطرها تشهد لذلك. ورأسُ الفاتورة لا يُمسّ، والأسطرُ لا تُحفظ إلّا إن ساوى مجموعُها الصافي بالهللة، وما تغيّر
 * قيدُه يوقف النصَّ كلَّه. والشهرُ المقفل يُفتح ويُصحَّح ويعود إقفالُه وربحُه المعتمد كما كانا في معاملةٍ واحدة.
 *
 *   npx tsx --env-file=.env scripts/repair-2026-12-22-mood-discounts.ts [--i-know-this-is-production]
 */
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { invoiceLines, invoices, monthCloses, suppliers } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { discountShares } from "@/lib/line-pricing";
import { formatRiyals } from "@/lib/money";
import { replaceLines } from "@/services/invoice.service";
import { lockMonthForClose } from "@/services/month-guard";
import { loadLivePnl, loadPnl } from "@/services/profit.service";
import { writeAllowed } from "./lib/guard-write";

const OWNER = "04c5e101-08a2-434e-8817-b6c3f518ad2c";
const WHY = "أسعارُ الأصناف سُجّلت قبل خصم الفاتورة — أذِن أحمد، ٢٢ ديسمبر ٢٠٢٦ (نفّذه Claude)";

/** السطرُ كما في الورقة: الكمّيّة، وسعرُ الوحدة، وخصمُه المطبوع. */
interface Paper { qty: number; unit: number; off: number }
interface Fix { number: string; month: string; discount: number; lines: Paper[] }
const p = (qty: number, unit: number, off = 0): Paper => ({ qty, unit, off });

const FIXES: readonly Fix[] = [
  { number: "35422", month: "2026-05", discount: 2_250, lines: [p(3, 15_000)] },
  { number: "44302", month: "2026-06", discount: 1_090, lines: [p(1, 10_900, 1_090), p(2, 1_652), p(2, 1_652)] },
  { number: "74389", month: "2026-09", discount: 3_135, lines: [p(1, 20_900, 3_135)] },
  { number: "82335", month: "2026-10", discount: 1_539, lines: [p(3, 5_130, 1_539)] },
  { number: "84404", month: "2026-11", discount: 2_052, lines: [p(1, 7_000), p(4, 5_130, 2_052)] },
  { number: "85803", month: "2026-11", discount: 8_489, lines: [p(1, 16_435), p(1, 16_435), p(4, 5_130), p(1, 11_000), p(1, 11_000), p(1, 9_500)] },
  { number: "87419", month: "2026-11", discount: 1_026, lines: [p(2, 5_130, 1_026)] },
  { number: "89052", month: "2026-11", discount: 10_590, lines: [p(8, 5_130, 10_260), p(2, 1_652, 330)] },
];

type Conn = Pick<typeof db, "select">;
const recorded = (conn: Conn, invoiceId: string) => conn.select({
  id: invoiceLines.id, الصنف: invoiceLines.description, الكمية: invoiceLines.qty, الوحدة: invoiceLines.unitPriceMinor, المجموع: invoiceLines.lineTotalMinor,
  القائمة: invoiceLines.listUnitPriceMinor, الخصم: invoiceLines.discountMinor, الأساس: invoiceLines.pricingBasis, صنف_المورد: invoiceLines.supplierProductId,
}).from(invoiceLines).where(eq(invoiceLines.invoiceId, invoiceId)).orderBy(invoiceLines.id);
type Row = Awaited<ReturnType<typeof recorded>>[number];
const sumOf = (rows: readonly Row[]) => rows.reduce((s, r) => s + r.المجموع, 0);

/** كلُّ بندٍ مقيَّدٍ بسطره في الورقة — `null` إن خالفها القيدُ في عددٍ أو كمّيّةٍ أو سعر. */
function pair(rows: readonly Row[], fix: Fix): { row: Row; paper: Paper }[] | null {
  const left = [...fix.lines];
  const out = rows.map((row) => {
    const i = left.findIndex((l) => l.qty === Number(row.الكمية) && l.unit === row.الوحدة && l.qty * l.unit === row.المجموع && row.الخصم === 0);
    return i < 0 ? null : { row, paper: left.splice(i, 1)[0] };
  });
  return left.length === 0 && out.every((x) => x !== null) ? out.filter((x) => x !== null) : null;
}

const invoiceOf = async (conn: Conn, fix: Fix) => {
  const found = await conn.select({ invoice: invoices }).from(invoices).innerJoin(suppliers, eq(suppliers.id, invoices.supplierId))
    .where(and(eq(invoices.invoiceNumber, fix.number), eq(invoices.periodMonth, fix.month), eq(suppliers.nameAr, "مود القهوة")));
  if (found.length !== 1 || found[0].invoice.subtotalMinor === null) throw new Error(`${fix.number}: ليست الفاتورة المعروضة — لا يُكتب شيء`);
  return { ...found[0].invoice, subtotalMinor: found[0].invoice.subtotalMinor };
};

async function correct(fix: Fix): Promise<void> {
  await db.transaction(async (t) => {
    await lockMonthForClose(t, fix.month);
    const [close] = await t.select().from(monthCloses).where(eq(monthCloses.month, fix.month)).for("update");
    const wasClosed = close?.status === "CLOSED";
    if (wasClosed) await t.update(monthCloses).set({ status: "OPEN", closedAt: null, closedById: null }).where(eq(monthCloses.month, fix.month));

    const inv = await invoiceOf(t, fix);
    await t.select({ id: invoices.id }).from(invoices).where(eq(invoices.id, inv.id)).for("update");
    const before = await recorded(t, inv.id);
    const pairs = pair(before, fix);
    if (!pairs) throw new Error(`${fix.number}: القيد تغيّر أثناء التصحيح — أُلغي`);
    const shares = discountShares(pairs.map((x) => x.row.المجموع), pairs.map((x) => x.paper.off), fix.discount);
    await replaceLines(t, {
      invoiceId: inv.id, supplierId: inv.supplierId, invoiceDate: inv.invoiceDate, subtotalMinor: inv.subtotalMinor,
      lines: pairs.map(({ row, paper }, i) => ({
        description: row.الصنف, quantity: String(paper.qty), unitPrice: formatRiyals(paper.unit), lineTotal: formatRiyals(row.المجموع - shares[i]),
        lineDiscount: formatRiyals(shares[i]), byHand: true,
      })),
    });
    const after = await recorded(t, inv.id);
    if (sumOf(after) !== inv.subtotalMinor) throw new Error(`${fix.number}: الأصناف لا تساوي الصافي — أُلغي`);
    const same = (r: Row) => after.some((a) => a.id === r.id && a.صنف_المورد === r.صنف_المورد && a.الكمية === r.الكمية && a.الصنف === r.الصنف);
    if (after.length !== before.length || !before.every(same)) throw new Error(`${fix.number}: تغيّر صنفٌ أو كمّيّة — أُلغي`);
    await recordAudit({
      actorId: OWNER, action: "INVOICE_LINE_CORRECTED", entityType: "invoice", entityId: inv.id,
      before: { البنود: before }, after: { البنود: after, السبب: WHY, ...(wasClosed ? { الشهر: `${fix.month} مقفل، وعاد إقفالُه وربحُه المعتمد كما كانا` } : {}) },
    }, t);
    if (wasClosed) await t.update(monthCloses).set({ status: "CLOSED", closedAt: close.closedAt, closedById: close.closedById }).where(eq(monthCloses.month, fix.month));
  });
  console.log(`✓ ${fix.number}`);
}

async function main() {
  console.log("المضيف:", new URL(process.env.DATABASE_URL ?? "postgres://?").host);

  /* الفحصُ كلُّه قبل أوّل كتابة: قيدٌ واحد تغيّر منذ عُرض يوقف الثماني */
  const pending: Fix[] = [];
  for (const fix of FIXES) {
    const inv = await invoiceOf(db, fix);
    const now = await recorded(db, inv.id);
    if (sumOf(now) === inv.subtotalMinor && now.reduce((s, r) => s + r.الخصم, 0) === fix.discount) { console.log(`= ${fix.number}: مصحّحةٌ من قبل`); continue; }
    const pairs = pair(now, fix);
    if (!pairs || sumOf(now) - inv.subtotalMinor !== fix.discount) throw new Error(`${fix.number}: قيدُها غيرُ ما في الورقة — لا يُكتب شيء`);
    const shares = discountShares(pairs.map((x) => x.row.المجموع), pairs.map((x) => x.paper.off), fix.discount);
    console.log(`· ${fix.number} (${fix.month}) الصافي ${formatRiyals(inv.subtotalMinor)} والبنود ${formatRiyals(sumOf(now))} — الخصم ${formatRiyals(fix.discount)}`);
    pairs.forEach(({ row, paper }, i) => console.log(`    ${paper.qty} × ${formatRiyals(paper.unit)} ← ${formatRiyals(Math.round((row.المجموع - shares[i]) / paper.qty))}  ${row.الصنف}`));
    pending.push(fix);
  }
  if (!writeAllowed()) { console.log("\nتجربة: لا شيء كُتب. أضف --i-know-this-is-production للكتابة."); return; }
  for (const fix of pending) await correct(fix);
  for (const month of [...new Set(pending.map((f) => f.month))]) {
    const show = (minor: number | null) => (minor === null ? "؟" : formatRiyals(minor));
    console.log(`  ربحُ ${month}: المعتمد ${show((await loadPnl(month)).pnl.profitMinor)} · الآن ${show((await loadLivePnl(month)).pnl.profitMinor)}`);
  }
}

main().then(() => process.exit(0), (e) => { console.error("✕", e instanceof Error ? e.message : e); process.exit(1); });
