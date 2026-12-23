import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { caught, withRollback } from "@/test/db";
import { posProducts, salesSources } from "@/db/schema";
import { checkAbsences, computeAbsences, loadAbsences } from "./absence.service";
import { recordDailyCheck } from "./daily-checks.service";
import type { Tx } from "./types";

/**
 * مقهىً في سنةٍ لا بياناتَ فيها: مئةُ طلبٍ في كلّ يومٍ أربعين يوماً. اللاتيه في كلّ عاشر طلب، باردُه وحارّه
 * بالتناوب، ثمّ لا يُباع في آخر أربعة أيّام. ومعه قهوةٌ في كلّ طلب.
 */
async function cafe(tx: Tx) {
  const [src] = await tx.insert(salesSources).values({ name: "اختبار الغياب" }).returning({ id: salesSources.id });
  const names = ["Coffee", "Hot Latte", "Iced Latte"];
  const pos = await tx.insert(posProducts).values(names.map((name) => ({ sourceId: src.id, externalId: `dbtest-${name}`, name }))).returning({ id: posProducts.id, name: posProducts.name });
  const idOf = (n: string) => pos.find((p) => p.name === n)!.id;
  await tx.execute(sql`
    insert into sales (id, source_id, external_id, sold_at, business_date, gross_minor, net_minor)
    select 'abs-' || d || '-' || i, ${src.id}, 'abs-' || d || '-' || i,
           ((date '2099-05-01' + d) + time '10:00') at time zone 'Asia/Riyadh' + i * interval '9 minutes', date '2099-05-01' + d, 2000, 2000
      from generate_series(0, 39) d, generate_series(0, 99) i`);
  const line = (description: string, posId: string, where: ReturnType<typeof sql>, flag: "SOLD" | "STAFF" | "VOID" | "MODIFIER" = "SOLD") => tx.execute(sql`
    insert into sale_lines (id, sale_id, pos_product_id, description, quantity, unit_price_minor, line_total_minor, is_complimentary, is_void, is_modifier)
    select gen_random_uuid()::text, 'abs-' || d || '-' || i, ${posId}, ${description}, 1, 2000, 2000, ${flag === "STAFF"}, ${flag === "VOID"}, ${flag === "MODIFIER"}
      from generate_series(0, 39) d, generate_series(0, 99) i where ${where}`);
  await line("Coffee", idOf("Coffee"), sql`true`);
  await line("Hot Latte", idOf("Hot Latte"), sql`d < 36 and i % 20 = 0`);
  await line("Iced Latte", idOf("Iced Latte"), sql`d < 36 and i % 20 = 10`);
  return { line, latte: idOf("Hot Latte") };
}
const TODAY = "2099-06-10";

describe("ما غاب عن البيع — من جداول البيع", () => {
  it("الحارُّ والبارد صنفٌ واحد، والغيابُ بيوم آخر بيعٍ له؛ والملغيُّ والإضافةُ لا يُعدّان بيعاً", () =>
    withRollback(async (tx) => {
      const { line, latte } = await cafe(tx);
      await line("Hot Latte", latte, sql`d = 38 and i = 5`, "VOID");
      await line("Hot Latte", latte, sql`d = 38 and i = 6`, "MODIFIER");
      const v = (await computeAbsences(tx, TODAY))!;
      expect(v.asOf).toBe("2099-06-09");
      expect(v.now).toHaveLength(1);
      expect(v.now[0]).toMatchObject({ key: "latte", name: "Latte", lastDay: "2099-06-05", backAt: null, orders: 409 });
      expect(v.now[0].missedMilli).toBeGreaterThan(36_000);
      expect(v.now[0].missedMilli).toBeLessThan(46_000);
    }));

  it("صُنع لموظّفٍ في آخر الأيّام: موجودٌ لا غائب", () =>
    withRollback(async (tx) => {
      const { line, latte } = await cafe(tx);
      await line("Hot Latte", latte, sql`d in (36, 37, 38, 39) and i = 50`, "STAFF");
      expect((await computeAbsences(tx, TODAY))!.now).toEqual([]);
    }));

  it("يُحفظ صفّاً ويُقرأ كما هو، والقديمُ وما لا يُفهم «لا يُعرف»", () =>
    withRollback(async (tx) => {
      await cafe(tx);
      await tx.execute(sql`delete from daily_checks where kind = 'ABSENT'`);
      expect(await loadAbsences(new Date(), tx)).toBeNull();
      const view = await computeAbsences(tx, TODAY);
      await recordDailyCheck("ABSENT", { view }, tx);
      expect(await loadAbsences(new Date(), tx)).toEqual(view);
      expect(await loadAbsences(new Date(Date.now() + 40 * 3_600_000), tx)).toBeNull();
      await recordDailyCheck("ABSENT", { view: { now: "؟" } }, tx);
      await tx.execute(sql`update daily_checks set checked_at = now() + interval '1 minute' where kind = 'ABSENT' and payload->'view'->>'now' = '؟'`);
      expect(await loadAbsences(new Date(), tx)).toBeNull();
    }));

  it("بلا مبيعاتٍ كافية يُحفظ «لا يُعرف»، ولا يُسقط المهمّة", () =>
    withRollback(async (tx) => {
      await tx.execute(sql`delete from daily_checks where kind = 'ABSENT'`);
      await tx.execute(sql`delete from sales`);
      expect(await checkAbsences(tx)).toEqual([]);
      expect(await loadAbsences(new Date(), tx)).toBeNull();
    }));

  it("القيدُ يقبل الفحصَ الجديد ويردّ ما عداه", () =>
    withRollback(async (tx) => {
      expect(await caught(tx.execute(sql`insert into daily_checks (id, kind, payload) values ('dbtest-x', 'ANYTHING', '{}')`))).toBeTruthy();
    }));
});
