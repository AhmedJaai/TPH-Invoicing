import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { bankImports, bankTransactions, expenses, financeDeclarations, monthCloses, users } from "@/db/schema";
import { createDeclaration, DeclarationRefused, loadLivePnl, voidDeclaration } from "./profit.service";
import { MonthClosedError } from "./validation.service";
import { caught, pgErrorOf, withRollback } from "@/test/db";
import type { Tx } from "./types";

/**
 * «ما لا يظهر في الكشف» يغيّر قائمةَ دخل كلّ شهرٍ يغطّيه — فالشهرُ المقفل لا يُكتب فيه من هنا.
 * كان يُضاف نقدٌ على سبتمبر المقفل فيتغيّر ربحُه بعد ختمه.
 */
async function someone(tx: Tx): Promise<string> {
  const [u] = await tx.insert(users).values({ email: `t-${Date.now()}-${Math.random()}@test.local` }).returning({ id: users.id });
  return u.id;
}

const cash = (fromMonth: string, toMonth: string) => ({
  kind: "OFF_BOOK" as const, category: "OTHER" as const, label: "مشتريات نقداً", amountMinor: 500_00,
  fromMonth, toMonth, bankTransactionId: null, note: null,
});

describe("finance declarations — الشهر المقفل", () => {
  it("لا يُضاف على شهرٍ مقفل ولا على مدّةٍ فيها شهرٌ مقفل، ويُضاف على المفتوح", () =>
    withRollback(async (tx) => {
      const me = await someone(tx);
      await tx.insert(monthCloses).values({ month: "2026-09", status: "CLOSED" });
      expect(await caught(createDeclaration(cash("2026-09", "2026-09"), me, tx))).toBeInstanceOf(MonthClosedError);
      expect(await caught(createDeclaration(cash("2026-08", "2026-10"), me, tx))).toBeInstanceOf(MonthClosedError);
      expect(typeof (await createDeclaration(cash("2026-10", "2026-10"), me, tx))).toBe("string");
    }));

  it("ولا يُسحب ما يغطّي شهراً أُقفل بعد إضافته", () =>
    withRollback(async (tx) => {
      const me = await someone(tx);
      const id = await createDeclaration(cash("2026-10", "2026-10"), me, tx);
      await tx.insert(monthCloses).values({ month: "2026-10", status: "CLOSED" });
      expect(await caught(voidDeclaration(id, me, tx))).toBeInstanceOf(MonthClosedError);
    }));

  it("والقاعدةُ نفسها ترفض الإدراجَ بلا الخدمة (٠٩٦)", () =>
    withRollback(async (tx) => {
      await tx.insert(monthCloses).values({ month: "2099-05", status: "CLOSED" });
      const e = pgErrorOf(await caught(tx.transaction(async (sp) => {
        await sp.insert(financeDeclarations).values({ kind: "OFF_BOOK", category: "OTHER", label: "نقد", amountMinor: 100, fromMonth: "2099-04", toMonth: "2099-06" });
      })));
      expect(e?.code).toBe("P0001");
      expect(e?.message).toMatch(/مقفل/);
    }));

  it("التوزيعُ بالأيّام يُحفظ بيومَيه وشهرَيه منهما — والقاعدةُ لا تقبل الأيّام لغير التوزيع (116)", () =>
    withRollback(async (tx) => {
      const me = await someone(tx);
      const [imp] = await tx.insert(bankImports).values({ fileName: `rent-${Math.random()}.xlsx` }).returning({ id: bankImports.id });
      const [rent] = await tx.insert(bankTransactions).values({
        bankImportId: imp.id, valueDate: new Date("2099-08-10T00:00:00Z"), amountMinor: 47_500_00, direction: "DEBIT", category: "RENT",
      }).returning({ id: bankTransactions.id });
      const id = await createDeclaration({
        kind: "SPREAD", category: "RENT", label: "إيجار", amountMinor: 0,
        /* شهران خاطئان من المتصفّح: يُشتقّان من اليومين */
        fromMonth: "2099-01", toMonth: "2099-01", fromDay: "2099-08-10", toDay: "2100-02-09",
        bankTransactionId: rent.id, note: null,
      }, me, tx);
      const [row] = await tx.select().from(financeDeclarations).where(eq(financeDeclarations.id, id));
      expect([row.fromMonth, row.toMonth, row.fromDay, row.toDay, row.amountMinor]).toEqual(["2099-08", "2100-02", "2099-08-10", "2100-02-09", 47_500_00]);

      const e = pgErrorOf(await caught(tx.transaction(async (sp) => {
        await sp.insert(financeDeclarations).values({ kind: "OFF_BOOK", category: "OTHER", label: "نقد", amountMinor: 100, fromMonth: "2099-04", toMonth: "2099-04", fromDay: "2099-04-01", toDay: "2099-04-30" });
      })));
      expect(e?.code).toBe("23514");
    }));
});

/*
  الكهرباءُ تُدفع بعد شهرها: دفعةُ ٩ نوفمبر استهلاكُ أكتوبر (أحمد، ٦ ديسمبر ٢٠٢٦). تُنسب إلى
  شهرها بإقرارٍ على حركتها، فتدخل ربحَه وتخرج من ربح شهر دفعها.
*/
async function paidBill(tx: Tx, day: string, category: "UTILITY" | "RENT" = "UTILITY"): Promise<string> {
  const [imp] = await tx.insert(bankImports).values({ fileName: `bill-${Math.random()}.xlsx` }).returning({ id: bankImports.id });
  const [bank] = await tx.insert(bankTransactions).values({
    bankImportId: imp.id, valueDate: new Date(`${day}T00:00:00Z`), amountMinor: 1920_24, direction: "DEBIT", category,
    description: "Saudi Energy رقم السداد30151604771 هاتف الأهلي",
  }).returning({ id: bankTransactions.id });
  await tx.insert(expenses).values({
    periodMonth: day.slice(0, 7), occurredOn: day, category, label: "Saudi Energy", amountMinor: 1920_24, source: "BANK", bankTransactionId: bank.id,
  });
  return bank.id;
}

const belongsTo = (bankTransactionId: string, month: string, category: "UTILITY" | "RENT" = "UTILITY") => ({
  kind: "SPREAD" as const, category, label: "كهرباء", amountMinor: 0, fromMonth: month, toMonth: month, bankTransactionId, note: null,
});

describe("دفعةُ مرفقٍ تُنسب إلى شهرٍ سبق دفعَها", () => {
  const utility = async (tx: Tx, month: string) =>
    (await loadLivePnl(month, tx)).pnl.opexByCategory.find((o) => o.category === "UTILITY")?.amountMinor ?? 0;

  it("تدخل ربحَ شهرها وتخرج من ربح شهر دفعها، وسحبُها يعيدها", () =>
    withRollback(async (tx) => {
      const me = await someone(tx);
      const bank = await paidBill(tx, "2099-11-09");
      const id = await createDeclaration(belongsTo(bank, "2099-10"), me, tx);
      expect([await utility(tx, "2099-10"), await utility(tx, "2099-11")]).toEqual([1920_24, 0]);
      await voidDeclaration(id, me, tx);
      expect([await utility(tx, "2099-10"), await utility(tx, "2099-11")]).toEqual([0, 1920_24]);
    }));

  it("شهرُ الدفع المقفل لا يتغيّر من هذا الباب — لا بالإضافة ولا بالسحب ولا من القاعدة", () =>
    withRollback(async (tx) => {
      const me = await someone(tx);
      const bank = await paidBill(tx, "2099-11-09");
      const other = await paidBill(tx, "2099-11-10");
      const id = await createDeclaration(belongsTo(other, "2099-10"), me, tx);
      await tx.insert(monthCloses).values({ month: "2099-11", status: "CLOSED" });
      expect(await caught(createDeclaration(belongsTo(bank, "2099-10"), me, tx))).toBeInstanceOf(MonthClosedError);
      expect(await caught(voidDeclaration(id, me, tx))).toBeInstanceOf(MonthClosedError);
      const e = pgErrorOf(await caught(tx.transaction(async (sp) => {
        await sp.insert(financeDeclarations).values({ kind: "SPREAD", category: "UTILITY", label: "كهرباء", amountMinor: 1920_24, fromMonth: "2099-10", toMonth: "2099-10", bankTransactionId: bank });
      })));
      expect(e?.code).toBe("P0001");
      expect(e?.message).toMatch(/مقفل/);
    }));

  it("والإيجارُ لا يُنسب إلى ما قبل دفعه — يُدفع مقدّماً", () =>
    withRollback(async (tx) => {
      const me = await someone(tx);
      const rent = await paidBill(tx, "2099-11-09", "RENT");
      expect(await caught(createDeclaration(belongsTo(rent, "2099-10", "RENT"), me, tx))).toBeInstanceOf(DeclarationRefused);
    }));
});
