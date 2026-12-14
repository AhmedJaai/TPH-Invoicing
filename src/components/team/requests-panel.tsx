"use client";

/**
 * «طلباتي» في TPH Team — رسالةٌ للإدارة، وتبديلُ يوم الراحة مع زميل، وتبليغٌ عن تالف.
 * كلُّها تصل صاحبَ المقهى فيقرّها أو يردّها، ويرى الموظّفُ قرارَه هنا. لا يُنفَّذ شيءٌ قبل إقراره.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Clock3, MessageSquareText, Repeat2, Trash2, XCircle } from "lucide-react";
import { postJson } from "@/lib/http-client";
import { isoDay } from "@/lib/riyadh-time";
import { toLatinDigits } from "@/lib/inventory/units";
import { ReadySubmit } from "@/components/ui-client";
import { MessagePanel, type MyMessageView } from "./message-panel";
import type { TeamRequestKind, TeamRequestStatus } from "@/db/schema";

export interface MyRequestView {
  id: string;
  kind: TeamRequestKind;
  status: TeamRequestStatus;
  boardTitle: string | null;
  fromDay: string | null;
  toDay: string | null;
  withEmployeeName: string | null;
  permanent: boolean;
  productName: string | null;
  quantity: string | null;
  decisionNote: string | null;
  createdAt: string;
}

export interface StockOption { id: string; name: string; unit: string; unitLabel: string }

type Mode = "message" | "swap" | "waste";
const MODES: readonly { id: Mode; label: string; Icon: typeof Repeat2 }[] = [
  { id: "message", label: "رسالة", Icon: MessageSquareText },
  { id: "swap", label: "تبديل", Icon: Repeat2 },
  { id: "waste", label: "تالف", Icon: Trash2 },
];
const REASONS = [["SPILLED", "انسكب"], ["DAMAGED", "انكسر أو تلف"], ["EXPIRED", "انتهت صلاحيته"], ["FAILED_PREP", "تحضير فشل"], ["OTHER", "سبب آخر"]] as const;

const dayLabel = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("ar-SA-u-ca-gregory-nu-latn", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const field = "min-h-12 w-full rounded-xl border border-line-input bg-surface px-3 text-base focus:border-accent focus:outline-none";
const lbl = "block text-xs font-bold text-ink-soft";

export function RequestsPanel({ token, today, messages, requests, mates, stock, myDaysOff }: {
  token: string; today: string; messages: MyMessageView[]; requests: MyRequestView[];
  mates: readonly { id: string; name: string; daysOff: string }[]; stock: readonly StockOption[]; myDaysOff: string;
}) {
  const [mode, setMode] = useState<Mode>("message");
  return (
    <div className="space-y-5">
      <div role="tablist" aria-label="نوع الطلب" className="grid grid-cols-3 gap-1.5 rounded-2xl border border-line bg-raised p-1.5">
        {MODES.map((m) => (
          <button key={m.id} type="button" role="tab" aria-selected={mode === m.id} onClick={() => setMode(m.id)}
            className={`flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl text-xs font-bold transition-colors motion-reduce:transition-none ${mode === m.id ? "bg-accent text-accent-ink" : "text-ink-soft hover:bg-hover"}`}>
            <m.Icon className="h-5 w-5" aria-hidden />{m.label}
          </button>
        ))}
      </div>
      {mode === "message" && <MessagePanel token={token} messages={messages} />}
      {mode === "swap" && <SwapForm token={token} today={today} mates={mates} myDaysOff={myDaysOff} />}
      {mode === "waste" && <WasteForm token={token} stock={stock} />}
      {mode !== "message" && <MyRequests token={token} requests={requests} />}
    </div>
  );
}

function useCreate(token: string) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  async function create(request: unknown): Promise<boolean> {
    if (busy) return false;
    setBusy(true); setError(null); setSent(false);
    const r = await postJson<{ id: string }>("/api/team/request", { action: "create", token, request });
    setBusy(false);
    if (!r.ok) { setError(r.error); return false; }
    setSent(true);
    router.refresh();
    return true;
  }
  return { busy, error, sent, create };
}

function Feedback({ error, sent }: { error: string | null; sent: boolean }) {
  if (error) return <p role="alert" className="rounded-lg border border-danger/25 bg-danger-bg px-3 py-2 text-sm font-bold text-danger">{error}</p>;
  if (sent) return <p role="status" className="flex items-center gap-2 rounded-lg border border-ok/25 bg-ok-bg px-3 py-2 text-sm font-bold text-ok"><CheckCircle2 className="h-4 w-4" aria-hidden />وصل طلبك للإدارة، وترى قرارها هنا.</p>;
  return null;
}

/** أقربُ تاريخٍ قادمٍ ليومٍ من الأسبوع (اليومُ نفسُه إن وافق). */
function nextOf(today: string, weekday: number): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + ((weekday - d.getUTCDay() + 7) % 7));
  return isoDay(d);
}
const WEEK = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"] as const;

function SwapForm({ token, today, mates, myDaysOff }: { token: string; today: string; mates: readonly { id: string; name: string; daysOff: string }[]; myDaysOff: string }) {
  const [permanent, setPermanent] = useState(false);
  const [mine, setMine] = useState("");
  const [mate, setMate] = useState("");
  const [theirs, setTheirs] = useState("");
  const [myDay, setMyDay] = useState<number | null>(myDaysOff ? Number(myDaysOff[0]) : null);
  const [theirDay, setTheirDay] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const { busy, error, sent, create } = useCreate(token);
  const chosen = mates.find((m) => m.id === mate);
  const mateName = chosen?.name ?? "زميلك";
  const ready = permanent ? Boolean(mate && myDay !== null && theirDay !== null && myDay !== theirDay) : Boolean(mine && mate && theirs && mine !== theirs);
  const chips = (days: string, value: number | null, set: (d: number) => void) => (
    days ? (
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {days.split("").map(Number).map((d) => (
          <button key={d} type="button" aria-pressed={value === d} onClick={() => set(d)}
            className={`min-h-11 rounded-lg border px-3 text-xs font-bold ${value === d ? "border-accent bg-accent text-accent-ink" : "border-line text-ink-soft hover:bg-hover"}`}>{WEEK[d]}</button>
        ))}
      </div>
    ) : <p className="mt-1.5 text-xs text-muted">لا يوم راحة مكتوب.</p>
  );
  return (
    <form className="space-y-3 rounded-2xl border border-line bg-raised p-4" onSubmit={async (e) => {
      e.preventDefault();
      if (!ready) return;
      const request = permanent
        ? { kind: "SWAP", permanent: true, fromDay: nextOf(today, myDay!), toDay: nextOf(today, theirDay!), withEmployeeId: mate, note }
        : { kind: "SWAP", permanent: false, fromDay: mine, toDay: theirs, withEmployeeId: mate, note };
      if (await create(request)) setNote("");
    }}>
      <h2 className="text-base font-bold">تبديل يوم الراحة</h2>
      <div role="radiogroup" aria-label="مدة التبديل" className="grid grid-cols-2 gap-1.5">
        {([[false, "لمرة واحدة"], [true, "دائم"]] as const).map(([v, l]) => (
          <button key={l} type="button" role="radio" aria-checked={permanent === v} onClick={() => setPermanent(v)}
            className={`min-h-11 rounded-xl border text-sm font-bold ${permanent === v ? "border-accent bg-accent text-accent-ink" : "border-line text-ink-soft hover:bg-hover"}`}>{l}</button>
        ))}
      </div>
      <p className="text-xs leading-relaxed text-ink-soft">
        {permanent
          ? `يصير يوم راحتك يوم راحة ${mateName} كل أسبوع، ويصير يوم راحته يوم راحتك — من يوم اعتماده.`
          : `تعمل أنت في يوم راحتك ويرتاح ${mateName}، ويعمل هو في يوم راحته وترتاح أنت. مرة واحدة فقط.`}
        {" "}اتفقا أولاً، ثم تعتمده الإدارة.
      </p>
      <label className={lbl}>مع
        <select className={`${field} mt-1.5`} value={mate} onChange={(e) => { setMate(e.target.value); setTheirDay(null); }}>
          <option value="">— اختر زميلك —</option>
          {mates.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </label>
      {permanent ? (
        <>
          <fieldset><legend className={lbl}>يوم راحتي</legend>{chips(myDaysOff, myDay, setMyDay)}</fieldset>
          {chosen && <fieldset><legend className={lbl}>يوم راحة {mateName}</legend>{chips(chosen.daysOff, theirDay, setTheirDay)}</fieldset>}
        </>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <label className={lbl}>يوم راحتي<input type="date" dir="ltr" className={`${field} mt-1.5`} value={mine} min={today} onChange={(e) => setMine(e.target.value)} /></label>
          <label className={lbl}>يوم راحة {mateName}<input type="date" dir="ltr" className={`${field} mt-1.5`} value={theirs} min={today} onChange={(e) => setTheirs(e.target.value)} /></label>
        </div>
      )}
      <label className={lbl}>ملاحظة <span className="font-normal text-muted">(اختياري)</span><input className={`${field} mt-1.5`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></label>
      <Feedback error={error} sent={sent} />
      <ReadySubmit ready={ready} busy={busy} size="lg" className="w-full" missing={!mate ? "اختر زميلك." : "اختر يوم راحتك ويوم راحته (يومين مختلفين)."}>{busy ? "يُرسل…" : "أرسل الطلب"}</ReadySubmit>
    </form>
  );
}

function WasteForm({ token, stock }: { token: string; stock: readonly StockOption[] }) {
  const [productId, setProductId] = useState("");
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState<(typeof REASONS)[number][0]>("SPILLED");
  const [note, setNote] = useState("");
  const { busy, error, sent, create } = useCreate(token);
  const product = stock.find((p) => p.id === productId);
  /* لوحةُ الجوّال العربيّة تكتب «٠٫٥» — تُقرأ كما تُقرأ «0.5» (F8) */
  const typed = toLatinDigits(qty.trim());
  const ready = Boolean(product && /^\d+([.,]\d+)?$/.test(typed) && Number(typed.replace(",", ".")) > 0);
  if (stock.length === 0) return <p className="rounded-2xl border border-dashed border-line px-4 py-6 text-center text-sm text-muted">لا أصناف في الجرد بعد.</p>;
  return (
    <form className="space-y-3 rounded-2xl border border-line bg-raised p-4" onSubmit={async (e) => {
      e.preventDefault();
      if (ready && product && await create({ kind: "WASTE", productId, quantity: typed, unit: product.unit, wasteReason: reason, note })) { setQty(""); setNote(""); }
    }}>
      <h2 className="text-base font-bold">تالف أو ضائع</h2>
      <label className={lbl}>الصنف
        <select className={`${field} mt-1.5`} value={productId} onChange={(e) => setProductId(e.target.value)}>
          <option value="">— اختر —</option>
          {stock.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <label className={lbl}>الكمية{product && <> ({product.unitLabel})</>}<input className={`${field} nums mt-1.5`} dir="ltr" inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="1" /></label>
      <fieldset>
        <legend className={lbl}>ماذا حدث</legend>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {REASONS.map(([id, l]) => (
            <button key={id} type="button" aria-pressed={reason === id} onClick={() => setReason(id)}
              className={`min-h-11 rounded-lg border px-3 text-xs font-bold ${reason === id ? "border-accent bg-accent text-accent-ink" : "border-line text-ink-soft hover:bg-hover"}`}>{l}</button>
          ))}
        </div>
      </fieldset>
      <label className={lbl}>ملاحظة <span className="font-normal text-muted">(اختياري)</span><input className={`${field} mt-1.5`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></label>
      <Feedback error={error} sent={sent} />
      <ReadySubmit ready={ready} busy={busy} size="lg" className="w-full" missing={!product ? "اختر الصنف." : "اكتب الكمية رقماً."}>{busy ? "يُرسل…" : "أرسل"}</ReadySubmit>
    </form>
  );
}

const KIND_LABEL: Record<TeamRequestKind, string> = { BOARD_EDIT: "اقتراح تعديل", LEAVE: "إجازة", SWAP: "تبديل", WASTE: "تالف" };

function MyRequests({ token, requests }: { token: string; requests: MyRequestView[] }) {
  const router = useRouter();
  const shown = requests.filter((r) => r.status !== "WITHDRAWN");
  if (shown.length === 0) return null;
  return (
    <section aria-label="طلباتي">
      <h2 className="text-xs font-bold text-ink-soft">طلباتك</h2>
      <ul className="mt-2 space-y-2">
        {shown.map((r) => (
          <li key={r.id} className="rounded-xl border border-line bg-raised p-3.5 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold">{KIND_LABEL[r.kind]}</span>
              {r.status === "APPROVED" ? <span className="flex items-center gap-1 text-xs font-bold text-ok"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden />اعتُمد</span>
                : r.status === "REJECTED" ? <span className="flex items-center gap-1 text-xs font-bold text-danger"><XCircle className="h-3.5 w-3.5" aria-hidden />لم يُعتمد</span>
                : <span className="flex items-center gap-1 text-xs text-muted"><Clock3 className="h-3.5 w-3.5" aria-hidden />ينتظر</span>}
            </div>
            <p className="mt-1 text-ink-soft">
              {r.kind === "LEAVE" && r.fromDay && <>{dayLabel(r.fromDay)}{r.toDay && r.toDay !== r.fromDay && <> إلى {dayLabel(r.toDay)}</>}</>}
              {r.kind === "SWAP" && r.fromDay && (r.permanent
                ? <>دائماً: راحتك {WEEK[new Date(`${r.fromDay}T00:00:00Z`).getUTCDay()]} براحة {r.withEmployeeName ?? "زميل"} {r.toDay ? WEEK[new Date(`${r.toDay}T00:00:00Z`).getUTCDay()] : ""}</>
                : <>مرة: راحتك {dayLabel(r.fromDay)} براحة {r.withEmployeeName ?? "زميل"} {r.toDay ? dayLabel(r.toDay) : ""}</>)}
              {r.kind === "WASTE" && <>{r.productName} · <span className="nums">{r.quantity}</span></>}
              {r.kind === "BOARD_EDIT" && r.boardTitle}
            </p>
            {r.decisionNote && <p className="mt-1 text-xs text-ink-soft">رد الإدارة: {r.decisionNote}</p>}
            {r.status === "PENDING" && (
              <button type="button" className="mt-2 min-h-11 rounded-lg px-2 text-xs font-bold text-ink-soft hover:bg-hover sm:min-h-9"
                onClick={async () => { const x = await postJson("/api/team/request", { action: "withdraw", token, id: r.id }); if (x.ok) router.refresh(); }}>
                اسحب الطلب
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
