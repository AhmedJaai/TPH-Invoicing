import Link from "next/link";
import { redirect } from "next/navigation";
import { CircleCheck, CircleSlash, ListChecks, Lock, Undo2 } from "lucide-react";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { PageShell } from "@/components/page-shell";
import { Money } from "@/components/money";
import { PostAction } from "@/components/post-action";
import { Badge, Callout, EmptyState, LinkButton, NoAccess, Section } from "@/components/ui";
import { ITEM, countNoun } from "@/lib/arabic";
import {
  CHOICE_GROUP_HINT, CHOICE_GROUP_LABEL, CHOICE_STATE_LABEL, type ChoiceRow, type ChoiceState,
} from "@/lib/choices";
import { formatDay } from "@/lib/riyadh-time";
import { loadChoiceLedger } from "@/services/choices.service";
import type { Role } from "@/lib/permissions";

export const dynamic = "force-dynamic";

const STATE_UI: Record<ChoiceState, { tone: "ok" | "warn" | "muted"; icon: typeof CircleCheck }> = {
  APPLIED: { tone: "ok", icon: CircleCheck },
  NOT_APPLIED: { tone: "warn", icon: CircleSlash },
  LOCKED: { tone: "muted", icon: Lock },
};

function Row({ row: r, role }: { row: ChoiceRow; role: Role }) {
  const ui = STATE_UI[r.state];
  return (
    <li className="px-4 py-3.5 sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1.5">
        <div className="min-w-0 flex-1 basis-56">
          <p className="break-words text-[13px] font-bold leading-snug [overflow-wrap:anywhere]" dir="auto">
            {r.href ? <Link href={r.href} className="hover:underline">{r.subject}</Link> : r.subject}
          </p>
          <p className="mt-0.5 break-words text-xs leading-relaxed text-ink-soft [overflow-wrap:anywhere]" dir="auto">{r.choice}</p>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
            <Badge tone={ui.tone} dot>{CHOICE_STATE_LABEL[r.state]}</Badge>
            <span>{r.decidedOn ? formatDay(r.decidedOn) : "تاريخه غير محفوظ"}</span>
          </p>
        </div>
        <div className="shrink-0 text-end">
          {r.effectMinor !== null ? (
            <>
              <span className="block text-[11px] text-muted">{r.effectLabel}</span>
              <span className="block text-sm font-bold"><Money minor={r.effectMinor} signed /></span>
            </>
          ) : (
            <span className="block text-[11px] text-muted">لا أثر له يُحسب بالريال</span>
          )}
        </div>
      </div>
      {r.reason && (
        <p className={`mt-2 rounded-lg border px-3 py-2 text-[11px] leading-relaxed ${r.state === "NOT_APPLIED" ? "border-warn/25 bg-warn-bg text-ink" : "border-line-soft bg-sunken/60 text-ink-soft"}`} dir="auto">
          {r.reason}
        </p>
      )}
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {r.revoke && can(role, r.revoke.needs) && (
          <PostAction url={r.revoke.url} body={r.revoke.body} variant="secondary" done="سُحب الاختيار">
            <Undo2 className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
            {r.revoke.label}
          </PostAction>
        )}
        {!r.revoke && r.href && (
          <LinkButton href={r.href} size="sm" variant="quiet">
            {r.state === "LOCKED" ? "افتح الإقرار" : "غيّره من مكانه"}
          </LinkButton>
        )}
      </div>
    </li>
  );
}

/**
 * «ما قرّرتَه» — دفترُ اختيارات صاحب المقهى (`lib/choices.ts`).
 *
 * كلُّ ما كتبه أو اختاره بيده في موضعٍ واحد، بحاله اليوم وأثره بالريال، ومعه زرُّ
 * سحبه. وما اختاره ولا يُطبَّق الآن يُرفع إلى رأس الصفحة بسببه — فلا يُكتشف من
 * ارتفاع رقم.
 */
export default async function ChoicesPage() {
  const user = await currentUser();
  if (!user) redirect("/login?from=/settings/choices");
  if (!can(user.role, "amounts:view")) {
    return (
      <PageShell user={user} title="ما قرّرته">
        <NoAccess what="دفتر الاختيارات" />
      </PageShell>
    );
  }

  const ledger = await loadChoiceLedger(!can(user.role, "payroll:view"));

  const idleRules = ledger.notApplied.filter((r) => r.group === "rule");

  const notWorking = ledger.notApplied.filter((r) => r.group !== "rule");

  return (
    <PageShell
      user={user}
      title="ما قرّرته"
      intro="كل ما اخترته أو كتبته بنفسك، مع حالته اليوم، وأثره بالريال حيث يمكن حسابه، وزر سحبه. لا يتوقف أي اختيار بصمت، وما لا يُطبَّق منها يظهر هنا مع سببه."
    >
      {ledger.total === 0 ? (
        <EmptyState
          icon={ListChecks}
          title="لم تتخذ أي قرار بنفسك بعد."
          hint="حين تضيف حركة إلى الإقرار، أو تغلق تنبيهاً، أو تكتب سياسة لمورّد أو قاعدة تصنيف، يظهر قرارك هنا مع تاريخه وأثره."
        />
      ) : (
        <>
          {/*
            قاعدةُ تصنيفٍ لم تطابق حركةً بعد لا أثرَ لها ولا ضرر — كانت ٤٣ منها تُعدّ تحت «اختيارات لا
            تعمل» التحذيريّة بجانب ما يغيّر الإقرار فعلاً، فيغرق المهمُّ في ما لا يُفعل له شيء.
          */}
          {notWorking.length > 0 && (
            <Callout tone="warn" icon={CircleSlash} title={`اختيارات لا تعمل الآن: ${countNoun(notWorking.length, ITEM)}`}>
              اخترتها لكنها لا تعمل اليوم. سبب كل منها في أول قسمه أدناه. اختيارك محفوظ كما هو، فاسحبه أو عالج السبب.
            </Callout>
          )}
          {notWorking.length > 0 ? null : (
            <Callout tone="ok" icon={CircleCheck} title={`${countNoun(ledger.total, ITEM)}: كلها تعمل كما اخترت، أو مقفلة بإقرار سابق`} />
          )}

          {/*
            كانت الأبوابُ كلُّها مفتوحةً بـ١٩١ بنداً (٤٧ شاشةً على الجوّال) وأغلبُها يعمل كما اختير.
            فالبابُ سطرٌ بعدده وحاله، ويُفتح وحده ما فيه اختيارٌ لا يعمل. لا يُحذف بندٌ ولا زرُّ سحب.
          */}
          <div className="mt-5 space-y-2.5">
            {ledger.byGroup.map((g) => {
              const broken = g.group === "rule" ? 0 : g.rows.filter((r) => r.state === "NOT_APPLIED").length;
              return (
                <details key={g.group} id={g.group} open={broken > 0} className="group scroll-mt-20 rounded-xl border border-line bg-raised shadow-raised">
                  <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 sm:px-5">
                    <span className="min-w-0 flex-1 text-sm font-bold">{CHOICE_GROUP_LABEL[g.group]}</span>
                    <span className="nums text-xs text-muted">{countNoun(g.rows.length, ITEM)}</span>
                    {/* «يعمل» يقوله السطرُ الأخضر أعلاه مرّةً واحدة؛ والشارةُ لما يختلف وحده */}
                    {broken > 0 && <Badge tone="warn" dot>{`${countNoun(broken, ITEM)} لا تعمل`}</Badge>}
                    {g.group === "rule" && idleRules.length > 0 && <Badge tone="muted">{`${idleRules.length} لم تطابق حركة بعد`}</Badge>}
                  </summary>
                  <div className="border-t border-line-soft">
                    <p className="px-4 pt-3 text-xs leading-relaxed text-muted sm:px-5">{CHOICE_GROUP_HINT[g.group]}</p>
                    <ul className="divide-y divide-line-soft">
                      {g.rows.map((r) => <Row key={r.id} row={r} role={user.role} />)}
                    </ul>
                  </div>
                </details>
              );
            })}
          </div>

          {ledger.olderVatChoices.count > 0 && (
            <Section title="اختيارات إقرارات سابقة" hint="أرباع سابقة لا يُعاد حسابها هنا، وتُفتح من صفحة إقرارها.">
              <div className="flex flex-wrap gap-2">
                {ledger.olderVatChoices.quarters.map((q) => (
                  <LinkButton key={q.key} href={`/close/vat?period=${q.key}`} size="sm">{q.label}</LinkButton>
                ))}
              </div>
            </Section>
          )}
        </>
      )}
    </PageShell>
  );
}
