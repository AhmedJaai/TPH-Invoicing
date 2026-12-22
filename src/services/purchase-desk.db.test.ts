import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { alertResolutions, auditLogs, employees, purchaseAlertStates, users } from "@/db/schema";
import { answerPurchaseAlert, hasPurchaseReceiver, loadPurchaseAlertStates, loadSettledPaperKeys, markPurchaseAlertsSeen, sendBackPurchaseAlert } from "./purchase-desk.service";
import { caught, pgErrorOf, withRollback } from "@/test/db";
import type { Tx } from "./types";

/** تنبيهاتُ المشتريات عند مسؤولها (131): من يستلمها، وجوابُه، ومتى وصله الجديد. */
const ID = "NOT_IN_FOODICS/foodics-purchase:inv-dbtest";

async function employee(tx: Tx, over: Partial<typeof employees.$inferInsert> = {}) {
  const [e] = await tx.insert(employees).values({ name: "موظّف تجربة", kind: "MONTHLY", hiredOn: "2026-05-01", ...over }).returning({ id: employees.id, name: employees.name });
  return e;
}
const stateOf = async (tx: Tx) => (await loadPurchaseAlertStates(tx)).find((s) => s.alertId === ID);

describe("hasPurchaseReceiver", () => {
  it("مستلمٌ على رأس عمله ورابطُه قائم — وإلّا بقيت التنبيهاتُ عند صاحب المقهى", () =>
    withRollback(async (tx) => {
      await tx.update(employees).set({ invoicesSince: null });
      expect(await hasPurchaseReceiver("2026-12-22", tx)).toBe(false);
      const e = await employee(tx, { invoicesSince: new Date() });
      /* بلا رابطٍ لا يراها أحد */
      expect(await hasPurchaseReceiver("2026-12-22", tx)).toBe(false);
      await tx.update(employees).set({ checkinTokenHash: `h-${Math.random()}` }).where(eq(employees.id, e.id));
      expect(await hasPurchaseReceiver("2026-12-22", tx)).toBe(true);
      await tx.update(employees).set({ leftOn: "2026-12-21" }).where(eq(employees.id, e.id));
      expect(await hasPurchaseReceiver("2026-12-22", tx)).toBe(false);
    }));
});

describe("جوابُه وإعادتُه", () => {
  it("يُحفظ بمن أجاب وسببه وفي السجلّ، ويُتراجع عنه، ويعيده صاحبُ المقهى", () =>
    withRollback(async (tx) => {
      const e = await employee(tx);
      const [u] = await tx.insert(users).values({ email: `t-${Math.random()}@test.local` }).returning({ id: users.id });
      const answer = (a: "DONE" | "RETURNED" | null, note: string | null) => answerPurchaseAlert({ alertId: ID, title: "مخبز · 1", employee: e, answer: a, note }, tx);
      await answer("RETURNED", "ليست لنا");
      expect(await stateOf(tx)).toMatchObject({ answer: "RETURNED", note: "ليست لنا", answeredBy: "موظّف تجربة" });
      await answer(null, null);
      expect(await stateOf(tx)).toMatchObject({ answer: null, note: null, answeredOn: null });
      await answer("DONE", null);
      await sendBackPurchaseAlert(ID, "مخبز · 1", u.id, tx);
      expect(await stateOf(tx)).toMatchObject({ answer: null, answeredBy: null });
      const logs = await tx.select({ action: auditLogs.action }).from(auditLogs).where(eq(auditLogs.entityId, ID));
      expect(logs.map((l) => l.action).sort()).toEqual([...Array(3).fill("TEAM_PURCHASE_ALERT_ANSWERED"), "TEAM_PURCHASE_ALERT_SENT_BACK"]);
    }));

  it("القاعدةُ ترفض إعادةً بلا سبب وجواباً بلا وقته", () =>
    withRollback(async (tx) => {
      const bad = (v: Partial<typeof purchaseAlertStates.$inferInsert>) => caught(tx.transaction((t) => t.insert(purchaseAlertStates).values({ alertId: ID, ...v })));
      expect(pgErrorOf(await bad({ answer: "RETURNED", note: " ", answeredAt: new Date() }))?.message).toContain("purchase_alert_states_note_check");
      expect(pgErrorOf(await bad({ answer: "DONE" }))?.message).toContain("purchase_alert_states_answered_check");
      expect(pgErrorOf(await bad({ alertId: "بلا نوع" }))?.message).toContain("purchase_alert_states_id_check");
    }));
});

describe("loadSettledPaperKeys", () => {
  it("«محلول» على ورقةٍ ناقصة يُخرجها — والمؤجَّلُ إلى يومه، ولا يُقرأ قرارُ نوعٍ آخر", () =>
    withRollback(async (tx) => {
      const [u] = await tx.insert(users).values({ email: `t-${Math.random()}@test.local` }).returning({ id: users.id });
      await tx.insert(alertResolutions).values([
        { key: "no-file:dbtest-1", decision: "DISMISSED", userId: u.id },
        { key: "proforma:dbtest-2", decision: "SNOOZED:2026-12-25", userId: u.id },
        { key: "foodics-card:dbtest-3", decision: "DISMISSED", userId: u.id },
      ]);
      const mine = async (day: string) => [...await loadSettledPaperKeys(day, tx)].filter((k) => k.includes("dbtest")).sort();
      expect(await mine("2026-12-22")).toEqual(["no-file:dbtest-1", "proforma:dbtest-2"]);
      expect(await mine("2026-12-26")).toEqual(["no-file:dbtest-1"]);
    }));
});

describe("markPurchaseAlertsSeen", () => {
  it("الجديدُ وحده يُعدّ — وتشغيلٌ ثانٍ لا يرنّ به مرّةً أخرى", () =>
    withRollback(async (tx) => {
      expect(await markPurchaseAlertsSeen([], tx)).toBe(0);
      expect(await markPurchaseAlertsSeen([ID], tx)).toBe(1);
      expect(await markPurchaseAlertsSeen([ID, `${ID}2`], tx)).toBe(1);
      expect(await markPurchaseAlertsSeen([ID, `${ID}2`], tx)).toBe(0);
    }));
});
