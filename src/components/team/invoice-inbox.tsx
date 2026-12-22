"use client";

/**
 * «وصلت» — فواتيرُ الفريق عند مستلمها (موظّف المشتريات) في TPH Team: كلُّ صورةٍ صوّرها أيُّ موظّف،
 * يفتحها ليُدخلها في فودكس ويعلّمها «أدخلتها». وزرُّ تفعيل التنبيه على جواله.
 *
 * مَن أرسل ماذا ومتى أوّلاً: رقائقُ بالمُرسِلين وعددِ ما لم يُدخَل لكلٍّ، والقائمةُ مجموعةٌ باليوم.
 * و«أدخلتها» تنقل إلى التالية مباشرةً — مَن يُدخل عشرَ فواتيرَ لا يعود إلى القائمة عشرَ مرّات.
 */
import { useMemo, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Bell, BellRing, Check, ChevronLeft, CircleCheck, Clock, FileText, Undo2, X } from "lucide-react";
import { postJson, request } from "@/lib/http-client";
import { formatRiyalsDisplay, parseRiyals } from "@/lib/money";
import { addDays, todayInRiyadh } from "@/lib/riyadh-time";

/** ما قرأه النموذج نصٌّ خامّ («1250.5») — يُعرض كسائر المال («1,250.50»)، وما لا يُفهم يبقى كما قُرئ. */
function readTotal(raw: string): string {
  const minor = parseRiyals(raw);
  return minor === null ? raw : formatRiyalsDisplay(minor);
}

export interface InboxItem {
  id: string;
  sender: string;
  createdAt: string;
  note: string | null;
  isPdf: boolean;
  viewable: boolean;
  /** «تنتظر المدير» أو «اعتمدها» — حالُ الصورة في الدفاتر، لا إدخالُها في فودكس. */
  status?: "PENDING" | "ARCHIVED";
  read: { supplier: string | null; invoiceNumber: string | null; invoiceDate: string | null; total: string | null } | null;
  enteredAt: string | null;
  enteredBy: string | null;
}

const LOCALE = "ar-SA-u-ca-gregory-nu-latn";
const clock = (iso: string) => new Date(iso).toLocaleTimeString(LOCALE, { hour: "numeric", minute: "2-digit", timeZone: "Asia/Riyadh" });
const fileUrl = (token: string, id: string) => `/api/team/invoice-file?token=${encodeURIComponent(token)}&id=${encodeURIComponent(id)}`;

/** «اليوم» · «أمس» · «السبت 21 نوفمبر» — بيوم الرياض. */
function dayLabel(iso: string, today: string): string {
  const day = todayInRiyadh(new Date(iso));
  if (day === today) return "اليوم";
  if (day === addDays(today, -1)) return "أمس";
  return new Date(iso).toLocaleDateString(LOCALE, { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Riyadh" });
}

function byDay(items: readonly InboxItem[], today: string): { label: string; items: InboxItem[] }[] {
  const out: { label: string; items: InboxItem[] }[] = [];
  for (const i of items) {
    const label = dayLabel(i.createdAt, today);
    const last = out[out.length - 1];
    if (last?.label === label) last.items.push(i); else out.push({ label, items: [i] });
  }
  return out;
}

export function InvoiceInbox({ token, items, subscribed }: { token: string; items: InboxItem[]; subscribed: boolean }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [sender, setSender] = useState<string | null>(null);
  /* ما عُلِّم للتوّ يتحرّك فوراً — قبل أن يصل التحديثُ من الخادم */
  const [flipped, setFlipped] = useState<Record<string, boolean>>({});
  const today = todayInRiyadh();

  const entered = (i: InboxItem) => (i.id in flipped ? flipped[i.id] : Boolean(i.enteredAt));
  const senders = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of items) if (!i.enteredAt) m.set(i.sender, (m.get(i.sender) ?? 0) + 1);
    for (const i of items) if (!m.has(i.sender)) m.set(i.sender, 0);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [items]);

  const shown = sender ? items.filter((i) => i.sender === sender) : items;
  const waiting = shown.filter((i) => !entered(i));
  const done = shown.filter((i) => entered(i));
  const open = items.find((i) => i.id === openId) ?? null;

  function afterMark(id: string, value: boolean) {
    setFlipped((f) => ({ ...f, [id]: value }));
    if (!value) { setOpenId(null); return; }
    /* التالية في القائمة نفسها — أو تُغلق إن لم يبقَ شيء */
    const rest = waiting.filter((i) => i.id !== id);
    const at = waiting.findIndex((i) => i.id === id);
    setOpenId(rest[Math.min(Math.max(at, 0), rest.length - 1)]?.id ?? null);
  }

  return (
    <div className="space-y-4">
      {items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line px-4 py-10 text-center">
          <FileText className="mx-auto h-8 w-8 text-muted" aria-hidden />
          <p className="mt-3 text-sm font-bold">لم تصل فواتير بعد</p>
          <p className="mt-1 text-xs leading-relaxed text-muted">حين يصوّر أحد الفريق فاتورة تظهر هنا مع اسمه ووقتها.</p>
        </div>
      ) : (
        <>
          <p className="text-sm">
            {waiting.length > 0
              ? <><b className="nums text-lg">{waiting.length}</b> <span className="font-bold">لم تُدخلها في فودكس بعد</span>{sender && <span className="text-muted"> · من {sender}</span>}</>
              : <span className="flex items-center gap-2 font-bold text-ok"><CircleCheck className="h-5 w-5" aria-hidden />كلها مُدخلة في فودكس{sender ? ` · من ${sender}` : ""}</span>}
          </p>

          {senders.length > 1 && (
            <div role="group" aria-label="من أرسلها" className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
              <Chip active={sender === null} onClick={() => setSender(null)} label="الكل" count={items.filter((i) => !i.enteredAt).length} />
              {senders.map(([name, n]) => (
                <Chip key={name} active={sender === name} onClick={() => setSender(sender === name ? null : name)} label={name} count={n} />
              ))}
            </div>
          )}

          {waiting.length > 0 && byDay(waiting, today).map((g) => (
            <section key={g.label} aria-label={g.label}>
              <h2 className="mb-1.5 text-xs font-bold text-muted">{g.label}</h2>
              <ul className="divide-y divide-line-soft overflow-hidden rounded-2xl border border-line bg-raised">
                {g.items.map((i) => <Row key={i.id} token={token} item={i} onOpen={() => setOpenId(i.id)} />)}
              </ul>
            </section>
          ))}

          {done.length > 0 && (
            <details className="rounded-2xl border border-line bg-raised">
              <summary className="flex min-h-12 cursor-pointer items-center px-4 text-sm font-bold">مُدخلة في فودكس ({done.length})</summary>
              <ul className="divide-y divide-line-soft border-t border-line">
                {done.map((i) => <Row key={i.id} token={token} item={i} onOpen={() => setOpenId(i.id)} entered />)}
              </ul>
            </details>
          )}
        </>
      )}

      <PushToggle token={token} subscribed={subscribed} />

      {open && (
        <Viewer
          key={open.id}
          token={token}
          item={open}
          entered={entered(open)}
          left={waiting.filter((i) => i.id !== open.id).length}
          onClose={() => setOpenId(null)}
          onMarked={(v) => afterMark(open.id, v)}
        />
      )}
    </div>
  );
}

function Chip({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition-colors duration-150 ${active ? "border-accent bg-accent text-accent-ink" : "border-line bg-raised text-ink-soft"}`}
    >
      {label}
      {count > 0 && <span className={`nums rounded-full px-1.5 text-[11px] ${active ? "bg-accent-ink/20" : "bg-sunken"}`}>{count}</span>}
    </button>
  );
}

/** المصغّرةُ — وإن لم تُعرض (ملفٌّ في الدرايف لا يصل، أو شبكة) فرمزُ ورقة لا صورةٌ مكسورة. */
function Thumb({ token, item }: { token: string; item: InboxItem }) {
  const [broken, setBroken] = useState(false);
  if (item.viewable && !item.isPdf && !broken) {
    return (
      /* eslint-disable-next-line @next/next/no-img-element -- صورةٌ محروسة برمز الرابط لا تمرّ بمحسّن الصور */
      <img src={fileUrl(token, item.id)} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)}
        className="h-14 w-12 shrink-0 rounded-lg border border-line bg-sunken object-cover" />
    );
  }
  return <span className="flex h-14 w-12 shrink-0 items-center justify-center rounded-lg border border-line bg-sunken"><FileText className="h-5 w-5 text-muted" aria-hidden /></span>;
}

function Row({ token, item, onOpen, entered = false }: { token: string; item: InboxItem; onOpen: () => void; entered?: boolean }) {
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex min-h-16 w-full items-center gap-3 px-3 py-2.5 text-start transition-colors duration-150 hover:bg-hover">
        <Thumb token={token} item={item} />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 text-sm font-bold leading-snug">{item.read?.supplier ?? "مورّد لم يُقرأ"}</span>
          <span className="mt-0.5 block text-xs text-ink-soft">
            من <b>{item.sender}</b> · {clock(item.createdAt)}
            {item.read?.invoiceNumber && <> · رقم <bdi className="nums">{item.read.invoiceNumber}</bdi></>}
          </span>
          {entered
            ? <span className="mt-0.5 block text-[11px] font-bold text-ok">أدخلها {item.enteredBy ?? ""}</span>
            : item.note && <span className="mt-0.5 line-clamp-2 block text-[11px] text-muted">«{item.note}»</span>}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5">
          <span className="nums text-sm font-bold">{item.read?.total ? readTotal(item.read.total) : "غير معروف"}</span>
          {item.read?.total && <span className="text-[11px] text-muted">ريال</span>}
        </span>
        <ChevronLeft className="h-4 w-4 shrink-0 text-muted" aria-hidden />
      </button>
    </li>
  );
}

function Viewer({ token, item, entered, left, onClose, onMarked }: {
  token: string;
  item: InboxItem;
  entered: boolean;
  /** كم بقي غيرها لم يُدخَل — يُقال على الزرّ. */
  left: number;
  onClose: () => void;
  onMarked: (entered: boolean) => void;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  async function mark(value: boolean) {
    if (busy) return;
    setBusy(true); setError(null);
    const r = await postJson("/api/team/invoices", { token, id: item.id, entered: value });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    router.refresh();
    onMarked(value);
  }
  const url = fileUrl(token, item.id);
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-surface" role="dialog" aria-modal="true" aria-label="الفاتورة">
      <div className="flex items-center gap-3 border-b border-line px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <button type="button" onClick={onClose} className="flex h-11 w-11 items-center justify-center rounded-lg hover:bg-hover" aria-label="أغلق"><X className="h-5 w-5" aria-hidden /></button>
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-sm font-bold">{item.read?.supplier ?? "فاتورة"}</p>
          <p className="text-[11px] text-muted">من {item.sender} · {dayLabel(item.createdAt, todayInRiyadh())} {clock(item.createdAt)}</p>
        </div>
        {item.status && (
          <span className={`flex shrink-0 items-center gap-1 text-[11px] font-bold ${item.status === "ARCHIVED" ? "text-ok" : "text-muted"}`}>
            {item.status === "ARCHIVED" ? <CircleCheck className="h-3.5 w-3.5" aria-hidden /> : <Clock className="h-3.5 w-3.5" aria-hidden />}
            {item.status === "ARCHIVED" ? "اعتمدها المدير" : "تنتظر المدير"}
          </span>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto bg-sunken p-2">
        {!item.viewable || broken ? (
          <p className="p-6 text-center text-sm text-muted">{broken ? "تعذّر عرض الصورة الآن. أغلقها وافتحها بعد قليل." : "لا ملف لهذه الفاتورة."}</p>
        ) : item.isPdf ? <iframe src={url} title="الفاتورة" className="h-full w-full rounded-lg bg-raised" />
          : /* eslint-disable-next-line @next/next/no-img-element -- صورةٌ محروسة برمز الرابط لا تمرّ بمحسّن الصور */
            <img src={url} alt="صورة الفاتورة" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="mx-auto max-w-full rounded-lg" />}
      </div>
      <div className="space-y-2 border-t border-line px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        <dl className="grid grid-cols-3 gap-2 text-xs">
          <div className="min-w-0"><dt className="text-muted">الرقم</dt><dd className="nums break-all font-bold">{item.read?.invoiceNumber ?? "لم يُقرأ"}</dd></div>
          <div className="min-w-0"><dt className="text-muted">التاريخ</dt><dd className="nums font-bold">{item.read?.invoiceDate ?? "لم يُقرأ"}</dd></div>
          <div className="min-w-0"><dt className="text-muted">الإجمالي</dt><dd className="nums font-bold">{item.read?.total ? `${readTotal(item.read.total)} ريال` : "غير معروف"}</dd></div>
        </dl>
        {item.note && <p className="text-xs">ملاحظة {item.sender}: {item.note}</p>}
        {error && <p role="alert" className="text-xs font-bold text-danger">{error}</p>}
        {entered
          ? <button type="button" onClick={() => void mark(false)} disabled={busy} aria-busy={busy} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-line font-bold text-ink-soft"><Undo2 className="h-4 w-4" aria-hidden />{busy ? "يُحفظ…" : "لم أُدخلها بعد"}</button>
          : <button type="button" onClick={() => void mark(true)} disabled={busy} aria-busy={busy} className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-accent font-bold text-accent-ink"><Check className="h-4 w-4" aria-hidden />{busy ? "يُحفظ…" : left > 0 ? `أدخلتها في فودكس · التالية (${left})` : "أدخلتها في فودكس"}</button>}
      </div>
    </div>
  );
}

/* ─────────────── التنبيه على الجوال ─────────────── */

const noSubscribe = () => () => {};
type PushSupport = "unknown" | "unsupported" | "needs-install" | "ok";
function pushSupport(): PushSupport {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
    const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true || window.matchMedia("(display-mode: standalone)").matches;
    return ios && !standalone ? "needs-install" : "unsupported";
  }
  return "ok";
}

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function PushToggle({ token, subscribed: initial }: { token: string; subscribed: boolean }) {
  const support = useSyncExternalStore(noSubscribe, pushSupport, (): PushSupport => "unknown");
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function enable() {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") { setError("لم يُسمح بالتنبيهات. اسمح بها من إعدادات الجوال ثم أعد المحاولة."); return; }
      const k = await request<{ publicKey?: string | null }>("/api/team/push", { cache: "no-store" });
      if (!k.ok) { setError(k.error); return; }
      const publicKey = k.data.publicKey;
      if (!publicKey) { setError("التنبيهات غير مفعّلة على الخادم بعد. أخبر الإدارة."); return; }
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: `/a/${token}` });
      await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
      const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
      const r = await postJson("/api/team/push", { token, endpoint: json.endpoint, p256dh: json.keys?.p256dh, auth: json.keys?.auth });
      /* الخادمُ لم يحفظه: يُلغى الاشتراك في الجوال كي لا يبقى مشتركاً بلا تنبيهٍ يصله أبداً */
      if (!r.ok) { await sub.unsubscribe().catch(() => {}); setError(r.error); return; }
      setOn(true);
    } catch {
      setError("تعذّر تفعيل التنبيه على هذا الجوال.");
    } finally {
      setBusy(false);
    }
  }

  if (on) return <p className="flex items-center gap-2 px-1 text-xs text-ok"><BellRing className="h-4 w-4" aria-hidden />يصلك تنبيه بكل فاتورة جديدة وبتنبيهات المشتريات.</p>;
  if (support === "unknown") return null;
  if (support === "needs-install") return <p className="flex items-start gap-2 px-1 text-xs leading-relaxed text-ink-soft"><Bell className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />لتصلك التنبيهات: أضف التطبيق إلى الشاشة الرئيسية، وافتحه منها، ثم فعّلها هنا.</p>;
  if (support === "unsupported") return <p className="px-1 text-xs text-muted">هذا المتصفح لا يدعم التنبيهات.</p>;
  return (
    <div>
      <button type="button" onClick={() => void enable()} disabled={busy} aria-busy={busy}
        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-accent-line bg-accent-soft/40 text-sm font-bold text-ink">
        <Bell className="h-4 w-4" aria-hidden />{busy ? "يُفعَّل…" : "نبّهني بالفواتير وتنبيهات المشتريات"}
      </button>
      {error && <p role="alert" className="mt-2 text-xs font-bold text-danger">{error}</p>}
    </div>
  );
}
