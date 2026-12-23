import { PiggyBank } from "lucide-react";
import { T } from "@/components/i18n/t";
import { Money } from "@/components/money";
import { Card, LinkButton, Section } from "@/components/ui";
import type { SafeDrawBlock } from "@/lib/finance/safe-draw";
import { formatDay, formatMonth } from "@/lib/riyadh-time";
import { loadSafeDraw } from "@/services/safe-draw.service";

const BLOCK: Record<SafeDrawBlock, string> = {
  NO_BALANCE: "رصيد البنك غير معروف. استورد كشفاً فيه الرصيد ليُحسب الجواب.",
  STALE_BALANCE: "آخر كشف بنك قديم، وما خرج بعده غير معروف. استورد كشفاً حديثاً ليُحسب الجواب.",
  UNKNOWN_NEED: "بعض ما سيخرج مبلغه غير معروف، فلا يمكن أن يُقال لك «اسحب بأمان» فوقه:",
};

/** «كم تستطيع أن تسحب بأمان؟» — لمن يملك المال وحده؛ الجوابُ وسطورُه التي تجمع إليه. */
export async function SafeDraw() {
  const d = await loadSafeDraw();
  return (
    <Section id="safe-draw" title="كم تستطيع أن تسحب بأمان؟" icon={PiggyBank}
      hint="رصيدك بعد أن تطرح منه كل ما سيخرج حتى آخر الشهر المذكور، دون أن تحسب أي مبيعات قادمة.">
      <Card>
        {d.safeMinor === null ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1 basis-60 text-sm leading-relaxed text-ink-soft">
              {BLOCK[d.blocked ?? "NO_BALANCE"]}
              {d.unknown.length > 0 && <ul className="mt-1 list-inside list-disc text-xs text-muted">{d.unknown.map((u) => <li key={u}>{u}</li>)}</ul>}
            </div>
            {d.blocked !== "UNKNOWN_NEED" && <LinkButton href="/bank#import" variant="primary" size="sm">استورد كشفاً</LinkButton>}
          </div>
        ) : (
          <>
            <p className={`text-[1.75rem] font-bold leading-tight ${d.safeMinor === 0 ? "text-warn" : ""}`}><Money minor={d.safeMinor} currency /></p>
            <p className="mt-1 text-sm leading-relaxed text-ink-soft">
              {d.safeMinor > 0
                ? <T s="يبقى بعده ما يغطي كل ما عليك حتى آخر {0}، ولو لم يدخل ريال واحد." a={[formatMonth(d.throughMonth)]} />
                : <T s="الأسلم ألا تسحب الآن: لو لم يدخل شيء حتى آخر {0} لنقص الرصيد {1}." a={[formatMonth(d.throughMonth), <Money key="1" minor={d.shortMinor} />]} />}
            </p>
            <dl className="mt-4 divide-y divide-line-soft border-t border-line-soft text-xs">
              <div className="flex items-center justify-between gap-3 py-2">
                <dt className="min-w-0">{d.balanceAsOf ? <T s="الرصيد في كشف {0}" a={[<bdi key="0">{formatDay(d.balanceAsOf)}</bdi>]} /> : "الرصيد"}</dt>
                <dd className="shrink-0 font-bold"><Money minor={d.balanceMinor ?? 0} /></dd>
              </div>
              {d.less.map((l) => (
                <div key={l.key} className="flex items-center justify-between gap-3 py-2">
                  <dt className="min-w-0">{l.label}{l.estimate && <span className="text-muted"> · بعضه تقدير</span>}</dt>
                  <dd className="shrink-0 font-bold"><Money minor={-l.minor} /></dd>
                </div>
              ))}
            </dl>
            {((d.usualDrawMinor ?? 0) > 0 || d.monthlyGainMinor !== null) && (
              <p className="mt-3 text-[11px] leading-relaxed text-muted">
                {(d.usualDrawMinor ?? 0) > 0 && <T s="ما تحوّله لنفسك عادة (نحو {0} في الشهر) من هذا المبلغ لا فوقه. " a={[<Money key="0" minor={d.usualDrawMinor ?? 0} />]} />}
                {d.monthlyGainMinor !== null && <T s="ويزيد المبلغ نحو {0} مع كل شهر مبيعاته كأضعف أشهرك الثلاثة الأخيرة، وهذا تقدير." a={[<Money key="0" minor={d.monthlyGainMinor} />]} />}
              </p>
            )}
          </>
        )}
      </Card>
    </Section>
  );
}
