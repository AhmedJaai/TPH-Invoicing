"use client";

/**
 * «لم تسجّل انصرافك أمس. متى انصرفت؟» — سؤالٌ واحد عن أحدث ما نسيه، وجوابُه ضغطةٌ («في نهاية
 * دوامي») أو وقتٌ يكتبه. لا يُسأل عن يومٍ مضى عليه أسبوع، ولا وهو ما زال في دوامه.
 */
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Clock3, Loader2, TriangleAlert } from "lucide-react";
import { postJson } from "@/lib/http-client";
import { countNounGen, DAY_AGO } from "@/lib/arabic";
import { clock12, riyadhClock } from "@/lib/payroll/attendance";
import { addDays } from "@/lib/riyadh-time";

export interface ForgottenDay {
  day: string;
  kind: "IN" | "OUT";
  arrivedAt: string | null;
  leftAt: string | null;
  /** بدايةُ دوام ذلك اليوم ونهايتُه «HH:MM» — `null` بلا وقتٍ مكتوب. */
  start: string | null;
  end: string | null;
}

const nb = (hhmm: string) => clock12(hhmm).replace(" ", "\u00a0");
const at12 = (iso: string) => nb(riyadhClock(new Date(iso)));
const longDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("ar-SA-u-ca-gregory-nu-latn", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

export function ForgottenTime({ token, gap, more, today }: { token: string; gap: ForgottenDay; more: number; today: string }) {
  const router = useRouter();
  const [clock, setClock] = useState("");
  const [sending, setSending] = useState<string | null>(null);
  const busy = sending !== null;
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const noteRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (note) noteRef.current?.focus(); }, [note]);

  const out = gap.kind === "OUT";
  const when = gap.day === today ? "اليوم" : gap.day === addDays(today, -1) ? "أمس" : `يوم ${longDay(gap.day)}`;
  const usual = out ? gap.end : gap.start;
  async function send(value: string) {
    if (busy) return;
    setSending(value);
    setNote(null);
    const r = await postJson<{ message: string }>("/api/team/said-time", { token, day: gap.day, kind: gap.kind, clock: value });
    setSending(null);
    setNote(r.ok ? { ok: true, text: r.data.message } : { ok: false, text: r.status === 0 ? "لم يصل جوابك: لا اتصال. أعد المحاولة." : r.error });
    if (r.ok) { setClock(""); router.refresh(); }
    /* سُجّل من جهةٍ أخرى أو مضى وقتُه: يُحدَّث السؤال */
    else if (r.status === 409) router.refresh();
  }
  const spin = <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />;
  return (
    <section className="rounded-2xl border border-warn/25 bg-warn-bg p-4" aria-labelledby="forgotten">
      <h2 id="forgotten" className="flex items-start gap-2 text-base font-bold text-warn">
        <Clock3 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
        <span>{out ? `لم تسجّل انصرافك ${when}. متى انصرفت؟` : `لم تسجّل حضورك ${when}. متى حضرت؟`}</span>
      </h2>
      <p className="mt-1 ps-7 text-sm leading-relaxed text-ink">
        {out ? (gap.arrivedAt ? `حضرت ${at12(gap.arrivedAt)}${gap.end ? `، ودوامك إلى ${nb(gap.end)}` : ""}.` : "")
          : `${gap.leftAt ? `انصرفت ${at12(gap.leftAt)}` : "لم نجد إلا تسجيلاً عند نهاية دوامك"}${gap.start ? `، ودوامك من ${nb(gap.start)}` : ""}. يراجع المدير جوابك.`}
      </p>
      <div className="mt-3 space-y-2 ps-7">
        {usual && (
          <button type="button" onClick={() => void send(usual)} disabled={busy} aria-busy={sending === usual}
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-sm font-bold text-accent-ink disabled:opacity-60">
            {sending === usual && spin}{out ? "في نهاية دوامي" : "في بداية دوامي"}، {nb(usual)}
          </button>
        )}
        <form className="flex items-end gap-2" noValidate onSubmit={(e) => { e.preventDefault(); if (clock) void send(clock); else setNote({ ok: false, text: "اكتب الوقت أولاً." }); }}>
          <label className="min-w-0 flex-1 text-xs font-bold text-ink-soft">{usual ? "أو في وقت آخر" : "الوقت"}
            <input type="time" value={clock} onChange={(e) => setClock(e.target.value)} dir="ltr"
              className="mt-1 min-h-12 w-full rounded-xl border border-line-input bg-raised px-3 text-base text-ink focus:border-accent focus:outline-none" />
          </label>
          <button type="submit" disabled={busy} aria-busy={busy && sending !== usual}
            className="inline-flex min-h-12 shrink-0 items-center gap-2 rounded-xl border border-line bg-raised px-4 text-sm font-bold text-ink disabled:opacity-60">
            {busy && sending !== usual && spin}احفظ
          </button>
        </form>
        {note && (
          <p ref={noteRef} tabIndex={-1} role={note.ok ? "status" : "alert"} className={`flex items-start gap-2 text-sm font-bold outline-none ${note.ok ? "text-ok" : "text-danger"}`}>
            {note.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> : <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />}{note.text}
          </p>
        )}
        {more > 0 && <p className="text-xs text-ink-soft">ثم نسألك عن {countNounGen(more, DAY_AGO)} {more === 1 ? "قبله" : "قبلها"}.</p>}
      </div>
    </section>
  );
}
