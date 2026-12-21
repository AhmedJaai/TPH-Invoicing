import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { bankImports, bankTransactions, experiments, users } from "@/db/schema";
import { HEAVY_TEST_TIMEOUT, caught, pgErrorOf, withRollback } from "@/test/db";
import { createExperiment, decideExperiment, listExperiments, voidExperiment } from "./experiment.service";
import { loadTaxPaymentEvidence } from "./vat-return.service";
import type { Tx } from "./types";

async function someone(tx: Tx): Promise<string> {
  const [u] = await tx.insert(users).values({ email: `t-${Date.now()}-${Math.random()}@test.local` }).returning({ id: users.id });
  return u.id;
}

const offer = (over: Partial<Parameters<typeof createExperiment>[0]> = {}) => ({
  title: `عرض ${Math.random()}`, note: null, startedOn: "2026-11-01", endedOn: null, weekdays: [4, 5], hourFrom: 18, hourTo: 23, ...over,
});

describe("التجارب — تُسجَّل مرّةً وتُحسَم وتُلغى بلا حذف", () => {
  it("الضغطُ مرّتين تجربةٌ واحدة، والملغاةُ تخرج من القائمة وصفُّها باقٍ", () =>
    withRollback(async (tx) => {
      const me = await someone(tx);
      const e = offer();
      const id = await createExperiment(e, me, tx);
      expect(await createExperiment(e, me, tx)).toBe(id);
      await decideExperiment(id, "KEEP", me, "2026-12-01", tx);
      expect((await listExperiments(tx)).find((x) => x.id === id)?.decision).toBe("KEEP");
      await voidExperiment(id, me, tx);
      expect((await listExperiments(tx)).some((x) => x.id === id)).toBe(false);
      const { rows } = await tx.execute<{ n: number }>(sql`select count(*)::int as n from experiments where id = ${id}`);
      expect(rows[0].n).toBe(1);
    }), HEAVY_TEST_TIMEOUT);

  it("والقاعدةُ نفسها ترفض نهايةً قبل البداية وساعةً بلا أختها (١٢٦)", () =>
    withRollback(async (tx) => {
      const insert = (v: Record<string, unknown>) => caught(tx.transaction(async (sp) => {
        await sp.insert(experiments).values({ title: "فحص", startedOn: "2026-11-10", weekdays: [], ...v } as typeof experiments.$inferInsert);
      }));
      expect(pgErrorOf(await insert({ endedOn: "2026-11-01" }))?.code).toBe("23514");
      expect(pgErrorOf(await insert({ hourFrom: 5 }))?.code).toBe("23514");
    }));
});

describe("ربعٌ سُدّدت ضريبتُه لا يُعَدّ مستحقّاً", () => {
  it("السدادُ بعد نهاية الربع دليلُه، وما قبلها أو بعد مهلته ليس له", () =>
    withRollback(async (tx) => {
      const q2 = { kind: "quarter", year: 2031, quarter: 2 } as const;
      const [imp] = await tx.insert(bankImports).values({ fileName: "t.xlsx" }).returning({ id: bankImports.id });
      const pay = (day: string, amountMinor: number) => tx.insert(bankTransactions).values({
        bankImportId: imp.id, valueDate: new Date(`${day}T09:00:00Z`), direction: "DEBIT", amountMinor,
        description: "Zakat, Tax and Customs Authority",
      });
      expect(await loadTaxPaymentEvidence(q2, tx)).toBeNull();
      await pay("2031-06-30", 5_00);
      expect(await loadTaxPaymentEvidence(q2, tx)).toBeNull();
      await pay("2031-07-30", 14_209_32);
      expect(await loadTaxPaymentEvidence(q2, tx)).toEqual({ day: "2031-07-30", amountMinor: 14_209_32 });
      expect(await loadTaxPaymentEvidence({ ...q2, quarter: 3 }, tx)).toBeNull();
    }));
});
