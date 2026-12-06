/**
 * شهرُ استهلاك فاتورة المرفق (أحمد، ٦ ديسمبر ٢٠٢٦: تُحسب الكهرباء في الشهر الذي استُهلكت
 * فيه لا شهر دفعها). الكشفُ يعرف يومَ الدفع وحده، فالشهرُ **اقتراحٌ يُعرض** ويقرّه صاحبُه.
 *
 * نقيّ: لا قاعدةَ هنا.
 */
import { addMonths, previousMonth } from "@/lib/filing";

export interface UtilityPayment { id: string; day: string; amountMinor: number; account: string }

export interface ServiceMonthSuggestion {
  month: string;
  /** دُفع المبلغُ نفسُه في اليوم نفسه مرّتين، وهذه الثانية — رصيدٌ يُحسب للشهر التالي. */
  twin: boolean;
}

/**
 * حسابُ الفاتورة: اسمُ المرفق ورقمُ سداده كما في وصف البنك — «Saudi Energy رقم السداد30151604771» —
 * فلكلّ عدّادٍ حسابُه. والمستفيدُ في الكشف يغيب من أيلول، فالاسمُ يُقرأ من الوصف نفسه.
 */
export function billAccount(description: string | null | undefined, beneficiary: string): string {
  const m = /^(.*?)\s*رقم\s*السداد\s*(\d+)/.exec((description ?? "").replace(/\s+/g, " ").trim());
  if (!m) return beneficiary;
  const name = m[1].replace(/[.\s]+$/, "").trim() || beneficiary;
  return `${name} ${m[2]}`;
}

/**
 * لكلّ حسابٍ فاتورةٌ في الشهر تُدفع بعده. فيُمشى من الأحدث: كلُّ دفعةٍ للشهر السابق لدفعها،
 * وإن سبقتها إليه دفعةٌ أحدثُ أو نسبةٌ قائمة فللذي قبله. والمكرَّرةُ (المبلغُ واليومُ نفساهما)
 * الثانيةُ منها للشهر التالي لأختها: دُفعت زيادةً فنقصت الفاتورةُ بعدها.
 */
export function suggestServiceMonths(
  payments: readonly UtilityPayment[],
  taken: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
): Map<string, ServiceMonthSuggestion> {
  const out = new Map<string, ServiceMonthSuggestion>();
  const byAccount = new Map<string, UtilityPayment[]>();
  for (const p of payments) byAccount.set(p.account, [...(byAccount.get(p.account) ?? []), p]);

  for (const [account, list] of byAccount) {
    const used = taken.get(account) ?? new Set<string>();
    let floor: string | null = null;
    let previous: (UtilityPayment & ServiceMonthSuggestion) | null = null;
    for (const p of [...list].sort((a, b) => b.day.localeCompare(a.day))) {
      const twin: boolean = previous !== null && !previous.twin && previous.day === p.day && previous.amountMinor === p.amountMinor;
      let month: string;
      if (twin) {
        month = addMonths(previous!.month, 1);
      } else {
        month = previousMonth(p.day.slice(0, 7));
        while ((floor !== null && month >= floor) || used.has(month)) month = previousMonth(month);
        floor = month;
      }
      out.set(p.id, { month, twin });
      previous = { ...p, month, twin };
    }
  }
  return out;
}

export interface CoveredBill { account: string; fromMonth: string; toMonth: string }

/**
 * حساباتٌ نُسبت دفعاتُها إلى أشهرها ولم تُنسب فاتورةٌ منها إلى `month` — فاتورتُه لم تُدفع بعد
 * أو لم يُحدَّد شهرُها. من أوّل شهرٍ نُسب للحساب فما بعده: ما قبله لا يُسأل عنه.
 */
export function pendingUtilityAccounts(month: string, covered: readonly CoveredBill[]): string[] {
  const accounts = [...new Set(covered.map((c) => c.account))];
  return accounts.filter((account) => {
    const own = covered.filter((c) => c.account === account);
    const first = own.map((c) => c.fromMonth).sort()[0];
    return month >= first && !own.some((c) => c.fromMonth <= month && month <= c.toMonth);
  }).sort();
}
