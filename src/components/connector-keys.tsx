"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, ExternalLink, KeyRound, Plus } from "lucide-react";
import { postJson } from "@/lib/http-client";
import { timeAgo } from "@/lib/arabic";
import { T } from "./i18n/t";
import { buttonClass } from "./ui-tokens";
import { ConfirmAction, Field, Input, ReadySubmit, toast } from "./ui-client";

export interface ConnectorKeyItem {
  id: string;
  label: string;
  includesPayroll: boolean;
  createdAt: string;
  lastUsedAt: string | null;
  idle: boolean;
}

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast({ tone: "ok", title: `نُسخ ${what}`, duration: 2500 });
  } catch {
    toast({ tone: "warn", title: "تعذّر النسخ", body: "حدّد النص وانسخه بنفسك." });
  }
}

/** سطرٌ يُنسخ: العنوانُ أو المفتاح. */
function CopyLine({ title, value }: { title: string; value: string }) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <span className="w-14 shrink-0 text-xs font-bold text-ink-soft">{title}</span>
      <code className="min-w-0 flex-1 break-all rounded-md bg-raised px-2 py-1.5 text-xs" dir="ltr">{value}</code>
      <button type="button" onClick={() => void copy(value, title)} className={buttonClass("secondary", "sm")}>
        <Copy className="h-3.5 w-3.5" aria-hidden /> انسخ
      </button>
    </div>
  );
}

/**
 * ربطُ Claude بالدفاتر — مغلقٌ حتى يُنشئ المالكُ مفتاحاً، ويُغلق بإلغائه.
 *
 * المفتاحُ يُرى مرّةً واحدة حين يُنشأ (لا يُحفظ إلّا بصمتُه)، ومعه العنوانُ وخطواتُ إضافته. والرواتبُ
 * بأسمائها خارجه ما لم تُختر: اختيارٌ يُتّخذ هنا بعينٍ مفتوحة لا بافتراض.
 */
export function ConnectorKeys({ keys }: { keys: ConnectorKeyItem[] }) {
  const router = useRouter();
  const [label, setLabel] = useState("");
  const [includesPayroll, setIncludesPayroll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<{ label: string; key: string; address: string } | null>(null);

  async function create() {
    setBusy(true);
    const res = await postJson<{ id: string; key: string }>("/api/connector-key", { action: "create", label: label.trim(), includesPayroll });
    setBusy(false);
    if (!res.ok) {
      toast({ tone: "danger", title: "لم يُنشأ المفتاح", body: res.error });
      return;
    }
    setFresh({ label: label.trim(), key: res.data.key, address: `${window.location.origin}/api/mcp` });
    setLabel("");
    setIncludesPayroll(false);
    router.refresh();
  }

  async function revoke(id: string) {
    const res = await postJson("/api/connector-key", { action: "revoke", id });
    if (!res.ok) {
      toast({ tone: "danger", title: "لم يتوقف المفتاح", body: res.error });
      return false;
    }
    setFresh(null);
    toast({ tone: "ok", title: "توقف المفتاح", body: "لم يعد Claude يقرأ به شيئاً." });
    router.refresh();
    return true;
  }

  return (
    <div className="space-y-4">
      <p className="text-sm leading-relaxed text-ink-soft">يقرأ Claude أرقام المقهى من هنا ولا يكتب شيئاً. وما يقرؤه يصل إلى حسابك في Claude.</p>
      {fresh && (
        <div className="rounded-xl border border-ok/30 bg-ok-bg px-4 py-3">
          <p className="text-sm font-bold text-ok"><T s="مفتاح «{0}» جاهز" a={[fresh.label]} /></p>
          <p className="mt-1 text-xs leading-relaxed text-ink-soft">
            انسخه الآن، فلن يظهر مرة أخرى. ومن يملكه يقرأ أرقام المقهى، فلا ترسله لأحد.
          </p>
          <CopyLine title="العنوان" value={fresh.address} />
          <CopyLine title="المفتاح" value={fresh.key} />
          <ol className="mt-3 list-decimal space-y-1 ps-5 text-xs leading-relaxed text-ink-soft">
            <li>افتح صفحة الموصلات في Claude، واختر «Add custom connector».</li>
            <li>الصق العنوان، ثم اختر «API key» طريقةً للدخول والصق المفتاح، واجعل إرساله في «Authorization: Bearer».</li>
            <li>اسأل Claude في أي محادثة، مثلاً: كم ربح المقهى الشهر الماضي ولماذا؟</li>
          </ol>
          <a href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer" className={`${buttonClass("primary", "sm")} mt-3`}>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden /> افتح صفحة الموصلات
          </a>
        </div>
      )}

      {keys.length > 0 && (
        <ul className="divide-y divide-line-soft overflow-hidden rounded-xl border border-line bg-raised shadow-raised">
          {keys.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-sm font-bold">
                  <KeyRound className="h-3.5 w-3.5 text-muted" aria-hidden /> {k.label}
                </span>
                <span className="mt-0.5 block text-xs text-muted">
                  {k.includesPayroll ? "يقرأ الرواتب بأسمائها" : "لا يقرأ رواتب الموظفين"}
                  {" · "}
                  {k.idle ? "توقف وحده لأنه لم يُستعمل منذ 90 يوماً" : k.lastUsedAt ? `آخر سؤال ${timeAgo(k.lastUsedAt)}` : "لم يُستعمل بعد"}
                </span>
              </span>
              <ConfirmAction
                label="أوقف المفتاح"
                title={`إيقاف مفتاح ${k.label}`}
                consequence="يتوقف Claude عن قراءة أي شيء بهذا المفتاح فوراً. وما قرأه في محادثاتك السابقة يبقى فيها."
                acknowledgement="فهمت أن المفتاح سيتوقف ولا يعود"
                confirmLabel="أوقف المفتاح"
                variant="quiet"
                onConfirm={() => revoke(k.id)}
              />
            </li>
          ))}
        </ul>
      )}

      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (label.trim()) void create(); }}>
        <Field label="اسم المفتاح" hint="لتعرفه حين توقفه، مثلاً: Claude على جوالي">
          {({ invalid, ...p }) => <Input {...p} invalid={invalid} value={label} onChange={(e) => setLabel(e.target.value.slice(0, 60))} />}
        </Field>
        <label className="flex cursor-pointer gap-3 rounded-lg border border-line-soft p-3 text-sm has-[:checked]:border-accent has-[:checked]:bg-accent-soft/40">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
            checked={includesPayroll}
            onChange={(e) => setIncludesPayroll(e.target.checked)}
          />
          <span>
            اسمح له بقراءة رواتب الموظفين بأسمائهم
            <span className="block text-xs text-muted">وبلا هذا الاختيار يرى مجموع الرواتب في الربح وحده.</span>
          </span>
        </label>
        <ReadySubmit ready={label.trim() !== ""} busy={busy} missing="اكتب اسماً للمفتاح.">
          <Plus className="h-4 w-4" aria-hidden /> أنشئ مفتاحاً
        </ReadySubmit>
      </form>
    </div>
  );
}
