import Link from "next/link";
import { redirect } from "next/navigation";
import { and, desc, eq, inArray, not, sql, type SQL } from "drizzle-orm";
import {
  Bot, Boxes, ChevronDown, FileText, Landmark, ListChecks, Sparkles, Store, UserRound, Users, Wallet, CircleDot, type LucideIcon,
} from "lucide-react";
import { invoiceHref } from "@/lib/invoice-profile";
import { isRecordId } from "@/lib/figure-history";
import { db } from "@/db";
import { auditLogs, users } from "@/db/schema";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { PageShell } from "@/components/page-shell";
import { EmptyState, LinkTabs, NoAccess } from "@/components/ui";
import { buttonClass } from "@/components/ui-tokens";
import { ENTITY_LABEL, actionLabel } from "@/lib/audit-labels";
import { AUDIT_KIND_LABEL, KIND_PATTERN, LEARNED_ACTIONS, auditKind, auditRuns, isAuditKind, type AuditKind } from "@/lib/audit-kinds";
import { todayInRiyadh, isoDay } from "@/lib/riyadh-time";
import { txHref } from "@/lib/inspector";
import { auditActorName, isSystemAudit } from "@/lib/audit-actor";
import { AuditDetail } from "@/components/record-history";
import { TIME, countNoun } from "@/lib/arabic";

export const dynamic = "force-dynamic";

/**
 * سجلُّ التدقيق — «ما الذي تغيّر» مقروءاً.
 *
 * كان قائمةً واحدة بستّين سطراً، نصفُها تعلّمٌ آليّ يكتبه النظام بالمئات
 * فيُغرق ما فعله إنسان. صار أياماً (اليوم · أمس · تاريخ) وتحت كلّ يومٍ
 * أفعالُه برمز بابها، ومَن فعل، ووجهةُ السجلّ، والتفصيلُ خلف «التفاصيل».
 * والأبوابُ تُرشَّح من العنوان (`?kind=`)، والتعلّمُ الآليّ مخفيٌّ إلّا إذا طُلب.
 */

const WHEN_TIME = new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", {
  timeZone: "Asia/Riyadh", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const DAY_KEY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit" });
const DAY_LABEL = new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", { timeZone: "Asia/Riyadh", weekday: "long", day: "numeric", month: "long", year: "numeric" });

const KIND_ICON: Record<AuditKind, LucideIcon> = {
  money: Wallet,
  documents: FileText,
  bank: Landmark,
  suppliers: Store,
  inventory: Boxes,
  payroll: Users,
  tasks: ListChecks,
  learned: Sparkles,
  other: CircleDot,
};

const KIND_TONE: Record<AuditKind, string> = {
  money: "bg-accent-soft text-accent",
  documents: "bg-info-bg text-info",
  bank: "bg-sand-bg text-sand",
  suppliers: "bg-plum-bg text-plum",
  inventory: "bg-ok-bg text-ok",
  payroll: "bg-info-bg text-info",
  tasks: "bg-info-bg text-info",
  learned: "bg-sunken text-muted",
  other: "bg-sunken text-ink-soft",
};

const SIZE = 60;

function entityLink(entityType: string, entityId: string): React.ReactNode {
  /* قيدٌ جماعيّ («14 فاتورة») لا معرّفَ له يُفتح — يُقال نصّاً */
  if ((entityType === "invoice" || entityType === "bank_transaction") && !isRecordId(entityId)) {
    return /\d/.test(entityId) && /\p{L}/u.test(entityId) ? entityId : ENTITY_LABEL[entityType] ?? "سجل";
  }
  if (entityType === "invoice") return <Link href={invoiceHref(entityId)} className="font-bold text-accent hover:underline">فاتورة</Link>;
  if (entityType === "bank_transaction") return <Link href={txHref(encodeURIComponent(entityId))} className="font-bold text-accent hover:underline">حركة بنكية</Link>;
  if (entityType === "month") return <Link href="/close" className="font-bold text-accent hover:underline">إقفال الشهر</Link>;
  return ENTITY_LABEL[entityType] ?? "سجل";
}

interface AuditRow {
  id: string; action: string; entityType: string; entityId: string; before: unknown; after: unknown;
  at: Date; actorId: string | null; actorName: string | null; actorEmail: string | null;
}

const isObject = (v: unknown): boolean => v !== null && typeof v === "object";

/** سطرُ الفعل: بابُه برمزه، وما فُعل، ومَن فعله، ومتى. */
function Line({ r, times = 1, since, more = false, link = false }: { r: AuditRow; times?: number; since?: Date; more?: boolean; link?: boolean }) {
  const k = auditKind(r.action);
  const Icon = KIND_ICON[k];
  const first = since ? WHEN_TIME.format(since) : null;
  const last = WHEN_TIME.format(r.at);
  return (
    <div className="flex min-h-11 items-center gap-3 px-4 py-2">
      <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${KIND_TONE[k]}`} title={AUDIT_KIND_LABEL[k]}>
        <Icon className="h-4 w-4" strokeWidth={2} aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-bold">
          {actionLabel(r.action)}
          {times > 1 && <span className="ms-2 text-[11px] font-medium text-muted">{countNoun(times, TIME)}</span>}
        </p>
        <p className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
          {isSystemAudit(r)
            ? <Bot className="h-3 w-3" strokeWidth={2} aria-hidden />
            : <UserRound className="h-3 w-3" strokeWidth={2} aria-hidden />}
          {auditActorName({ ...r, actorName: r.actorName ?? r.actorEmail })} · {link ? entityLink(r.entityType, r.entityId) : ENTITY_LABEL[r.entityType] ?? "سجل"}
        </p>
      </div>
      <p className="nums shrink-0 text-[11px] text-muted"><bdi>{first && first !== last ? `${first}–${last}` : last}</bdi></p>
      {more ? <ChevronDown className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} aria-hidden /> : <span className="w-4 shrink-0" aria-hidden />}
    </div>
  );
}

/** السطرُ كلُّه يفتح تفصيلَه — ورابطُ السجلّ نفسه داخله، فلا رابطَ داخل زرٍّ يفتح. */
function Entry({ r }: { r: AuditRow }) {
  if (!isObject(r.after) && !isObject(r.before)) return <Line r={r} link />;
  return (
    <details>
      <summary className="cursor-pointer list-none transition-colors hover:bg-hover [&::-webkit-details-marker]:hidden">
        <Line r={r} more />
      </summary>
      <div className="px-4 pb-3">
        <p className="mb-2 text-[11px] text-muted">{entityLink(r.entityType, r.entityId)}</p>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3 rounded-lg bg-sunken/60 p-3 sm:grid-cols-2">
          <AuditDetail value={r.before} compare={r.after} label="قبل" />
          <AuditDetail value={r.after} compare={r.before ?? undefined} label={r.before ? "بعد" : "ما سُجّل"} />
        </div>
      </div>
    </details>
  );
}

export default async function AuditTrailPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string; page?: string }>;
}) {
  const user = await currentUser();
  if (!user) redirect("/login?from=/settings/audit");
  if (!can(user.role, "audit:view")) {
    return (
      <PageShell user={user} width="wide" title="سجل التدقيق">
        <NoAccess what="سجل التدقيق" />
      </PageShell>
    );
  }

  const p = await searchParams;
  const page = Math.max(1, Math.min(10_000, Number(p.page ?? "1") || 1));
  const kind: AuditKind | null = isAuditKind(p.kind) ? p.kind : null;

  const conditions: SQL[] = [];
  if (kind === "learned") conditions.push(inArray(auditLogs.action, [...LEARNED_ACTIONS]));
  else conditions.push(not(inArray(auditLogs.action, [...LEARNED_ACTIONS])));
  if (kind && kind !== "learned") {
    if (kind === "other") {
      for (const [, pattern] of KIND_PATTERN) conditions.push(sql`${auditLogs.action} !~ ${pattern}`);
    } else {
      const pattern = KIND_PATTERN.find(([k]) => k === kind)?.[1];
      if (pattern) conditions.push(sql`${auditLogs.action} ~ ${pattern}`);
    }
  }

  const rows = await db
    .select({
      id: auditLogs.id,
      action: auditLogs.action,
      entityType: auditLogs.entityType,
      entityId: auditLogs.entityId,
      before: auditLogs.before,
      after: auditLogs.after,
      at: auditLogs.at,
      actorId: auditLogs.actorId,
      actorName: users.name,
      actorEmail: users.email,
    })
    .from(auditLogs)
    .leftJoin(users, eq(users.id, auditLogs.actorId))
    .where(and(...conditions))
    .orderBy(desc(auditLogs.at))
    .limit(SIZE)
    .offset((page - 1) * SIZE);

  /* أيّامٌ بتوقيت الرياض، بترتيب ما وقع */
  const today = todayInRiyadh();
  const y = new Date(`${today}T12:00:00Z`);
  y.setUTCDate(y.getUTCDate() - 1);
  const yesterday = isoDay(y);
  const days = new Map<string, typeof rows>();
  for (const r of rows) {
    const key = DAY_KEY.format(r.at);
    days.set(key, [...(days.get(key) ?? []), r]);
  }

  const tab = (k: AuditKind | null) => (k ? `/settings/audit?kind=${k}` : "/settings/audit");
  const pageHref = (n: number) => `/settings/audit?${kind ? `kind=${kind}&` : ""}page=${n}`;

  return (
    <PageShell
      user={user}
      width="page"
      title="سجل التدقيق"
      intro="كل ما نُفّذ، ومن نفّذه، ومتى، بتوقيت الرياض. لا يمكن تعديل هذا السجل ولا حذف شيء منه."
    >
      <div className="mb-6">
        <LinkTabs
          label="النوع"
          items={[
            { href: tab(null), label: "كل ما نُفّذ", active: kind === null },
            ...(["money", "documents", "bank", "suppliers", "inventory", "learned"] as const).map((k) => ({
              href: tab(k),
              label: AUDIT_KIND_LABEL[k],
              active: kind === k,
            })),
          ]}
        />
      </div>

      {rows.length === 0 ? (
        <EmptyState
          title={page > 1 ? "لا توجد سجلات أقدم." : "لا توجد سجلات من هذا النوع بعد."}
          hint="كل إجراء يسجّل مبلغاً أو يغيّر حالة يُسجَّل هنا مع اسم من نفّذه ووقته."
          action={page > 1 ? <Link href={pageHref(page - 1)} className={buttonClass("secondary", "sm")}>الأحدث</Link> : undefined}
        />
      ) : (
        <div className="space-y-8">
          {[...days].map(([day, list]) => (
            <section key={day} aria-label={day} className="ui-section">
              <h2 className="ui-section-head sticky top-(--app-header) z-[5] -mx-1 mb-3 bg-surface/90 px-1 py-1.5 text-[13px] font-bold backdrop-blur">
                {day === today ? "اليوم" : day === yesterday ? "أمس" : DAY_LABEL.format(new Date(`${day}T12:00:00+03:00`))}
                <span className="ms-2 text-[11px] font-medium text-muted"><span className="nums">{list.length}</span></span>
              </h2>
              <ol className="relative space-y-2">
                {auditRuns(list).map((run) => (
                  <li key={run[0].id} className="overflow-hidden rounded-xl border border-line bg-raised shadow-raised">
                    {run.length === 1 ? <Entry r={run[0]} /> : (
                      <details>
                        <summary className="cursor-pointer list-none transition-colors hover:bg-hover [&::-webkit-details-marker]:hidden">
                          <Line r={run[0]} times={run.length} since={run[run.length - 1].at} more />
                        </summary>
                        <ul className="divide-y divide-line-soft border-t border-line-soft bg-sunken/30">
                          {run.map((r) => <li key={r.id}><Entry r={r} /></li>)}
                        </ul>
                      </details>
                    )}
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>
      )}

      {(page > 1 || rows.length === SIZE) && rows.length > 0 && (
        <nav aria-label="الصفحات" className="mt-8 flex items-center justify-between gap-3">
          {page > 1 ? <Link href={pageHref(page - 1)} className={buttonClass("secondary", "sm")}>الأحدث</Link> : <span />}
          {rows.length === SIZE ? <Link href={pageHref(page + 1)} className={buttonClass("secondary", "sm")}>الأقدم</Link> : <span />}
        </nav>
      )}
    </PageShell>
  );
}
