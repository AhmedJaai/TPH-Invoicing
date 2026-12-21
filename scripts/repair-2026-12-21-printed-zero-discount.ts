/**
 * بنودٌ قُيِّدت «مخصومةً» في فاتورةٍ تطبع «الخصم 0.00» — والكمّيّةُ فيها رقمٌ من اسم الصنف.
 *
 * زاكوباك ٣٩٣٩ (٢٠ ديسمبر ٢٠٢٦): «كاسات عصير 12 1000» قُرئت «1000 × 170 = 170» فقُيِّد كأسٌ بـ١٧ هللة
 * وخصمٌ ١٦٩٬٨٣٠ ريالاً، و«أكياس نفايات مقاس 30 10كيلو» «10 × 47 = 141» وهي ٣ كراتين. فظهر البندُ في
 * «قُرئت كميته خطأً»، وسقطت الصيغُ من مطابقة أسمائها (السعرُ لا يشبه سعرَ أصلها) فظهرت «لم تدخل الجرد».
 *
 * القاعدةُ صُحّحت في `packQuantity` (الخصمُ المطبوع صفرٌ يُمرَّر إلى `replaceLines`). وهذا يعيد بنودَ
 * ما قُيِّد قبلها بمسار الاستيراد نفسه، من القراءة المحفوظة، في الأشهر المفتوحة وحدها — والمقفلُ يبقى
 * (يوليو: أوسكا IN030131-00615 · أكتوبر: مختبرات القهوة V405912) حتى يُفتح شهرُه بقرار.
 * لا يُمسّ بندٌ صحّحه إنسانٌ بالقلم. والمجموعُ والصافي لا يتغيّران. وتشغيلُه مرّتين لا يغيّر شيئاً.
 *
 *   npx tsx --env-file=.env scripts/repair-2026-12-21-printed-zero-discount.ts [--i-know-this-is-production]
 */
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { invoiceLines } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { parseRiyals } from "@/lib/money";
import { resolveReadLines, type ReadLine } from "@/lib/line-pricing";
import { usualUnitLookup } from "@/lib/price-at-review";
import { todayInRiyadh } from "@/lib/riyadh-time";
import { itemAliases, replaceLines } from "@/services/invoice.service";
import { assertMonthsOpen } from "@/services/month-guard";
import { loadPriceLines } from "@/services/price-watch.service";
import { writeAllowed } from "./lib/guard-write";

const WRITE = writeAllowed();
const AHMED = "04c5e101-08a2-434e-8817-b6c3f518ad2c";
const WHY = "الفاتورة تطبع الخصم صفراً، فالكمّيّة من المجموع ÷ سعر الوحدة (scripts/repair-2026-12-21-printed-zero-discount.ts)";

class Preview extends Error {}

async function main() {
  const candidates = await db.execute<{
    id: string; supplier_id: string; invoice_number: string; month: string; invoice_date: string | null; subtotal_minor: number | null;
    disc: string | null; lines: ReadLine[] | null;
  }>(sql`
    select i.id, i.supplier_id, i.invoice_number, i.period_month as month, i.invoice_date, i.subtotal_minor,
           d.extraction_json->>'discountAmount' as disc, d.extraction_json->'lines' as lines
      from invoices i join documents d on d.id = i.document_id
     where exists (select 1 from invoice_lines l where l.invoice_id = i.id and l.pricing_basis = 'DISCOUNTED')
       and not exists (select 1 from month_closes mc where mc.month = i.period_month and mc.status = 'CLOSED')
       /* ما صحّحه إنسانٌ بالقلم لا يُعاد من القراءة */
       and not exists (select 1 from audit_logs a join invoice_lines l on l.id::text = a.after->>'lineId'
                        where a.action = 'INVOICE_LINE_CORRECTED' and l.invoice_id = i.id)`);

  try {
    await db.transaction(async (t) => {
      for (const c of candidates.rows) {
        if (parseRiyals(c.disc ?? "") !== 0 || !Array.isArray(c.lines)) continue;
        const history = (await loadPriceLines({ supplierId: c.supplier_id }, t)).filter((l) => l.invoiceId !== c.id);
        const usual = usualUnitLookup(c.lines, history, await itemAliases(t, c.supplier_id), todayInRiyadh());
        const now = resolveReadLines(c.lines, c.subtotal_minor, usual, null);
        const fixed = resolveReadLines(c.lines, c.subtotal_minor, usual, 0);
        if (fixed.every((f, i) => now[i]?.qtyText === f.qtyText)) continue;

        const cols = { d: invoiceLines.description, q: invoiceLines.qty, u: invoiceLines.unitPriceMinor, total: invoiceLines.lineTotalMinor, disc: invoiceLines.discountMinor, basis: invoiceLines.pricingBasis };
        const before = await t.select(cols).from(invoiceLines).where(eq(invoiceLines.invoiceId, c.id));
        await assertMonthsOpen(t, [c.month]);
        await replaceLines(t, { invoiceId: c.id, supplierId: c.supplier_id, invoiceDate: c.invoice_date === null ? null : new Date(c.invoice_date), subtotalMinor: c.subtotal_minor, discountReadMinor: 0, lines: c.lines });
        const after = await t.select(cols).from(invoiceLines).where(eq(invoiceLines.invoiceId, c.id));
        await recordAudit({
          actorId: AHMED, action: "INVOICE_LINE_CORRECTED", entityType: "invoice", entityId: c.id,
          before: { البنود: before }, after: { البنود: after, السبب: WHY },
        }, t);
        console.log(c.invoice_number, c.month);
        console.table(before.map((b, i) => ({ البند: b.d, قبل: `${b.q} × ${b.u} خصم ${b.disc}`, بعد: after[i] ? `${after[i].q} × ${after[i].u} خصم ${after[i].disc} ${after[i].basis}` : "—" })));
      }
      if (!WRITE) throw new Preview();
    });
  } catch (e) {
    if (!(e instanceof Preview)) throw e;
    console.log("معاينة — لم يُكتب شيء. أعِده بـ--i-know-this-is-production");
  }
  process.exit(0);
}
main().catch((e) => { console.error("✕", e instanceof Error ? e.message : e); process.exit(1); });
