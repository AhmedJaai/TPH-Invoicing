import { axisLabel, niceScale } from "@/lib/chart-scale";
import { Money } from "@/components/money";
import { T } from "@/components/i18n/t";

export interface ScalePart { id: string; label: string; amountMinor: number }

/**
 * «في البنك» و«سيخرج» على مقياسٍ واحد: الشريطُ الأوّل ما في الحساب، والثاني يبدأ من آخره ويرجع بقدر ما
 * يخرج — فيُرى ما يبقى بين الصفر ونهايته. وما زاد عن الرصيد يتجاوز بدايةَ المحور بلون الخطر.
 */
export function BalanceScale({ balanceMinor, outMinor, leftMinor, parts, outLabel }: {
  balanceMinor: number;
  outMinor: number;
  /** ما يبقى بعد الخروج — محسوباً حيث يُحسب، لا هنا. */
  leftMinor: number;
  parts: readonly ScalePart[];
  outLabel: string;
}) {
  const scale = niceScale([balanceMinor, outMinor], 4);
  const pct = (v: number) => (Math.max(0, v) / scale.hi) * 100;
  const short = leftMinor < 0;
  return (
    <figure aria-label="ما في البنك مقابل ما سيخرج" className="min-w-0">
      <div className="relative pb-6">
        {scale.ticks.map((t) => (
          <span key={t} className="absolute inset-y-0 border-s border-chart-grid" style={{ insetInlineStart: `${pct(t)}%` }} aria-hidden>
            <span className="nums absolute bottom-0 start-0 whitespace-nowrap text-[11px] text-muted" style={{ transform: `translateX(calc(var(--flow, -1) * ${t === scale.hi ? "-100%" : "-50%"}))` }}>{t === 0 ? "" : axisLabel("money", t, scale.hi)}</span>
          </span>
        ))}
        <div className="relative space-y-2 py-3">
          <Row label="في البنك" value={<Money minor={balanceMinor} />}>
            <span className="grow-x absolute inset-y-0 start-0 rounded-e-[5px] bg-accent" style={{ width: `${pct(balanceMinor)}%` }} />
          </Row>
          <Row label={outLabel} value={<Money minor={outMinor} />}>
            <span className="absolute inset-y-0 flex gap-[2px]" style={short ? { insetInlineStart: 0, width: `${pct(outMinor)}%` } : { insetInlineStart: `${pct(leftMinor)}%`, width: `${pct(outMinor)}%` }}>
              {parts.map((p) => (
                <span key={p.id} title={p.label} className={`grow-x h-full min-w-[3px] rounded-[3px] ${short ? "bg-danger" : "bg-warn"}`} style={{ flexGrow: p.amountMinor, flexBasis: 0 }} />
              ))}
            </span>
          </Row>
        </div>
      </div>
      <figcaption className="mt-1 text-sm">
        {short
          ? <span className="font-bold text-danger"><T s="لا يكفي، ينقصه {0}" a={[<Money key="0" minor={-leftMinor} />]} /></span>
          : <span className="text-ink-soft"><T s="يبقى بعدها {0}" a={[<strong key="0" className="text-ok"><Money minor={leftMinor} /></strong>]} /></span>}
      </figcaption>
    </figure>
  );
}

function Row({ label, value, children }: { label: string; value: React.ReactNode; children: React.ReactNode }) {
  return (
    <div>
      <p className="flex items-baseline justify-between gap-3 text-xs"><span className="text-ink-soft">{label}</span><span className="text-sm font-bold">{value}</span></p>
      <div className="relative mt-1 h-5" aria-hidden>{children}</div>
    </div>
  );
}
