/**
 * توزيعُ الأرباح — ما قرّر المالكُ توزيعَه، وما خرج منه فعلاً، وما بقي (هجرة 132).
 *
 * التوزيعُ يخرج من البنك ولا يُنقص الربح: هو نصيبُ المالك من ربحٍ تحقّق، لا كلفةُ تشغيل. فالخارجُ منه
 * حوالاتُ `DIVIDEND` في الكشف، وتُحسب على ما أعلنه **بالأقدم أوّلاً** من يوم إعلانه، وما بقي يدخل
 * «النقد القادم» في موعده — وما لم يُحدَّد موعدُه يبقى بلا يوم.
 *
 * دالّةٌ خالصة — أعدادٌ صحيحة بالهللات.
 */

export interface Distribution {
  id: string;
  amountMinor: number;
  /** YYYY-MM-DD */
  declaredOn: string;
  dueOn: string | null;
  note: string | null;
}

export interface DividendTransfer {
  id: string;
  /** YYYY-MM-DD */
  day: string;
  amountMinor: number;
}

export interface DistributionStatus extends Distribution {
  paidMinor: number;
  leftMinor: number;
}

export interface DividendSummary {
  /** الأقدمُ أوّلاً. */
  distributions: DistributionStatus[];
  /** كلُّ ما وُزّع في الكشف، أُعلن أو لم يُعلن. */
  paidMinor: number;
  /** ما وُزّع بلا إعلانٍ يحمله أو فوقه. */
  beyondMinor: number;
  leftMinor: number;
}

export function dividendSummary(distributions: readonly Distribution[], transfers: readonly DividendTransfer[]): DividendSummary {
  const open = [...distributions]
    .sort((a, b) => a.declaredOn.localeCompare(b.declaredOn) || a.id.localeCompare(b.id))
    .map((d) => ({ ...d, paidMinor: 0, leftMinor: d.amountMinor }));
  let beyondMinor = 0;
  for (const t of [...transfers].sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id))) {
    let rest = t.amountMinor;
    for (const d of open) {
      if (rest === 0) break;
      if (d.declaredOn > t.day || d.leftMinor === 0) continue;
      const take = Math.min(rest, d.leftMinor);
      d.paidMinor += take;
      d.leftMinor -= take;
      rest -= take;
    }
    beyondMinor += rest;
  }
  return {
    distributions: open,
    paidMinor: transfers.reduce((s, t) => s + t.amountMinor, 0),
    beyondMinor,
    leftMinor: open.reduce((s, d) => s + d.leftMinor, 0),
  };
}

/** ما بقي من توزيعٍ معلَن كما يقرؤه «النقد القادم». */
export interface DividendDue {
  id: string;
  amountMinor: number;
  /** `null`: لم يُحدَّد موعدُه — لا يُخترع له يوم. */
  dueOn: string | null;
}

export const dividendDues = (s: DividendSummary): DividendDue[] =>
  s.distributions.filter((d) => d.leftMinor > 0).map((d) => ({ id: d.id, amountMinor: d.leftMinor, dueOn: d.dueOn }));

/**
 * حوالةٌ إلى المالك تشبه ما بقي من التوزيع — يُسأل عنها ولا تُصنَّف من نفسها: مبلغُها ما بقي كلُّه، أو
 * نصفُه فأكثر. والحوالاتُ الصغيرة المعتادة إليه تبقى كما هي.
 */
export function looksLikeDividend(t: DividendTransfer, s: DividendSummary): boolean {
  return s.distributions.some((d) => d.leftMinor > 0 && t.day >= d.declaredOn && t.amountMinor <= d.leftMinor && t.amountMinor * 2 >= d.leftMinor);
}
