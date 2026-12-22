import { HandCoins } from "lucide-react";
import { DistributionForm, DistributionSent, DividendToggle } from "@/components/dividend-actions";
import { T } from "@/components/i18n/t";
import { Money } from "@/components/money";
import { Callout, Card, LinkButton, Meter, Section } from "@/components/ui";
import { formatDay, todayInRiyadh } from "@/lib/riyadh-time";
import type { DividendView } from "@/services/dividend.service";

/**
 * توزيعُ الأرباح — كم أُعلن، وكم خرج، وكم بقي ومتى. وما يشبهه من الحوالات «الشخصيّة» يُسأل عنه هنا:
 * حوالةُ ربحٍ تُحسب مصروفاً تُظهر الشهرَ خاسراً.
 */
export function DividendSection({ view: v, canEdit }: { view: DividendView; canEdit: boolean }) {
  const today = todayInRiyadh();
  if (v.distributions.length === 0 && v.transfers.length === 0 && !canEdit) return null;
  return (
    <Section id="dividends" title="توزيع الأرباح" icon={HandCoins} action={canEdit ? <DistributionForm today={today} /> : undefined}
      hint="نصيبك من ربح تحقّق. يخرج من البنك ولا يُطرح من الربح، وليس ديناً عليك. ما أعلنته ولم يخرج بعد يدخل في «النقد القادم».">
      {canEdit && v.suspects.length > 0 && (
        <Callout tone="warn" className="mb-3" title="أهذه الحوالة من توزيع الأرباح؟">
          <ul className="space-y-2">
            {v.suspects.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span><T s="{0} في {1}، وهي الآن مطروحة من ربح شهرها." a={[<strong key="0"><Money minor={t.amountMinor} /></strong>, <bdi key="1">{formatDay(t.day)}</bdi>]} /></span>
                <DividendToggle transactionId={t.id} dividend={false} />
              </li>
            ))}
          </ul>
        </Callout>
      )}
      {v.distributions.length === 0 && v.transfers.length === 0 ? (
        <p className="rounded-xl border border-line bg-raised px-4 py-3 text-xs leading-relaxed text-muted shadow-raised">
          لم تسجّل توزيع أرباح. إن حوّلت لنفسك ربحاً متراكماً فسجّله هنا، أو اضغط «من توزيع الأرباح» بجانب الحوالة في القائمة أدناه، فلا يظهر شهرها خاسراً.
        </p>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          {v.distributions.map((d) => (
            <Card key={d.id}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <p className="text-lg font-bold">
                  {d.leftMinor > 0 ? <T s="بقي {0} من {1}" a={[<Money key="0" minor={d.leftMinor} />, <Money key="1" minor={d.amountMinor} />]} /> : <T s="خرج كاملاً: {0}" a={[<Money key="0" minor={d.amountMinor} />]} />}
                </p>
                {canEdit && <DistributionForm existing={d} today={today} />}
              </div>
              <div className="mt-3"><Meter value={d.paidMinor} max={d.amountMinor} tone={d.leftMinor === 0 ? "ok" : "accent"} label="ما خرج من التوزيع" /></div>
              <p className="mt-2 text-xs leading-relaxed text-ink-soft">
                <T s="خرج {0} منذ {1}." a={[<Money key="0" minor={d.paidMinor} />, <bdi key="1">{formatDay(d.declaredOn)}</bdi>]} />{" "}
                {d.leftMinor > 0 && (d.sentOn
                  ? <T s="وحوّلت الباقي في {0}، ولم يصل كشف البنك بعد. حين يصل يُربط به وحده." a={[<bdi key="0">{formatDay(d.sentOn)}</bdi>]} />
                  : d.dueOn
                  ? <T s="والباقي في {0}." a={[<bdi key="0">{formatDay(d.dueOn)}</bdi>]} />
                  : "ولم تحدّد موعد الباقي، فيطرحه «النقد القادم» قبل غيره.")}
              </p>
              {d.leftMinor > 0 && <div className="mt-3 flex flex-wrap items-center gap-2">
                {canEdit && <DistributionSent id={d.id} sent={d.sentOn !== null} today={today} />}
                <LinkButton href="/cash" size="sm" variant="quiet">هل يكفي البنك بعده؟</LinkButton>
              </div>}
            </Card>
          ))}
          {v.transfers.length > 0 && (
            <Card padded={false}>
              <ul className="divide-y divide-line-soft">
                {v.transfers.map((t) => (
                  <li key={t.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5 text-[13px]">
                    <span><bdi>{formatDay(t.day)}</bdi>{canEdit && <span className="ms-2 inline-block"><DividendToggle transactionId={t.id} dividend /></span>}</span>
                    <strong><Money minor={t.amountMinor} /></strong>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      )}
      {v.beyondMinor > 0 && v.distributions.length > 0 && <p className="mt-2 text-xs text-ink-soft"><T s="وخرج {0} فوق ما أعلنته." a={[<Money key="0" minor={v.beyondMinor} />]} /></p>}
    </Section>
  );
}
