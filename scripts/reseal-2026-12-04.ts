/**
 * إعادةُ ختم يونيو وأكتوبر ٢٠٢٦ — بعد نقل فاتورة نادك 2302070019971 من ١٢ مارس إلى ٣ ديسمبر.
 *
 * قُرئت «03-12-2026» يوماً وشهراً مقلوبين، فجلست في مارس غيرَ مسدَّدة: «عليك لنادك» في آخر
 * يونيو ٥٢٫٣٣ وفي آخر أكتوبر ١٠٤٫٦٦. نُقلت إلى يومها في ٣ ديسمبر (21:38)، فصار الحسابُ صفراً،
 * وقال فحصُ الصباح «أرقام شهر مقفل تغيّرت». التغييرُ صحيح، فيُختم الشهران من جديد — كما يقول
 * البندُ نفسُه — ولا يُمسّ غيرُ ذلك: لا تجميدُ ربحٍ ولا اشتقاقُ مصروفات (لم يتغيّر فيهما شيء).
 *
 * يرفض إن تغيّر في الشهرين غيرُ رقمَي نادك. وبلا العلم يقرأ ولا يكتب.
 *   npx tsx --env-file=.env scripts/reseal-2026-12-04.ts [--i-know-this-is-production]
 */
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { monthCloses } from "@/db/schema";
import { recordAudit } from "@/lib/audit";
import { checkSealedMonths, sealMonth } from "@/services/month-seal.service";
import { lockMonthForClose } from "@/services/month-guard";
import { writeAllowed } from "./lib/guard-write";

const OWNER = "04c5e101-08a2-434e-8817-b6c3f518ad2c";
const MONTHS = ["2026-06", "2026-10"] as const;
const NADEC = "نادك (حليب)";
const WHY = "فاتورة نادك 2302070019971 قُرئت ١٢ مارس وهي ٣ ديسمبر (يومٌ وشهرٌ مقلوبان)، فنُقلت إلى يومها؛ فسقط «عليك لنادك» من آخر يونيو (٥٢٫٣٣) وآخر أكتوبر (١٠٤٫٦٦). أعيد الختم بطلب أحمد، ٤ ديسمبر ٢٠٢٦";

const expected = (figure: string) => figure === "عليك للمورّدين في آخر الشهر" || figure === `عليك لـ«${NADEC}» في آخر الشهر`;

async function main() {
  console.log("المضيف:", new URL(process.env.DATABASE_URL ?? "postgres://?").host);
  const before = await checkSealedMonths();
  const mine = before.findings.filter((f) => (MONTHS as readonly string[]).includes(f.month));
  for (const f of mine) console.log(`قبل: ${f.month} · ${f.figure} · ${f.sealedMinor} → ${f.nowMinor}`);
  const stray = mine.filter((f) => !expected(f.figure));
  if (stray.length > 0) {
    console.error("تغيّر في الشهرين غيرُ رقمَي نادك — لا يُختم بلا نظر:", stray);
    process.exit(1);
  }
  const todo = MONTHS.filter((m) => mine.some((f) => f.month === m));
  if (todo.length === 0) { console.log("لا فرقَ في الشهرين — لا شيء يُختم."); return; }
  if (!writeAllowed()) { console.log(`تجربة: يُعاد ختمُ ${todo.join(" و")}. أضف --i-know-this-is-production للكتابة.`); return; }

  for (const month of todo) {
    await db.transaction(async (t) => {
      await lockMonthForClose(t, month);
      /* فتحٌ وإقفالٌ في لحظةٍ واحدة: يبقى الشهرُ مقفلاً، ويُبطل الإقفالُ الجديد ختمَه القديم */
      const rows = await t.update(monthCloses)
        .set({ closedAt: new Date(), closedById: OWNER })
        .where(and(eq(monthCloses.month, month), eq(monthCloses.status, "CLOSED")))
        .returning({ id: monthCloses.id });
      if (rows.length === 0) throw new Error(`${month} ليس مقفلاً`);
      await recordAudit({ actorId: OWNER, action: "MONTH_REOPENED", entityType: "month_close", entityId: month, before: { الحالة: "CLOSED" }, after: { الحالة: "OPEN", السبب: WHY, ملاحظة: "أعيد فتح الشهر لختم أرقامه من جديد" } }, t);
      await recordAudit({ actorId: OWNER, action: "MONTH_CLOSED", entityType: "month_close", entityId: month, after: { السبب: WHY, ملاحظة: "أعيد إقفاله وخُتمت أرقامه من جديد" } }, t);
      const id = await sealMonth(month, { actorId: OWNER, origin: "CLOSE" }, t);
      console.log(`خُتم ${month} من جديد (${id})`);
    });
  }

  const after = await checkSealedMonths();
  console.log(`بعد: ${after.findings.length} فرق في ${after.months} أشهر مختومة`);
  for (const f of after.findings) console.log(`  ${f.month} · ${f.figure} · ${f.sealedMinor} → ${f.nowMinor}`);
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
