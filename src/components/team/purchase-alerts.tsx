"use client";

/**
 * «تنبيهات» — عملُ مسؤول المشتريات في TPH Team: سعرٌ ارتفع، وفاتورةٌ لم تدخل فودكس أو مبلغُها فيه غيرُه،
 * وورقةٌ لم تصل. مجموعةٌ بالعمل المطلوب لا بالمورّد: من يفتح فودكس يُدخل كلَّ ما ينقصه مرّةً واحدة.
 *
 * ولكلّ تنبيهٍ جوابان: «عالجته» — يختفي، ويعود إن لم يؤكّده النظام — و«للإدارة» بسببٍ يكتبه.
 */
import { use, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, CircleCheck, RotateCcw, ScanLine, Undo2 } from "lucide-react";
import { postJson } from "@/lib/http-client";
import { PURCHASE_ALERT_KINDS, PURCHASE_ALERT_TEXT, type PurchaseAlertKind, type PurchaseAnswer } from "@/lib/purchase-alerts";
import { formatDay } from "@/lib/riyadh-time";

export interface TeamAlertView {
  id: string;
  kind: PurchaseAlertKind;
  title: string;
  detail: string;
  note: string | null;
  answeredOn: string | null;
  cameBack: boolean;
}

export interface TeamAlerts {
  waiting: TeamAlertView[];
  done: TeamAlertView[];
  returned: TeamAlertView[];
}

/** ما يُعالَج بتصوير الورقة — زرُّ الماسح في رأس مجموعته. */
const NEEDS_PAPER: ReadonlySet<PurchaseAlertKind> = new Set(["SOLD_PAST_EMPTY", "NOT_IN_DRIVE", "STATEMENT_MISSING", "NO_FILE", "PROFORMA"]);

type Answered = Record<string, { answer: PurchaseAnswer | null; note: string | null }>;

export function PurchaseAlerts({ token, alerts, onScan }: { token: string; alerts: Promise<TeamAlerts | null>; onScan: () => void }) {
  const loaded = use(alerts);
  /* ما أُجيب للتوّ ينتقل فوراً — قبل أن يصل التحديثُ من الخادم */
  const [answered, setAnswered] = useState<Answered>({});
  if (!loaded) return <p role="alert" className="rounded-2xl border border-line bg-raised px-4 py-8 text-center text-sm text-ink-soft">تعذّر حساب التنبيهات الآن. حدّث الصفحة بعد قليل.</p>;

  const all = [
    ...loaded.waiting.map((a) => ({ a, answer: null as PurchaseAnswer | null })),
    ...loaded.done.map((a) => ({ a, answer: "DONE" as const })),
    ...loaded.returned.map((a) => ({ a, answer: "RETURNED" as const })),
  ].map(({ a, answer }) => (a.id in answered ? { a: { ...a, note: answered[a.id].note, answeredOn: null, cameBack: false }, answer: answered[a.id].answer } : { a, answer }));
  const waiting = all.filter((x) => x.answer === null).map((x) => x.a);
  const done = all.filter((x) => x.answer === "DONE").map((x) => x.a);
  const returned = all.filter((x) => x.answer === "RETURNED").map((x) => x.a);
  const onAnswered = (id: string, answer: PurchaseAnswer | null, note: string | null) => setAnswered((m) => ({ ...m, [id]: { answer, note } }));

  return (
    <div className="space-y-5">
      {waiting.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line px-4 py-10 text-center">
          <CircleCheck className="mx-auto h-8 w-8 text-ok" aria-hidden />
          <p className="mt-3 text-sm font-bold">لا تنبيهات تنتظرك</p>
          <p className="mt-1 text-xs leading-relaxed text-muted">إن ارتفع سعر، أو لم تدخل فاتورة فودكس، أو لم تصل ورقتها، ظهر ذلك هنا.</p>
        </div>
      ) : PURCHASE_ALERT_KINDS.map((kind) => {
        const rows = waiting.filter((a) => a.kind === kind);
        if (rows.length === 0) return null;
        const text = PURCHASE_ALERT_TEXT[kind];
        return (
          <section key={kind} aria-label={text.heading}>
            <h2 className="text-sm font-bold">{text.heading} <span className="nums font-medium text-muted">({rows.length})</span></h2>
            <p className="mb-2 mt-0.5 text-xs leading-relaxed text-ink-soft">{text.todo}</p>
            {NEEDS_PAPER.has(kind) && (
              <button type="button" onClick={onScan} className="mb-2 flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-accent-line bg-accent-soft/40 text-sm font-bold">
                <ScanLine className="h-4 w-4" aria-hidden />صوّر الفاتورة
              </button>
            )}
            <ul className="divide-y divide-line-soft overflow-hidden rounded-2xl border border-line bg-raised">
              {rows.map((a) => <WaitingRow key={a.id} token={token} alert={a} onAnswered={onAnswered} />)}
            </ul>
          </section>
        );
      })}

      {returned.length > 0 && <AnsweredList token={token} title="عند الإدارة" rows={returned} onAnswered={onAnswered} />}
      {done.length > 0 && <AnsweredList token={token} title="عالجتها" rows={done} onAnswered={onAnswered} />}
    </div>
  );
}

/** إرسالُ جوابٍ واحد — ومعه انشغالُ الزرّ وخطؤه. */
function useAnswer(token: string, id: string, onAnswered: (id: string, answer: PurchaseAnswer | null, note: string | null) => void) {
  const router = useRouter();
  const [busy, setBusy] = useState<PurchaseAnswer | "UNDO" | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function send(answer: PurchaseAnswer | null, note: string | null = null) {
    if (busy) return;
    setBusy(answer ?? "UNDO"); setError(null);
    const r = await postJson("/api/team/purchase-alerts", { token, id, answer, ...(note ? { note } : {}) });
    setBusy(null);
    if (!r.ok) { setError(r.error); return; }
    onAnswered(id, answer, note);
    router.refresh();
  }
  return { busy, error, send };
}

function WaitingRow({ token, alert, onAnswered }: { token: string; alert: TeamAlertView; onAnswered: (id: string, answer: PurchaseAnswer | null, note: string | null) => void }) {
  const { busy, error, send } = useAnswer(token, alert.id, onAnswered);
  const [missing, setMissing] = useState(false);
  const [writing, setWriting] = useState(false);
  const [note, setNote] = useState("");
  const sending = busy === "RETURNED";
  const text = PURCHASE_ALERT_TEXT[alert.kind];
  return (
    <li className="px-3.5 py-3">
      <p className="text-sm font-bold leading-snug">{alert.title}</p>
      <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">{alert.detail}</p>
      {alert.cameBack && alert.answeredOn && <p className="mt-1 text-xs font-bold text-warn">قلت إنك عالجته في {formatDay(alert.answeredOn)}، وما زال قائماً.</p>}
      {writing ? (
        <form className="mt-2.5 space-y-2" noValidate onSubmit={(e) => {
          e.preventDefault();
          if (note.trim().length < 3) { setMissing(true); return; }
          void send("RETURNED", note.trim());
        }}>
          <label className="block text-xs font-bold" htmlFor={`why-${alert.id}`}>ماذا تقول للإدارة؟</label>
          <textarea id={`why-${alert.id}`} value={note} onChange={(e) => { setNote(e.target.value); setMissing(false); }} rows={2} maxLength={300} autoFocus aria-invalid={missing}
            className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-base" />
          {missing && <p role="alert" className="text-xs font-bold text-danger">اكتب السبب ولو كلمتين، لتعرف الإدارة ما المطلوب.</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={sending} aria-busy={sending} className="min-h-11 flex-1 rounded-xl bg-accent text-sm font-bold text-accent-ink">{sending ? "يُرسل…" : "أرسله للإدارة"}</button>
            <button type="button" onClick={() => setWriting(false)} className="min-h-11 rounded-xl border border-line px-4 text-sm font-bold text-ink-soft">تراجع</button>
          </div>
        </form>
      ) : (
        <div className="mt-2.5 flex gap-2">
          <button type="button" onClick={() => void send("DONE")} disabled={busy !== null} aria-busy={busy === "DONE"} className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl border border-line bg-surface px-2 text-sm font-bold">
            <Check className="h-4 w-4 shrink-0" aria-hidden />{busy === "DONE" ? "يُحفظ…" : text.done}
          </button>
          <button type="button" onClick={() => setWriting(true)} disabled={busy !== null} className="flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 text-sm font-bold text-ink-soft hover:bg-hover">
            <Undo2 className="h-4 w-4 shrink-0" aria-hidden />للإدارة
          </button>
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-xs font-bold text-danger">{error}</p>}
    </li>
  );
}

function AnsweredList({ token, title, rows, onAnswered }: { token: string; title: string; rows: TeamAlertView[]; onAnswered: (id: string, answer: PurchaseAnswer | null, note: string | null) => void }) {
  return (
    <details className="rounded-2xl border border-line bg-raised">
      <summary className="flex min-h-12 cursor-pointer items-center px-4 text-sm font-bold">{title} ({rows.length})</summary>
      <ul className="divide-y divide-line-soft border-t border-line">
        {rows.map((a) => <AnsweredRow key={a.id} token={token} alert={a} onAnswered={onAnswered} />)}
      </ul>
    </details>
  );
}

function AnsweredRow({ token, alert, onAnswered }: { token: string; alert: TeamAlertView; onAnswered: (id: string, answer: PurchaseAnswer | null, note: string | null) => void }) {
  const { busy, error, send } = useAnswer(token, alert.id, onAnswered);
  return (
    <li className="px-3.5 py-3">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold leading-snug">{alert.title}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">{alert.detail}</p>
          {alert.note && <p className="mt-1 text-xs text-ink-soft">كتبت: «{alert.note}»</p>}
        </div>
        <button type="button" onClick={() => void send(null)} disabled={busy !== null} aria-busy={busy === "UNDO"} className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl px-2.5 text-xs font-bold text-ink-soft hover:bg-hover">
          <RotateCcw className="h-3.5 w-3.5" aria-hidden />{busy === "UNDO" ? "يُعاد…" : "أعده"}
        </button>
      </div>
      {error && <p role="alert" className="mt-2 text-xs font-bold text-danger">{error}</p>}
    </li>
  );
}
