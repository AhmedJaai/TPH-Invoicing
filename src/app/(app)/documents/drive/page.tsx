import { redirect } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft, CircleCheck, FileSearch, FolderSync, History, Inbox, PenLine, Settings2, ShieldCheck,
} from "lucide-react";
import { signIn } from "@/auth";
import { PageShell } from "@/components/page-shell";
import { DriveSync } from "@/components/drive-sync";
import { DriveRename } from "@/components/drive-rename";
import { EmptyState, LinkButton, Section, Timeline, buttonClass, type TimelineItem } from "@/components/ui";
import { currentUser } from "@/lib/session";
import { can } from "@/lib/permissions";
import { DOCUMENT, FILE, countNoun, timeAgo } from "@/lib/arabic";
import { formatDay, formatMoment } from "@/lib/riyadh-time";
import { documentHref } from "@/lib/document-labels";
import { driveAnswer } from "@/lib/drive-page";
import { DriveSyncNow } from "@/components/drive-sync-now";
import { loadDriveStatus, type DriveStatus } from "@/services/drive-status.service";
import { AutoWorkSwitch } from "@/components/auto-work-switch";
import { ScheduledRunLine } from "@/components/scheduled-run";
import { loadAutoPause } from "@/services/auto-process.service";
import { T } from "@/components/i18n/t";

export const dynamic = "force-dynamic";

/**
 * الدرايف — جوابُ «هل كلُّ ما في الدرايف عندنا؟ وما الذي ينتظر؟» أوّلاً.
 *
 * كانت أدواتُ الدرايف قسماً أسفل «ارفع مستنداً»، والمزامنةُ تجري وحدها بلا
 * أثرٍ يُرى إلّا إن وجدت جديداً — فسأل صاحبُ المقهى «ما أشوفها، هل صارت
 * تلقائيّة؟» (٢٥ سبتمبر ٢٠٢٦). **الفعلُ الذي لا يُرى غيرُ موجود.**
 *
 * فالصفحةُ بترتيب السؤال: الجوابُ بجملةٍ وفعلُه الواحد (`driveAnswer` — لكلّ حالٍ
 * فعلُها: اربط · أعد الربط · أعد المحاولة · افحص · زامن)، ثمّ ما ينتظرك بأسمائه
 * (مستنداتٌ تُراجَع، وأسماءٌ ستتغيّر بالاسمين)، ثمّ آخرُ ما فعله بأسماء ملفّاته،
 * ثمّ — مطويّاً — كيف يعمل والأدواتُ اليدويّة.
 */
export default async function DrivePage() {
  const user = await currentUser();
  if (!user) redirect("/login?from=/documents/drive");
  if (!can(user.role, "document:upload")) redirect("/documents");

  const [s, auto] = await Promise.all([loadDriveStatus(user.id), loadAutoPause()]);
  const answer = driveAnswer(s);
  const r = s.rename;
  const missingNames = r.cannot.filter((c) => !c.byDesign).length;
  const namesWaiting = r.proposals.length + missingNames;

  async function reconnect() {
    "use server";
    await signIn("google", { redirectTo: "/documents/drive" });
  }

  return (
    <PageShell
      user={user}
      width="wide"
      title="الدرايف"
      intro="أرشيف المقهى في جوجل درايف: يقرأ النظام كل جديد فيه وحده، ويسمّي المؤرشف بالصيغة المعتمدة. لا يحذف ملفاً ولا ينقله."
    >
      <DriveSyncNow
        answer={answer}
        facts={syncFacts(s)}
        scheduled={s.previewMode ? null : <ScheduledRunLine run={s.scheduled} cadence="كل ساعة من السابعة صباحاً حتى منتصف الليل" />}
        reconnect={reconnect}
      />

      {/* ما ينتظرك — ثلاثةُ أسطرٍ بأعدادها، كلٌّ يهبط إلى قائمته */}
      <nav aria-label="ما ينتظرك" className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-3">
        <WaitTile
          href="#waiting"
          icon={Inbox}
          label="ينتظر مراجعتك"
          value={s.waitingReview}
          sub={s.waitingReview > 0 ? "لم تجتمع فيه شروط الأرشفة الآلية" : "تمّ البتّ في كل ما وصل"}
          warn
        />
        <WaitTile
          href="#names"
          icon={PenLine}
          label="أسماء ستتغيّر"
          value={namesWaiting}
          sub={r.summary.archived === 0 ? "لا ملفات مسجّلة بعد" : `على الصيغة ${r.summary.onStandard} من ${r.summary.archived}`}
          warn={missingNames > 0}
        />
        <WaitTile
          href="#recent"
          icon={FolderSync}
          label="وصل هذا الأسبوع"
          value={s.arrivedLast7Days}
          sub={s.lastArrivalAt ? `آخره ${formatDay(s.lastArrivalAt)} · في الأرشيف ${s.fromDrive}` : "لم يصل أي مستند بعد"}
        />
      </nav>

      <div className="mt-10 grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-10 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-10">
          <Section
            id="waiting"
            title="ينتظر مراجعتك"
            icon={Inbox}
            count={s.waitingReview}
            className="mt-0!"
            action={s.waitingReview > 0 ? <LinkButton href="/documents?status=NEEDS_REVIEW" size="sm" variant="quiet">كل ما ينتظر</LinkButton> : undefined}
          >
            {s.waiting.length > 0 ? (
              <WaitingList items={s.waiting} total={s.waitingReview} />
            ) : (
              <EmptyState compact icon={CircleCheck} title="لا شيء ينتظر مراجعتك." hint="كل ما وصل من الدرايف أو رُفع سُجّل أو بُتّ فيه." />
            )}
          </Section>

          <Section
            id="names"
            title="أسماء الملفات"
            icon={PenLine}
            className="mt-0!"
            hint="ملف مسجّل عندنا اسمه لا يُقرأ يُسمّى بالصيغة المعتمدة (التاريخ، المورّد، النوع، الرقم، الإجمالي)، وما كتبه إنسان يبقى."
          >
            <DriveRename preview={r} writesAllowed={s.writesAllowed} canApply={can(user.role, "supplier:edit")} />
          </Section>
        </div>

        <Section
          id="recent"
          title="آخر ما نفّذه"
          icon={History}
          className="mt-0!"
          action={can(user.role, "audit:view") ? <LinkButton href="/settings/audit?kind=documents" size="sm" variant="quiet">سجل التدقيق</LinkButton> : undefined}
        >
          {s.recent.length > 0 ? (
            <Timeline items={s.recent.map(activityItem)} />
          ) : (
            <EmptyState
              compact
              icon={History}
              title="لم يُسجَّل أي نشاط للدرايف بعد."
              hint="هنا تظهر كل مزامنة وجدت ملفات جديدة بأسمائها، وكل إعادة تسمية بالاسمين القديم والجديد."
            />
          )}
        </Section>
      </div>

      {/* ضابطُ ما يجري وحده — لمن يملك الاعتماد، وهو مَن يجري العملُ باسمه */}
      {can(user.role, "amounts:view") && (
        <div className="mt-10">
          <AutoWorkSwitch paused={auto.paused} since={auto.since ? formatMoment(auto.since) : null} />
        </div>
      )}

      <details id="manual" className="group mt-6 rounded-2xl border border-line bg-raised shadow-raised">
        <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-5 py-3 [&::-webkit-details-marker]:hidden">
          <Settings2 className="h-[18px] w-[18px] shrink-0 text-muted" strokeWidth={1.75} aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold">كيف يعمل، وأدوات يدوية</span>
            <span className="block text-[11px] text-muted">فحص الأرشيف كله، ورؤية الجديد في الدرايف قبل تسجيله.</span>
          </span>
          <ArrowLeft className="h-4 w-4 shrink-0 text-muted transition-transform duration-200 group-open:-rotate-90 motion-reduce:transition-none" strokeWidth={2} aria-hidden />
        </summary>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-8 border-t border-line-soft px-5 py-5 lg:grid-cols-2">
          <Timeline items={HOW_IT_WORKS} />
          <div className="min-w-0">
            <DriveSync />
          </div>
        </div>
      </details>
    </PageShell>
  );
}

/** سطرُ «ما ينتظرك»: العددُ وسطرُه، ويهبط إلى قائمته في الصفحة. */
function WaitTile({
  href, icon: Icon, label, value, sub, warn = false,
}: {
  href: string;
  icon: typeof Inbox;
  label: string;
  value: number;
  sub: string;
  /** يُلوَّن تحذيراً إن لم يكن صفراً. */
  warn?: boolean;
}) {
  const alert = warn && value > 0;
  return (
    <Link
      href={href}
      className="group flex min-h-16 items-center gap-3 rounded-xl border border-line bg-raised px-4 py-3 shadow-raised transition-[border-color,box-shadow] duration-150 hover:border-accent-line hover:shadow-lifted motion-reduce:transition-none"
    >
      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${alert ? "bg-warn-bg text-warn" : "bg-sunken text-ink-soft group-hover:bg-accent-soft group-hover:text-accent"}`}>
        <Icon className="h-4 w-4" strokeWidth={2} aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-bold">{label}</span>
        <span className="block text-[11px] leading-snug text-muted">{sub}</span>
      </span>
      <span className={`nums shrink-0 text-2xl font-semibold ${alert ? "text-warn" : ""}`}>{value}</span>
    </Link>
  );
}

/** ما ينتظر بأسمائه — الأقدمُ أوّلاً، ولكلٍّ سببُه وبابُه. */
function WaitingList({ items, total }: { items: DriveStatus["waiting"]; total: number }) {
  return (
    <>
      <ul className="divide-y divide-line-soft overflow-hidden rounded-xl border border-line bg-raised shadow-raised">
        {items.map((w) => (
          <li key={w.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
            <span className="min-w-0 flex-1 basis-56">
              <span className="block text-[13px] font-bold">{w.supplier ?? "مورّد لم يُعرف بعد"}</span>
              <span dir="ltr" className="block break-all text-end text-[11px] text-ink-soft">{w.fileName}</span>
              <span className="mt-0.5 block text-[11px] text-muted">
                {w.readError
                  ? <span className="text-warn"><T s="تعذّرت قراءته: {0}" a={[w.readError]} /></span>
                  : w.status === "PENDING" ? "لم يُقرأ بعد" : "قُرئ وينتظر أن تراه"}
                {" · "}
                {w.fromDrive ? "من الدرايف" : "رُفع"} {timeAgo(w.at)}
              </span>
            </span>
            <Link href={documentHref(w.id)} className={`${buttonClass("secondary", "sm")} shrink-0`}>
              راجعه <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
      {total > items.length && (
        <p className="mt-2 text-[11px] text-muted">
          <T
            s="الأقدم أولاً. وبقي {0} في {1}."
            a={[countNoun(total - items.length, DOCUMENT), <Link key="1" href="/documents?status=NEEDS_REVIEW" className="font-bold text-accent underline underline-offset-4">المستندات</Link>]}
          />
        </p>
      )}
    </>
  );
}

const HOW_IT_WORKS: TimelineItem[] = [
  {
    id: "scan",
    icon: FolderSync,
    title: "يفحص الدرايف كل ساعة",
    body: "يفحص مجلدات آخر شهرين كل ساعة من السابعة صباحاً حتى منتصف الليل، ولو لم يفتح أحدٌ التطبيق، ويأخذ ما لم يُسجَّل بعد. ومرة في الأسبوع يفحص سنة كاملة.",
  },
  {
    id: "read",
    icon: FileSearch,
    title: "يقرأ الجديد ويسجّل ما يثق به",
    body: "ما اجتمعت فيه شروط الأرشفة الآلية الأربعة يُسجَّل تلقائياً، وما عداه ينتظر مراجعتك مع سببه.",
  },
  {
    id: "rename",
    icon: PenLine,
    title: "يعيد تسمية الملفات المؤرشفة بالصيغة المعتمدة",
    body: "كل عشر دقائق يعيد تسمية خمسة وعشرين ملفاً، معتمداً على البيانات المسجّلة فقط، ويحفظ الاسمين القديم والجديد في سجل التدقيق. وما ينتظر المراجعة لا تُعاد تسميته حتى يُعتمد.",
  },
  {
    id: "safe",
    icon: ShieldCheck,
    tone: "ok",
    title: "لا حذف ولا نقل أبداً",
    body: "إعادة التسمية هي التعديل الوحيد الذي يجريه النظام على الدرايف، ولا تتم إلا من التطبيق الفعلي، لا من نسخ التجربة.",
  },
];

function activityItem(a: DriveStatus["recent"][number]): TimelineItem {
  const who = a.actor && a.actor !== "وضع التجربة" ? ` · ${a.actor}` : "";
  if (a.kind === "RENAMED") {
    return {
      id: a.id,
      icon: PenLine,
      title: `أُعيدت تسمية ${countNoun(a.count, FILE)} بالصيغة المعتمدة`,
      meta: `${timeAgo(a.at)}${who}`,
      body: a.lines.length > 0 ? (
        <ul className="space-y-2">
          {a.lines.slice(0, 3).map((l) => {
            /* «القديم ← الجديد» كما كُتب في الأثر — يُعرض سطرين لا سهماً يقلبه اتّجاهُ الاسم اللاتينيّ */
            const [from, to] = l.split(" ← ");
            return (
              <li key={l} className="min-w-0">
                <span dir="ltr" className="block break-all text-end text-[11px] text-muted line-through">{from}</span>
                {to && <span dir="ltr" className="block break-all text-end text-[11px] font-bold text-ink-soft">{to}</span>}
              </li>
            );
          })}
          {a.lines.length > 3 && <li className="text-[11px] text-muted"><T s="و{0} أخرى في سجل التدقيق." a={[countNoun(a.lines.length - 3, FILE)]} /></li>}
        </ul>
      ) : undefined,
    };
  }
  return {
    id: a.id,
    icon: FolderSync,
    tone: "ok",
    title: `وصل من الدرايف ${countNoun(a.count, DOCUMENT)}`,
    meta: `${timeAgo(a.at)}${who}`,
    body: a.documents.length > 0 ? (
      <ul className="space-y-1">
        {a.documents.map((d) => (
          <li key={d.id} className="min-w-0">
            <Link href={documentHref(d.id)} dir="ltr" className="block break-all text-end text-[11px] font-bold text-ink-soft hover:text-accent hover:underline">
              {d.name}
            </Link>
          </li>
        ))}
      </ul>
    ) : undefined,
  };
}

/** متى بالضبط — بتوقيت الرياض، و«منذ» تحته. */
function syncFacts(s: DriveStatus): { label: string; value: string; hint?: string }[] {
  return [
    {
      label: "آخر فحص للدرايف",
      value: s.checkedAt ? formatMoment(s.checkedAt) : "لم يُفحص بعد",
      hint: s.checkedAt ? timeAgo(s.checkedAt) : "يُسجَّل عند أول فحص",
    },
    {
      label: "آخر مرة وُجد فيها جديد",
      value: s.lastFoundAt ? formatMoment(s.lastFoundAt) : "لم يُوجد جديد بعد",
      hint: s.lastArrivalAt ? `آخر مستند دخل الأرشيف ${formatDay(s.lastArrivalAt)}` : undefined,
    },
    {
      label: "آخر إعادة تسمية",
      value: s.lastRenamedAt ? formatMoment(s.lastRenamedAt) : "لم تتم بعد",
      hint: s.writesAllowed ? "تلقائياً كل عشر دقائق" : "من نسخة الإنتاج فقط",
    },
  ];
}
