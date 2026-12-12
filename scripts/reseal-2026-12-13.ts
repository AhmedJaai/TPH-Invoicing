/**
 * إعادةُ إقفال أكتوبر ٢٠٢٦ — بعد أن صُحّح يومُ بيع تسوية الشبكة في الإقرار (`9f99ebd8`).
 *
 * ختمُ أكتوبر (٦ ديسمبر) حُسب بيوم الوصول: ضريبةُ المخرجات ١٨٬٩٦٨٫٤٢. ثمّ صار الإقرارُ بيوم البيع
 * (#36 ثمّ `batchSaleDay`)، فقال فحصُ الصباح «أرقامُ شهرٍ مقفل تغيّرت». والتغييرُ صحيحٌ (قِيس على
 * فودكس: −٠٫٠٥٪)، فيُفتح الشهرُ ويُقفَل من جديد كما يقول البندُ نفسُه — بالمسار نفسه الذي في
 * `/api/month-close`: فتحٌ، ثمّ قيدُ المصروفات، ثمّ إقفالٌ بشهادته، ثمّ تجميدُ الربح، ثمّ الختم.
 *
 * يرفض إن تغيّر في الشهر غيرُ ضريبة المخرجات، أو كان فيه مانعُ إقفال. وبلا العلم يقرأ ولا يكتب.
 *   npx tsx --env-file=.env scripts/reseal-2026-12-13.ts [--i-know-this-is-production]
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { monthCloses } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { buildMonthClose } from "@/lib/month-close";
import { gatherMonthFacts } from "@/lib/month-close-facts";
import { checkSealedMonths, sealMonth } from "@/services/month-seal.service";
import { lockMonthForClose } from "@/services/month-guard";
import { deriveExpensesFromBank } from "@/services/expense.service";
import { freezePnl } from "@/services/profit.service";
import { writeAllowed } from "./lib/guard-write";

const OWNER = "04c5e101-08a2-434e-8817-b6c3f518ad2c";
const MONTH = "2026-10";
const EXPECTED = "ضريبة المخرجات";
const WHY = "ختمُ أكتوبر حُسب بيوم وصول تسوية الشبكة؛ والإقرارُ صار بيوم البيع (تاريخُ الدفعة − يوم)، فضريبةُ المخرجات ١٨٬٩٦٨٫٤٢ ← ٢٠٬٣٤١٫٨٦ بلا تغيّر في بيانات الشهر. أعيد الإقفال بطلب أحمد، ١٣ ديسمبر ٢٠٢٦ (نفّذه Claude)";

async function main() {
  console.log("المضيف:", new URL(process.env.DATABASE_URL ?? "postgres://?").host);

  const [existing] = await db.select().from(monthCloses).where(eq(monthCloses.month, MONTH)).limit(1);
  if (!existing || existing.status !== "CLOSED") { console.error(`${MONTH} ليس مقفلاً — لا شيء يُعاد.`); process.exit(1); }

  const before = await checkSealedMonths();
  const mine = before.findings.filter((f) => f.month === MONTH);
  for (const f of mine) console.log(`قبل: ${f.month} · ${f.figure} · ${f.sealedMinor} → ${f.nowMinor}`);
  const stray = before.findings.filter((f) => f.month !== MONTH || f.figure !== EXPECTED);
  if (mine.length === 0) { console.log("لا فرقَ في أكتوبر — لا شيء يُختم."); return; }
  if (stray.length > 0) { console.error("تغيّر غيرُ ضريبة مخرجات أكتوبر — لا يُختم بلا نظر:", stray); process.exit(1); }

  const facts = await gatherMonthFacts(MONTH);
  const report = buildMonthClose(facts);
  console.log(`الإقفال: يُقفَل=${report.canClose} · موانع=${report.blockers.length} · تنبيهات=${report.warnings.length}`);
  for (const b of report.blockers) console.log(`  مانع: ${b.label} — ${b.detail}`);
  for (const w of report.warnings) console.log(`  تنبيه: ${w.label} — ${w.detail}`);
  if (!report.canClose) { console.error("في الشهر مانعُ إقفال — لا يُفتح ثمّ يبقى مفتوحاً."); process.exit(1); }

  if (!writeAllowed()) { console.log(`تجربة: يُعاد إقفالُ ${MONTH}. أضف --i-know-this-is-production للكتابة.`); return; }

  /* ١ — الفتح، كما في المسار: بمعاملةٍ وبشرط أنّه ما زال مقفلاً */
  const reopened = await db.transaction(async (t) => {
    await lockMonthForClose(t, MONTH);
    const rows = await t.update(monthCloses)
      .set({ status: "OPEN", closedAt: null, closedById: null })
      .where(and(eq(monthCloses.id, existing.id), eq(monthCloses.status, "CLOSED")))
      .returning({ id: monthCloses.id });
    if (rows.length === 0) return false;
    await recordAudit({
      actorId: OWNER, action: "MONTH_REOPENED", entityType: "month_close", entityId: MONTH,
      before: { الحالة: "CLOSED" }, after: { الحالة: "OPEN", السبب: WHY, ملاحظة: "أعيد فتح الشهر" },
    }, t);
    return true;
  });
  if (!reopened) { console.error("فُتح الشهرُ من مكانٍ آخر — لا شيء يُكتب."); process.exit(1); }
  console.log("فُتح الشهر");

  /* ٢ — مصروفاتُ الكشف تُقيَّد والشهرُ مفتوح (يتخطّى الاشتقاقُ المقفل) */
  await deriveExpensesFromBank(OWNER);

  /* ٣ — الإقفالُ بشهادته */
  const report2 = buildMonthClose(await gatherMonthFacts(MONTH));
  if (!report2.canClose) {
    console.error("بعد الفتح ظهر مانعُ إقفال — الشهرُ مفتوحٌ الآن، فأقفله من «إقفال الشهر»:", report2.blockers.map((b) => b.detail));
    process.exit(2);
  }
  const checklist = {
    بنود: report2.items.map((i) => ({ البند: i.label, الحالة: i.state, التفصيل: i.detail })),
    تنبيهات_أُقرَّت: report2.warnings.length,
    ملاحظة: WHY,
  };
  await db.transaction(async (t) => {
    await lockMonthForClose(t, MONTH);
    const rows = await t.insert(monthCloses).values({ month: MONTH, status: "CLOSED", checklist: checklist as never, closedById: OWNER, closedAt: new Date() })
      .onConflictDoUpdate({
        target: monthCloses.month,
        set: { status: "CLOSED", checklist: checklist as never, closedById: OWNER, closedAt: new Date() },
        setWhere: sql`${monthCloses.status} <> 'CLOSED'`,
      }).returning({ id: monthCloses.id });
    if (rows.length === 0) throw new Error("الشهر مقفل من قبل");
    await recordAudit({ actorId: OWNER, action: "MONTH_CLOSED", entityType: "month_close", entityId: MONTH, after: { ...checklist, حقائق: facts, السبب: WHY } }, t);
  });
  console.log("أُقفل الشهر");

  /* ٤ — تجميدُ الربح ثمّ الختم، كما في المسار */
  await freezePnl(MONTH, OWNER);
  console.log("جُمّد تقرير الربح");
  const id = await sealMonth(MONTH, { actorId: OWNER, origin: "CLOSE" });
  console.log(`خُتم ${MONTH} من جديد (${id})`);

  const after = await checkSealedMonths();
  console.log(`بعد: ${after.findings.length} فرق في ${after.months} أشهر مختومة`);
  for (const f of after.findings) console.log(`  ${f.month} · ${f.figure} · ${f.sealedMinor} → ${f.nowMinor}`);
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
