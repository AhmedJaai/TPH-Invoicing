import { describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { bankImports, bankTransactions, monthCloses, profitDistributions, users } from "@/db/schema";
import { HEAVY_TEST_TIMEOUT, caught, day, pgErrorOf, withRollback } from "@/test/db";
import { linkAnnouncedDividends, loadDividends, markDistributionSent, saveDistribution, setTransferDividend, voidDistribution } from "./dividend.service";
import { addDays, todayInRiyadh } from "@/lib/riyadh-time";
import { loadPnl } from "./profit.service";
import { MonthClosedError } from "./validation.service";
import type { Tx } from "./types";

async function setup(tx: Tx, iso = "2099-03-10", amountMinor = 15_000_00) {
  const [u] = await tx.insert(users).values({ email: `t-${Date.now()}-${Math.random()}@test.local` }).returning({ id: users.id });
  const [imp] = await tx.insert(bankImports).values({ fileName: "t.xlsx" }).returning({ id: bankImports.id });
  const [t] = await tx.insert(bankTransactions).values({
    bankImportId: imp.id, valueDate: day(iso), direction: "DEBIT", amountMinor, category: "PERSONAL", matchStatus: "IGNORED",
  }).returning({ id: bankTransactions.id });
  return { me: u.id, tx: t.id };
}
/** ما تطرحه قائمةُ الدخل من هذه الحوالة، وما تذكره للعلم ولا تطرحه. */
const inPnl = async (tx: Tx, id: string) => {
  const v = await loadPnl("2099-03", tx);
  return {
    subtracted: v.opexRows.filter((r) => r.id.includes(id)).reduce((s, r) => s + r.amountMinor, 0),
    noted: v.pnl.lines.find((l) => l.id === "excluded-dividend")?.amountMinor ?? 0,
  };
};

describe("توزيع الأرباح في القاعدة", () => {
  it("الحوالةُ تخرج من المصروف وتُحسب من التوزيع، وتعود كما كانت بضغطة", () =>
    withRollback(async (tx) => {
      const { me, tx: id } = await setup(tx);
      expect(await inPnl(tx, id)).toEqual({ subtracted: 15_000_00, noted: 0 });

      await saveDistribution(null, { amountMinor: 100_000_00, declaredOn: "2099-03-10", dueOn: null, note: null }, me, tx);
      await setTransferDividend(id, true, me, tx);
      await setTransferDividend(id, true, me, tx);
      expect(await inPnl(tx, id)).toEqual({ subtracted: 0, noted: 15_000_00 });
      const mine = (await loadDividends(tx)).distributions.find((d) => d.declaredOn === "2099-03-10");
      expect(mine).toMatchObject({ paidMinor: 15_000_00, leftMinor: 85_000_00 });
      const { rows } = await tx.execute<{ n: number }>(sql`select count(*)::int as n from decision_history where bank_transaction_id = ${id}`);
      expect(rows[0].n).toBe(1);

      await setTransferDividend(id, false, me, tx);
      expect(await inPnl(tx, id)).toEqual({ subtracted: 15_000_00, noted: 0 });
    }), HEAVY_TEST_TIMEOUT);

  it("ضغطتان إعلانٌ واحد، والملغى يخرج وصفُّه باقٍ، وما يشبه الباقي يُسأل عنه", () =>
    withRollback(async (tx) => {
      const { me, tx: id } = await setup(tx, "2099-04-02", 60_000_00);
      const offer = { amountMinor: 100_000_00, declaredOn: "2099-04-01", dueOn: "2099-05-01", note: null };
      const first = await saveDistribution(null, offer, me, tx);
      expect(await saveDistribution(null, offer, me, tx)).toBe(first);
      expect((await loadDividends(tx)).suspects.map((s) => s.id)).toContain(id);
      await voidDistribution(first, me, tx);
      expect((await loadDividends(tx)).distributions.some((d) => d.id === first)).toBe(false);
      expect((await tx.select().from(profitDistributions).where(eq(profitDistributions.id, first))).length).toBe(1);
    }), HEAVY_TEST_TIMEOUT);

  it("والشهرُ المقفل لا يتغيّر ربحُه، والواردُ ليس توزيعاً", () =>
    withRollback(async (tx) => {
      const { me, tx: id } = await setup(tx, "2099-06-10");
      await tx.insert(monthCloses).values({ month: "2099-06", status: "CLOSED", closedById: me, closedAt: new Date() } as typeof monthCloses.$inferInsert);
      expect(await caught(tx.transaction((sp) => setTransferDividend(id, true, me, sp)))).toBeInstanceOf(MonthClosedError);
      const { tx: other } = await setup(tx, "2099-07-10");
      await tx.update(bankTransactions).set({ category: "OTHER_SALES", direction: "CREDIT" }).where(eq(bankTransactions.id, other));
      expect(String(await caught(tx.transaction((sp) => setTransferDividend(other, true, me, sp))))).toContain("الصادرة إليك");
    }), HEAVY_TEST_TIMEOUT);

  it("والقاعدةُ نفسُها ترفض مبلغاً صفراً وموعداً قبل بدايته (١٣٢)", () =>
    withRollback(async (tx) => {
      const insert = (v: Partial<typeof profitDistributions.$inferInsert>) => caught(tx.transaction(async (sp) => {
        await sp.insert(profitDistributions).values({ amountMinor: 1, declaredOn: "2099-01-10", ...v });
      }));
      expect(pgErrorOf(await insert({ amountMinor: 0 }))?.code).toBe("23514");
      expect(pgErrorOf(await insert({ dueOn: "2099-01-01" }))?.code).toBe("23514");
    }));

  it("«حوّلته اليوم» لا يُنشئ حركة، ويُربط بحوالته حين تصل، ومرّتان كمرّة", () =>
    withRollback(async (tx) => {
      const today = todayInRiyadh();
      const { me } = await setup(tx, today, 1_00);
      const dist = await saveDistribution(null, { amountMinor: 91_234_56, declaredOn: today, dueOn: null, note: null }, me, tx);
      const count = async () => (await tx.execute<{ n: number }>(sql`select count(*)::int as n from bank_transactions`)).rows[0].n;
      const before = await count();
      expect(await markDistributionSent(dist, today, me, tx)).toEqual({ linked: 0 });
      expect(await count()).toBe(before);
      expect((await tx.select().from(profitDistributions).where(eq(profitDistributions.id, dist)))[0].sentOn).toBe(today);

      const { tx: id } = await setup(tx, today, 91_234_56);
      expect(await linkAnnouncedDividends(me, tx)).toBe(1);
      expect((await tx.select().from(bankTransactions).where(eq(bankTransactions.id, id)))[0].category).toBe("DIVIDEND");
      expect(await linkAnnouncedDividends(me, tx)).toBe(0);
    }), HEAVY_TEST_TIMEOUT);

  it("ويومٌ لم يأتِ أو قبل الإعلان يُرفَض، والردُّ يعيده كما كان", () =>
    withRollback(async (tx) => {
      const today = todayInRiyadh();
      const { me } = await setup(tx, today, 1_00);
      const dist = await saveDistribution(null, { amountMinor: 50_000_00, declaredOn: today, dueOn: null, note: null }, me, tx);
      expect(String(await caught(tx.transaction((sp) => markDistributionSent(dist, addDays(today, 1), me, sp))))).toContain("لم يأتِ بعد");
      expect(String(await caught(tx.transaction((sp) => markDistributionSent(dist, addDays(today, -1), me, sp))))).toContain("التوزيع يبدأ في");
      await markDistributionSent(dist, today, me, tx);
      await markDistributionSent(dist, null, me, tx);
      expect((await tx.select().from(profitDistributions).where(eq(profitDistributions.id, dist)))[0].sentOn).toBeNull();
      const early = await caught(tx.transaction(async (sp) => { await sp.update(profitDistributions).set({ sentOn: "2000-01-01" }).where(eq(profitDistributions.id, dist)); }));
      expect(pgErrorOf(early)?.code).toBe("23514");
    }), HEAVY_TEST_TIMEOUT);
});
