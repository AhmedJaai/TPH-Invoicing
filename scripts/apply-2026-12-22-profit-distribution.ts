/**
 * توزيعُ الأرباح (أحمد، ٢٢ ديسمبر ٢٠٢٦): حوالةُ ١٣ ديسمبر (١٥٬٠٠٠) أوّلُ توزيعٍ من مئة ألف، والباقي ٨٥٬٠٠٠
 * يخرج لاحقاً بلا موعدٍ بعد. فتخرج الحوالةُ من مصروفات الشهر ويُعلَن التوزيع. تشغيلُه مرّتين يُعطي نتيجةً واحدة.
 *
 *   npx tsx --env-file=.env --conditions=react-server scripts/apply-2026-12-22-profit-distribution.ts [--i-know-this-is-production]
 */
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { bankTransactions, users } from "@/db/schema";
import { loadDividends, saveDistribution, setTransferDividend } from "@/services/dividend.service";
import { writeAllowed } from "./lib/guard-write";

const DAY = "2026-12-13";
const TRANSFER_MINOR = 1_500_000;
const TOTAL_MINOR = 10_000_000;

async function main() {
  const apply = writeAllowed();
  const found = await db.select({ id: bankTransactions.id, category: bankTransactions.category }).from(bankTransactions).where(and(
    eq(bankTransactions.direction, "DEBIT"), eq(bankTransactions.amountMinor, TRANSFER_MINOR),
    sql`to_char(${bankTransactions.valueDate} at time zone 'Asia/Riyadh', 'YYYY-MM-DD') = ${DAY}`,
    sql`${bankTransactions.category}::text in ('PERSONAL', 'DIVIDEND')`,
  ));
  if (found.length !== 1) throw new Error(`توقّعتُ حوالةً واحدة إلى المالك، فوجدتُ ${found.length}`);
  const [owner] = await db.select({ id: users.id }).from(users).where(eq(users.role, "OWNER")).limit(1);
  if (!owner) throw new Error("لا مالكَ في المستخدمين");
  console.log(`الحوالة ${found[0].id}: ${found[0].category}`);
  if (!apply) return console.log("قراءةٌ فقط. أضِف --i-know-this-is-production للتطبيق.");
  await setTransferDividend(found[0].id, true, owner.id);
  await saveDistribution(null, { amountMinor: TOTAL_MINOR, declaredOn: DAY, dueOn: null, note: null }, owner.id);
  const v = await loadDividends();
  console.log(JSON.stringify({ paidMinor: v.paidMinor, leftMinor: v.leftMinor, distributions: v.distributions.length, suspects: v.suspects.length }));
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
