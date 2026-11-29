import { describe, expect, it } from "vitest";
import { and, eq, isNull, sql } from "drizzle-orm";
import { auditLogs, bankImports, bankTransactions, users, vatCorrections, vatFilings } from "@/db/schema";
import { caught, day, pgErrorOf, withRollback } from "@/test/db";
import { parseVatPeriod, type VatQuarter } from "@/lib/vat-return";
import { fileVatReturn, loadVatReturn, VatChoiceRefused, voidVatFiling } from "./vat-return.service";
import { confirmDriftCorrection, loadCorrectionsPanel, recordManualCorrection, voidCorrection } from "./vat-correction.service";
import type { Tx } from "./types";

/*
  ربعان مضيا لا بيانات فيهما (٢٠٠١) — فيُسجَّل تقديمُ الأوّل بمساره الحقيقيّ (`fileVatReturn`)،
  ثمّ تدخل ضريبةُ رسمٍ بنكيّ فاتت لقطتَه، كما وقع للربع الثالث ٢٠٢٦ (`\s` في SQL).
*/
const Q3 = parseVatPeriod("2001-Q3") as VatQuarter;
const Q4 = parseVatPeriod("2001-Q4") as VatQuarter;

async function someone(tx: Tx): Promise<string> {
  const [u] = await tx.insert(users).values({ email: `vatc-${Math.random()}@test.local` }).returning({ id: users.id });
  return u.id;
}

async function bankTx(tx: Tx, o: { iso: string; amountMinor: number; direction: "DEBIT" | "CREDIT"; category: "BANK_FEE" | "POS_SETTLEMENT"; transactionType?: string; description?: string }) {
  const [imp] = await tx.insert(bankImports).values({ fileName: `vatc-${Math.random()}.xlsx` }).returning({ id: bankImports.id });
  const [row] = await tx.insert(bankTransactions).values({
    bankImportId: imp.id, valueDate: day(o.iso), amountMinor: o.amountMinor, direction: o.direction,
    category: o.category, transactionType: o.transactionType, description: o.description,
  }).returning({ id: bankTransactions.id });
  return row.id;
}

/** ربعٌ قُدّم بمبيعاتٍ وضريبةِ رسم، ثمّ ظهرت ثمانٍ من ضريبة الرسم البنكيّ بعده: ٦٫٤٨. */
async function filedWithMissedFees(tx: Tx) {
  const actor = await someone(tx);
  await bankTx(tx, { iso: "2001-07-10", amountMinor: 1_150_000, direction: "CREDIT", category: "POS_SETTLEMENT" });
  await bankTx(tx, { iso: "2001-07-11", amountMinor: 1_000, direction: "DEBIT", category: "BANK_FEE", transactionType: "ضريبة القيمة المضافة" });
  const filing = await fileVatReturn({ periodKey: "2001-Q3", filedOn: "2001-10-20", reference: null, creditDisposition: null }, actor, tx);
  for (const [i, minor] of [300, 300, 8, 8, 8, 8, 8, 8].entries()) {
    await bankTx(tx, { iso: `2001-08-${String(10 + i).padStart(2, "0")}`, amountMinor: minor, direction: "DEBIT", category: "BANK_FEE", transactionType: "ضريبة القيمة المضافة" });
  }
  return { actor, filing };
}

async function liveLines(tx: Tx) {
  return tx.select().from(vatCorrections).where(and(eq(vatCorrections.sourcePeriod, "2001-Q3"), isNull(vatCorrections.voidedAt)));
}

describe("تصحيحات الفترات السابقة — على المخطّط الحقيقيّ", () => {
  it("المقترحُ يساوي الفرقَ بالهللة: حسابُ اليوم − ما قُدّم", () =>
    withRollback(async (tx) => {
      const { filing } = await filedWithMissedFees(tx);
      const now = await loadVatReturn(Q3, tx);
      const p = await loadCorrectionsPanel(Q4, tx);
      expect(p.sources.map((s) => s.key)).toEqual(["2001-Q3"]);
      expect(p.suggestions).toHaveLength(1);
      const s = p.suggestions[0];
      expect(s.vatMinor).toBe(now.result.input.totalMinor - filing.inputVatMinor);
      expect(s).toMatchObject({ source: "2001-Q3", target: "2001-Q4", side: "INPUT", vatMinor: 648, carry: true });
      expect(s.evidence.itemCount).toBe(8);
    }));

  it("الإقرارُ بضغطة يكتب مرّةً واحدة — والضغطةُ الثانية تُردّ ولا تكتب ثانية", () =>
    withRollback(async (tx) => {
      const { actor } = await filedWithMissedFees(tx);
      const first = await confirmDriftCorrection("2001-Q3", actor, tx);
      expect(first).toMatchObject({ targetPeriod: "2001-Q4", side: "INPUT", origin: "DRIFT", vatMinor: 648 });
      const again = await caught(confirmDriftCorrection("2001-Q3", actor, tx));
      expect(again).toBeInstanceOf(VatChoiceRefused);
      expect(await liveLines(tx)).toHaveLength(1);
      /* ولا مقترحَ بعده */
      expect((await loadCorrectionsPanel(Q4, tx)).suggestions).toEqual([]);
      const audit = await tx.select().from(auditLogs).where(and(eq(auditLogs.action, "VAT_CORRECTION_CREATED"), eq(auditLogs.entityId, first.id)));
      expect(audit).toHaveLength(1);
    }));

  it("الإلغاءُ يعيد المستحقّ كما كان، والسطرُ يبقى بسببه — ثمّ يعود المقترح", () =>
    withRollback(async (tx) => {
      const { actor } = await filedWithMissedFees(tx);
      const before = (await loadVatReturn(Q4, tx)).result.netMinor;
      const line = await confirmDriftCorrection("2001-Q3", actor, tx);
      const withIt = await loadVatReturn(Q4, tx);
      expect(withIt.result.netMinor).toBe(before - 648);
      expect(withIt.result.corrections).toEqual({ outputVatMinor: 0, inputVatMinor: 648, netMinor: -648, count: 1 });

      await voidCorrection(line.id, "قيّده المحاسب بنفسه", actor, tx);
      expect((await loadVatReturn(Q4, tx)).result.netMinor).toBe(before);
      const [kept] = await tx.select().from(vatCorrections).where(eq(vatCorrections.id, line.id));
      expect(kept).toMatchObject({ voidReason: "قيّده المحاسب بنفسه", vatMinor: 648 });
      expect((await loadCorrectionsPanel(Q4, tx)).suggestions.map((s) => s.vatMinor)).toEqual([648]);
      expect(await caught(voidCorrection(line.id, "مرّة ثانية", actor, tx))).toBeInstanceOf(VatChoiceRefused);
    }));

  it("تقديمُ الهدف يحفظ التصحيحات في لقطته ويُقفلها: لا سطرَ يُكتب فيه ولا يُلغى", () =>
    withRollback(async (tx) => {
      const { actor } = await filedWithMissedFees(tx);
      const line = await confirmDriftCorrection("2001-Q3", actor, tx);
      const q4 = await fileVatReturn({ periodKey: "2001-Q4", filedOn: "2002-01-15", reference: null, creditDisposition: "CARRY" }, actor, tx);
      expect(q4.netMinor).toBe((await loadVatReturn(Q4, tx)).result.netMinor);
      const [snap] = await tx.select({ s: vatFilings.snapshot }).from(vatFilings).where(eq(vatFilings.id, q4.id));
      expect(JSON.stringify(snap.s)).toContain(line.id);

      /* الخدمةُ تُردّ بنصّ المؤثِّر، والقاعدةُ نفسُها ترفض من غير الخدمة */
      const voided = await caught(voidCorrection(line.id, "بعد التقديم", actor, tx));
      expect(voided).toBeInstanceOf(VatChoiceRefused);
      expect((voided as Error).message).toMatch(/قُدّم/);
      const raw = await caught(tx.transaction((t) => t.execute(sql`
        insert into vat_corrections (id, source_period, target_period, side, origin, vat_minor, reason)
        values ('t-filed-target', '2001-Q3', '2001-Q4', 'OUTPUT', 'MANUAL', 100, 'اختبار القيد')`)));
      expect(pgErrorOf(raw)).toMatchObject({ code: "P0001" });
      expect(pgErrorOf(raw)?.message).toMatch(/قُدّم/);
      const rawVoid = await caught(tx.transaction((t) => t.execute(sql`
        update vat_corrections set voided_at = now(), void_reason = 'اختبار' where id = ${line.id}`)));
      expect(pgErrorOf(rawVoid)?.message).toMatch(/قُدّم/);

      /* والمقترحُ التالي يذهب إلى الربع الذي بعده */
      expect((await loadCorrectionsPanel(parseVatPeriod("2002-Q1") as VatQuarter, tx)).sources.map((s) => s.key)).toEqual(["2001-Q3", "2001-Q4"]);
    }));

  it("القاعدة ترفض: هدفٌ لا يلي مصدره، ومصدرٌ لم يُقدَّم، وحذفٌ وتعديل", () =>
    withRollback(async (tx) => {
      const { actor } = await filedWithMissedFees(tx);
      const line = await confirmDriftCorrection("2001-Q3", actor, tx);
      const insert = (source: string, target: string) => caught(tx.transaction((t) => t.execute(sql`
        insert into vat_corrections (id, source_period, target_period, side, origin, vat_minor, reason)
        values (${`t-${source}-${target}`}, ${source}, ${target}, 'OUTPUT', 'MANUAL', 100, 'اختبار القيد')`)));
      expect(pgErrorOf(await insert("2001-Q3", "2001-Q2"))).toMatchObject({ code: "23514" });
      expect(pgErrorOf(await insert("2001-Q1", "2001-Q4"))?.message).toMatch(/غير مسجّل/);
      const del = await caught(tx.transaction((t) => t.execute(sql`delete from vat_corrections where id = ${line.id}`)));
      expect(pgErrorOf(del)?.message).toMatch(/لا يُحذف/);
      const upd = await caught(tx.transaction((t) => t.execute(sql`update vat_corrections set vat_minor = 1 where id = ${line.id}`)));
      expect(pgErrorOf(upd)?.message).toMatch(/لا يُعدَّل/);
      /* وإقرارُ المصدر لا يُتراجَع عن تقديمه وله تصحيحٌ قائم */
      expect(await caught(voidVatFiling("2001-Q3", "اختبار", actor, tx))).toBeInstanceOf(VatChoiceRefused);
    }));

  it("الحدّ: صافٍ يبلغ ٥٬٠٠٠ ريال يُردّ بالإقرار المعدَّل — من الخدمة ومن القاعدة", () =>
    withRollback(async (tx) => {
      const { actor } = await filedWithMissedFees(tx);
      /* ٥٬٠٠٠ ريال ضريبةً = ٣٨٬٣٣٣٫٣٤ شاملاً */
      const refused = await caught(recordManualCorrection({
        sourceKey: "2001-Q3", side: "OUTPUT", grossMinor: 3_833_334, decrease: false, reason: "نقد لم يُدخَل", basis: "FOODICS_CASH",
      }, actor, tx));
      expect(refused).toBeInstanceOf(VatChoiceRefused);
      expect((refused as Error).message).toMatch(/إقرار معدّل/);

      /* دون الحدّ يُكتب، والضريبةُ تُحسب في الخادم من المبلغ الشامل */
      const ok = await recordManualCorrection({
        sourceKey: "2001-Q3", side: "OUTPUT", grossMinor: 1_861_253, decrease: false, reason: "نقد فودكس لم يُدخَل", basis: "FOODICS_CASH",
      }, actor, tx);
      expect(ok).toMatchObject({ vatMinor: 242_772, baseMinor: 1_861_253 - 242_772, targetPeriod: "2001-Q4", origin: "MANUAL" });
      expect(await caught(recordManualCorrection({
        sourceKey: "2001-Q3", side: "OUTPUT", grossMinor: 100, decrease: false, reason: "ثانية", basis: "OTHER",
      }, actor, tx))).toBeInstanceOf(VatChoiceRefused);

      const raw = await caught(tx.transaction((t) => t.execute(sql`
        insert into vat_corrections (id, source_period, target_period, side, origin, vat_minor, reason)
        values ('t-over', '2001-Q3', '2001-Q4', 'OUTPUT', 'DRIFT', ${500_000 - 242_772}, 'اختبار الحدّ')`)));
      expect(pgErrorOf(raw)?.message).toMatch(/إقرار معدّل/);
    }));
});
