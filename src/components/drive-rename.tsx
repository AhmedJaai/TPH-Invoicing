"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, CircleAlert, CircleCheck, Clock, PenLine } from "lucide-react";
import { postJson } from "@/lib/http-client";
import { FILE, countNoun } from "@/lib/arabic";
import { documentHref } from "@/lib/document-labels";
import type { RenameBlocked, RenamePreview, RenameProposal } from "@/lib/drive-page";
import { buttonClass } from "./ui-tokens";
import { toast } from "./ui-client";
import { PostAction } from "./post-action";
import { T } from "@/components/i18n/t";

/**
 * أسماءُ ملفّات الأرشيف — بالاسمين ظاهرين، بلا «افحص» قبلها.
 *
 * كانت بطاقةً مطويّة: «افحص التسمية» ثمّ قائمة. والمعاينةُ تُحسب في الخادم من
 * المقيَّد وحده (`renamePreview`) فلا سببَ لضغطةٍ قبلها — صاحبُ المقهى يرى كلَّ
 * اسمٍ سيتغيّر وإلامَ، ويختار ما يُسمّى الآن، وما ينقصه شيءٌ يفتح ملفَّه.
 *
 * والقيودُ ظاهرة: لا يُسمّى إلّا ما يُختار ملفّاً ملفّاً، والخادمُ يعيد اشتقاق
 * الاسم ولا يأخذه من المتصفّح، والكتابةُ على الدرايف من نسخة الإنتاج وحدها.
 */
const SHOWN = 6;

export function DriveRename({
  preview,
  writesAllowed,
  canApply,
}: {
  preview: RenamePreview;
  /** الكتابةُ على الدرايف — في الإنتاج وحده (`drive-readonly.ts`). */
  writesAllowed: boolean;
  /** صلاحيةُ التسمية بيد (`supplier:edit`). */
  canApply: boolean;
}) {
  const router = useRouter();
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const ready = preview.proposals.filter((p) => !p.pending);
  const pending = preview.proposals.filter((p) => p.pending);
  const missing = preview.cannot.filter((c) => !c.byDesign);
  const byDesign = preview.cannot.filter((c) => c.byDesign);
  const selectable = writesAllowed && canApply;

  const toggle = (id: string) =>
    setChosen((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });

  async function apply() {
    if (busy || chosen.size === 0) return;
    setBusy(true);
    setMessage(null);
    const r = await postJson<{ message?: string }>("/api/drive-rename", { apply: true, fileIds: [...chosen] });
    setBusy(false);
    if (!r.ok) { setMessage({ ok: false, text: r.error }); return; }
    const text = r.data.message ?? "سُمّيت من جديد";
    setMessage({ ok: true, text });
    setChosen(new Set());
    toast({ tone: "ok", title: "سُمّيت من جديد في الدرايف", body: `${text}. حُفظ الاسمان القديم والجديد في سجل التدقيق.` });
    router.refresh();
  }

  if (preview.proposals.length === 0 && missing.length === 0) {
    return (
      <div className="flex items-start gap-3 rounded-xl border border-ok/25 bg-ok-bg px-4 py-3">
        <CircleCheck className="mt-0.5 h-[18px] w-[18px] shrink-0 text-ok" strokeWidth={2} aria-hidden />
        <div className="min-w-0 text-xs leading-relaxed text-ink-soft">
          <p className="text-[13px] font-bold text-ok">
            {preview.summary.archived === 0 ? "لا ملفات مسجّلة من الدرايف بعد" : "كل الأسماء على الصيغة المعتمدة"}
          </p>
          {preview.summary.archived > 0 && (
            <p className="mt-0.5"><T s="{0} من الدرايف، ولا اسم ينتظر قرارك." a={[countNoun(preview.summary.archived, FILE)]} /></p>
          )}
          {byDesign.length > 0 && <ByDesign items={byDesign} />}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {ready.length > 0 && (
        <Group
          title={writesAllowed ? "يُسمّى تلقائياً في الدورة القادمة" : "يُسمّى من نسخة الإنتاج"}
          hint={
            writesAllowed
              ? "تجري التسمية وحدها كل عشر دقائق. اختر منها ما تريد تسميته الآن بدل الانتظار."
              : "إعادة التسمية لا تجري من هذه النسخة، لأن الأرشيف واحد. ما تراه هنا هو ما ستكتبه نسخة الإنتاج."
          }
          icon={PenLine}
          count={ready.length}
        >
          <Rows items={ready} chosen={chosen} onToggle={selectable ? toggle : undefined} />
        </Group>
      )}

      {pending.length > 0 && (
        <Group
          title="يُسمّى حين تعتمده"
          hint="اسمه مبني على قراءة لم يرها إنسان بعد، فلا يُكتب في الدرايف حتى تراجع المستند وتعتمده."
          icon={Clock}
          count={pending.length}
        >
          <Rows items={pending} chosen={chosen} onToggle={selectable ? toggle : undefined} review />
        </Group>
      )}

      {missing.length > 0 && (
        <Group
          title="ينقصه ما يُبنى به الاسم"
          hint="لا يُقترح له اسم حتى يكتمل ما ينقصه. أكمله في ملف المستند ويُسمّى في الدورة التي تليها."
          icon={CircleAlert}
          count={missing.length}
          tone="warn"
        >
          <ul className="divide-y divide-line-soft">
            {missing.map((c) => (
              <li key={c.documentId} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
                <span className="min-w-0 flex-1 basis-56">
                  <span dir="ltr" className="block break-all text-end text-xs font-bold">{c.current}</span>
                  <span className="mt-0.5 block text-[11px] text-muted">{c.reason}</span>
                </span>
                {c.settleKey && canApply && (
                  <PostAction url="/api/signal" body={{ key: c.settleKey, action: "dismiss" }} variant="quiet" done="بقي الاسم كما هو" undo={{ body: { key: c.settleKey, action: "reopen" } }}>
                    المسجّل صحيح، أخفه
                  </PostAction>
                )}
                <Link href={documentHref(c.documentId, "fix")} className={buttonClass("secondary", "sm")}>
                  {c.settleKey ? "راجع المستند" : "أكمل بياناته"} <ArrowLeft className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </Group>
      )}

      {byDesign.length > 0 && <ByDesign items={byDesign} />}

      {selectable && preview.proposals.length > 0 && (
        <div className="sticky bottom-(--above-tabbar) z-10 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-raised/95 p-2.5 shadow-lifted backdrop-blur">
          <button type="button" onClick={() => void apply()} disabled={busy || chosen.size === 0} aria-busy={busy} className={buttonClass("primary", "sm")}>
            <PenLine className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
            {busy ? "يسمّي…" : chosen.size === 0 ? "سمّ المحدد الآن" : `سمّ ${countNoun(chosen.size, FILE)} الآن`}
          </button>
          {ready.length > 0 && chosen.size < ready.length && (
            <button type="button" disabled={busy} onClick={() => setChosen(new Set(ready.map((p) => p.fileId)))} className={buttonClass("quiet", "sm")}>
              <T s="حدّد كل المعتمد ({0})" a={[ready.length]} />
            </button>
          )}
          {chosen.size > 0 && (
            <button type="button" disabled={busy} onClick={() => setChosen(new Set())} className={buttonClass("quiet", "sm")}>ألغِ التحديد</button>
          )}
          <p role={message && !message.ok ? "alert" : "status"} className={`min-w-0 flex-1 basis-48 text-[11px] font-bold ${message ? (message.ok ? "text-ok" : "text-danger") : "text-muted"}`}>
            {message ? message.text : chosen.size === 0 ? "اختر ملفاً أو أكثر. لا يُسمّى شيء بلا اختيارك." : "يُكتب الاسمان في سجل التدقيق، ولا يُحذف ملف ولا يُنقل."}
          </p>
        </div>
      )}
      {!canApply && writesAllowed && preview.proposals.length > 0 && (
        <p className="text-[11px] text-muted">التسمية بيدك تحتاج صلاحية «تعديل المورّدين والأصناف». وما يُسمّى تلقائياً لا يحتاجها.</p>
      )}
    </div>
  );
}

function Group({
  title, hint, icon: Icon, count, tone, children,
}: {
  title: string;
  hint: string;
  icon: typeof PenLine;
  count: number;
  tone?: "warn";
  children: React.ReactNode;
}) {
  return (
    <div className={`rounded-xl border bg-raised p-4 shadow-raised ${tone === "warn" ? "border-warn/30" : "border-line"}`}>
      <p className={`flex items-center gap-2 text-[13px] font-bold ${tone === "warn" ? "text-warn" : ""}`}>
        <Icon className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
        {title}
        <span className="nums rounded-full bg-sunken px-2 py-0.5 text-[11px] text-ink-soft">{count}</span>
      </p>
      <p className="mt-1 text-[11px] leading-relaxed text-muted">{hint}</p>
      <div className="mt-2">{children}</div>
    </div>
  );
}

/** سطرٌ لكلّ ملفّ: الاسمُ القديم مشطوباً فوق الجديد — لا سهمٌ يقلبه اتّجاهُ الاسم اللاتينيّ. */
function Rows({
  items, chosen, onToggle, review = false,
}: {
  items: readonly RenameProposal[];
  chosen: ReadonlySet<string>;
  onToggle?: (id: string) => void;
  review?: boolean;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, SHOWN);
  return (
    <>
      <ul className="divide-y divide-line-soft">
        {shown.map((p) => {
          const names = (
            <span className="min-w-0 flex-1">
              <span dir="ltr" className="block break-all text-end text-[11px] text-muted line-through">{p.current}</span>
              <span dir="ltr" className="mt-0.5 block break-all text-end text-xs font-bold">{p.proposed}</span>
              <span className="mt-0.5 block text-[11px] text-muted">{p.reason}</span>
            </span>
          );
          return (
            <li key={p.fileId} className="flex items-start gap-3 py-2">
              {onToggle ? (
                <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    checked={chosen.has(p.fileId)}
                    onChange={() => onToggle(p.fileId)}
                    className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]"
                  />
                  {names}
                </label>
              ) : names}
              <Link
                href={documentHref(p.documentId)}
                className={`${buttonClass("quiet", "sm")} shrink-0`}
                aria-label={review ? `راجع المستند ${p.current}` : `افتح المستند ${p.current}`}
              >
                {review ? "راجعه" : "افتحه"}
              </Link>
            </li>
          );
        })}
      </ul>
      {items.length > SHOWN && (
        <button type="button" onClick={() => setAll((v) => !v)} className={`${buttonClass("quiet", "sm")} mt-1`}>
          {all ? "اعرض أقل" : <T s="اعرض الكل ({0})" a={[items.length]} />}
        </button>
      )}
    </>
  );
}

function ByDesign({ items }: { items: readonly RenameBlocked[] }) {
  return (
    <details className="mt-2 text-[11px] text-muted">
      <summary className="flex min-h-11 cursor-pointer items-center">
        <T s="بلا صيغة تسمية عمداً ({0}): عروض أسعار وعقود، ولا شيء مطلوب منك فيها" a={[items.length]} />
      </summary>
      <ul className="mt-1 space-y-1">
        {items.map((c) => (
          <li key={c.documentId} className="flex flex-wrap items-center gap-x-2 leading-relaxed">
            <span dir="ltr" className="break-all">{c.current}</span>
            <Link href={documentHref(c.documentId, "fix")} className="inline-flex min-h-11 items-center font-bold text-accent hover:underline">
              افتحه إن كان فاتورة صُنّفت خطأً
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}
