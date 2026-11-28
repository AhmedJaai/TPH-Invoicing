import Link from "next/link";
import { CircleHelp, Scale } from "lucide-react";
import type { Pnl } from "@/lib/finance/pnl";
import { formatShare } from "@/lib/finance/format";
import { formatMonth } from "@/lib/riyadh-time";
import { Money } from "./money";
import { KeyFigure } from "./ui";
import { T } from "@/components/i18n/t";

/**
 * جوابُ «كم ربحتُ؟» لشهرٍ واحد — الرقمُ باسمه بما يشمله (`profitLabel`)، ولونُه أخضرُ
 * مكتملاً وحده، وكلُّ ناقصٍ تحته باسمه وزرِّ إكماله. الرقمُ من `loadPnl` لا يُحسَب هنا.
 */
export function ProfitAnswer({ pnl: p, month, href, children }: { pnl: Pnl; month: string; href?: string; children?: React.ReactNode }) {
  const tone = p.profitMinor === null ? undefined : p.profitMinor < 0 ? "danger" as const : p.complete ? "ok" as const : "warn" as const;
  return (
    <KeyFigure
      icon={Scale}
      tone={tone}
      label={p.profitLabel}
      period={formatMonth(month)}
      href={href}
      value={p.profitMinor === null ? "غير معروف" : <Money minor={p.profitMinor} currency signed />}
      sub={
        p.profitMinor === null ? "يحتاج إلى الإيراد والتكلفة، والناقص مذكور تحته."
        : p.complete ? <T s="هامش صافٍ {0} من الإيراد، ولا ينقصه عنصر أساسي." a={[<strong key="0" className="text-ink">{formatShare(p.netMarginBp)}</strong>]} />
        : <T s="هامشه {0}، وليس صافياً بعد لأنه ينقصه ما تحته." a={[<strong key="0" className="text-ink">{formatShare(p.netMarginBp)}</strong>]} />
      }
    >
      {(p.gaps.length > 0 || children) && (
        <div className="space-y-3">
          {p.gaps.length > 0 && (
            <ul className="space-y-2 text-xs leading-relaxed text-ink-soft" aria-label="ما ينقص الرقم">
              {p.gaps.map((g) => (
                <li key={g.id} className="flex items-start gap-2">
                  <CircleHelp className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} aria-hidden />
                  <span className="min-w-0 flex-1">
                    {g.label}
                    {g.id !== "OPEN" && (
                      <Link href={g.href} className="no-print ms-1 whitespace-nowrap font-bold text-accent hover:underline">{g.action} ←</Link>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {children}
        </div>
      )}
    </KeyFigure>
  );
}
