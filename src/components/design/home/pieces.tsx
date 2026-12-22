import Link from "next/link";
import { ArrowLeft, CircleCheck } from "lucide-react";
import { T } from "@/components/i18n/t";
import { Money, SignedDiff } from "@/components/money";
import { Delta, buttonClass } from "@/components/ui";
import { OTHER_ITEM, ORDER, countNoun, timeAgo } from "@/lib/arabic";
import { IMPACT_LABEL, SEVERITY_LABEL, type AttentionItem, type AttentionSeverity } from "@/lib/attention";
import type { WeekDue } from "@/lib/cash-outlook";
import { formatUnits } from "@/lib/finance/format";
import type { PulseView } from "@/lib/pulse";
import { formatClock, formatDay, formatWeekday } from "@/lib/riyadh-time";
import { BalanceScale } from "../balance-scale";
import { DayCurve } from "../day-curve";
import { RollingMoney } from "../rolling-money";

export interface HomeCash { balanceMinor: number | null; asOfDay: string | null; stale: boolean }

/** عنوانُ قسمٍ في النسخ الجديدة — كلمةٌ ورابطُها، بلا صندوق أيقونة. */
export function PanelHead({ title, href, link, children }: { title: string; href?: string; link?: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
      <h2 className="text-sm font-bold">{title}{children}</h2>
      {href && (
        <Link href={href} className="relative inline-flex items-center gap-1 text-xs font-bold text-accent after:absolute after:-inset-3 hover:underline hover:underline-offset-4">
          {link ?? "افتحها"}<ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
        </Link>
      )}
    </div>
  );
}

/** «كيف يمشي اليوم؟» — الرقمُ وفرقُه عن نظيره حتى الساعة نفسها، ثمّ أمس. */
export function SalesToday({ pulse, size }: { pulse: PulseView | null; size: "hero" | "panel" }) {
  if (!pulse || (pulse.readUntil === null && pulse.orders === 0)) {
    return (
      <div>
        <p className="text-2xl font-bold text-muted">غير معروف</p>
        <p className="mt-2 text-sm text-ink-soft">{pulse ? "لم تُقرأ مبيعات اليوم من فودكس بعد." : "لا مبيعات في فودكس بعد."}</p>
      </div>
    );
  }
  const y = pulse.lastDay;
  const compared = pulse.orders > 0 && pulse.vsLastWeekBp !== null && pulse.lastWeekToNowMinor !== null;
  return (
    <div className="min-w-0">
      <p className={`font-bold leading-none tracking-tight ${size === "hero" ? "text-(length:--fs-hero)" : "text-[2.25rem] sm:text-[2.75rem]"}`}><RollingMoney minor={pulse.paidMinor} /></p>
      <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-soft">
        {compared ? (
          <>
            <Delta pct={pulse.vsLastWeekBp! / 100} favourable={pulse.vsLastWeekBp! >= 0} />
            <SignedDiff minor={pulse.paidMinor - pulse.lastWeekToNowMinor!} />
            <T s="عن {0} الماضي حتى {1}، وكان {2}" a={[formatWeekday(pulse.businessDay).split(" ")[0], formatClock(pulse.readUntil ?? new Date()), <strong key="2" className="text-ink"><Money minor={pulse.lastWeekToNowMinor!} /></strong>]} />
          </>
        ) : pulse.orders === 0 ? "لم يُسجَّل طلب بعد في يوم العمل هذا." : "لا نظير قبل أسبوع للمقارنة."}
      </p>
      {y && y.paidMinor > 0 && (
        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
          <span>أمس <strong className="text-ink-soft"><Money minor={y.paidMinor} /></strong></span>
          {y.vsBp !== null && <><Delta pct={y.vsBp / 100} favourable={y.vsBp >= 0} /><span>عن {y.against === "USUAL" ? "معتاده" : "نظيره"}</span></>}
        </p>
      )}
    </div>
  );
}

/** ما تحت المنحنى: الطلباتُ ومتوسّطُها والأكثرُ طلباً وآخرُ مزامنة. */
export function SalesFoot({ pulse, className = "" }: { pulse: PulseView; className?: string }) {
  return (
    <p className={`flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted ${className}`}>
      {pulse.orders > 0 && <span><T s="{0} · متوسط الطلب {1}" a={[countNoun(pulse.orders, ORDER), <strong key="1" className="text-ink-soft"><Money minor={pulse.avgOrderMinor ?? 0} /></strong>]} /></span>}
      {pulse.topItems.length > 0 && <span>الأكثر طلباً: {pulse.topItems.map((t, i) => <span key={t.name}>{i > 0 && "، "}<bdi dir="auto" className="font-medium text-ink-soft">{t.name}</bdi> <bdi dir="ltr" className="nums">×{formatUnits(t.quantityMilli)}</bdi></span>)}</span>}
      {pulse.syncedAt && <span>فودكس، {timeAgo(pulse.syncedAt)}</span>}
    </p>
  );
}

export function SalesCurve({ pulse, className }: { pulse: PulseView; className?: string }) {
  return pulse.hours.length > 0 ? <DayCurve hours={pulse.hours} lastLabel={`${formatWeekday(pulse.businessDay).split(" ")[0]} الماضي`} className={className} /> : null;
}

/** «هل يكفي ما في البنك لما يخرج هذا الأسبوع؟» على مقياسٍ واحد. */
export function WeekScale({ cash, week, note }: { cash: HomeCash; week: WeekDue | null; note: string | null }) {
  if (cash.balanceMinor === null) return <p className="text-sm text-muted">الرصيد غير معروف. استورد كشفاً فيه عمود الرصيد.</p>;
  if (week === null) return <p className="text-sm text-muted">ما يخرج هذا الأسبوع لا يظهر لدورك.</p>;
  if (week.lines.length === 0) {
    return <p className="text-2xl font-bold"><Money minor={cash.balanceMinor} /><span className="mt-1 block text-sm font-normal text-ink-soft">لا مدفوعات مستحقة هذا الأسبوع.</span></p>;
  }
  return (
    <div className="min-w-0">
      <BalanceScale
        balanceMinor={cash.balanceMinor}
        outMinor={week.totalMinor}
        leftMinor={cash.balanceMinor - week.totalMinor}
        outLabel="يخرج هذا الأسبوع"
        parts={week.lines.map((l, i) => ({ id: `${l.label}-${i}`, label: l.label, amountMinor: l.amountMinor }))}
      />
      {note && <p className="mt-1 text-xs leading-relaxed text-muted">{note}</p>}
      <WeekWarning cash={cash} week={week} />
    </div>
  );
}

function WeekWarning({ cash, week }: { cash: HomeCash; week: WeekDue }) {
  if (!cash.stale && week.vatUnknown === 0) return null;
  return (
    <p className="mt-1 text-xs font-bold text-warn">
      {week.vatUnknown > 0 ? "ومعها ضريبة مستحقة لا يُعرف مبلغها بعد." : cash.asOfDay ? <T s="على رصيد {0}، وما بعده غير محسوب." a={[formatDay(cash.asOfDay)]} /> : null}
    </p>
  );
}

/** ما يخرج هذا الأسبوع وما يتبقّى بعده، جملةً — لخطّ الزمن الذي يعرض أيّامَه لا مجموعَه. */
export function WeekLine({ cash, week }: { cash: HomeCash | null; week: WeekDue | null }) {
  if (!cash || cash.balanceMinor === null || !week) return null;
  if (week.lines.length === 0) return <p className="mt-2 text-xs text-muted">لا مدفوعات مستحقة هذا الأسبوع.</p>;
  return (
    <div className="mt-2 text-xs text-muted">
      <p>يخرج هذا الأسبوع <strong className="text-ink-soft"><Money minor={week.totalMinor} /></strong>، ويتبقى <strong className="text-ink-soft"><Money minor={cash.balanceMinor - week.totalMinor} /></strong></p>
      <WeekWarning cash={cash} week={week} />
    </div>
  );
}

const MARK: Record<AttentionSeverity, string> = { CRITICAL: "text-danger", HIGH: "text-warn", MEDIUM: "text-info", OPPORTUNITY: "text-ok" };

/** أهمُّ ما ينتظر — صفوفٌ مرقَّمة: ما هو، وكم يساوي، وفعلُه. و`J`/`K` تتنقّل بينها كما في القائمة. */
export function Decisions({ items, total, roomy = false }: { items: readonly AttentionItem[]; total: number; roomy?: boolean }) {
  if (items.length === 0) {
    return (
      <p className="mt-4 flex items-start gap-2 text-sm text-ink-soft">
        <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-ok" strokeWidth={2} aria-hidden />
        <span><strong className="block text-ok">{total > 0 ? "لا شيء غير المبيعات يحتاج قرارك." : "لا شيء يحتاج قرارك."}</strong>لا مبالغ دُفعت مرتين، ولا دفعات بلا مستند، ولا مستندات تنتظر المراجعة.</span>
      </p>
    );
  }
  return (
    <>
      <ol className={roomy ? "mt-2 divide-y divide-(--rule,var(--line-soft))" : "mt-2 divide-y divide-line-soft"}>
        {items.map((i, n) => {
          const detail = `/attention?item=${encodeURIComponent(i.id)}`;
          const amount = i.impact.amountMinor !== null && i.impact.amountMinor > 0 ? i.impact.amountMinor : null;
          return (
            <li key={i.id} data-nav-item="" data-href={detail} className={`relative grid grid-cols-[1.75rem_minmax(0,1fr)] items-start gap-x-3 ${roomy ? "py-4 md:grid-cols-[1.75rem_minmax(0,1fr)_8.5rem_auto] md:items-center" : "py-3"}`}>
              <span className="relative font-(family-name:--font-display) text-xl font-bold leading-6 text-muted">
                <span className="nums" aria-hidden>{n + 1}</span>
              </span>
              <span className="min-w-0">
                <span className={`block text-[11px] font-bold ${MARK[i.severity]}`}>{SEVERITY_LABEL[i.severity]}</span>
                <Link href={detail} className={`font-bold leading-snug text-pretty wrap-anywhere hover:text-accent ${roomy ? "text-base" : "line-clamp-2 text-[13px]"}`}>{i.title}</Link>
                {roomy && <span className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted wrap-anywhere">{i.detail}</span>}
                <span className={`mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs ${roomy ? "md:hidden" : ""}`}>
                  <Link href={i.href} className="relative font-bold text-accent after:absolute after:-inset-2.5 hover:underline hover:underline-offset-4">{i.actionLabel ?? "اعرض التفاصيل"}</Link>
                  {amount !== null && <span className="text-muted"><strong className="text-ink"><Money minor={amount} /></strong> {IMPACT_LABEL[i.impact.kind]}</span>}
                </span>
              </span>
              {roomy && (
                <>
                  <span className="hidden text-end md:block">{amount !== null && <><span className="block text-base font-bold"><Money minor={amount} /></span><span className="block text-[11px] text-muted">{IMPACT_LABEL[i.impact.kind]}</span></>}</span>
                  <span className="hidden md:block"><Link href={i.href} className={buttonClass("secondary", "sm")}>{i.actionLabel ?? "اعرض التفاصيل"}</Link></span>
                </>
              )}
            </li>
          );
        })}
      </ol>
      {total > items.length && (
        <Link href="/attention" className="relative mt-2 inline-flex items-center gap-1 text-xs font-bold text-accent after:absolute after:-inset-3 hover:underline hover:underline-offset-4">
          <T s="و{0} في القائمة{1}" a={[countNoun(total - items.length, OTHER_ITEM), <ArrowLeft key="1" className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />]} />
        </Link>
      )}
    </>
  );
}
