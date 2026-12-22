import Link from "next/link";
import { ItemGlyph, SEVERITY } from "@/components/attention-triage";
import { Money, Prose } from "@/components/money";
import { buttonClass } from "@/components/ui";
import { IMPACT_LABEL, SEVERITY_LABEL, type AttentionItem } from "@/lib/attention";

/** ورقةُ بندٍ في الرزمة: خطورتُه، وما هو، وكم يساوي، وفعلُه. */
export function DecisionCard({ item: i, href }: { item: AttentionItem; href?: string }) {
  const s = SEVERITY[i.severity];
  const amount = i.impact.amountMinor !== null && i.impact.amountMinor > 0 ? i.impact.amountMinor : null;
  return (
    <>
      <p className={`flex items-center gap-1.5 text-xs font-bold ${s.text}`}><ItemGlyph id={i.id} className="h-4 w-4" />{SEVERITY_LABEL[i.severity]}</p>
      <h3 className="mt-3 line-clamp-3 text-[17px] font-bold leading-snug text-pretty wrap-anywhere">
        {href ? <Link href={href} className="hover:text-accent">{i.title}</Link> : i.title}
      </h3>
      <p className="mt-1.5 line-clamp-2 text-[13px] leading-relaxed text-ink-soft"><Prose text={i.detail} /></p>
      <div className="mt-auto flex items-end justify-between gap-3 pt-4">
        <p className="min-w-0">{amount !== null && <><strong className="block text-2xl leading-none"><Money minor={amount} /></strong><span className="mt-1.5 block text-xs text-muted">{IMPACT_LABEL[i.impact.kind]}</span></>}</p>
        {href && <Link href={i.href} className={buttonClass("primary", "sm")}>{i.actionLabel ?? "اعرض التفاصيل"}</Link>}
      </div>
    </>
  );
}
