import Link from "next/link";
import { ArrowLeft, ChevronDown } from "lucide-react";
import { ItemGlyph, SEVERITY, TriageList, TriageSummary, TriageTabs } from "@/components/attention-triage";
import { Money, Prose } from "@/components/money";
import { buttonClass } from "@/components/ui";
import { IMPACT_LABEL, SEVERITY_LABEL, type AttentionItem } from "@/lib/attention";
import { groupBySeverity, itemHref, lensHref, neighbours, resolvesInPlace, type Lens } from "@/lib/attention-triage";
import type { DesignVersion } from "@/lib/design-version";
import { RailScroll } from "../rail-scroll";

export interface AttentionProps {
  design: DesignVersion;
  items: readonly AttentionItem[];
  list: readonly AttentionItem[];
  lens: Lens;
  selected: AttentionItem | null;
  /** أاختار بنداً بنفسه؟ — وإلّا فالمعروضُ أوّلُ القائمة. */
  picked: boolean;
  notes: React.ReactNode;
  detail: React.ReactNode;
  empty: React.ReactNode;
  outside: React.ReactNode;
}

/** «يحتاج قرارك»: دفترٌ يتمدّد سطرُه في أ، وقائمةٌ وتفصيلُها في ب، وصفُّ قراراتٍ تُحسم واحداً واحداً في ج ود. */
export function AttentionDesign(p: AttentionProps) {
  const top = <><TriageSummary items={p.items} /><div className="mt-5"><TriageTabs items={p.items} lens={p.lens} /></div></>;
  if (!p.selected) return <>{top}<div className="mt-5">{p.empty}</div>{p.outside}</>;
  if (p.design === "a") return <>{top}<Pages {...p} selected={p.selected} />{p.outside}</>;
  if (p.design === "b") {
    return (
      <>
        <div className={p.picked ? "hidden lg:block" : ""}>{top}</div>
        <div className="bench mt-4 items-start">
          <nav aria-label="البنود" className={`min-w-0 lg:col-span-4 lg:block ${p.picked ? "hidden" : ""}`}><TriageList items={p.list} lens={p.lens} selectedId={p.selected.id} /></nav>
          <div className={`min-w-0 lg:col-span-8 lg:block ${p.picked ? "" : "hidden"}`}>{p.notes}{p.detail}</div>
        </div>
        {p.outside}
      </>
    );
  }
  return (
    <>
      {top}
      <Rail items={p.list} lens={p.lens} selectedId={p.selected.id} />
      <div className="mt-6 min-w-0">{p.notes}{p.detail}</div>
      {p.outside}
    </>
  );
}

/* ── أ: أسطرٌ مرقَّمة، والمختارُ يتمدّد مكانَه إلى تفصيله ── */
function Pages({ list, lens, selected, picked, notes, detail }: AttentionProps & { selected: AttentionItem }) {
  const order = groupBySeverity(list).flatMap((g) => g.items);
  return (
    <div className="mt-8 space-y-9">
      {notes}
      {groupBySeverity(list).map((g) => (
        <section key={g.severity} aria-label={SEVERITY_LABEL[g.severity]}>
          <h2 className={`flex items-baseline gap-2 border-b-[1.5px] border-(--rule-strong) pb-2 font-(family-name:--font-display) text-lg font-bold ${SEVERITY[g.severity].text}`}>{SEVERITY_LABEL[g.severity]}<span className="nums text-sm text-muted">{g.items.length}</span></h2>
          <ol>
            {g.items.map((i) => {
              const open = picked && i.id === selected.id;
              const href = open ? lensHref(lens) : itemHref(i.id, lens, neighbours(list, i.id).next?.id);
              const amount = i.impact.amountMinor;
              return (
                <li key={i.id} className="border-b border-(--rule)">
                  <div data-nav-item="" data-href={href} className={`relative grid grid-cols-[1.75rem_minmax(0,1fr)] items-start gap-x-3 gap-y-2 py-4 transition-colors md:grid-cols-[1.75rem_minmax(0,1fr)_8.5rem_9rem_1.25rem] ${open ? "" : "hover:bg-hover/60"} ${picked && !open ? "opacity-60 hover:opacity-100" : ""}`}>
                    <span className="nums font-(family-name:--font-display) text-xl font-bold leading-6 text-muted" aria-hidden>{order.indexOf(i) + 1}</span>
                    <span className="min-w-0">
                      <Link href={href} scroll={false} aria-expanded={open} className="text-base font-bold leading-snug text-pretty wrap-anywhere after:absolute after:inset-0">{i.title}</Link>
                      {!open && <span className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted"><Prose text={i.detail} /></span>}
                    </span>
                    <span className="max-md:col-start-2 md:text-end">{amount !== null && amount > 0 && <><span className="font-bold"><Money minor={amount} /></span><span className="text-[11px] text-muted max-md:ms-2 md:block">{IMPACT_LABEL[i.impact.kind]}</span></>}</span>
                    <span className="max-md:col-start-2">{!open && !resolvesInPlace(i) && <Link href={i.href} className={`${buttonClass("subtle", "sm")} relative z-10`}>{i.actionLabel ?? "افتح السجلات"}</Link>}</span>
                    <ChevronDown className={`mt-1 hidden h-4 w-4 text-muted transition-transform duration-200 md:block ${open ? "rotate-180" : ""}`} strokeWidth={2} aria-hidden />
                  </div>
                  {open && <div className="unfold pb-8 md:ps-10">{detail}</div>}
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}

/* ── ج ود: صفُّ القرارات — المختارُ أكبرُها وتحته تفصيلُه، والبقيّةُ تنتظر دورها ── */
function Rail({ items, lens, selectedId }: { items: readonly AttentionItem[]; lens: Lens; selectedId: string }) {
  const order = groupBySeverity(items).flatMap((g) => g.items);
  return (
    <RailScroll current={selectedId} label="البنود">
      {order.map((i, n) => {
        const on = i.id === selectedId;
        const amount = i.impact.amountMinor;
        const s = SEVERITY[i.severity];
        const href = itemHref(i.id, lens, neighbours(items, i.id).next?.id);
        return (
          <li key={i.id} data-rail={i.id} data-nav-item="" data-href={href} className={`relative flex shrink-0 snap-start flex-col rounded-[18px] p-4 transition-[background-color,opacity] duration-200 ${on ? "w-80 bg-raised shadow-raised" : "w-56 bg-(--field,var(--raised)) opacity-75 hover:opacity-100"}`}>
            <span className={`flex items-center gap-1.5 text-[11px] font-bold ${s.text}`}><ItemGlyph id={i.id} className="h-3.5 w-3.5" />{SEVERITY_LABEL[i.severity]}<span className="nums ms-auto text-muted">{n + 1}</span></span>
            <Link href={href} scroll={false} aria-current={on ? "true" : undefined} className="mt-2 line-clamp-3 text-[13px] font-bold leading-snug after:absolute after:inset-0">{i.title}</Link>
            {amount !== null && amount > 0 && <span className="mt-auto pt-3 text-sm font-bold"><Money minor={amount} /> <span className="text-[11px] font-normal text-muted">{IMPACT_LABEL[i.impact.kind]}</span></span>}
            {on && <span className="absolute inset-x-4 bottom-0 h-[3px] rounded-t-full bg-accent" aria-hidden />}
          </li>
        );
      })}
      <li className="grid w-28 shrink-0 place-items-center text-center text-[11px] text-muted"><span><ArrowLeft className="mx-auto mb-1 h-4 w-4" strokeWidth={2} aria-hidden />آخر القائمة</span></li>
    </RailScroll>
  );
}
