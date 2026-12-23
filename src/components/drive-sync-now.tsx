"use client";

import { SubmitButton } from "./submit-button";
import { useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CircleAlert, CircleCheck, CloudOff, FolderSync, Link2, Loader2, TriangleAlert } from "lucide-react";
import { postJson } from "@/lib/http-client";
import { DOCUMENT, FILE, countNoun } from "@/lib/arabic";
import type { AnswerTone, DriveAnswer } from "@/lib/drive-page";
import { buttonClass } from "./ui-tokens";
import { toast } from "./ui-client";
import { T } from "@/components/i18n/t";

/**
 * رأسُ صفحة الدرايف: الجوابُ بجملة («كل ما في الدرايف عندنا» · «توقفت المزامنة» · …)
 * وفعلُه الواحد بجانبه (`driveAnswer`) — ثمّ «زامن الآن» حين يُضغط:
 *
 *   ١. يفحص الدرايف (الأشهر الثلاثة الأخيرة) ويأخذ ما لا سجلّ له.
 *   ٢. يقرأ الجديد، ويؤرشف وحده ما اجتمعت فيه الشروطُ الأربعة، ويُسمّيه.
 *   ٣. يستدرك ما تراكم: يعتمد ما تجتمع فيه الشروط، ويسمّي المؤرشَفَ خارج الصيغة.
 *
 * ثمّ يقول ما فعل بأرقامه: كم جديداً، وكم دخل، وكم ينتظرك، وكم سُمّي. والخادمُ
 * يحكم في كلّ خطوةٍ كما يحكم في الآليّة — لا يُؤخَذ من المتصفّح إلّا الطلب.
 */

interface SyncSummary {
  newFiles?: number;
  created?: number;
  autoArchived?: number;
  needsReview?: number;
  remainingUnnamed?: number;
  /** مسمّاةٌ فوق حدّ النداء الواحد — تُسجَّل في الذي يليه. */
  remainingNamed?: number;
  pendingMonths?: string[];
  truncated?: boolean;
}

interface SyncReply {
  summary: SyncSummary;
  renamed?: { from: string; to: string }[];
  backlog?: { recorded: number; approved: number };
  readFailures?: string[];
}

interface BacklogReply {
  recorded?: number;
  approved?: number;
  renamed?: { from: string; to: string }[];
}

interface Outcome {
  newFiles: number;
  created: number;
  autoArchived: number;
  needsReview: number;
  remaining: number;
  remainingNamed: number;
  approved: number;
  renamed: { from: string; to: string }[];
  failures: number;
}

type Phase = "scan" | "read" | "tidy";

const PHASES: readonly { id: Phase; label: string }[] = [
  { id: "scan", label: "يفحص الدرايف" },
  { id: "read", label: "يقرأ الجديد ويؤرشف ما استوفى الشروط" },
  { id: "tidy", label: "يكمل ما تراكم ويعيد التسمية" },
];

const TONE: Record<AnswerTone, { ring: string; icon: typeof CircleCheck; ink: string; chip: string }> = {
  ok: { ring: "border-ok/30", icon: CircleCheck, ink: "text-ok", chip: "bg-ok-bg" },
  warn: { ring: "border-warn/30", icon: CircleAlert, ink: "text-warn", chip: "bg-warn-bg" },
  danger: { ring: "border-danger/30", icon: TriangleAlert, ink: "text-danger", chip: "bg-danger-bg" },
  info: { ring: "border-line", icon: CloudOff, ink: "text-info", chip: "bg-info-bg" },
};

export function DriveSyncNow({
  answer,
  facts,
  scheduled,
  reconnect,
}: {
  answer: DriveAnswer;
  /** «آخرُ فحص» و«آخرُ ما وُجد جديداً» و«آخرُ تسمية» — مصوغةٌ في الخادم بتوقيت الرياض. */
  facts: readonly { label: string; value: string; hint?: string }[];
  /** «آخر تشغيل آلي» — يُرسم في الخادم (`ScheduledRunLine`). */
  scheduled?: ReactNode;
  reconnect?: () => Promise<void>;
}) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [error, setError] = useState<{ text: string; auth: boolean } | null>(null);
  const running = useRef(false);

  const tone = TONE[answer.tone];
  const Icon = tone.icon;

  async function run() {
    /* ضغطتان سريعتان قبل أن يُرسم «يزامن…»: الثانيةُ لا تطلق مزامنةً ثانية */
    if (running.current) return;
    running.current = true;
    setError(null);
    setOutcome(null);
    const o: Outcome = { newFiles: 0, created: 0, autoArchived: 0, needsReview: 0, remaining: 0, remainingNamed: 0, approved: 0, renamed: [], failures: 0 };
    const absorb = (r: SyncReply, countNew: boolean) => {
      if (countNew) o.newFiles += r.summary.newFiles ?? 0;
      o.created += r.summary.created ?? 0;
      o.autoArchived += r.summary.autoArchived ?? 0;
      o.needsReview += r.summary.needsReview ?? 0;
      o.approved += (r.backlog?.approved ?? 0) + (r.backlog?.recorded ?? 0);
      o.renamed.push(...(r.renamed ?? []));
      o.failures += r.readFailures?.length ?? 0;
      o.remaining = r.summary.remainingUnnamed ?? 0;
      o.remainingNamed = r.summary.remainingNamed ?? 0;
    };
    const fail = (text: string, status: number) => {
      setError({ text, auth: status === 428 });
      setPhase(null);
      running.current = false;
    };

    try {
      /* ١. الفحصُ والتسجيل — والأشهرُ التي أوقفتها المهلة تُستأنف */
      setPhase("scan");
      let r = await postJson<SyncReply>("/api/drive-sync", { apply: true, readContent: true, months: 3 });
      if (!r.ok) return fail(r.error, r.status);
      absorb(r.data, true);
      for (let guard = 0; r.data.summary.truncated && (r.data.summary.pendingMonths?.length ?? 0) > 0 && guard < 12; guard++) {
        r = await postJson<SyncReply>("/api/drive-sync", { apply: true, readContent: true, onlyMonths: r.data.summary.pendingMonths });
        if (!r.ok) return fail(r.error, r.status);
        absorb(r.data, true);
      }

      /* ٢. ما لا يُفهم اسمُه يُقرأ بمحتواه على دفعات — حتى يفرغ أو تبلغ خمسَ دفعات */
      setPhase("read");
      for (let round = 0; (o.remaining > 0 || o.remainingNamed > 0) && round < 5; round++) {
        r = await postJson<SyncReply>("/api/drive-sync", { apply: true, readContent: true, months: 3 });
        if (!r.ok) return fail(r.error, r.status);
        absorb(r.data, false);
      }

      /* ٣. الاستدراك: اعتمادُ ما تجتمع فيه الشروط وتسميةُ المؤرشَف */
      setPhase("tidy");
      const b = await postJson<BacklogReply>("/api/document-status", { action: "confirm-eligible" });
      if (b.ok) {
        o.approved += (b.data.approved ?? 0) + (b.data.recorded ?? 0);
        o.renamed.push(...(b.data.renamed ?? []));
      }

      setOutcome(o);
      setPhase(null);
      running.current = false;
      toast({
        tone: "ok",
        title: "تمت المزامنة",
        body: o.newFiles === 0 && o.renamed.length === 0 && o.approved === 0
          ? "لا جديد في الدرايف، وكل ما أُرشف مسمّى بالصيغة المعتمدة."
          : [
              o.newFiles > 0 ? `وُجد ${countNoun(o.newFiles, FILE)}` : null,
              o.autoArchived > 0 ? `أُرشف ${countNoun(o.autoArchived, DOCUMENT)}` : null,
              o.renamed.length > 0 ? `سُمّي من جديد ${countNoun(o.renamed.length, FILE)}` : null,
            ].filter(Boolean).join(" · "),
      });
      router.refresh();
    } catch {
      fail("تعذّر الاتصال بالخادم ولم يصل الطلب. تأكد من الشبكة ثم أعد المحاولة.", 0);
    }
  }

  const busy = phase !== null;
  const step = phase ? PHASES.findIndex((p) => p.id === phase) : -1;

  const action =
    answer.action === "reconnect" && reconnect ? (
      <form action={reconnect}>
        <SubmitButton className={`${buttonClass("primary", "lg")} w-full sm:w-auto`}>
          <Link2 className="h-4 w-4" strokeWidth={2} aria-hidden />
          {answer.actionLabel}
        </SubmitButton>
      </form>
    ) : answer.action === "sync" ? (
      <button
        type="button"
        onClick={() => void run()}
        disabled={busy}
        aria-busy={busy}
        className={`${buttonClass(answer.primary ? "primary" : "secondary", "lg")} w-full sm:w-auto`}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" strokeWidth={2} aria-hidden /> : <FolderSync className="h-4 w-4" strokeWidth={2} aria-hidden />}
        {busy ? "يزامن…" : answer.actionLabel}
      </button>
    ) : null;

  return (
    <section aria-labelledby="sync-title" className={`ui-lead rounded-2xl border bg-raised p-5 shadow-raised sm:p-6 ${tone.ring}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="flex min-w-0 flex-1 basis-72 items-start gap-3.5">
          <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl ${tone.chip} ${tone.ink}`}>
            <Icon className="h-6 w-6" strokeWidth={2} aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 id="sync-title" className={`font-display text-xl font-bold leading-snug sm:text-2xl ${tone.ink}`}>{answer.headline}</h2>
            <p className="mt-1.5 max-w-2xl break-words text-[13px] leading-relaxed text-ink-soft">{answer.detail}</p>
          </div>
        </div>
        {action && <div className="w-full shrink-0 sm:w-auto">{action}</div>}
      </div>

      {busy && (
        <div className="mt-5 rounded-xl bg-sunken/60 p-4" aria-live="polite">
          <ol className="grid grid-cols-[minmax(0,1fr)] gap-2 sm:grid-cols-3">
            {PHASES.map((p, i) => (
              <li key={p.id} className={`flex items-center gap-2 text-xs ${i === step ? "font-bold text-ink" : i < step ? "text-ok" : "text-muted"}`}>
                {i < step
                  ? <CircleCheck className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                  : i === step
                    ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent motion-reduce:animate-none" strokeWidth={2} aria-hidden />
                    : <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full border border-line text-[9px]">{i + 1}</span>}
                <span className="min-w-0">{p.label}</span>
              </li>
            ))}
          </ol>
          <p className="mt-3 text-[11px] text-muted">قد يستغرق دقيقة أو أكثر إن وُجدت ملفات تُقرأ بمحتواها. ابقَ في الصفحة حتى ينتهي.</p>
        </div>
      )}

      {error && (
        <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-danger-bg px-4 py-3 text-xs text-danger">
          <CircleAlert className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
          <span className="min-w-0 flex-1 basis-56 font-bold">{error.text}</span>
          {error.auth && reconnect ? (
            <form action={reconnect}>
              <SubmitButton className={buttonClass("secondary", "sm")}>أعد ربط الدرايف</SubmitButton>
            </form>
          ) : (
            <button type="button" onClick={() => void run()} className={buttonClass("secondary", "sm")}>أعد المحاولة</button>
          )}
        </div>
      )}

      {outcome && <OutcomePanel o={outcome} />}

      <dl className="mt-5 grid grid-cols-[minmax(0,1fr)] gap-3 border-t border-line-soft pt-4 sm:grid-cols-3">
        {facts.map((f) => (
          <div key={f.label} className="min-w-0">
            <dt className="text-[11px] font-bold text-muted">{f.label}</dt>
            <dd className="mt-1 text-sm font-bold">{f.value}</dd>
            {f.hint && <dd className="mt-0.5 text-[11px] text-muted">{f.hint}</dd>}
          </div>
        ))}
      </dl>
      {scheduled && <div className="mt-3">{scheduled}</div>}
    </section>
  );
}

function OutcomePanel({ o }: { o: Outcome }) {
  const rows: { label: string; value: string; href?: string; tone?: "ok" | "warn" }[] = [
    { label: "ملفات جديدة في الدرايف", value: o.newFiles === 0 ? "لا شيء" : countNoun(o.newFiles, FILE) },
    { label: "أُرشفت تلقائياً", value: String(o.autoArchived), tone: o.autoArchived > 0 ? "ok" : undefined },
    {
      label: "تنتظر مراجعتك",
      value: String(o.needsReview),
      href: o.needsReview > 0 ? "/documents?status=NEEDS_REVIEW" : undefined,
      tone: o.needsReview > 0 ? "warn" : undefined,
    },
    { label: "اعتُمد من المتراكم", value: String(o.approved) },
    { label: "سُمّيت من جديد", value: String(o.renamed.length), tone: o.renamed.length > 0 ? "ok" : undefined },
  ];
  return (
    <div className="mt-4 rounded-xl border border-line bg-sunken/50 p-4">
      <p className="flex items-center gap-2 text-[13px] font-bold text-ok">
        <T s="{0} تمت المزامنة الآن" a={[<CircleCheck key="0" className="h-4 w-4" strokeWidth={2} aria-hidden />]} /></p>
      <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {rows.map((r) => (
          <div key={r.label}>
            <dt className="text-[11px] text-muted">{r.label}</dt>
            <dd className={`nums mt-0.5 text-base font-bold ${r.tone === "ok" ? "text-ok" : r.tone === "warn" ? "text-warn" : ""}`}>
              {r.href ? <Link href={r.href} className="underline underline-offset-4">{r.value}</Link> : r.value}
            </dd>
          </div>
        ))}
      </dl>
      {o.remaining + o.remainingNamed > 0 && (
        <p className="mt-3 text-xs text-ink-soft">
          <T s="وبقي {0} لم يُسجَّل أو يُقرأ بعد. سيكتمل في المزامنة القادمة، أو اضغط «زامن الآن» مرة أخرى." a={[countNoun(o.remaining + o.remainingNamed, FILE)]} /></p>
      )}
      {o.failures > 0 && (
        <p className="mt-2 text-xs text-warn"><T s="تعذّرت قراءة {0}. ستجدها في «المستندات» مع السبب." a={[countNoun(o.failures, FILE)]} /></p>
      )}
      {o.renamed.length > 0 && (
        <ul className="mt-3 space-y-1.5 border-t border-line-soft pt-3">
          {o.renamed.slice(0, 6).map((n) => (
            <li key={`${n.from}→${n.to}`} className="min-w-0">
              <span dir="ltr" className="block break-all text-end text-[11px] text-muted line-through">{n.from}</span>
              <span dir="ltr" className="block break-all text-end text-[11px] font-bold text-ink-soft">{n.to}</span>
            </li>
          ))}
          {o.renamed.length > 6 && <li className="text-[11px] text-muted"><T s="و{0} أخرى في سجل التدقيق." a={[countNoun(o.renamed.length - 6, FILE)]} /></li>}
        </ul>
      )}
    </div>
  );
}
