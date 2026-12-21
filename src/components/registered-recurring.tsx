/**
 * «المسجّل متكرّراً» — الإيجارُ والاشتراكاتُ التي تُدخَل بيد، بجانب ما يكتشفه الكشفُ منها.
 *
 * كانت تُدار من «الإعدادات» وصفحةُ «الخصومات المتكررة» تحيل إليها: من رأى خصماً لم يُسجَّل يقفز
 * إلى الإعدادات ليسجّله ثمّ يعود. فصار البابُ واحداً، وروابطُ «النقد القادم» كلُّها إليه.
 */
import { sql } from "drizzle-orm";
import { Repeat } from "lucide-react";
import { db } from "@/db";
import { asCadence } from "@/lib/cadence";
import { monthlyShare } from "@/lib/cashflow";
import { isTxCategory } from "@/lib/bank/rules";
import { loadRecurringSuggestions } from "@/services/cash-outlook.service";
import { RecurringExpenses, type ExpenseRow } from "./recurring-expenses";
import { Section } from "./ui";

export async function RegisteredRecurring({ canEdit }: { canEdit: boolean }) {
  const [{ rows }, suggestions] = await Promise.all([
    db.execute<{ id: string; label: string; category: string; amount_minor: number; cadence: string; is_active: boolean; starts_on: string | null }>(sql`
      select id, label, category::text as category, amount_minor, cadence, is_active, starts_on
        from recurring_expenses order by amount_minor desc
    `),
    /* دفعةٌ مقدّمة معروفة (إيجارُ نصفِ سنة) يُقترح تسجيلُها — لمن يحرّر وحده */
    canEdit ? loadRecurringSuggestions() : Promise.resolve([]),
  ]);
  const all = rows.map((r) => {
    const row = { id: r.id, label: r.label, category: isTxCategory(r.category) ? r.category : "OTHER" as const, amountMinor: Number(r.amount_minor), cadence: asCadence(r.cadence) };
    return { active: r.is_active, view: { ...row, monthlyMinor: monthlyShare(row), startsOn: r.starts_on } satisfies ExpenseRow };
  });
  return (
    <Section id="registered" title="ما سجّلته بيدك" icon={Repeat} count={all.filter((r) => r.active).length}
      hint="مصروفات تتكرر بلا فاتورة: الإيجار والاشتراكات والخدمات. يعتمد عليها «النقد القادم»، ويقارن بها المتوقع بالفعلي. والرواتب يحملها مسيّر الرواتب.">
      <RecurringExpenses
        rows={all.filter((r) => r.active).map((r) => r.view)}
        inactive={all.filter((r) => !r.active).map((r) => r.view)}
        canEdit={canEdit}
        suggestions={suggestions.flatMap((s) => (isTxCategory(s.category) ? [{ ...s, category: s.category }] : []))}
      />
    </Section>
  );
}
