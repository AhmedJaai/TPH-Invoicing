import { Fragment } from "react";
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
  CHOICE_GROUP_HINT, CHOICE_GROUP_LABEL, CHOICE_STATE_LABEL, type ChoiceRow,
} from "@/lib/choices";
import { formatDay } from "@/lib/riyadh-time";
import { loadChoiceLedger } from "@/services/choices.service";
import { T } from "@/components/i18n/t";
import type { Role } from "@/lib/permissions";

export const dynamic = "force-dynamic";

/** أجزاءُ العنوان كلٌّ بعزله — «Saudi Energy — 1 نوفمبر» كانت تُقرأ «نوفمبر Saudi Energy — 1». */
function Subject({ text }: { text: string }) {
  return <>{text.split(" — ").map((part, i) => <Fragment key={i}>{i > 0 && " — "}<bdi>{part}</bdi></Fragment>)}</>;
}

/** الاختيارُ سطرٌ: ما هو، وأثرُه، وزرُّه. «يعمل» يقولها رأسُ الصفحة مرّةً، والشارةُ لما لا يعمل وحده. */
function Row({ row: r, role }: { row: ChoiceRow; role: Role }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 sm:px-5">
      <div className="min-w-0 flex-1 basis-56">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 break-words text-[13px] font-bold leading-snug [overflow-wrap:anywhere]">
          {r.href ? <Link href={r.href} className="hover:underline"><Subject text={r.subject} /></Link> : <span><Subject text={r.subject} /></span>}
          {r.state === "NOT_APPLIED" && <Badge tone="warn" dot>{CHOICE_STATE_LABEL[r.state]}</Badge>}
        </p>
        <p className="mt-0.5 break-words text-[11px] leading-relaxed text-muted [overflow-wrap:anywhere]">
          <bdi>{r.choice}</bdi> · {r.decidedOn ? formatDay(r.decidedOn) : "تاريخه غير محفوظ"}
        </p>
        {r.reason && <p className={`mt-0.5 text-[11px] leading-relaxed ${r.state === "NOT_APPLIED" ? "font-bold text-warn" : "text-ink-soft"}`}>{r.reason}</p>}
      </div>
      {r.effectMinor !== null && r.state !== "NOT_APPLIED" && (
        <p className="shrink-0 text-end">
          <span className="block text-sm font-bold"><Money minor={r.effectMinor} signed /></span>
          <span className="block text-[11px] text-muted">{r.effectLabel}</span>
        </p>
      )}
      {r.revoke && can(role, r.revoke.needs) ? (
        <PostAction url={r.revoke.url} body={r.revoke.body} variant="quiet" done="سُحب الاختيار">
          <Undo2 className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
          {r.revoke.label}
        </PostAction>
      ) : !r.revoke && r.href ? (
        <LinkButton href={r.href} size="sm" variant="quiet">
          {r.state === "LOCKED" ? "افتح الإقرار" : "غيّره من مكانه"}
        </LinkButton>
      ) : null}
    </li>
  );
}

/**
 * ما يُفعل له شيء أوّلاً: ما لا يعمل ثم ما يعمل، والمقفلُ بإقرارٍ قُدّم سطرٌ واحد يُفتح — كانت ثلاثون
 * بطاقةً تكرّر «مقفل لأن الإقرار قُدّم» و«افتح الإقرار» قبل أوّل ما يُسحب.
 */
function GroupRows({ rows, role }: { rows: readonly ChoiceRow[]; role: Role }) {
  const locked = rows.filter((r) => r.state === "LOCKED");
  const live = [...rows.filter((r) => r.state === "NOT_APPLIED"), ...rows.filter((r) => r.state === "APPLIED")];
  return (
    <>
      {live.length > 0 && <ul className="divide-y divide-line-soft">{live.map((r) => <Row key={r.id} row={r} role={role} />)}</ul>}
      {locked.length > 0 && (
        <details className={live.length > 0 ? "border-t border-line-soft" : "mt-2"}>
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-4 py-2.5 text-xs font-bold text-ink-soft hover:text-accent sm:px-5">
            <Lock className="h-3.5 w-3.5 shrink-0 text-muted" strokeWidth={2} aria-hidden />
            <T s="مقفلة في إقرار قُدّم: {0}" a={[countNoun(locked.length, ITEM)]} />
          </summary>
          <ul className="divide-y divide-line-soft border-t border-line-soft bg-sunken/30">
            {locked.map((r) => (
              <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-4 py-2.5 text-[13px] sm:px-5">
                <span className="min-w-0 flex-1 basis-56">
                  <span className="block break-words font-bold [overflow-wrap:anywhere]">
                    {r.href ? <Link href={r.href} className="hover:text-accent hover:underline"><Subject text={r.subject} /></Link> : <Subject text={r.subject} />}
                  </span>
                  <span className="block text-[11px] leading-relaxed text-muted">{r.choice}{r.reason && <> · {r.reason}</>}</span>
                </span>
                {r.effectMinor !== null && <span className="shrink-0 font-bold"><Money minor={r.effectMinor} signed /></span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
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
                    {g.group === "rule" && idleRules.length > 0 && <Badge tone="muted">{`${idleRules.length} لم يُحتج إليها بعد`}</Badge>}
                  </summary>
                  <div className="border-t border-line-soft">
                    <p className="px-4 pt-3 text-xs leading-relaxed text-muted sm:px-5">{CHOICE_GROUP_HINT[g.group]}</p>
                    <GroupRows rows={g.rows} role={user.role} />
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
