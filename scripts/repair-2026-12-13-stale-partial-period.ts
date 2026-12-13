/**
 * فترةُ تسويةٍ قديمة كُتبت «من ١ إلى آخر الشهر» لكشفٍ مقطوعٍ في أوّله (٣ ديسمبر ٢٠٢٦: ١–٣١ ديسمبر وختاميُّها
 * رصيدُ ٢ ديسمبر)، قبل أن يصير الاستيرادُ يحفظ **أيّامَ الكشف** لا الشهر (`monthBalancesFromStatement`). فلمّا
 * جاء كشفُ ١٢ ديسمبر بفترته الصحيحة (١–١١) اختار القارئُ الأقدمَ لأنّ نهايته أبعد، فقال «رصيد البنك أقلّ
 * بـ١٣٬٢٠٥٫٩٢» وهو مضبوطٌ بالهللة.
 *
 * يجد كلَّ فترةٍ غيرِ مراجَعةٍ نهايتُها بعد آخر حركةٍ لها **وبعدها فترةٌ بالبداية نفسها أقصر وأحدث**، ويبحث
 * عن اليوم الذي تصدق عنده المعادلةُ (افتتاحي + حركاتُ الفترة حتّى اليوم = ختامي) فينقل إليه نهايتَها.
 * لا يحذف شيئاً ولا يمسّ رصيداً؛ ولا يكتب إن لم يجد يوماً واحداً تصدق عنده. والتشغيلُ الثاني لا يجد ما يصلح.
 *
 *   قراءةٌ:  npx tsx --env-file=.env scripts/repair-2026-12-13-stale-partial-period.ts
 *   كتابةٌ:  … --i-know-this-is-production
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { recordAudit } from "@/lib/audit";
import { writeAllowed } from "./lib/guard-write";

const OWNER = "04c5e101-08a2-434e-8817-b6c3f518ad2c";
const r2 = (m: number) => (m / 100).toFixed(2);

interface Stale { id: string; account: string; start: string; end: string; opening: number; closing: number; rows: number }

async function main() {
  const host = new URL(process.env.DATABASE_URL ?? "http://x").host;
  console.log("القاعدة:", host);

  const stale = (await db.execute<{ id: string; account: string; ps: string; pe: string; opening: string | number; closing: string | number; rows: number }>(sql`
    select a.id, a.bank_account_id as account, a.period_start as ps, a.period_end as pe,
           a.opening_balance_minor as opening, a.closing_balance_minor as closing, a.imported_count as rows
      from reconciliation_periods a
     where a.reviewed_by_id is null
       and a.opening_balance_minor is not null and a.closing_balance_minor is not null
       and exists (
         select 1 from reconciliation_periods b
          where b.bank_account_id = a.bank_account_id and b.period_start = a.period_start
            and b.period_end < a.period_end and b.created_at > a.created_at
            and b.imported_count >= a.imported_count)
  `)).rows.map<Stale>((r) => ({ id: r.id, account: r.account, start: r.ps, end: r.pe, opening: Number(r.opening), closing: Number(r.closing), rows: r.rows }));

  if (stale.length === 0) { console.log("لا فترةَ قديمةً مزاحِمة. لا شيء يُصلَح."); return; }

  for (const s of stale) {
    const days = (await db.execute<{ d: string; net: string | number }>(sql`
      select to_char(value_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD') as d,
             sum(case when direction = 'CREDIT' then amount_minor else -amount_minor end)::bigint as net
        from bank_transactions
       where bank_account_id = ${s.account}
         and (value_date at time zone 'Asia/Riyadh')::date between ${s.start}::date and ${s.end}::date
       group by 1 order by 1
    `)).rows;
    let run = s.opening;
    const hits: string[] = [];
    for (const d of days) {
      run += Number(d.net);
      if (run === s.closing) hits.push(d.d);
    }
    console.log(`\nفترة ${s.start} ← ${s.end} (${s.rows} حركة) افتتاحي ${r2(s.opening)} ختامي ${r2(s.closing)}`);
    console.log("  الأيام التي تصدق عندها المعادلة:", hits.join("، ") || "لا يوم");
    if (hits.length !== 1) { console.log("  ✕ لا يوم واحدٌ يصدق — لا يُمسّ."); continue; }
    const newEnd = hits[0];
    console.log(`  ← تُنقل نهايتُها إلى ${newEnd}`);
    if (!writeAllowed()) { console.log("  (قراءةٌ فقط — أعِد مع --i-know-this-is-production)"); continue; }
    await db.transaction(async (t) => {
      const upd = await t.execute(sql`
        update reconciliation_periods set period_end = ${newEnd}
         where id = ${s.id} and reviewed_by_id is null and period_end = ${s.end}
           and not exists (select 1 from reconciliation_periods x where x.bank_account_id = ${s.account} and x.period_start = ${s.start} and x.period_end = ${newEnd})
      `);
      if ((upd.rowCount ?? 0) !== 1) { console.log("  ✕ لم تتغيّر (تعارضٌ أو سبقها أحد)."); return; }
      await recordAudit({
        actorId: OWNER,
        action: "RECONCILIATION_PERIOD_FIXED",
        entityType: "reconciliation_period",
        entityId: s.id,
        before: { نهاية_الفترة: s.end },
        after: { نهاية_الفترة: newEnd, السبب: "فترةٌ قديمة كُتبت إلى آخر الشهر لكشفٍ مقطوع؛ ختاميُّها رصيدُ هذا اليوم (المعادلة تصدق عنده بالهللة)" },
      }, t);
      console.log("  ✓ نُقلت.");
    });
  }
}
main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
