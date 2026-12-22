/**
 * توزيعُ الأرباح — ما قرّر المالكُ توزيعَه، وما خرج منه فعلاً، وما بقي (هجرة 132).
 *
 * التوزيعُ يخرج من البنك ولا يُنقص الربح: هو نصيبُ المالك من ربحٍ تحقّق، لا كلفةُ تشغيل. فالخارجُ منه
 * حوالاتُ `DIVIDEND` في الكشف، وتُحسب على ما أعلنه **بالأقدم أوّلاً** من يوم إعلانه، وما بقي يدخل
 * «النقد القادم» في موعده — وما لم يُحدَّد موعدُه يبقى بلا يوم.
 *
 * دالّةٌ خالصة — أعدادٌ صحيحة بالهللات.
 */
import { addDays } from "./riyadh-time";

/** الكشفُ يؤرّخ الحوالةَ بيومها أو بعده بأيّام (عطلةُ البنك)، ومن سجّلها بعد منتصف الليل كتب اليومَ التالي. */
const SENT_WINDOW_DAYS = 5;
const nearSent = (t: { day: string }, d: { sentOn: string | null; declaredOn: string }): boolean =>
  d.sentOn !== null && t.day >= d.declaredOn && t.day >= addDays(d.sentOn, -1) && t.day <= addDays(d.sentOn, SENT_WINDOW_DAYS);

export interface Distribution {
  id: string;
  amountMinor: number;
  /** YYYY-MM-DD */
  declaredOn: string;
  dueOn: string | null;
  /** يومَ قال إنّه حوّل الباقي، ولم يظهر في الكشف بعد (هجرة 133). */
  sentOn: string | null;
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
  /** خرج من الحساب بقول صاحبه، ورصيدُ آخر كشفٍ لا يعرفه: يُطرح منه، ولا يُقال «فات موعده». */
  sentOn: string | null;
}

export const dividendDues = (s: DividendSummary): DividendDue[] =>
  s.distributions.filter((d) => d.leftMinor > 0).map((d) => ({ id: d.id, amountMinor: d.leftMinor, dueOn: d.dueOn, sentOn: d.sentOn }));

/**
 * حوالاتُ ما قال المالكُ إنّه حوّله — تُربط به وحدها حين يصل الكشف: واحدةٌ بالمبلغ الباقي بالهللة، أو
 * حوالاتُ تلك الأيّام كلُّها ومجموعُها هو (حدُّ التحويل اليوميّ يقسمها). وما خالف ذلك يُسأل عنه ولا يُربط:
 * حوالتان بالمبلغ نفسه لا يُختار بينهما.
 */
export function announcedTransfers(candidates: readonly DividendTransfer[], s: DividendSummary): string[] {
  const linked: string[] = [];
  for (const d of s.distributions) {
    if (d.leftMinor === 0 || d.sentOn === null) continue;
    const near = candidates.filter((t) => !linked.includes(t.id) && nearSent(t, d));
    const exact = near.filter((t) => t.amountMinor === d.leftMinor);
    if (exact.length === 1) linked.push(exact[0].id);
    else if (exact.length === 0 && near.length > 1 && near.reduce((sum, t) => sum + t.amountMinor, 0) === d.leftMinor) linked.push(...near.map((t) => t.id));
  }
  return linked;
}

/** قيل «حُوّل» ومضى الكشفُ بعده بأيّامٍ ولم تظهر حوالتُه. */
export const sentButMissing = (s: DividendSummary, bankLastDay: string | null): DistributionStatus[] =>
  bankLastDay === null ? [] : s.distributions.filter((d) => d.leftMinor > 0 && d.sentOn !== null && bankLastDay > addDays(d.sentOn, SENT_WINDOW_DAYS));

/**
 * حوالةٌ إلى المالك تشبه ما بقي من التوزيع — يُسأل عنها ولا تُصنَّف من نفسها: مبلغُها ما بقي كلُّه، أو
 * نصفُه فأكثر — أو عُشرُه في الأيّام التي قال إنّه حوّله فيها. والحوالاتُ الصغيرة المعتادة إليه تبقى كما هي.
 */
export function looksLikeDividend(t: DividendTransfer, s: DividendSummary): boolean {
  return s.distributions.some((d) => d.leftMinor > 0 && t.day >= d.declaredOn && t.amountMinor <= d.leftMinor && t.amountMinor * (nearSent(t, d) ? 10 : 2) >= d.leftMinor);
}
