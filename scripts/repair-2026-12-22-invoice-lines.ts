/**
 * أربعُ فواتير كمّيّاتُها أو أسطرُها غيرُ ما في ورقتها (٢٢ ديسمبر ٢٠٢٦) — ظهرت في مراجعة الأصناف، ثمّ قُوبلت
 * الورقةُ سطراً بسطر بطلب أحمد:
 *   · زاكوباك 3899: «اتوكات» بلا كمّيّة، والورقةُ ٣ ربطات بـ٦٢ (ومجموعُ كمّيّاتها المطبوع ٦).
 *   · مود القهوة 54099: ١٧ سطرَ فلاتر والورقةُ ٢١ (ومجموعُ كمّيّاتها المطبوع ٢٦، والصافي ٥٤٦٫٠٤).
 *   · لوريفا SI-0083: «صينية * 5» بـ١٢٫٥٠ خمسُ قطعٍ لا خمسُ صوانٍ (الصينيةُ ١٥ قطعة بـ١٧٥)، فلها صنفُ القطعة.
 *   · دهانات الجزيرة SN26_0088_04950: لونان مطبوعان تحت الدهانين (٢٣٥ و٦٨) وهما داخلان في سعرهما، قُيّدا سطرين.
 *
 * رأسُ الفاتورة لا يُمسّ، والأسطرُ لا تُحفظ إلّا إن ساوى مجموعُها الصافي بالهللة، وما تغيّر قيدُه يوقف النصَّ كلَّه.
 * والشهرُ المقفل يُفتح ويُصحَّح ويعود إقفالُه كما كان في معاملةٍ واحدة: ربحُه المعتمد لا يُعاد اعتمادُه هنا، ففرقُه
 * السابق (نوعُ الأصناف) قرارُ أحمد في صفحة الإقفال. ويُعطي النتيجةَ نفسها إن شُغّل مرّتين.
 *
 *   npx tsx --env-file=.env scripts/repair-2026-12-22-invoice-lines.ts [--i-know-this-is-production]
 */
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { invoiceLines, invoices, monthCloses, supplierProducts } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import type { ReadLine } from "@/lib/line-pricing";
import { formatRiyals } from "@/lib/money";
import { savePurchaseLink } from "@/services/inventory-purchase-link.service";
import { replaceLines } from "@/services/invoice.service";
import { lockMonthForClose } from "@/services/month-guard";
import { loadLivePnl, loadPnl } from "@/services/profit.service";
import { writeAllowed } from "./lib/guard-write";

const OWNER = "04c5e101-08a2-434e-8817-b6c3f518ad2c";
const WHY = "أسطرٌ وكمّيّاتٌ بغير ما في الورقة (3899 · 54099 · SI-0083 · SN26_0088_04950) — أذِن أحمد، ٢٢ ديسمبر ٢٠٢٦ (نفّذه Claude)";

/** «الكمّيّة×المجموع» لكلّ صنف، مرتّبةً — به يُعرف القيدُ قبلُ وبعدُ. */
type Mark = `${string}×${number}`;
interface Fix { id: string; number: string; month: string; was: Mark[]; becomes: Mark[]; lines: ReadLine[]; piece?: { name: string; productId: string } }

/** كما تطبعه الورقة: السعرُ ثمّ المبلغُ بعد خصمه. */
const line = (description: string, quantity: string, unitPrice: string, lineTotal: string, lineDiscount?: string): ReadLine =>
  ({ description, quantity, unitPrice, lineTotal, lineDiscount, byHand: true });

const times = <T,>(n: number, x: T): T[] => Array.from({ length: n }, () => x);
const FILTER = line("فلاتر 02 cafec", "1", "21.00", "21.00");

const FIXES: readonly Fix[] = [
  {
    id: "9ed56ae2-b463-4c72-ac67-6d1f387686c7", number: "54099", month: "2026-08",
    was: ["1×3000", ...times<Mark>(2, "1×1652"), ...times<Mark>(19, "1×2100")], becomes: ["1×3000", ...times<Mark>(2, "1×1652"), ...times<Mark>(23, "1×2100")],
    lines: [
      ...times(21, FILTER), ...times(2, line("فلاتر V60 02 HARIO", "1", "21.00", "21.00")),
      line("ويسك وملاعق ماتشا W6062-CF", "1", "30.00", "30.00"), ...times(2, line("اوتلي - حليب الشوفان", "1", "16.52", "16.52")),
    ],
  },
  {
    id: "237057be-ae9a-4515-8544-96879e9c340c", number: "SI-0083", month: "2026-09",
    was: ["1×11000", "5×5665", "5×6250"], becomes: ["1×11000", "5×5665", "5×6250"],
    lines: [
      line("تشيز كيك مدريد صينية", "1", "110.00", "110.00"), line("تشيز كيك البرتزل قطعة", "5", "12.50", "62.50"), line("ترافل مانجو قطعة", "5", "11.33", "56.65"),
    ],
    piece: { name: "تشيز كيك البرتزل قطعة", productId: "4ef9d1d5-7706-4077-a38f-27fda81d6621" },
  },
  {
    id: "aa29aca8-908a-44c5-8d63-5a1ad1a636e4", number: "3899", month: "2026-12",
    was: ["1×21500", "2×11600", "؟×18600"], becomes: ["1×21500", "2×11600", "3×18600"],
    lines: [line("علب برجر قصب سكر", "1", "215.00", "215.00"), line("اتوكات 6*1", "3", "62.00", "186.00"), line("نابكن 30*30 (40*50)", "2", "58.00", "116.00")],
  },
  {
    id: "59510b55-2345-4d2c-8f5b-b56af5c30b68", number: "SN26_0088_04950", month: "2026-12",
    was: ["1×500", "1×43600", "1×23500", "1×15400", "1×6800", "3×10800", "1×1800", "2×200"], becomes: ["1×500", "1×43600", "1×15400", "3×10800", "1×1800", "2×200"],
    lines: [
      line("16.20L BASE C جرين مت GREEN MATT -BASE C- 16.20L", "1", "436.00", "436.00"), line("3.0L BASE C-1 جازيت الفلات JAZETAL FLAT -BASE C-1- 3.0L", "1", "154.00", "154.00"),
      line("25.0 سكيمو KG WHITE SKIMO -WHITE- 25.0KG", "3", "36.00", "108.00"), line("8015 رول دهانات مائية نورسين ROLL PAINT WATER NORSEEN 8015", "1", "18.00", "18.00"),
      line("غيار رول زاوية أصفر خط نم ر ()(--)(PIECE) MINI ROLL YELLOW TIGER", "2", "1.00", "2.00"), line("بوصة 3 فرشة دهان بريميوم يد ازرق PAINTING BRUSH BLUE HAND 3", "1", "5.00", "5.00"),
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
/** صُحّحت؟ الكمّيّاتُ كما في الورقة، والقطعةُ باسمها. */
const isDone = (rows: Awaited<ReturnType<typeof recorded>>, fix: Fix) => isMark(rows, fix.becomes) && (!fix.piece || rows.some((r) => r.الصنف === fix.piece!.name));

async function correct(fix: Fix): Promise<void> {
  await db.transaction(async (t) => {
    await lockMonthForClose(t, fix.month);
    const [close] = await t.select().from(monthCloses).where(eq(monthCloses.month, fix.month)).for("update");
    const wasClosed = close?.status === "CLOSED";
    if (wasClosed) await t.update(monthCloses).set({ status: "OPEN", closedAt: null, closedById: null }).where(eq(monthCloses.month, fix.month));

    const [inv] = await t.select().from(invoices).where(eq(invoices.id, fix.id)).for("update");
    const before = await recorded(t, fix.id);
    if (!isMark(before, fix.was)) throw new Error(`${fix.number}: القيد تغيّر أثناء التصحيح — أُلغي`);
    await replaceLines(t, { invoiceId: inv.id, supplierId: inv.supplierId, invoiceDate: inv.invoiceDate, subtotalMinor: inv.subtotalMinor, lines: fix.lines });
    if (fix.piece) {
      const [sp] = await t.select({ id: supplierProducts.id }).from(supplierProducts)
        .innerJoin(invoiceLines, eq(invoiceLines.supplierProductId, supplierProducts.id))
        .where(and(eq(invoiceLines.invoiceId, fix.id), eq(supplierProducts.displayName, fix.piece.name)));
      if (!sp) throw new Error(`${fix.number}: لم يُنشأ صنفُ القطعة — أُلغي`);
      await savePurchaseLink({ supplierProductId: sp.id, productId: fix.piece.productId, packSize: "1", contentQuantity: "1", contentUnit: "PIECE" }, OWNER, t);
    }
    const after = await recorded(t, fix.id);
    if (!isDone(after, fix)) throw new Error(`${fix.number}: خرجت الأصناف «${markOf(after)}» — أُلغي`);
    if (after.reduce((s, a) => s + a.المجموع, 0) !== inv.subtotalMinor) throw new Error(`${fix.number}: الأصناف لا تساوي الصافي — أُلغي`);
    await recordAudit({
      actorId: OWNER, action: "INVOICE_LINE_CORRECTED", entityType: "invoice", entityId: inv.id,
      before: { البنود: before }, after: { البنود: after, السبب: WHY, ...(wasClosed ? { الشهر: `${fix.month} مقفل، وعاد إقفالُه وربحُه المعتمد كما كانا` } : {}) },
    }, t);
    if (wasClosed) await t.update(monthCloses).set({ status: "CLOSED", closedAt: close.closedAt, closedById: close.closedById }).where(eq(monthCloses.month, fix.month));
  });
  console.log(`✓ ${fix.number}`);
}

const profits = async (month: string) => {
  const [approved, live] = [(await loadPnl(month)).pnl.profitMinor, (await loadLivePnl(month)).pnl.profitMinor];
  return `المعتمد ${approved === null ? "؟" : formatRiyals(approved)} · الآن ${live === null ? "؟" : formatRiyals(live)}`;
};

async function main() {
  console.log("المضيف:", new URL(process.env.DATABASE_URL ?? "postgres://?").host);

  /* الفحصُ كلُّه قبل أوّل كتابة: قيدٌ واحد تغيّر منذ عُرض يوقف الأربع */
  const pending: Fix[] = [];
  for (const fix of FIXES) {
    const [inv] = await db.select().from(invoices).where(eq(invoices.id, fix.id));
    if (!inv || inv.invoiceNumber !== fix.number || inv.periodMonth !== fix.month) throw new Error(`${fix.number}: ليست الفاتورة المعروضة — لا يُكتب شيء`);
    const now = await recorded(db, fix.id);
    if (isDone(now, fix)) { console.log(`= ${fix.number}: مصحّحةٌ من قبل`); continue; }
    if (!isMark(now, fix.was)) throw new Error(`${fix.number}: قيدُها «${markOf(now)}» غيرُ ما عُرض — لا يُكتب شيء`);
    console.log(`· ${fix.number} (${fix.month}) الصافي ${inv.subtotalMinor === null ? "؟" : formatRiyals(inv.subtotalMinor)}: ${now.length} سطراً مجموعُها ${formatRiyals(now.reduce((s, l) => s + l.المجموع, 0))} ← ${fix.lines.length} سطراً`);
    pending.push(fix);
  }
  if (!writeAllowed()) { console.log("\nتجربة: لا شيء كُتب. أضف --i-know-this-is-production للكتابة."); return; }
  for (const fix of pending) {
    const before = await profits(fix.month);
    await correct(fix);
    console.log(`  ربحُ ${fix.month} قبل: ${before}\n  ربحُ ${fix.month} بعد: ${await profits(fix.month)}`);
  }
}

main().then(() => process.exit(0), (e) => { console.error("✕", e instanceof Error ? e.message : e); process.exit(1); });
