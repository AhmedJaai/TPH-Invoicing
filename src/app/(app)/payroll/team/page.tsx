import { redirect } from "next/navigation";
import { BookOpen, ChevronLeft, FileText, Inbox, Link2, MapPin, Users, Wifi } from "lucide-react";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { PageShell } from "@/components/page-shell";
import { PostAction } from "@/components/post-action";
import { AttendancePlaceForm, CheckinLinkPanel } from "@/components/payroll/forms";
import { BoardEditor, BoardRow, DecideButtons } from "@/components/payroll/team-admin";
import { Badge, Card, EmptyState, NoAccess, Section } from "@/components/ui";
import { addDays, currentMonthRiyadh, formatDay, formatMonth, todayInRiyadh } from "@/lib/riyadh-time";
import { formatQuantity } from "@/lib/team-units";
import { WASTE_REASON_LABEL } from "@/lib/inventory/waste-board";
import { TEAM_APP_NAME } from "@/lib/team-app";
import { WEEKDAY_LABEL } from "@/lib/payroll/attendance";
import { employedOn } from "@/lib/payroll/day-board";
import { loadAttendanceSettings, loadEmployees, publishedSlipMonths } from "@/services/payroll.service";
import { BOARD_KINDS, BOARD_LABEL, decidedRequests, loadBoard, pendingRequests, type RequestView } from "@/services/team-board.service";
import type { TeamBoardKind } from "@/db/schema";

export const dynamic = "force-dynamic";

const KIND = { BOARD_EDIT: "اقتراح تعديل", LEAVE: "إجازة", SWAP: "تبديل", WASTE: "تالف أو ضائع" } as const;
const APPROVE = { BOARD_EDIT: "اعتمد التعديل", LEAVE: "اعتمد الإجازة", SWAP: "اعتمد التبديل", WASTE: "سجّله في الهدر" } as const;

/**
 * «TPH Team» عند صاحب المقهى: طلباتُ الموظّفين تنتظر قرارَه، والمرجعُ الذي يقرؤونه، ونشرُ قسائمهم.
 */
export default async function TeamAdminPage() {
  const user = await currentUser();
  if (!user) redirect("/login?from=/payroll/team");
  if (!can(user.role, "payroll:view")) return <PageShell user={user} title="تطبيق الفريق"><NoAccess what="الموظفين" /></PageShell>;
  const canEdit = can(user.role, "payroll:edit");
  const month = currentMonthRiyadh();
  const lastMonth = addDays(`${month}-01`, -1).slice(0, 7);
  const [pending, decided, board, published, list, settings] = await Promise.all([
    pendingRequests(), decidedRequests(), loadBoard(), publishedSlipMonths(), loadEmployees(), loadAttendanceSettings(),
  ]);
  const working = list.filter((e) => employedOn(e, todayInRiyadh()));

  return (
    <PageShell user={user} title="تطبيق الفريق" intro={`${TEAM_APP_NAME} على جوال كل موظف: يسجّل حضوره ويقرأ مرجعك ويطلب إجازة أو تبديلاً. لا يُنفَّذ طلب قبل أن تعتمده.`}>
      <Section id="requests" title="طلبات تنتظرك" icon={Inbox} count={pending.length}>
        {pending.length === 0 ? <EmptyState compact icon={Inbox} title="لا طلبات تنتظر." /> : (
          <ul className="space-y-3">{pending.map((r) => <RequestCard key={r.id} r={r} canEdit={canEdit} />)}</ul>
        )}
      </Section>

      <Section id="slips" title="قسيمة الراتب في تطبيقهم" icon={FileText} hint="لا يرى الموظف قسيمته إلا بعد أن تنشرها، ويرى آخر شهر نشرته.">
        <ul className="divide-y divide-line rounded-xl border border-line bg-raised shadow-raised">
          {[month, lastMonth].map((m) => (
            <li key={m} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
              <span className="min-w-0 flex-1 font-bold">{formatMonth(m)}</span>
              {published.includes(m) ? <Badge tone="ok">منشورة</Badge> : <Badge tone="muted">غير منشورة</Badge>}
              {canEdit && <PostAction url="/api/payroll/team" body={{ action: "publish", month: m, published: !published.includes(m) }} variant="quiet" done="حُفظ">{published.includes(m) ? "أخفها" : "انشرها"}</PostAction>}
            </li>
          ))}
        </ul>
      </Section>

      {/* الرابطُ يُرسل مرّةً لكلّ موظّف — فمكانُه التطبيقُ لا صفحةُ الحضور التي تُفتح كلَّ يوم */}
      <Section id="links" title="روابط الموظفين" icon={Link2} count={working.length} hint="لكل موظف رابط خاص: يسجّل منه حضوره، ويصوّر الفواتير، ويرسل لك رسائله. أرسله له مرة واحدة فيضيفه إلى شاشة جواله باسم TPH Team. إن ضاع جواله فأنشئ رابطاً جديداً فيبطل القديم.">
        {working.length === 0 ? <EmptyState compact icon={Users} title="أضف الموظفين أولاً." /> : (
          <ul className="divide-y divide-line rounded-xl border border-line bg-raised shadow-raised">
            {[...working].sort((a, b) => Number(a.hasCheckinLink) - Number(b.hasCheckinLink)).map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5">
                <span className="min-w-0 flex-1 basis-40 text-sm">
                  <span className="font-bold">{e.name}</span>
                  <span className={`block text-[11px] ${e.hasCheckinLink ? "text-muted" : "font-bold text-warn"}`}>{e.hasCheckinLink ? "رابطه مفعّل" : "لا رابط له بعد"}</span>
                </span>
                {canEdit && <CheckinLinkPanel employeeId={e.id} name={e.name} phone={e.phone} hasLink={e.hasCheckinLink} />}
              </li>
            ))}
          </ul>
        )}
      </Section>

      {/* مرجعٌ واحد بأبوابه — كانت ستّةَ أقسامٍ بستّة عناوين وأصفارٍ تملأ الصفحة */}
      <Section id="reference" title="ما يقرؤه الفريق" icon={BookOpen} count={board.length} hint="كل باب يظهر للفريق حين تكتب فيه، والإعلان يظهر أول ما يفتحون التطبيق.">
        <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-raised shadow-raised">
          {BOARD_KINDS.map((kind: TeamBoardKind) => {
            const items = board.filter((b) => b.kind === kind);
            return (
              <li key={kind} id={`board-${kind}`} className="scroll-mt-24">
                <details className="group" open={items.length > 0 || undefined}>
                  <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 py-2.5 hover:bg-hover">
                    <span className="min-w-0 flex-1 text-sm font-bold">{BOARD_LABEL[kind]}</span>
                    <span className="text-[11px] text-muted">{items.length > 0 ? <span className="nums nums-count">{items.length}</span> : "فارغ"}</span>
                    <ChevronLeft className="h-4 w-4 shrink-0 text-muted transition-transform duration-200 group-open:-rotate-90 motion-reduce:transition-none" aria-hidden />
                  </summary>
                  <div className="border-t border-line-soft">
                    {items.length > 0 && (
                      <ul className="divide-y divide-line-soft">
                        {items.map((i) => canEdit ? <BoardRow key={i.id} kind={kind} item={i} /> : <li key={i.id} className="px-4 py-3 text-sm font-bold">{i.title}</li>)}
                      </ul>
                    )}
                    {canEdit && (items.length === 0
                      ? <div className="bg-sunken/30 p-4"><BoardEditor kind={kind} /></div>
                      : (
                        <details className="border-t border-line-soft bg-sunken/30">
                          <summary className="cursor-pointer px-4 py-3 text-xs font-bold text-accent">أضف {BOARD_LABEL[kind]}</summary>
                          <div className="px-4 pb-4"><BoardEditor kind={kind} /></div>
                        </details>
                      ))}
                    {!canEdit && items.length === 0 && <p className="px-4 py-3 text-xs text-muted">لا شيء هنا بعد.</p>}
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      </Section>

      {decided.length > 0 && (
        <Section title="ما قرّرته" icon={Inbox} count={decided.length}>
          <ul className="divide-y divide-line rounded-xl border border-line bg-raised shadow-raised">
            {decided.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1">{KIND[r.kind]} · {r.employeeName} · {summary(r)}</span>
                {r.status === "APPROVED" ? <Badge tone="ok">اعتُمد</Badge> : <Badge tone="muted">رُفض</Badge>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section id="place" title="كيف يُعرف أنه في المقهى" icon={MapPin} hint="شاهدان، ويكفي أحدهما: موقع الجوال داخل دائرة حول المقهى، أو اتصاله بشبكة واي فاي المقهى. ما لا شاهد له يُسجَّل ويُعرض عليك.">
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
          <Card>
            <h3 className="mb-1 flex items-center gap-2 text-sm font-bold"><MapPin className="h-4 w-4 text-muted" aria-hidden />موقع المقهى</h3>
            <p className="mb-3 text-xs text-muted">{settings.place ? `محفوظ، بنصف قطر ${settings.place.radiusM} متر.` : "غير محفوظ."}</p>
            {canEdit && (
              <>
                <AttendancePlaceForm current={settings.place ? { lat: (settings.place.latMicro / 1_000_000).toFixed(6), lng: (settings.place.lngMicro / 1_000_000).toFixed(6), radiusM: settings.place.radiusM } : null} />
                {settings.place && <div className="mt-2"><PostAction url="/api/payroll/attendance" body={{ action: "place-clear" }} variant="quiet" done="أُزيل">أزل الموقع</PostAction></div>}
              </>
            )}
          </Card>
          <Card>
            <h3 className="mb-1 flex items-center gap-2 text-sm font-bold"><Wifi className="h-4 w-4 text-muted" aria-hidden />شبكة المقهى</h3>
            <p className="mb-3 text-xs leading-relaxed text-muted">
              {settings.networkIp ? <>محفوظة (<span className="nums" dir="ltr">{settings.networkIp}</span>). من يسجّل وهو على واي فاي المقهى يُعدّ في المقهى ولو ضعف موقعه.</> : "غير محفوظة. افتح هذه الصفحة من جوالك وهو متصل بواي فاي المقهى، واضغط الزر."}
            </p>
            {canEdit && (
              <span className="flex flex-wrap gap-2">
                <PostAction url="/api/payroll/attendance" body={{ action: "network" }} variant="secondary" done="حُفظت الشبكة">احفظ الشبكة التي أنا عليها الآن</PostAction>
                {settings.networkIp && <PostAction url="/api/payroll/attendance" body={{ action: "network-clear" }} variant="quiet" done="أُزيلت">أزلها</PostAction>}
              </span>
            )}
            <p className="mt-3 text-[11px] leading-relaxed text-muted">إن تغيّر عنوان الإنترنت عند شركة الاتصالات (يحدث أحياناً بعد إعادة تشغيل الراوتر) فاحفظها من جديد. الموقع يبقى الشاهد الأساسي.</p>
          </Card>
        </div>
      </Section>
    </PageShell>
  );
}

function summary(r: RequestView): string {
  if (r.kind === "LEAVE") return r.toDay && r.toDay !== r.fromDay ? `${formatDay(r.fromDay!)} إلى ${formatDay(r.toDay)}` : formatDay(r.fromDay!);
  if (r.kind === "SWAP") {
    if (r.permanent) return `دائماً: راحة ${r.employeeName} ${WEEKDAY_LABEL[new Date(`${r.fromDay}T00:00:00Z`).getUTCDay()]} براحة ${r.withEmployeeName ?? "زميل"} ${r.toDay ? WEEKDAY_LABEL[new Date(`${r.toDay}T00:00:00Z`).getUTCDay()] : ""}`;
    return `لمرة واحدة: راحة ${r.employeeName} ${formatDay(r.fromDay!)} براحة ${r.withEmployeeName ?? "زميل"} ${r.toDay ? formatDay(r.toDay) : ""}`;
  }
  if (r.kind === "WASTE") return `${r.productName ?? "صنف"} ${r.quantityMilli !== null && r.unit ? formatQuantity(r.quantityMilli, r.unit) : ""}`;
  return r.boardTitle ?? "بطاقة حُذفت";
}

function RequestCard({ r, canEdit }: { r: RequestView; canEdit: boolean }) {
  return (
    <li className="flex flex-wrap items-start gap-3 rounded-2xl border border-accent-line bg-raised p-4 shadow-raised">
      <div className="min-w-0 flex-1 basis-60">
        <p className="text-sm font-bold">{KIND[r.kind]} · {r.employeeName}</p>
        <p className="mt-0.5 text-xs text-ink-soft">{summary(r)}{r.kind === "WASTE" && r.wasteReason ? ` · ${WASTE_REASON_LABEL[r.wasteReason as keyof typeof WASTE_REASON_LABEL] ?? r.wasteReason}` : ""}</p>
        {r.kind === "SWAP" && <p className="mt-1 text-[11px] text-muted">باعتماده يعمل {r.employeeName} يومَ راحته ويرتاح {r.withEmployeeName ?? "زميله"}، ويعمل {r.withEmployeeName ?? "زميله"} يومَ راحته ويرتاح {r.employeeName}.</p>}
        {r.kind === "BOARD_EDIT" && (
          <div className="mt-2 grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-2">
            <div className="rounded-lg bg-sunken/60 p-2.5"><p className="text-[11px] font-bold text-muted">الآن</p><p className="mt-1 whitespace-pre-line text-xs leading-relaxed">{r.boardBody}</p></div>
            <div className="rounded-lg border border-accent-line bg-accent-soft/30 p-2.5"><p className="text-[11px] font-bold text-accent">المقترح</p><p className="mt-1 whitespace-pre-line text-xs leading-relaxed">{r.proposedBody}</p></div>
          </div>
        )}
        {r.note && <p className="mt-1.5 text-xs">«{r.note}»</p>}
      </div>
      {canEdit && <DecideButtons id={r.id} approveLabel={APPROVE[r.kind]} />}
    </li>
  );
}
