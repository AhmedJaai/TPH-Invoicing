/**
 * «الجديد في النظام» — ما أُضيف ممّا يراه صاحبُ المقهى، بجملةٍ ورابط.
 *
 * `docs/CHANGELOG.md` للمطوّر؛ وهذا لمن يستعمل. الأحدثُ أوّلاً، ويُعرَض في «اليوم»
 * مرّةً لكلّ بند (حدُّ القراءة في تخزين الجهاز). **يُضاف هنا سطرٌ حين يتغيّر ما يراه
 * المستخدم** — لا لكلّ إيداع.
 */
export interface NewsItem {
  /** معرّفٌ ثابت — به يُحفَظ أنّه قُرئ. */
  id: string;
  /** YYYY-MM-DD */
  date: string;
  text: string;
  href: string;
  /** ما يلزم ليُرى — من لا يملكها لا يُعرَض له رابطٌ يُغلَق في وجهه. */
  needs: "payment:approve" | "bank:view" | "document:upload" | "document:view" | "amounts:view" | "payroll:view";
}

export const WHATS_NEW: readonly NewsItem[] = [
  { id: "month-target", date: "2026-12-22", needs: "amounts:view", href: "/finance/target", text: "هدف البيع: كم يلزم أن تبيع كل يوم، وفي أي يوم غطّى المقهى مصاريفه، وعلى كم يستقر الشهر. وجرّب «ماذا لو؟» قبل أن توظّف أو تغيّر سعراً." },
  { id: "menu-verdicts", date: "2026-12-22", needs: "amounts:view", href: "/finance/menu", text: "القائمة: كم يبقى لك من كل صنف، وماذا تفعل به. وقبل أن ترفع سعراً تعرف كم زبوناً يجوز أن يتركه، وبعده تعرف هل نفع." },
  { id: "hour-worth", date: "2026-12-22", needs: "payroll:view", href: "/finance/hours", text: "الساعات: أي ساعة تدفع أجر من يعمل فيها، وأي وقت مزدحم وفيه موظف واحد." },
  { id: "profit-distribution", date: "2026-12-22", needs: "payment:approve", href: "/money/owner#dividends", text: "توزيع الأرباح: ما تأخذه ربحاً لا يُطرح من ربح المقهى، والباقي منه محسوب في «النقد القادم»." },
  { id: "menu-order", date: "2026-12-22", needs: "amounts:view", href: "/finance/sales", text: "المبيعات صارت مساحة وحدها في القائمة، والمهام صارت مع «يحتاج قرارك»، والوضع الآن مع «النقد والدفعات»." },
];

/** ما لم يُقرأ بعد ممّا يملك الدورُ رؤيتَه — الأحدثُ أوّلاً. */
export function unseenNews(
  seen: ReadonlySet<string>,
  can: (capability: NewsItem["needs"]) => boolean,
  items: readonly NewsItem[] = WHATS_NEW,
): NewsItem[] {
  return items.filter((n) => !seen.has(n.id) && can(n.needs)).sort((a, b) => b.date.localeCompare(a.date));
}
