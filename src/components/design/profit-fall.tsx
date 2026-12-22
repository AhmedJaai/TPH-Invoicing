import Link from "next/link";
import { Unknown } from "@/components/finance-bits";
import { Money } from "@/components/money";
import type { PnlLine } from "@/lib/finance/pnl";

/**
 * قائمةُ الدخل وكلُّ سطرٍ بمكانه على مقياسٍ واحد: الإيرادُ شريطٌ كامل، وكلُّ تكلفةٍ تأكل من آخره حيث
 * انتهى ما قبلها، وما بقي هو الربح. الأسطرُ كلُّها بنصّها وملاحظتها كما هي، والشريطُ موضعٌ لا رقم.
 */
export function ProfitFall({ lines, hrefOf }: { lines: readonly PnlLine[]; hrefOf: (id: string) => string | null }) {
  const revenue = lines.find((l) => l.id === "revenue")?.amountMinor ?? null;
  const spans = new Map<string, { from: number; to: number }>();
  if (revenue !== null && revenue > 0) {
    let edge = revenue;
    for (const l of lines) {
      if (l.amountMinor === null) continue;
      if (l.id === "revenue") spans.set(l.id, { from: 0, to: revenue });
      else if (l.id === "gross" || l.id === "profit") spans.set(l.id, { from: Math.min(0, l.amountMinor), to: Math.max(0, l.amountMinor) });
      else if (l.id === "cogs" || (l.id.startsWith("op-") && l.kind === "item")) {
        spans.set(l.id, { from: edge - l.amountMinor, to: edge });
        edge -= l.amountMinor;
      }
    }
  }
  const lo = Math.min(0, ...[...spans.values()].map((s) => s.from));
  const range = (revenue ?? 1) - lo || 1;
  const pct = (v: number) => ((v - lo) / range) * 100;

  return (
    <ul className="@container">
      {lines.map((l) => {
        const href = hrefOf(l.id);
        const s = spans.get(l.id);
        const strong = l.kind === "total";
        const color = l.id === "profit" ? (l.amountMinor !== null && l.amountMinor < 0 ? "bg-danger" : "bg-ok") : l.id === "gross" ? "bg-accent/55" : l.id === "revenue" ? "bg-accent" : "bg-warn/80";
        return (
          <li
            key={l.id}
            className={`relative grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-5 gap-y-1 py-2.5 @min-[44rem]:grid-cols-[minmax(0,17rem)_minmax(0,1fr)_8rem] ${strong ? "border-t border-(--rule,var(--line)) first:border-t-0" : ""} ${href ? "transition-colors hover:bg-hover/60" : ""}`}
          >
            <span className={`min-w-0 ${strong ? "text-sm font-bold" : l.kind === "sub" ? "ps-4 text-xs text-ink-soft" : l.kind === "memo" ? "text-xs text-ink-soft" : "text-[13px]"}`}>
              {href ? <Link href={href} className="after:absolute after:inset-0 hover:underline hover:underline-offset-4">{l.label}</Link> : l.label}
              {l.note && l.amountMinor !== null && <span className="block text-[11px] font-normal leading-relaxed text-muted">{l.note}</span>}
            </span>
            <span className={`text-end @min-[44rem]:order-last ${strong ? "text-base font-bold" : "text-sm"}`}>
              {l.amountMinor === null ? <Unknown why={l.note} /> : <Money minor={l.negative ? -l.amountMinor : l.amountMinor} signed={l.id === "profit" || l.id === "gross" || l.id === "cogs-unexplained" || l.id === "cogs-repriced"} />}
            </span>
            <span className={`relative self-center max-[44rem]:col-span-2 ${s ? "h-3 @min-[44rem]:h-4" : "h-0"}`} aria-hidden>
              {s && (
                <>
                  <span className="absolute inset-0 rounded-[3px] bg-sunken/60" />
                  <span className={`grow-x absolute inset-y-0 min-w-[2px] rounded-[3px] ${color}`} style={{ insetInlineStart: `${pct(s.from)}%`, width: `${((s.to - s.from) / range) * 100}%` }} />
                </>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
