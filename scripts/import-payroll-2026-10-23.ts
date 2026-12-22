/**
 * رواتبُ مايو–أغسطس ٢٠٢٦ كما سجّلها أحمد بيده (جدول «الرواتب — مايو إلى أغسطس ٢٠٢٦»، ٢٣ أكتوبر ٢٠٢٦).
 *
 * يكتب بخدمات التطبيق نفسها (`payroll.service.ts`) فيمرّ بحرّاسها وسجلّ التدقيق: الموظّفون، وراتبُ كلّ
 * شهرٍ كما دُفع في الجدول (يعدّله أحمد بعد)، وتوزيعُ كلّ حوالةٍ ذكرها الجدول على صاحبها راتباً، وما
 * «لم يظهر في البنك» بنداً «دُفع خارج الكشف».
 *
 * لا يُخترع شيء: حوالةٌ لم يسمّها الجدول لا تُوزَّع (٤٬٤٥٥ لحساب المالك في ٣١ يوليو «تأكد أنه موّل
 * بقيّة الموظفين» — لم يتأكّد)، ورسومُ خدمة الرواتب ليست موظّفاً. ومجموعُ مايو في الجدول ١٧٬٤٦٥٫٠١
 * والحوالةُ ١٧٬٤٦٥٫٠٠ («فرق هللة»): نقصت هللةٌ من عبدالله كي لا يتجاوز التوزيعُ الحوالة.
 *
 * يُعطي النتيجةَ نفسها إن شُغِّل مرّتين: الموظّفُ يُعرف برقم المستفيد أو باسمه، والتوزيعُ والبندُ لا يُكرَّران.
 *
 *   npx tsx --env-file=.env scripts/import-payroll-2026-10-23.ts [--i-know-this-is-production]
 */
import { existsSync, readFileSync } from "node:fs";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { employeeRates, employees, payrollAdjustments, payrollLinks } from "@/db/schema";
import { addAdjustment, linkTransfer, saveEmployee, setRate, type EmployeeInput } from "@/services/payroll.service";
import { parseRiyals } from "@/lib/money";
import { writeAllowed } from "./lib/guard-write";

const WRITE = writeAllowed();
const SHEET = "من جدول أحمد للرواتب (مايو–أغسطس)";

/*
  الأسماءُ وأرقامُ الهوية والمبالغ في ملفٍّ على الجهاز لا يدخل Git (`.private/`): الشيفرةُ
  ليست موضعاً لراتب إنسانٍ ولا لهويّته.
*/
const SOURCE = ".private/payroll-2026-10-23.json";
const month = z.string().regex(/^\d{4}-\d{2}$/);
const part = z.object({ who: z.string(), month, amount: z.string() });
const Sheet = z.object({
  people: z.array(z.object({
    key: z.string(), name: z.string(), ben: z.string().nullable(), hiredOn: z.string(), leftOn: z.string().nullable(),
    /** راتبُ كلّ شهرٍ كما دُفع في الجدول — `null`: لا يُمسّ راتبُه (أدخله أحمد بنفسه) */
    rates: z.record(month, z.string()).nullable(),
  })),
  /** حوالةٌ في الكشف بيومها ومبلغها وبابها — وما يُوزَّع منها لمن، وعن أيّ شهر */
  transfers: z.array(z.object({ day: z.string(), amount: z.string(), category: z.enum(["SALARY", "PERSONAL"]), parts: z.array(part) })),
  /** «غير ظاهر في البنك» — دُفع من حساب المالك بلا حوالةٍ تُعرف */
  outside: z.array(part),
});
if (!existsSync(SOURCE)) {
  console.error(`✕ لا وجود لملفّ الجدول ${SOURCE} — بياناتُ الموظّفين على جهاز المالك وحده`);
  process.exit(1);
}
const { people: PEOPLE, transfers: TRANSFERS, outside: OUTSIDE } = Sheet.parse(JSON.parse(readFileSync(SOURCE, "utf8")));

const minor = (s: string): number => {
  const m = parseRiyals(s);
  if (m === null) throw new Error(`مبلغ غير مقروء: ${s}`);
  return m;
};

async function main() {
  const [owner] = (await db.execute<{ id: string }>(sql`select id from users where role = 'OWNER' order by created_at limit 1`)).rows;
  if (!owner) throw new Error("لا مالك في القاعدة");
  const actor = owner.id;
  const ids = new Map<string, string>();

  console.log(WRITE ? "— كتابة —" : "— عرضٌ فقط (أضف --i-know-this-is-production للكتابة) —");
  for (const p of PEOPLE) {
    const [found] = p.ben
      ? await db.select({ id: employees.id }).from(employees).where(eq(employees.bankBeneficiaryId, p.ben)).limit(1)
      : await db.select({ id: employees.id }).from(employees).where(eq(employees.name, p.name)).limit(1);
    if (found) { ids.set(p.key, found.id); console.log(`  موجود: ${p.name}`); }
    else {
      console.log(`  + موظف: ${p.name}${p.leftOn ? ` (ترك ${p.leftOn})` : ""}`);
      if (WRITE) {
        const input: EmployeeInput = {
          name: p.name, kind: "MONTHLY", jobTitle: null, phone: null, nationalId: null, bankBeneficiaryId: p.ben, iban: null,
          hiredOn: p.hiredOn, leftOn: p.leftOn, shiftStart: null, shiftMinutes: 480, lateGraceMinutes: 0, daysOff: "", note: SHEET,
        };
        ids.set(p.key, await saveEmployee(null, input, null, actor));
      }
    }
    if (!p.rates) continue;
    for (const [month, amount] of Object.entries(p.rates)) {
      const id = ids.get(p.key);
      const [has] = id ? await db.select({ a: employeeRates.amountMinor }).from(employeeRates).where(and(eq(employeeRates.employeeId, id), eq(employeeRates.fromMonth, month))).limit(1) : [];
      if (has?.a === minor(amount)) continue;
      console.log(`    راتب ${p.name} من ${month}: ${amount}`);
      if (WRITE && id) await setRate(id, month, minor(amount), actor);
    }
  }

  for (const t of TRANSFERS) {
    const candidates = (await db.execute<{ id: string }>(sql`
      select id from bank_transactions
       where direction = 'DEBIT' and category = ${t.category} and amount_minor = ${minor(t.amount)}
         and to_char(value_date at time zone 'Asia/Riyadh', 'YYYY-MM-DD') = ${t.day}
       order by id`)).rows;
    for (const part of t.parts) {
      const who = PEOPLE.find((p) => p.key === part.who)!;
      const empId = ids.get(part.who);
      /* حوالتا راتبٍ بالمبلغ نفسه في اليوم نفسه: صاحبُها يُعرف برقم المستفيد في الخدمة نفسها */
      let done = false;
      for (const c of candidates) {
        const [already] = empId ? await db.select({ id: payrollLinks.id }).from(payrollLinks)
          .where(and(eq(payrollLinks.bankTransactionId, c.id), eq(payrollLinks.employeeId, empId), eq(payrollLinks.month, part.month), isNull(payrollLinks.voidedAt))).limit(1) : [];
        if (already) { done = true; break; }
      }
      if (done) continue;
      if (candidates.length === 0) { console.log(`  ✕ لم توجد حوالة ${t.day} بـ${t.amount} (${t.category})`); continue; }
      console.log(`  ← ${who.name} عن ${part.month}: ${part.amount} من حوالة ${t.day} (${t.amount})`);
      if (!WRITE || !empId) continue;
      let lastError: unknown = null;
      for (const c of candidates) {
        try {
          await linkTransfer({ employeeId: empId, month: part.month, purpose: "SALARY", bankTransactionId: c.id, amountMinor: minor(part.amount), note: SHEET }, actor);
          lastError = null;
          break;
        } catch (e) { lastError = e; }
      }
      if (lastError) console.log(`    ✕ ${lastError instanceof Error ? lastError.message : String(lastError)}`);
    }
  }

  for (const o of OUTSIDE) {
    const who = PEOPLE.find((p) => p.key === o.who)!;
    const empId = ids.get(o.who);
    const [already] = empId ? await db.select({ id: payrollAdjustments.id }).from(payrollAdjustments)
      .where(and(eq(payrollAdjustments.employeeId, empId), eq(payrollAdjustments.month, o.month), eq(payrollAdjustments.kind, "PAID_OUTSIDE"), isNull(payrollAdjustments.voidedAt))).limit(1) : [];
    if (already) continue;
    console.log(`  ⊙ ${who.name} عن ${o.month}: ${o.amount} دُفع خارج الكشف`);
    if (WRITE && empId) await addAdjustment({ employeeId: empId, month: o.month, kind: "PAID_OUTSIDE", amountMinor: minor(o.amount), note: "من حساب المالك — غير ظاهر في البنك (جدول أحمد)" }, actor);
  }
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
