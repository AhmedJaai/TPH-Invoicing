import Link from "next/link";
import { Money } from "@/components/money";
import { DAY, countNounGen } from "@/lib/arabic";
import type { AgePoint } from "./age-axis";

/** «لمن أدين بأكثر؟» — كلُّ مورّدٍ شريطٌ بقدر ما له، ولونُه عمرُ أقدم فاتورةٍ عليه مكتوباً بجانبه. */
export function OwedBars({ points, max = 6 }: { points: readonly AgePoint[]; max?: number }) {
  const top = [...points].sort((a, b) => b.owedMinor - a.owedMinor).slice(0, max);
  if (top.length === 0) return null;
  const most = Math.max(top[0].owedMinor, 1);
  return (
    <ul className="space-y-1">
      {top.map((p, i) => {
        const late = p.days > 90 ? "text-danger" : p.days > 60 ? "text-warn" : "text-muted";
        const fill = p.days > 90 ? "bg-danger" : p.days > 60 ? "bg-warn" : "bg-accent";
        return (
          <li key={p.id} className="relative -mx-2 grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 rounded-lg px-2 py-2 transition-colors hover:bg-hover">
            <Link href={p.href} className="truncate text-[13px] font-bold after:absolute after:inset-0">{p.name}</Link>
            <span className="text-[13px] font-bold"><Money minor={p.owedMinor} /></span>
            <span className="relative mt-1.5 h-2 self-center" aria-hidden>
              <span className="absolute inset-0 rounded-full bg-sunken/70" />
              <span className={`grow-x absolute inset-y-0 start-0 min-w-[3px] rounded-full ${fill}`} style={{ width: `${(p.owedMinor / most) * 100}%`, animationDelay: `${i * 40}ms` }} />
            </span>
            <span className={`text-end text-[11px] ${late} ${p.days > 60 ? "font-bold" : ""}`}>منذ {countNounGen(p.days, DAY)}</span>
          </li>
        );
      })}
    </ul>
  );
}
