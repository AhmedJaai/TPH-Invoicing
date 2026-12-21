"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, Bot, CheckCheck, CircleAlert, CircleCheck, CloudOff, FileText, Info, ListChecks, RefreshCw, TriangleAlert } from "lucide-react";
import { request, postJson } from "@/lib/http-client";
import { timeAgo } from "@/lib/arabic";
import { splitNotices } from "@/lib/notice-groups";
import type { NoticeFeed, Notice } from "@/services/notifications.service";
import { Sheet } from "./ui-client";
import { T } from "@/components/i18n/t";

/**
 * مركزُ الإشعارات والملخّصُ اليوميّ.
 *
 * الجرسُ يقول كم جديداً منذ آخر قراءة، ويُفتح على لوحين: «الجديد» (ما
 * وقع مرتّباً بالأحدث، ولكلٍّ موضعُه) و«ملخّص اليوم» (آخر ٢٤ ساعة
 * بأعدادها). و«علّم الكلّ مقروءاً» يكتب حدّاً في القاعدة فيصحّ على كلّ
 * أجهزتك.
 *
 * ولا يُطلَب شيءٌ والنافذةُ في الخلفيّة: السؤالُ كلَّ ربع ساعة حين تكون
 * ظاهرة، ومع كلّ فتحٍ وكلّ عودةٍ إلى اللسان. وكان كلَّ ثلاث دقائق — والقاعدةُ
 * لا تنام إلّا بعد خمسٍ بلا طلب، فكان لسانٌ مفتوحٌ يُبقيها مستيقظةً يومَه كلَّه.
 */

const POLL_MS = 15 * 60 * 1000;

const ICON = {
  DOCUMENTS: FileText,
  REVIEW: TriangleAlert,
  STALLED: CircleAlert,
  OVERDUE: TriangleAlert,
  DRIVE: CloudOff,
  ACTIVITY: CircleCheck,
  TASK: ListChecks,
} as const;

const TONE = { ok: "text-ok bg-ok-bg", warn: "text-warn bg-warn-bg", danger: "text-danger bg-danger-bg", info: "text-info bg-info-bg" } as const;


export function NotificationsBell({ compact = false }: { compact?: boolean }) {
  const pathname = usePathname();
  const [feed, setFeed] = useState<NoticeFeed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"new" | "digest">("new");
  const [marking, setMarking] = useState(false);
  const loading = useRef(false);
  const hasFeed = useRef(false);

  const load = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      const r = await request<NoticeFeed>("/api/notifications");
      if (r.ok) {
        setFeed(r.data);
        hasFeed.current = true;
        setError(null);
      } else if (r.status !== 429 || !hasFeed.current) {
        /* الحدُّ المؤقّت في سؤالٍ دوريّ لا يُعرَض عطباً ما دام ما عُرض قبله باقياً */
        setError(r.error);
      }
    } finally {
      loading.current = false;
    }
  }, []);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    /* العائدُ إلى اللسان يرى الجديد فوراً — فلا حاجةَ إلى سؤالٍ متقارب وهو غائب */
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  /* الانتقالُ يغلق اللوح — يُضبط أثناء الرسم لا في أثر */
  const [shownFor, setShownFor] = useState(pathname);
  if (shownFor !== pathname) {
    setShownFor(pathname);
    setOpen(false);
  }

  /*
    حدُّ القراءة تفضيلُ عرضٍ لا قيدٌ ماليّ — فيُطفأ العدّادُ فوراً ويُعاد إن ردّ
    الخادمُ بخطأ. (التفاؤلُ ممنوعٌ في الكتابة الماليّة وحدها.)
  */
  async function markSeen() {
    if (!feed || marking) return;
    const before = feed;
    setMarking(true);
    setError(null);
    setFeed({ ...feed, unread: 0, seenAt: new Date().toISOString() });
    const r = await postJson<{ seenAt: string }>("/api/notifications", { action: "seen" });
    setMarking(false);
    if (r.ok) setFeed((f) => (f ? { ...f, unread: 0, seenAt: r.data.seenAt } : f));
    else {
      setFeed(before);
      setError(`تعذّر تعليم الإشعارات مقروءة: ${r.error}`);
    }
  }

  const unread = feed?.unread ?? 0;
  /* العددُ الأحمر لما يحتاج فعلاً وحده؛ وما جرى (فعلُ غيرك، مستندٌ وصل) نقطةٌ هادئة — كان «9+» كلَّ يوم فلا يُنظر إليه */
  const urgent = feed ? splitNotices(feed.notices).act.filter((n) => !feed.seenAt || n.at > feed.seenAt).length : 0;

  return (
    <>
      <button
        type="button"
        onClick={() => { setOpen(true); void load(); }}
        aria-label={urgent > 0 ? `الإشعارات: ${urgent} تحتاج فعلاً` : unread > 0 ? `الإشعارات: ${unread} جديد` : "الإشعارات"}
        aria-haspopup="dialog"
        data-tip="الإشعارات"
        className={`relative grid shrink-0 place-items-center rounded-lg text-ink-soft transition-colors hover:bg-hover hover:text-ink ${compact ? "h-11 w-11" : "h-9 w-9"}`}
      >
        <Bell className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden />
        {urgent === 0 && unread > 0 && <span className="absolute end-2 top-2 h-2 w-2 rounded-full bg-accent ring-2 ring-surface" aria-hidden />}
        {urgent > 0 && (
          <span dir="ltr" className="nums nums-count absolute end-1 top-1 min-w-4 rounded-full bg-danger px-1 text-center text-[10px] font-bold leading-4 text-raised">
            {urgent > 9 ? "9+" : urgent}
          </span>
        )}
      </button>

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title="الإشعارات"
        description="ما استجد منذ آخر زيارة، وملخص آخر 24 ساعة."
        footer={
          <>
            <button type="button" onClick={() => void load()} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-xs font-bold text-ink-soft hover:bg-hover sm:min-h-8">
              <T s="{0} تحديث" a={[<RefreshCw key="0" className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />]} /></button>
            <button
              type="button"
              disabled={marking || unread === 0}
              onClick={markSeen}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-lg bg-accent px-3 text-xs font-bold text-accent-ink disabled:opacity-50 sm:min-h-8"
            >
              <T s="{0}علّم الكل مقروءاً" a={[<CheckCheck key="0" className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />]} /></button>
          </>
        }
      >
        {/* زرّان بحالٍ مضغوطة لا «ألسنة»: نمطُ `tab` يَعِد بلوحٍ وأسهمٍ لم تكن */}
        <div role="group" aria-label="نوع الإشعارات المعروضة" className="mb-4 inline-flex rounded-lg bg-sunken p-1">
          {([["new", "الجديد"], ["digest", "ملخص اليوم"]] as const).map(([k, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={tab === k}
              onClick={() => setTab(k)}
              className={`min-h-11 sm:min-h-9 rounded-md px-3 text-xs font-bold transition-colors ${tab === k ? "bg-raised text-ink shadow-raised" : "text-muted hover:text-ink"}`}
            >
              {label}
              {k === "new" && unread > 0 && <span className="nums nums-count ms-1.5 rounded-full bg-danger px-1.5 text-[10px] text-raised">{unread}</span>}
            </button>
          ))}
        </div>

        {error && (
          <p role="alert" className="mb-3 flex items-center gap-2 rounded-lg bg-danger-bg px-3 py-2 text-xs text-danger">
            <CircleAlert className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden /> {error}
          </p>
        )}

        {!feed && !error && (
          <div className="space-y-2" aria-busy="true">
            {[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-14" />)}
            <span className="sr-only">يحمّل…</span>
          </div>
        )}

        {feed && tab === "new" && (
          feed.notices.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line px-4 py-10 text-center">
              <CircleCheck className="mx-auto h-6 w-6 text-ok" strokeWidth={2} aria-hidden />
              <p className="mt-2 text-sm font-bold">لا شيء يستحق الإشعار</p>
              <p className="mt-1 text-xs text-muted">لا مهمّة حلّت، ولا مستند ينتظرك، ولا فعل لغيرك في الأسبوعين الماضيين.</p>
            </div>
          ) : (
            <NoticeGroups feed={feed} />
          )
        )}

        {feed && tab === "digest" && <DigestPanel feed={feed} />}
      </Sheet>
    </>
  );
}

/**
 * «يحتاج فعلاً» أوّلاً (ما نبرتُه تحذيرٌ أو خطر: مهمّةٌ حلّت، مستندٌ ينتظر، مزامنةٌ وقفت) ثمّ «ما جرى»
 * (أفعالُ غيرك ووصولُ المستندات). والجديدُ منذ آخر قراءة معلَّمٌ في كلٍّ — لا خليطٌ بالأحدث وحده.
 */
function NoticeGroups({ feed }: { feed: NoticeFeed }) {
  const { act, happened } = splitNotices(feed.notices);
  const isUnread = (n: Notice) => !feed.seenAt || n.at > feed.seenAt;
  return (
    <div className="space-y-5">
      <p className="text-xs text-muted">
        {feed.unread > 0 ? <><strong className="text-ink">{feed.unread > 9 ? "أكثر من 9" : feed.unread} جديد</strong> منذ آخر قراءة</> : "لا جديد منذ آخر قراءة"}
        {feed.seenAt && <> · قرأتها {timeAgo(feed.seenAt)}</>}
      </p>
      {act.length > 0 && (
        <section aria-labelledby="notices-act">
          <h3 id="notices-act" className="mb-1 px-2.5 text-[11px] font-bold text-ink-soft">يحتاج فعلاً منك</h3>
          <ul className="space-y-1">{act.map((n) => <NoticeRow key={n.id} n={n} unread={isUnread(n)} />)}</ul>
        </section>
      )}
      {happened.length > 0 && (
        <section aria-labelledby="notices-happened">
          <h3 id="notices-happened" className="mb-1 px-2.5 text-[11px] font-bold text-ink-soft">ما جرى</h3>
          <ul className="space-y-1">{happened.map((n) => <NoticeRow key={n.id} n={n} unread={isUnread(n)} />)}</ul>
        </section>
      )}
    </div>
  );
}

function NoticeRow({ n, unread }: { n: Notice; unread: boolean }) {
  const Icon = n.bySystem ? Bot : n.tone === "info" && n.kind !== "DOCUMENTS" ? Info : ICON[n.kind];
  return (
    <li>
      <Link href={n.href} className="flex items-start gap-3 rounded-xl px-2.5 py-2.5 transition-colors hover:bg-hover">
        <span className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg ${TONE[n.tone]}`}>
          <Icon className="h-4 w-4" strokeWidth={2} aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-2">
            <span className={`min-w-0 break-words text-[13px] ${unread ? "font-bold" : "font-medium text-ink-soft"}`}>{n.title}</span>
            <span className="shrink-0 text-[11px] text-muted">{timeAgo(n.at)}</span>
          </span>
          {n.body && <span className="mt-0.5 block text-xs leading-relaxed text-muted">{n.body}</span>}
        </span>
        {unread && <span aria-label="جديد" className="mt-2 h-2 w-2 shrink-0 rounded-full bg-accent" />}
      </Link>
    </li>
  );
}

function DigestPanel({ feed }: { feed: NoticeFeed }) {
  const d = feed.digest;
  const rows: { label: string; n: number; href: string }[] = [
    { label: "مستندات وصلت", n: d.documentsArrived, href: "/documents" },
    { label: "مستندات أُرشفت وسُجّلت", n: d.documentsArchived, href: "/documents" },
    { label: "مستندات تنتظر مراجعتك", n: d.needsReview, href: "/documents" },
    { label: "دفعات سُجّلت", n: d.paymentsRecorded, href: "/bank" },
    { label: "قرارات اتُّخذت", n: d.decisionsTaken, href: "/settings/audit" },
  ];
  const quiet = rows.every((r) => r.n === 0);
  return (
    <div>
      {quiet && (
        <p className="mb-3 rounded-lg bg-sunken px-3 py-2 text-xs text-muted">
          يوم هادئ: لم يصل مستند ولم يُتخذ قرار في آخر 24 ساعة.
        </p>
      )}
      <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-raised">
        {rows.map((r) => (
          <li key={r.label}>
            <Link href={r.href} className="flex min-h-12 items-center justify-between gap-3 px-4 transition-colors hover:bg-hover">
              <span className="text-[13px]">{r.label}</span>
              <span className={`nums nums-count text-base font-bold ${r.n === 0 ? "text-muted" : ""}`}>{r.n}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
