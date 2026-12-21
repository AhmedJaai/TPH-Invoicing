"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FlaskConical, Pencil } from "lucide-react";
import { ActionButton, ConfirmAction, Field, Input, Sheet, toast } from "@/components/ui-client";
import { buttonClass, fieldClass } from "@/components/ui-tokens";
import { hourLabel } from "@/lib/finance/sales-heatmap";
import { experimentProblem, type ExperimentFields } from "@/lib/growth/experiment";
import { postJson } from "@/lib/http-client";
import { BUSINESS_HOURS } from "@/lib/pulse";
import { dateShortcuts, todayInRiyadh } from "@/lib/riyadh-time";
import { WEEKDAY_LABEL } from "@/lib/sales/weekday-habit";

/** أوقاتٌ جاهزة بضغطة — ومن أراد غيرَها اختار ساعتين. */
const PRESETS = [
  { label: "كل الساعات", from: null, to: null },
  { label: "الصباح", from: 5, to: 12 },
  { label: "المساء", from: 17, to: 0 },
  { label: "بعد منتصف الليل", from: 0, to: 5 },
] as const;

const chip = (on: boolean) =>
  `min-h-11 rounded-full border px-3 text-xs font-bold transition-colors sm:min-h-8 ${on ? "border-accent-line bg-accent-soft text-accent" : "border-line bg-raised text-ink-soft hover:bg-hover"}`;

/**
 * نموذجُ التجربة — ماذا غيّرت، ومتى، وأيُّ وقتٍ يُنتظر أن يتغيّر. ثلاثةُ أسئلةٍ لا غير، والباقي
 * يحسبه الخادمُ من الطلبات. وما لاحظه النظام وحده يُفتح به مملوءاً.
 */
export function ExperimentForm({ id, initial, label, variant = "primary", size = "md" }: {
  id?: string;
  initial?: Partial<ExperimentFields>;
  label: string;
  variant?: "primary" | "secondary" | "quiet";
  size?: "sm" | "md";
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(initial?.title ?? "");
  const [note, setNote] = useState(initial?.note ?? "");
  const [startedOn, setStartedOn] = useState(initial?.startedOn ?? todayInRiyadh());
  const [endedOn, setEndedOn] = useState(initial?.endedOn ?? "");
  const [weekdays, setWeekdays] = useState<number[]>([...(initial?.weekdays ?? [])]);
  const [hourFrom, setHourFrom] = useState<number | null>(initial?.hourFrom ?? null);
  const [hourTo, setHourTo] = useState<number | null>(initial?.hourTo ?? null);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const titleError = title.trim().length < 2 ? "اكتب ما الذي غيّرته" : null;
  const dayError = startedOn ? null : "اختر يوم البداية";
  const problem = startedOn ? experimentProblem({ startedOn, endedOn: endedOn || null, hourFrom, hourTo }, todayInRiyadh()) : null;
  const toggle = (d: number) => setWeekdays((w) => (w.includes(d) ? w.filter((x) => x !== d) : [...w, d]));

  async function save(): Promise<boolean> {
    setTried(true);
    setError(null);
    if (titleError || dayError || problem) return false;
    const r = await postJson<{ message?: string }>("/api/experiment", {
      action: id ? "update" : "create", ...(id ? { id } : {}),
      title: title.trim(), note, startedOn, endedOn: endedOn || null, weekdays, hourFrom, hourTo,
    });
    if (!r.ok) {
      setError(r.error);
      return false;
    }
    toast({ tone: "ok", title: typeof r.data.message === "string" ? r.data.message : "حُفظت" });
    setOpen(false);
    router.refresh();
    return true;
  }

  const hours = [...BUSINESS_HOURS];
  const Icon = id ? Pencil : FlaskConical;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={buttonClass(variant, size)}>
        <Icon className={size === "sm" ? "h-3.5 w-3.5" : "h-4 w-4"} strokeWidth={2} aria-hidden />
        {label}
      </button>
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={id ? `تعديل «${initial?.title ?? ""}»` : "سجّل ما غيّرته"}
        description="يقيس النظام المبيعات قبل التغيير وبعده، ويعزل ما جرى لباقي المقهى، ثم يخبرك إن كان الفرق أكبر من التذبذب المعتاد."
        footer={
          <>
            <button type="button" onClick={() => setOpen(false)} className={buttonClass("quiet")}>إلغاء</button>
            <ActionButton onAction={save} variant="primary">احفظ</ActionButton>
          </>
        }
      >
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field label="ما الذي غيّرته؟" required hint="مثال: عرض قهوة وحلى في المساء." error={tried ? titleError : null}>
              {({ invalid, ...p }) => <Input {...p} invalid={invalid} value={title} maxLength={120} autoFocus onChange={(e) => setTitle(e.target.value)} />}
            </Field>
          </div>
          <Field label="متى بدأ؟" required error={tried ? dayError ?? problem : null}>
            {({ invalid, ...p }) => (
              <>
                <Input {...p} invalid={invalid} type="date" dir="ltr" value={startedOn} max={todayInRiyadh()} onChange={(e) => setStartedOn(e.target.value)} />
                <span className="mt-1.5 flex flex-wrap gap-1.5">
                  {dateShortcuts().slice(0, 3).map((c) => (
                    <button key={c.label} type="button" aria-pressed={startedOn === c.value} onClick={() => setStartedOn(c.value)} className={chip(startedOn === c.value)}>{c.label}</button>
                  ))}
                </span>
              </>
            )}
          </Field>
          <Field label="متى توقف؟" hint="اتركه فارغاً ما دام قائماً.">
            {({ invalid, ...p }) => <Input {...p} invalid={invalid} type="date" dir="ltr" value={endedOn} max={todayInRiyadh()} onChange={(e) => setEndedOn(e.target.value)} />}
          </Field>
          <fieldset className="sm:col-span-2">
            <legend className="mb-1.5 text-xs font-bold">أي ساعات تتوقع أن تتغير؟</legend>
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <button key={p.label} type="button" aria-pressed={hourFrom === p.from && hourTo === p.to} onClick={() => { setHourFrom(p.from); setHourTo(p.to); }} className={chip(hourFrom === p.from && hourTo === p.to)}>{p.label}</button>
              ))}
            </div>
            <div className="mt-2 grid grid-cols-2 gap-3">
              <select aria-label="من الساعة" value={hourFrom ?? ""} onChange={(e) => setHourFrom(e.target.value === "" ? null : Number(e.target.value))} className={fieldClass("md", tried && problem !== null)}>
                <option value="">من أول اليوم</option>
                {hours.map((h) => <option key={h} value={h}>{`من ${hourLabel(h)}`}</option>)}
              </select>
              <select aria-label="إلى الساعة" value={hourTo ?? ""} onChange={(e) => setHourTo(e.target.value === "" ? null : Number(e.target.value))} className={fieldClass("md", tried && problem !== null)}>
                <option value="">إلى آخر اليوم</option>
                {[...hours.slice(1), hours[0]].map((h) => <option key={h} value={h}>{`إلى ${hourLabel(h)}`}</option>)}
              </select>
            </div>
          </fieldset>
          <fieldset className="sm:col-span-2">
            <legend className="mb-1.5 text-xs font-bold">وأي أيام؟</legend>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" aria-pressed={weekdays.length === 0} onClick={() => setWeekdays([])} className={chip(weekdays.length === 0)}>كل الأيام</button>
              {WEEKDAY_LABEL.map((d, i) => (
                <button key={d} type="button" aria-pressed={weekdays.includes(i)} onClick={() => toggle(i)} className={chip(weekdays.includes(i))}>{d}</button>
              ))}
            </div>
          </fieldset>
          <div className="sm:col-span-2">
            <Field label="ملاحظة">
              {({ invalid, ...p }) => <Input {...p} invalid={invalid} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} />}
            </Field>
          </div>
        </div>
        {error && <p role="alert" className="mt-4 rounded-lg border border-danger/25 bg-danger-bg px-3 py-2 text-xs font-bold text-danger">{error}</p>}
      </Sheet>
    </>
  );
}

/** أبقِها أو أوقفها — ويُتراجع عن القرار من الإشعار. */
export function ExperimentDecide({ id, decided }: { id: string; decided: boolean }) {
  const router = useRouter();
  async function send(body: Record<string, unknown>, undo?: Record<string, unknown>): Promise<boolean> {
    const r = await postJson<{ message?: string }>("/api/experiment", { id, ...body });
    if (!r.ok) {
      toast({ tone: "danger", title: "لم يُحفظ القرار", body: r.error });
      return false;
    }
    toast({
      tone: "ok",
      title: typeof r.data.message === "string" ? r.data.message : "حُفظ",
      undo: undo ? {
        run: async () => {
          const u = await postJson("/api/experiment", { id, ...undo });
          if (u.ok) router.refresh();
          return u.ok ? true : u.error;
        },
      } : undefined,
    });
    router.refresh();
    return true;
  }
  if (decided) return <ActionButton size="sm" variant="quiet" onAction={() => send({ action: "decide", decision: null })}>أعد فتحها</ActionButton>;
  return (
    <>
      <ActionButton size="sm" variant="secondary" onAction={() => send({ action: "decide", decision: "KEEP" }, { action: "decide", decision: null })}>أبقِها</ActionButton>
      <ActionButton size="sm" variant="quiet" onAction={() => send({ action: "decide", decision: "STOP" }, { action: "decide", decision: null })}>أوقفها</ActionButton>
    </>
  );
}

/** سُجّلت خطأً: تُخفى من الصفحة، ويبقى أثرُها في سجلّ التدقيق. */
export function ExperimentVoid({ id, title }: { id: string; title: string }) {
  const router = useRouter();
  return (
    <ConfirmAction
      label="ألغِها"
      title={`إلغاء «${title}»`}
      consequence="تختفي التجربة وقياسها من صفحة «النموّ». المبيعات نفسها لا تتغير."
      acknowledgement="سُجّلت خطأً ولا أحتاج قياسها."
      confirmLabel="ألغِ التجربة"
      variant="quiet"
      onConfirm={async () => {
        const r = await postJson<{ message?: string }>("/api/experiment", { action: "void", id });
        if (!r.ok) {
          toast({ tone: "danger", title: "لم تُلغَ التجربة", body: r.error });
          return false;
        }
        toast({ tone: "ok", title: "أُلغيت التجربة" });
        router.refresh();
        return true;
      }}
    />
  );
}
