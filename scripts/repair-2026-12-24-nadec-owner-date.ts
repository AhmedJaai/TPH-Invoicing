/**
 * نادك 2302070019971 (١٥٦٫٩٨): قُرئ تاريخُها «٠٣-١٢» ١٢ مارس ثمّ صُحّح إلى ٣ ديسمبر ٢٠٢٦، وبقي ما دفعه المالكُ
 * لها في مارس — فلم يُخصم من تحويلاته في ديسمبر، وظهر ربحُ ديسمبر أقلّ بـ١٥٦٫٩٨. ومن اليوم يتبع السدادُ فاتورتَه
 * (`followInvoice`)، وهذا لما سبق. ومارسُ وديسمبرُ مفتوحان.
 *
 * وثلاثةٌ مثلُها بين شهورٍ مقفلة لا تُمسّ هنا: 2340058132466 (يوليو ← يونيو) و2340058134955 (نوفمبر ← أكتوبر)
 * و2340058134844 (مايو ← أكتوبر، من ماله الخاصّ فلا أثرَ لها في الربح).
 *
 *   npx tsx --conditions=react-server --env-file=.env scripts/repair-2026-12-24-nadec-owner-date.ts [--i-know-this-is-production]
 */
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { invoices, payments } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { isoDay } from "@/lib/riyadh-time";
import { followInvoice } from "@/services/payment.service";
import { loadPnl } from "@/services/profit.service";
import { writeAllowed } from "./lib/guard-write";

const OWNER = "04c5e101-08a2-434e-8817-b6c3f518ad2c";
const PAYMENT = "323c22fd-768a-4023-b8a9-1be2cc24e5ba";
const NUMBER = "2302070019971";
const [WRONG, RIGHT, MINOR] = ["2026-03-12", "2026-12-03", 156_98];
class DryRun extends Error {}

async function main(): Promise<void> {
  const write = writeAllowed();
  console.log(`المضيف: ${new URL(process.env.DATABASE_URL ?? "postgres://?").host} · ${write ? "كتابة" : "قراءة وحدها"}`);
  try {
    await db.transaction(async (t) => {
      const [p] = await t.select().from(payments).where(eq(payments.id, PAYMENT)).for("update");
      const [inv] = await t.select().from(invoices).where(eq(invoices.invoiceNumber, NUMBER));
      if (!p || !inv || p.method !== "OWNER_ACCOUNT" || p.amountMinor !== MINOR || isoDay(inv.invoiceDate) !== RIGHT) {
        throw new Error("تغيّر القيدُ منذ فُحص — توقّف النصّ ولم يُكتب شيء");
      }
      if (isoDay(p.paidAt) === RIGHT) return console.log("صُحّح من قبل — لا شيء يُكتب");
      const before = (await loadPnl("2026-12", t));
      const moved = await followInvoice(t, {
        invoiceId: inv.id, from: new Date(`${WRONG}T00:00:00Z`), to: inv.invoiceDate, periodMonth: inv.periodMonth, supplierId: inv.supplierId,
      });
      if (moved.length !== 1 || moved[0] !== PAYMENT) throw new Error("لم ينتقل السداد المقصود وحده — لم يُكتب شيء");
      const after = (await loadPnl("2026-12", t));
      console.log("ربح ديسمبر قبل ← بعد:", JSON.stringify([before, after].map((x) => x.pnl.profitMinor)));
      await recordAudit({
        actorId: OWNER, action: "FIELD_CORRECTED", entityType: "payment", entityId: PAYMENT,
        before: { يوم_السداد: WRONG, شهره: p.appliesToMonth },
        after: { يوم_السداد: RIGHT, شهره: inv.periodMonth, الفاتورة: NUMBER, السبب: "سدادٌ دفعه المالك بنفسه يتبع تاريخ فاتورته المصحَّح (بإذن أحمد، نفّذه Claude)" },
      }, t);
      if (!write) throw new DryRun();
    });
  } catch (e) {
    if (!(e instanceof DryRun)) throw e;
    console.log("تجربة: أُلغي كلُّ شيء");
  }
}

main().then(() => process.exit(0), (e: unknown) => { console.error(e); process.exit(1); });
