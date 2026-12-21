/**
 * نوعُ خمس فواتير كما أجاب عنها أحمد (٢٢ ديسمبر ٢٠٢٦): وكالةُ التسويق تسويق · النباتاتُ ديكور ·
 * طاولةُ الستيل (بوث الحفلات الخارجيّة) والثلاجةُ تجهيز · النكهاتُ بضاعة.
 *
 * وفاتورةُ النكهات بلا بنود: صورتُها المؤرشفة صفحتُها الأخيرة («Page 4») وفيها المجاميعُ وحدها.
 * فتُؤخذ أصنافُها من إدخال الموظّف لها في فودكس بالرقم نفسِه، **ولا تُكتب إلّا إن ساوى مجموعُها صافي
 * الفاتورة بالهللة** — فلا يتغيّر مبلغٌ ولا يُنشأ مال. ثمّ يُربط كلُّ صنفٍ بصنف الجرد الذي يحمل رمزَه.
 *
 * يُعطي النتيجةَ نفسها إن شُغّل مرّتين. وبلا العلم يقرأ ولا يكتب.
 *   npx tsx --env-file=.env scripts/repair-2026-12-22-invoice-kinds.ts [--i-know-this-is-production]
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { auditLogs, invoiceLines, invoices, products, supplierProducts } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { INVOICE_KIND_LABEL, invoiceKindOf, type InvoiceKind } from "@/lib/finance/invoice-kind";
import { milliToDecimal } from "@/lib/inventory/units";
import { normalizeItem } from "@/lib/items";
import { formatRiyals } from "@/lib/money";
import { isStoredUnit } from "@/lib/unit-conversion";
import { savePurchaseLink } from "@/services/inventory-purchase-link.service";
import { setInvoiceKind } from "@/services/invoice-correction.service";
import { replaceLines } from "@/services/invoice.service";
import { loadLivePnl } from "@/services/profit.service";
import { writeAllowed } from "./lib/guard-write";

const OWNER = "04c5e101-08a2-434e-8817-b6c3f518ad2c";
const WHY = "بجواب أحمد، ٢٢ ديسمبر ٢٠٢٦ (نفّذه Claude)";
const ANSWERS: readonly { id: string; number: string; kind: InvoiceKind; what: string }[] = [
  { id: "3e389dfe-bbe8-4a61-9b6d-0ceac2580551", number: "85", kind: "MARKETING", what: "دفعة أولى لوكالة تسويق" },
  { id: "aa2a59d3-642b-4b89-8883-79da281ac76d", number: "32,871", kind: "UPKEEP", what: "نباتات زينة" },
  { id: "e89bda71-be38-4196-bf1f-89a22dbb9a4a", number: "56", kind: "ASSET", what: "طاولة ستيل: بوث للحفلات الخارجية" },
  { id: "54be90aa-803f-44ee-924d-a6930bbbc5ba", number: "26202601030", kind: "ASSET", what: "ثلاجة تحت الكاونتر" },
  { id: "37ebf11d-6440-4c8b-b572-48fa1febbb24", number: "BEVS-CI-009306", kind: "GOODS", what: "نكهات وصلصات" },
];
const FLAVOURS = ANSWERS[4];

async function pnlLine(month: string): Promise<string> {
  const { pnl } = await loadLivePnl(month);
  const r = (v: number | null) => (v === null ? "؟" : formatRiyals(v));
  return `${month}: تكلفة ${r(pnl.cogsMinor)} · مجمل ${r(pnl.grossProfitMinor)} (${pnl.grossMarginBp ?? "؟"}) · مصروفات ${r(pnl.opexMinor)} · ربح ${r(pnl.profitMinor)} · غير مفسَّر ${r(pnl.unexplainedMinor)}`;
}

async function main() {
  console.log("المضيف:", new URL(process.env.DATABASE_URL ?? "postgres://?").host);
  for (const m of ["2026-11", "2026-12"]) console.log("قبل", await pnlLine(m));

  for (const a of ANSWERS) {
    const [inv] = await db.select().from(invoices).where(eq(invoices.id, a.id));
    if (!inv || inv.invoiceNumber !== a.number) throw new Error(`الفاتورة ${a.number} ليست كما عُرفت — لا يُكتب شيء`);
    const [answered] = await db.select({ id: auditLogs.id }).from(auditLogs)
      .where(and(eq(auditLogs.entityId, a.id), eq(auditLogs.action, "INVOICE_KIND_SET"))).limit(1);
    const now = invoiceKindOf(inv);
    console.log(`${a.number}: ${INVOICE_KIND_LABEL[now]} ← ${INVOICE_KIND_LABEL[a.kind]}`, answered ? "(أُجيب عنها من قبل — لا تُمسّ)" : "");
    if (answered || !writeAllowed()) continue;
    await db.transaction((t) => setInvoiceKind(t, { invoiceId: a.id, kind: a.kind, reason: `${a.what} — ${WHY}` }, OWNER));
  }

  const [bill] = await db.select().from(invoices).where(eq(invoices.id, FLAVOURS.id));
  const items = (await db.execute<{ sku: string; name: string; qty: string; cost: number }>(sql`
    select pi.sku, pi.name, pi.quantity_milli::text as qty, pi.cost_minor as cost
      from foodics_purchases p join foodics_purchase_items pi on pi.purchase_id = p.id
     where p.invoice_number = ${FLAVOURS.number} order by pi.position
  `)).rows;
  const sum = items.reduce((s, r) => s + Number(r.cost), 0);
  console.log(`بنودُ ${FLAVOURS.number}: ${items.length} بمجموع ${formatRiyals(sum)} والصافي ${formatRiyals(bill.subtotalMinor ?? 0)}`);
  if (items.length === 0 || sum !== bill.subtotalMinor) throw new Error("مجموعُ البنود لا يساوي صافي الفاتورة — لا تُكتب");
  const stock = new Map((await db.select().from(products).where(eq(products.isStockItem, true))).map((p) => [p.foodicsItemSku, p]));
  const plan = items.map((r) => {
    const product = stock.get(r.sku);
    if (!product || !isStoredUnit(product.baseUnit) || !product.catalogPackMilli) throw new Error(`لا صنفَ جردٍ مكتملاً برمز ${r.sku}`);
    const line = { description: r.name, quantity: milliToDecimal(Number(r.qty)), unitPrice: "", lineTotal: formatRiyals(Number(r.cost)), byHand: true };
    return { line, product, content: milliToDecimal(Number(product.catalogPackMilli)), unit: product.baseUnit };
  });
  for (const p of plan) console.log(`  ${p.line.description}: ${p.line.quantity} × ${p.content} ${p.unit} = ${p.line.lineTotal}`);
  if (!writeAllowed()) { console.log("تجربة: لا شيء كُتب. أضف --i-know-this-is-production للكتابة."); return; }

  await db.transaction(async (t) => {
    const had = await t.select({ id: invoiceLines.id }).from(invoiceLines).where(eq(invoiceLines.invoiceId, bill.id));
    if (had.length > 0) { console.log(`لها ${had.length} بنداً من قبل — لا تُعاد`); return; }
    const n = await replaceLines(t, {
      invoiceId: bill.id, supplierId: bill.supplierId, invoiceDate: bill.invoiceDate,
      subtotalMinor: bill.subtotalMinor, discountReadMinor: null, lines: plan.map((p) => p.line),
    });
    const [after] = await t.select({ total: sql<string>`sum(${invoiceLines.lineTotalMinor})::text` }).from(invoiceLines).where(eq(invoiceLines.invoiceId, bill.id));
    if (n !== plan.length || Number(after.total) !== bill.subtotalMinor) throw new Error("البنودُ المكتوبة لا تساوي الصافي — تُلغى");
    await recordAudit({
      actorId: OWNER, action: "INVOICE_LINE_CORRECTED", entityType: "invoice", entityId: bill.id,
      before: { البنود: 0 },
      after: { البنود: n, المصدر: "إدخال الفاتورة نفسها في فودكس (صورتها المؤرشفة صفحتها الأخيرة)", السبب: WHY },
    }, t);
  });
  for (const p of plan) {
    const [sp] = await db.select({ id: supplierProducts.id }).from(supplierProducts).where(and(
      eq(supplierProducts.supplierId, bill.supplierId), eq(supplierProducts.normalizedDescription, normalizeItem(p.line.description)), isNull(supplierProducts.productId),
    ));
    if (!sp) continue;
    await savePurchaseLink({ supplierProductId: sp.id, productId: p.product.id, packSize: "1", contentQuantity: p.content, contentUnit: p.unit }, OWNER);
  }
  for (const m of ["2026-11", "2026-12"]) console.log("بعد", await pnlLine(m));
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
