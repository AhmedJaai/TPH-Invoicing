"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { catchError, type ErrorInfo } from "next/error";
import { createContext, use, useCallback, useDeferredValue, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, Fragment } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronsUpDown, CircleAlert, CircleCheck, CircleHelp, Info, RotateCw, Search, TriangleAlert, Undo2, X } from "lucide-react";
import { buttonClass, fieldClass, type ButtonVariant } from "./ui-tokens";
import { normalizeArabic, normalizeDigits } from "@/lib/search";
import { ROW, SECOND, countNoun, countNounGen } from "@/lib/arabic";
import { shortcutKey } from "@/lib/shortcut-keys";
import { formatSort, nextSort, parseSort, type SortDir } from "@/lib/table-sort";
import { T } from "@/components/i18n/t";

/**
 * عناصر تحتاج تفاعلاً — الإقرار، والبحثُ داخل الجدول، والإشعاراتُ
 * بالتراجع، والحوارُ والورقة. وما لا يحتاج تفاعلاً في `ui.tsx`.
 */

/* ─────────────────────────── الإقرار ─────────────────────────── */

/**
 * فعلٌ لا رجعة فيه يُؤكَّد بإقرار، لا بنقرتين.
 *
 * «هل أنت متأكّد؟» سؤالٌ يُجاب بنعم آلياً بعد ثالث مرّة. أمّا أن يقرأ
 * المستخدم ماذا يعني الفعل ثمّ يعلن أنّه فهمه، فذلك يوقفه لحظةً كافية.
 */
export function ConfirmAction({
  label,
  title,
  consequence,
  acknowledgement,
  confirmLabel,
  variant = "danger",
  tone = "danger",
  size = "sm",
  block = false,
  onConfirm,
  disabled,
}: {
  label: string;
  title: string;
  /** ماذا يترتّب على الفعل — بصراحة لا بتلميح. */
  consequence: string;
  /** ما يقرّه المستخدم قبل أن يُفتح الزرّ. */
  acknowledgement: string;
  confirmLabel: string;
  variant?: ButtonVariant;
  /** `danger` لما لا رجعة فيه، و`warn` لما يُراجَع ويُفتح ثانيةً. */
  tone?: "danger" | "warn";
  size?: "sm" | "md";
  block?: boolean;
  /** يُرجع `false` إن فشل — فيبقى اللوح مفتوحاً ولا يُعاد الإقرار. */
  onConfirm: () => Promise<void | boolean> | void | boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);

  const skin =
    tone === "warn"
      ? { box: "border-warn/30 bg-warn-bg", title: "text-warn", confirm: "primary" as ButtonVariant, Icon: TriangleAlert }
      : { box: "border-danger/30 bg-danger-bg", title: "text-danger", confirm: "danger" as ButtonVariant, Icon: CircleAlert };

  const triggerRef = useRef<HTMLButtonElement>(null);
  const checkRef = useRef<HTMLInputElement>(null);
  const titleId = useId();

  /* الإقرارُ يفتح في مكانه ويأخذ التركيز؛ والتراجعُ يعيده إلى الزرّ الذي فتحه */
  useEffect(() => {
    if (open) checkRef.current?.focus({ preventScroll: true });
  }, [open]);

  function cancel() {
    setOpen(false);
    setUnderstood(false);
    requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }));
  }

  return (
    <div className={block ? "w-full" : ""}>
      {!open && (
        <button
          ref={triggerRef}
          type="button"
          disabled={disabled}
          aria-expanded={false}
          onClick={() => setOpen(true)}
          className={`${buttonClass(variant, size)} ${block ? "w-full" : ""}`}
        >
          {label}
        </button>
      )}

      <Reveal open={open}>
        <div
          role="group"
          aria-labelledby={titleId}
          onKeyDown={(e) => { if (e.key === "Escape" && !busy) { e.stopPropagation(); cancel(); } }}
          className={`rounded-xl border p-4 ${skin.box}`}
        >
          <p id={titleId} className={`flex items-center gap-2 text-sm font-bold ${skin.title}`}>
            <skin.Icon className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            {title}
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-ink-soft">{consequence}</p>

          <label className="mt-3 flex min-h-11 items-start gap-2.5 text-xs leading-relaxed sm:min-h-0">
            <input
              ref={checkRef}
              type="checkbox"
              checked={understood}
              onChange={(e) => setUnderstood(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
            />
            <span>{acknowledgement}</span>
          </label>

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!understood}
              aria-busy={busy}
              title={!understood ? "أكّد الإقرار أعلاه أولاً" : undefined}
              onClick={async () => {
                if (busy) return;
                setBusy(true);
                let ok = true;
                try {
                  ok = (await onConfirm()) !== false;
                } catch {
                  ok = false;
                } finally {
                  setBusy(false);
                  /* اللوح يُغلق عند النجاح وحده — كان يُغلق بعد الفشل فيُعاد الإقرار كلُّه */
                  if (ok) {
                    setOpen(false);
                    setUnderstood(false);
                  }
                }
              }}
              className={buttonClass(skin.confirm, "sm")}
            >
              {confirmLabel}
            </button>
            <button type="button" disabled={busy} onClick={cancel} className={buttonClass("quiet", "sm")}>
              إلغاء
            </button>
          </div>
        </div>
      </Reveal>
    </div>
  );
}

/* ─────────────────────────── الكشفُ في المكان ─────────────────────────── */

/**
 * ما يُكشف في مكانه (لوحُ إقرار، تفصيلُ صفّ، حقلُ تعديل) يتحرّك ارتفاعُه
 * ولا يقفز. `grid-template-rows` من ‎0fr‎ إلى ‎1fr‎ في `globals.css`.
 *
 * والمطويُّ باقٍ في الشجرة، مخفيٌّ بعد انتهاء حركته (`visibility`) و`inert`
 * أثناءها — فلا يصل إليه التركيز ولا قارئُ الشاشة. كان يُزال بمؤقّتٍ يسابق
 * الفتحَ فيُخفي ما فُتح للتوّ؛ فصار CSS وحده، بلا حالةٍ ولا مؤقّت.
 */
export function Reveal({
  open,
  children,
  className = "",
}: {
  open: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`reveal ${className}`} data-open={open} inert={!open}>
      <div>{children}</div>
    </div>
  );
}

/* ─────────────────────────── زرُّ الفعل ─────────────────────────── */

/**
 * زرٌّ يفعل شيئاً عند الخادم — ينتظر في مكانه ويقول «تمّ».
 *
 * - الضغطةُ الثانية أثناء الانتظار لا تُرسل شيئاً (مرجعٌ لا حالة، فلا
 *   يسبقه إطارُ رسم).
 * - الانتظارُ دوّارةٌ داخل الزرّ بعرضه نفسه (`aria-busy`).
 * - النجاحُ علامةٌ قصيرة ثمّ يعود — إلّا إن أُزيل الزرُّ لأنّ عمله انتهى.
 * - `onAction` يُرجع `false` إن فشل، فلا تُعرَض علامةُ نجاح. والرسالةُ
 *   عند من ناداه — هو يعرف ما يقول.
 * - `reason`: لماذا هو معطَّل — تُقرأ تحت الفأرة ولقارئ الشاشة، **وباللمس**:
 *   الزرُّ المعطَّل بسببٍ يبقى يستقبل الضغطة (`aria-disabled` لا `disabled`) فيقول
 *   سببَه إشعاراً. كان على الجوّال ضابطاً باهتاً لا يستجيب ولا يُعرف لماذا.
 */
export function ActionButton({
  onAction,
  children,
  variant = "secondary",
  size = "md",
  disabled = false,
  reason,
  className = "",
  showDone = true,
  label,
  busyText,
}: {
  onAction: () => Promise<unknown> | unknown;
  children: React.ReactNode;
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  disabled?: boolean;
  reason?: string;
  className?: string;
  showDone?: boolean;
  /** اسمٌ يُقرأ حين يكون الزرُّ رمزاً بلا نصّ. */
  label?: string;
  /** لفعلٍ يأخذ ثوانيَ: ما يجري الآن بنصّه بجانب الزرّ، ومدّتُه (`BusyStatus`). */
  busyText?: string;
}) {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState(false);
  const reasonId = useId();

  useEffect(() => {
    if (!done) return;
    const t = window.setTimeout(() => setDone(false), 1100);
    return () => window.clearTimeout(t);
  }, [done]);

  async function run() {
    if (disabled) {
      if (reason) toast({ tone: "info", title: reason, duration: 3500 });
      return;
    }
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setFailed(false);
    let ok = true;
    try {
      ok = (await onAction()) !== false;
    } catch {
      ok = false;
    } finally {
      running.current = false;
      setBusy(false);
      if (ok && showDone) setDone(true);
      setFailed(!ok);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={run}
        /* معطَّلٌ بلا سبب: `disabled` كما كان. وبسبب: يبقى يُضغط ليقوله */
        disabled={disabled && !reason}
        aria-disabled={disabled && reason ? true : undefined}
        aria-busy={busy}
        data-done={done || undefined}
        aria-label={label}
        title={disabled ? reason : undefined}
        aria-describedby={disabled && reason ? reasonId : undefined}
        className={`${buttonClass(variant, size)} ${disabled && reason ? "cursor-not-allowed opacity-50" : ""} ${className}`}
      >
        {children}
      </button>
      {disabled && reason && <span id={reasonId} className="sr-only">{reason}</span>}
      {busyText ? <BusyStatus busy={busy} text={busyText} /> : null}
      {/* البدءُ والنهاية يُقالان لقارئ الشاشة — والفشلُ أيضاً: الدوّارةُ إن توقّفت بلا كلمة لا يُعرف ما وقع */}
      <span className="sr-only" aria-live="polite">{busy ? (busyText ? "" : "ينفّذ") : done ? "تم" : failed ? "لم يتم" : ""}</span>
    </>
  );
}

/**
 * زرُّ إرسال النموذج: قبل اكتماله يُضغط فيقول ما ينقصه — كما `ActionButton` بسببه.
 *
 * كانت سبعةُ نماذج تعطّل «احفظ» و«أضف» بـ`disabled` حتى يكتمل ما فيها، فيضغطه
 * صاحبُ المقهى على الجوّال ولا يحدث شيء ولا يُعرف لماذا (زاحفُ الأزرار، ٢٥ أكتوبر ٢٠٢٦).
 * فيبقى `aria-disabled` يستقبل الضغطة، ويمنع الإرسال، ويقول `missing` سطراً بجانبه
 * (منطقةٌ حيّة واحدة — والإشعارُ معه كان يُقرأ مرّتين).
 */
export function ReadySubmit({
  ready,
  missing,
  busy = false,
  children,
  variant = "primary",
  size = "md",
  className = "",
}: {
  ready: boolean;
  /** ما ينقص بجملةٍ تُقرأ: «اكتب اسم الموظف». */
  missing: string;
  busy?: boolean;
  children: React.ReactNode;
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const [said, setSaid] = useState(false);
  const id = useId();
  return (
    <>
      <button
        type="submit"
        disabled={busy}
        aria-busy={busy}
        aria-disabled={!ready || undefined}
        aria-describedby={!ready ? id : undefined}
        onClick={(e) => {
          if (ready) return;
          e.preventDefault();
          setSaid(true);
        }}
        className={`${buttonClass(variant, size)} ${ready ? "" : "cursor-not-allowed opacity-60"} ${className}`}
      >
        {children}
      </button>
      <span id={id} role={said && !ready ? "status" : undefined} className={said && !ready ? "text-[11px] font-bold text-warn" : "sr-only"}>{ready ? "" : missing}</span>
    </>
  );
}

/**
 * ما يجري الآن، بجانب زرٍّ يأخذ ثوانيَ — مزامنة، إعادةُ قراءة، إقفال، استيراد.
 *
 * الدوّارةُ داخل الزرّ تقول «وصلت الضغطة» ولا تقول ماذا يجري ولا كم بقي، فيُضغط ثانيةً
 * أو تُغلق الصفحة في منتصف العمل. فيُكتب بجانبه ما يجري بنصّه، ومدّتُه بعد ثلاث ثوانٍ،
 * وبعد خمسَ عشرةَ «لا تُغلق الصفحة». ومنطقةٌ حيّة دائمة الوجود: يُقرأ البدءُ لقارئ الشاشة.
 * والنتيجةُ عند من ناداه (إشعارٌ أو سطرُ خطأ) — هو يعرف ما يقول.
 */
export function BusyStatus({ busy, text, className = "" }: { busy: boolean; text: string; className?: string }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!busy) return;
    const start = Date.now();
    const t = window.setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => {
      window.clearInterval(t);
      setSeconds(0);
    };
  }, [busy]);
  return (
    <span role="status" aria-live="polite" className={`text-[11px] leading-relaxed text-muted ${busy ? "inline-flex flex-wrap items-center gap-x-1.5" : "sr-only"} ${className}`}>
      {busy && (
        <>
          <span className="font-bold text-ink-soft">{text}</span>
          {/* المدّةُ لا تُقرأ كلَّ ثانية — تُرى ولا تُعلَن */}
          {seconds >= 3 && <span aria-hidden><T s="منذ {0}" a={[countNounGen(seconds, SECOND)]} /></span>}
          {seconds >= 15 && <span>لا تُغلق الصفحة حتى ينتهي.</span>}
        </>
      )}
    </span>
  );
}

/* ─────────────────────────── انتظارُ الرابط ─────────────────────────── */

/**
 * دوّارةٌ صغيرة داخل رابطٍ ينتظر الخادم — لسانٌ أو زرُّ انتقال.
 *
 * الانتقالُ إلى صفحةٍ ديناميكيّة يستغرق ثانيةً أو أكثر، والرابطُ لا يقول إنّ
 * الضغطة وصلت. وتظهر بعد ١٢٠ مللي ثانية لا فوراً (`globals.css`): الانتقالُ
 * السريع لا يومض فيه شيء. توضع داخل `<Link>` وحده (`useLinkStatus`).
 */
export function LinkPending() {
  const { pending } = useLinkStatus();
  return <span aria-hidden className="link-pending" data-on={pending} />;
}

/* ─────────────────────────── القائمةُ المنبثقة ─────────────────────────── */

/**
 * قرارٌ صغير بجانب ما يخصّه — لا ورقةٌ تغطّي الصفحة من أجل سؤالٍ واحد.
 *
 * `popover="auto"` الأصليّ: يُغلَق بالنقر خارجه وبـEscape، ويقع في الطبقة
 * العليا فلا يقصّه `overflow` جدولٍ حوله. والموضعُ يُحسَب من الزرّ عند
 * الفتح وعند التمرير: تحته إن اتّسع ما تحته، وإلّا فوقه، ولا يخرج من الشاشة.
 */
export function Popover({
  button,
  buttonClassName,
  buttonLabel,
  children,
  width = "20rem",
}: {
  button: React.ReactNode;
  buttonClassName?: string;
  /** اسمٌ يُقرأ حين يكون الزرُّ رمزاً. */
  buttonLabel?: string;
  /** المحتوى، ومعه `close` لمن يُغلقه بعد فعل. */
  children: (close: () => void) => React.ReactNode;
  width?: string;
}) {
  const id = useId().replace(/:/g, "");
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  const place = useCallback(() => {
    const b = btnRef.current;
    const p = popRef.current;
    if (!b || !p) return;
    const r = b.getBoundingClientRect();
    const pw = p.offsetWidth;
    const ph = p.offsetHeight;
    const gap = 6;
    const margin = 8;
    const rtl = getComputedStyle(b).direction === "rtl";
    /* يصطفّ على حافّة الزرّ التي يبدأ منها السطر */
    let left = rtl ? r.right - pw : r.left;
    left = Math.max(margin, Math.min(left, window.innerWidth - pw - margin));
    const below = window.innerHeight - r.bottom;
    const down = below >= ph + gap + margin || below > r.top;
    const top = down ? r.bottom + gap : r.top - ph - gap;
    /* ينمو من حافّته القريبة من الزرّ */
    const originX = Math.min(pw, Math.max(0, r.left + r.width / 2 - left));
    p.style.setProperty("--pop-origin", `${Math.round(originX)}px ${down ? "0" : "100%"}`);
    p.style.left = `${Math.round(left)}px`;
    p.style.top = `${Math.round(Math.max(margin, top))}px`;
  }, []);

  useEffect(() => {
    const p = popRef.current;
    if (!p) return;
    function onToggle(e: Event) {
      const next = (e as ToggleEvent).newState === "open";
      setOpen(next);
      if (next) place();
      else btnRef.current?.focus({ preventScroll: true });
    }
    p.addEventListener("toggle", onToggle);
    return () => p.removeEventListener("toggle", onToggle);
  }, [place]);

  useEffect(() => {
    if (!open) return;
    window.addEventListener("scroll", place, { passive: true, capture: true });
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, { capture: true });
      window.removeEventListener("resize", place);
    };
  }, [open, place]);

  /* المحتوى يُرسَم بعد الفتح — فيُعاد الحسابُ بمقاسه الحقيقيّ قبل أن يُرى */
  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  /* بالمعرّف لا بالمرجع — `close` تُمرَّر إلى المحتوى أثناء الرسم */
  const close = useCallback(() => document.getElementById(id)?.hidePopover(), [id]);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        popoverTarget={id}
        aria-expanded={open}
        aria-label={buttonLabel}
        onClick={(e) => e.stopPropagation()}
        className={buttonClassName ?? buttonClass("secondary", "sm")}
      >
        {button}
      </button>
      <div
        ref={popRef}
        id={id}
        popover="auto"
        style={{ width: `min(${width}, calc(100vw - 1rem))` }}
        onClick={(e) => e.stopPropagation()}
        className="pop max-h-[min(70vh,32rem)] overflow-y-auto rounded-xl border border-line bg-overlay p-4 text-ink shadow-overlay"
      >
        {open && children(close)}
      </div>
    </>
  );
}

/* ─────────────────────────── البحث داخل الجدول ─────────────────────────── */

function fold(s: string): string {
  return normalizeArabic(normalizeDigits(s.toLowerCase())).replace(/[ّ,٬]/g, "");
}

/**
 * حقلُ بحثٍ يصفّي صفوفَ الجدول الذي فوقه — بلا رحلةٍ إلى الخادم.
 *
 * الصفوفُ مرسومةٌ في الخادم ومعها نصُّها في `data-filter`، وهذا يُخفي ما
 * لا يطابق. فالجدولُ يبقى مكوّنَ خادم، والبحثُ فوري.
 */
/*
  نصُّ الصفّ مطويّاً — يُطوى مرّةً ويُحفَظ ما بقي نصُّه كما هو. كان يُطوى من جديد
  لكلّ صفٍّ مع كلّ حرف (أربعمئة صفٍّ × كلّ ضغطة).
*/
const foldedRows = new WeakMap<HTMLElement, { raw: string; folded: string }>();

function foldedText(el: HTMLElement): string {
  const raw = el.dataset.filter ?? "";
  const kept = foldedRows.get(el);
  if (kept && kept.raw === raw) return kept.folded;
  const folded = fold(raw);
  foldedRows.set(el, { raw, folded });
  return folded;
}

export function TableFilter({ label, total }: { label: string; total: number }) {
  const ref = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  /* الحقلُ يكتب فوراً، وإخفاءُ الصفوف يلحق به — فلا يتأخّر الحرفُ على جدولٍ طويل */
  const applied = useDeferredValue(q);
  const [shown, setShown] = useState(total);

  useEffect(() => {
    const root = ref.current?.closest("[data-filter-root]");
    if (!root) return;
    const words = fold(applied).split(/\s+/).filter(Boolean);
    /* البحثُ يرى ما طُوي من بطاقات الجوّال كذلك */
    root.toggleAttribute("data-searching", words.length > 0);
    function apply() {
      const rows = root!.querySelectorAll<HTMLElement>("[data-filter]");
      let visible = 0;
      rows.forEach((el) => {
        const text = foldedText(el);
        const hit = words.every((w) => text.includes(w));
        if (el.hidden === hit) el.hidden = !hit;
        if (hit) visible++;
      });
      setShown(words.length === 0 ? total : visible);
    }
    apply();
    /*
      بعد فعلٍ ثمّ `router.refresh()` تصل صفوفٌ جديدة أو مستبدَلة بلا `hidden` —
      وإن بقي عددُها كما كان لم يجرِ هذا الأثر، فظهر ما لا يطابق المكتوبَ والعدّادُ
      يقول غير ما يُرى. فيُعاد التطبيقُ كلّما تبدّلت صفوفُ الجدول (لا صفاتُها:
      كتابةُ `hidden` هنا لا توقظه).
    */
    let frame = 0;
    const observer = new MutationObserver((changes) => {
      if (!changes.some((m) => [...m.addedNodes].some((n) => n instanceof HTMLElement && (n.matches("[data-filter]") || n.querySelector("[data-filter]") !== null)))) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(apply);
    });
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [applied, total]);

  return (
    <div className="mb-3 flex flex-wrap items-center gap-3">
      <label className="relative flex min-w-0 flex-1 items-center sm:max-w-sm">
        <span className="sr-only">{label}</span>
        <Search className="pointer-events-none absolute start-3 h-4 w-4 text-muted" strokeWidth={2} aria-hidden />
        <input
          ref={ref}
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Escape") setQ(""); }}
          placeholder={label}
          className="min-h-11 w-full rounded-lg border border-line-input bg-raised ps-9 pe-3 text-sm sm:min-h-9"
        />
      </label>
      {/* أعدادُ صفوفٍ لا مبالغ — `nums-count` يُبقيها ظاهرةً و«أخفِ المبالغ» مضغوط */}
      <p className="text-xs text-muted" aria-live="polite">
        {q ? (
          shown === 0 ? (
            /* الفراغُ يُقال بما يُخرج منه: رأسُ جدولٍ فوق لا شيء لا يقول ما العمل */
            <>
              <T s="لا صف يطابق «{0}» في الصفوف المعروضة. {1}" a={[<bdi key="0">{q}</bdi>, <button key="1" type="button" onClick={() => { setQ(""); ref.current?.focus(); }} className="min-h-11 sm:min-h-8 font-bold text-accent hover:underline">
                امسح البحث
              </button>]} /></>
          ) : <><T s="{0} من {1}" a={[<span key="0" className="nums nums-count">{shown}</span>, <span key="1" className="nums nums-count">{total}</span>]} /></>
        ) : (
          <span className="nums-count">{countNoun(total, ROW)}</span>
        )}
      </p>
    </div>
  );
}

const onHash = (fn: () => void) => {
  window.addEventListener("hashchange", fn);
  return () => window.removeEventListener("hashchange", fn);
};

/**
 * نموذجٌ لا يُستعمل كلَّ زيارة: على الحاسوب مفتوحٌ بجانب ما يصحّحه، وعلى الجوّال سطرٌ يُفتح بضغطة —
 * نموذجان مفتوحان كانا ثمانمئة بكسلٍ بين حساب الموظّف وسجلّ تأخيره. ورابطٌ إليه (`#id`) يفتحه.
 */
export function PhoneFold({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  const linked = useSyncExternalStore(onHash, () => window.location.hash === `#${id}`, () => false);
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = chosen ?? linked;
  return (
    <div id={id} className="scroll-mt-28">
      <h2 className="text-sm font-bold">
        <span className="max-lg:hidden">{title}</span>
        <button type="button" aria-expanded={open} aria-controls={`${id}-body`} onClick={() => setChosen(!open)}
          className="-my-2 flex min-h-11 w-full items-center justify-between gap-3 text-start lg:hidden">
          {title}
          <ChevronDown className={`h-4 w-4 shrink-0 text-muted transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`} strokeWidth={2} aria-hidden />
        </button>
      </h2>
      <div id={`${id}-body`} className={`mt-3 ${open ? "" : "max-lg:hidden"}`}>{children}</div>
    </div>
  );
}

/**
 * «اعرض الباقي» تحت بطاقات الجدول على الجوّال. الطيُّ صفةٌ على جذر الجدول لا حالٌ في كلّ بطاقة: البطاقاتُ
 * تُبنى في الخادم، وتحديثُ الصفحة (`router.refresh`) لا يعيد طيَّ ما فُتح.
 */
export function MoreCards({ rest }: { rest: number }) {
  return (
    <button
      type="button"
      data-more-cards=""
      onClick={(e) => e.currentTarget.closest("[data-filter-root]")?.setAttribute("data-expanded", "")}
      className="flex min-h-12 w-full items-center justify-center rounded-xl border border-line bg-raised px-4 text-sm font-bold text-ink-soft shadow-raised active:bg-hover"
    >
      <span><T s="اعرض الباقي ({0})" a={[<span key="0" className="nums nums-count">{rest}</span>]} /></span>
    </button>
  );
}

/** «المزيد» في بطاقةٍ لا تفتح سجلّاً: يُظهر أعمدتَها الثانويّة. الصفةُ على الصفّ كما في `MoreCards`. */
export function CardExtras() {
  const [open, setOpen] = useState(false);
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={(e) => { e.currentTarget.closest("tr")?.toggleAttribute("data-open", !open); setOpen(!open); }}
      className="inline-flex min-h-11 items-center text-[11px] font-bold text-ink-soft sm:min-h-9"
    >
      {open ? "إخفاء" : "المزيد"}
    </button>
  );
}

/* ─────────────────────────── فتحُ الصفّ ─────────────────────────── */

const ROW_CONTROL = "a, button, input, select, textarea, label, summary, dialog, [role='button']";

/**
 * صفُّ الجدول يفتح سجلَّه — بمستمعٍ واحد للجدول كلّه.
 *
 * كان في كلّ خانةٍ رابطٌ مستقلّ بحاله ومستمعيه: قائمةُ مئتي فاتورةٍ ألفُ رابطٍ تُرسَل وتُشغَّل. والآن رابطٌ
 * حقيقيّ واحد في خانة العمود الأساسيّ (يُبلَغ بـTab ويُنسخ ويُفتح في لسانٍ جديد)، والنقرُ في بقيّة الصفّ يضغط
 * رابطَ **صفّه هو** (`closest("tr")`) — فلا يعتمد على موضع الصفّ في المتصفّح، ويمرّ بالمستمعات نفسها (لوحُ
 * الفحص، واتّجاهُ الحركة). والجلبُ المسبق عند القصد لا عند الظهور: قائمةٌ من ستّين صفّاً ستّون طلباً لملفّاتٍ
 * لن يُفتح منها إلّا واحد.
 */
export function RowNav() {
  const ref = useRef<HTMLSpanElement>(null);
  const router = useRouter();
  useEffect(() => {
    const root = ref.current?.closest<HTMLElement>("[data-filter-root]");
    if (!root) return;
    const linkOf = (row: Element | null | undefined) => row?.querySelector<HTMLAnchorElement>("a[data-row-link]") ?? null;
    const elementOf = (e: Event) => (e.target instanceof Element ? e.target : null);

    function onClick(e: MouseEvent) {
      const at = elementOf(e);
      if (!at || e.defaultPrevented || e.button !== 0) return;
      const link = at.closest<HTMLAnchorElement>("a[data-row-link]");
      if (link) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        router.push(link.getAttribute("href") ?? "", { scroll: false });
        return;
      }
      /* زرٌّ أو حقلٌ في الصفّ يفعل فعلَه وحده، ومن ظلّل نصّاً لينسخه لم يطلب الفتح */
      if (at.closest(ROW_CONTROL) || window.getSelection()?.toString()) return;
      linkOf(at.closest("tr[data-href]"))?.dispatchEvent(new MouseEvent("click", {
        bubbles: true, cancelable: true, view: window, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey,
      }));
    }
    /* زرُّ الفأرة الأوسط على بقيّة الصفّ: لسانٌ جديد كما على الرابط */
    function onAux(e: MouseEvent) {
      const at = elementOf(e);
      if (e.button !== 1 || !at || at.closest(ROW_CONTROL)) return;
      const link = linkOf(at.closest("tr[data-href]"));
      if (link) window.open(link.href, "_blank", "noopener");
    }
    const fetched = new Set<string>();
    function onIntent(e: Event) {
      const href = linkOf(elementOf(e)?.closest("tr[data-href]"))?.getAttribute("href");
      if (!href || fetched.has(href)) return;
      fetched.add(href);
      router.prefetch(href);
    }
    root.addEventListener("click", onClick);
    root.addEventListener("auxclick", onAux);
    for (const t of ["pointerover", "touchstart", "focusin"]) root.addEventListener(t, onIntent, { passive: true });
    return () => {
      root.removeEventListener("click", onClick);
      root.removeEventListener("auxclick", onAux);
      for (const t of ["pointerover", "touchstart", "focusin"]) root.removeEventListener(t, onIntent);
    };
  }, [router]);
  return <span ref={ref} hidden />;
}

/* ─────────────────────────── حدُّ خطأ القسم ─────────────────────────── */

/**
 * عطبُ قسمٍ يبقى في قسمه.
 *
 * كان فشلُ استعلامٍ واحد (بطاقةُ الإقفال في «اليوم»، أو لوحُ بندٍ في «يحتاج
 * قرارك») يستبدل الصفحةَ كلَّها بـ«تعذّر عرض هذه الصفحة». وهذا أصدق: ما قُرئ
 * يبقى ظاهراً، وما لم يُقرأ يُقال باسمه ومعه «أعد المحاولة». والعرضُ قراءةٌ لا
 * كتابة — لم يضِع قيد. و`redirect` و`notFound` يمرّان ولا يُلتقطان.
 */
export const SectionBoundary = catchError(
  (props: { what: string }, { error, retry }: ErrorInfo) => (
    <div role="alert" className="rounded-xl border border-danger/25 bg-danger-bg px-4 py-4">
      <p className="flex items-center gap-2 text-sm font-bold text-danger">
        <T s="{0}تعذّر عرض {1}" a={[<CircleAlert key="0" className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />, props.what]} /></p>
      <p className="mt-1 text-xs leading-relaxed text-ink-soft">
        <T s="باقي الصفحة ظاهر كما هو، ولم يُحفظ أي تغيير. السبب غالباً انقطاع عابر في الاتصال.{0}" a={[isDigested(error) && <Fragment key="0"> <T s=" إن تكرر الخطأ فأبلغ الدعم الفني بهذا الرمز: {0}" a={[<span key="0" className="nums nums-count" dir="ltr">{error.digest}</span>]} /></Fragment>]} /></p>
      <button type="button" onClick={() => retry()} className={`mt-3 ${buttonClass("secondary", "sm")}`}>
        <T s="{0}أعد المحاولة" a={[<RotateCw key="0" className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />]} /></button>
    </div>
  ),
);

function isDigested(error: unknown): error is { digest: string } {
  return typeof error === "object" && error !== null && "digest" in error
    && typeof error.digest === "string" && error.digest.length > 0;
}

/* ─────────────────────────── ترتيبُ الجدول ─────────────────────────── */

function sortHref(pathname: string, params: URLSearchParams, param: string, value: string | null): string {
  const q = new URLSearchParams(params);
  if (value) q.set(param, value);
  else q.delete(param);
  const s = q.toString();
  return s ? `${pathname}?${s}` : pathname;
}

/**
 * رأسُ عمودٍ يرتّب — يكتب `?sort=key.desc` في العنوان ويُبقي ما فيه من تصفية.
 * ثلاثُ ضغطات: الاتّجاهُ الطبيعيّ، ثمّ عكسُه، ثمّ ترتيبُ الخادم. والسهمُ يقول
 * الحال، و`aria-sort` على الخليّة يقولها لقارئ الشاشة.
 */
export function SortHeader({
  param,
  sortKey,
  first,
  children,
}: {
  param: string;
  sortKey: string;
  first: SortDir;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const current = parseSort(params.get(param), [sortKey]);
  const next = nextSort(current, sortKey, first);
  const Icon = current?.dir === "asc" ? ArrowUp : current?.dir === "desc" ? ArrowDown : ChevronsUpDown;
  return (
    <Link
      href={sortHref(pathname, params, param, formatSort(next))}
      scroll={false}
      replace
      data-tip={next ? (next.dir === "desc" ? "رتّب تنازلياً" : "رتّب تصاعدياً") : "أعد الترتيب المقترح"}
      className={`-mx-1.5 inline-flex min-h-7 items-center gap-1 rounded-md px-1.5 transition-colors hover:bg-hover hover:text-ink ${current ? "text-ink" : ""}`}
    >
      {children}
      <Icon className={`h-3 w-3 shrink-0 ${current ? "text-accent" : "opacity-60"}`} strokeWidth={2.25} aria-hidden />
      <LinkPending />
    </Link>
  );
}

/** الترتيبُ على الجوّال — البطاقاتُ بلا رؤوس أعمدة، فقائمةٌ واحدة فوقها. */
export function SortSelect({
  param,
  options,
  naturalLabel = "الترتيب المقترح",
}: {
  param: string;
  options: readonly { key: string; label: string; first: SortDir }[];
  /** اسمُ الترتيب الذي تأتي به الصفحة — «من تدين له أكثر أولاً» لا «الترتيب الأصلي». */
  naturalLabel?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const id = useId();
  const current = parseSort(params.get(param), options.map((o) => o.key));
  return (
    <label htmlFor={id} className="flex items-center gap-2 text-xs text-muted">
      <span className="shrink-0 font-bold">رتّب بحسب</span>
      <select
        id={id}
        value={formatSort(current) ?? ""}
        onChange={(e) => router.replace(sortHref(pathname, params, param, e.target.value || null), { scroll: false })}
        className={`${fieldClass("sm")} max-w-56`}
      >
        <option value="">{naturalLabel}</option>
        {options.flatMap((o) => {
          const second: SortDir = o.first === "desc" ? "asc" : "desc";
          const word = (d: SortDir) => (d === "asc" ? "تصاعدياً" : "تنازلياً");
          return [o.first, second].map((d) => (
            <option key={`${o.key}.${d}`} value={`${o.key}.${d}`}>{o.label} — {word(d)}</option>
          ));
        })}
      </select>
    </label>
  );
}

/* ─────────────────────────── الحقول ─────────────────────────── */

/**
 * حقلٌ بتسميته وتلميحه وخطئه — والربطُ (`htmlFor` · `aria-describedby` ·
 * `aria-invalid`) يُكتب هنا مرّةً لا في كلّ نموذج.
 *
 * `children` دالّةٌ تأخذ ما يُنشَر على عنصر الإدخال، فيصلح لـ`Input` و`Select`
 * و`MoneyInput` ولأيّ ضابطٍ آخر:
 *
 *   <Field label="المبلغ" error={err}>{(p) => <MoneyInput {...p} value={v} onChange={setV} />}</Field>
 */
export function Field({
  label,
  hint,
  error,
  required,
  className = "",
  children,
}: {
  label: React.ReactNode;
  /** سطرٌ هادئ تحت الحقل — يُخفى حين يُعرَض خطأ. */
  hint?: React.ReactNode;
  /** رسالةُ الخطأ — وجودُها يجعل الحقل `aria-invalid`. */
  error?: React.ReactNode;
  required?: boolean;
  className?: string;
  children: (control: { id: string; "aria-describedby"?: string; "aria-invalid"?: true; required?: true; invalid: boolean }) => React.ReactNode;
}) {
  const id = useId();
  const noteId = `${id}-note`;
  const invalid = error !== undefined && error !== null && error !== false && error !== "";
  return (
    <div className={`min-w-0 ${className}`}>
      <label htmlFor={id} className="block text-xs font-bold text-ink-soft">
        {label}
        {required && <span className="ms-1 text-danger" aria-hidden>*</span>}
      </label>
      <div className="mt-1.5">
        {children({
          id,
          "aria-describedby": invalid || hint ? noteId : undefined,
          "aria-invalid": invalid ? true : undefined,
          required: required ? true : undefined,
          invalid,
        })}
      </div>
      {invalid ? (
        <p id={noteId} role="alert" className="mt-1 flex items-start gap-1 text-[11px] font-bold leading-relaxed text-danger">
          <CircleAlert className="mt-px h-3 w-3 shrink-0" strokeWidth={2.25} aria-hidden />
          <span>{error}</span>
        </p>
      ) : hint ? (
        <p id={noteId} className="mt-1 text-[11px] leading-relaxed text-muted">{hint}</p>
      ) : null}
    </div>
  );
}

type ControlExtras = { invalid?: boolean; fieldSize?: "sm" | "md" };

/*
  اسمُ الحقل يصله من `Field` (`id` ↔ `htmlFor`) — أو `aria-label` ممّن استعمله
  وحده. فلا يُكتب حقلٌ بهذه العناصر بلا أحدهما.
*/
export function Input({ id, invalid, fieldSize, className = "", ...rest }: React.ComponentProps<"input"> & ControlExtras) {
  return <input id={id} {...rest} className={`${fieldClass(fieldSize, invalid)} ${className}`} />;
}

/**
 * حقلُ مبلغ — يفتح لوحةَ الأرقام على الجوّال، ويُكتب من اليسار بخطّ الأرقام.
 * والقيمةُ **نصّ** كما كُتبت: الطلبُ يحملها نصّاً والخادمُ يحوّلها إلى هللات
 * (`src/lib/money.ts`) — لا عددَ عائماً في الطريق.
 */
export function MoneyInput({
  id,
  value,
  onChange,
  invalid,
  fieldSize,
  className = "",
  ...rest
}: Omit<React.ComponentProps<"input">, "value" | "onChange" | "type" | "inputMode"> & ControlExtras & {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <input
      id={id}
      {...rest}
      type="text"
      inputMode="decimal"
      dir="ltr"
      autoComplete="off"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`nums text-end ${fieldClass(fieldSize, invalid)} ${className}`}
    />
  );
}

/* ─────────────────────────── الإشعارات ─────────────────────────── */

type ToastTone = "ok" | "warn" | "danger" | "info";

export interface ToastInput {
  title: string;
  body?: string;
  tone?: ToastTone;
  /**
   * التراجعُ حيث يسمح المجال به وحده — ولا يُعرض لفعلٍ ماليٍّ لا يُنقَض.
   * يُرجع `false` إن فشل التراجع.
   */
  /** `false` أو نصٌّ يعني أنّ التراجع فشل — والنصُّ سببُه من الخادم («الشهر أُقفل…») يُقال لصاحبه. */
  undo?: { label?: string; run: () => Promise<boolean | string | void> | boolean | string | void };
  /** موضعُ الإصلاح — إشعارٌ يقول «توقّف كذا» يفتح حيث يُصلَح، لا يقف عند الخبر. */
  link?: { label: string; href: string };
  /** بالمللي ثانية — والإشعارُ بتراجعٍ يبقى أطول كي يُلحَق. */
  duration?: number;
}

const TOAST_EVENT = "tph:toast";

/** يُطلق إشعاراً من أيّ مكوّن — والعارضُ واحدٌ في القشرة. */
export function toast(input: ToastInput) {
  window.dispatchEvent(new CustomEvent<ToastInput>(TOAST_EVENT, { detail: input }));
}

type LiveToast = ToastInput & {
  id: number;
  state: "idle" | "undoing" | "undone" | "undo-failed";
  undoError?: string;
  leaving?: boolean;
};

const TOAST_ICON = { ok: CircleCheck, warn: TriangleAlert, danger: CircleAlert, info: Info } as const;
const TOAST_TONE = { ok: "text-ok", warn: "text-warn", danger: "text-danger", info: "text-info" } as const;
/** مدّةُ خروج الإشعار — `--dur-2` في `globals.css`. */
const TOAST_EXIT_MS = 160;

/**
 * الإشعارات — تدخل وتخرج بحركة، ويقف عدُّها ما دامت الفأرةُ أو التركيزُ
 * عليها: من يقرأ إشعاراً بتراجعٍ لا يُسحب منه وهو يقرؤه.
 */
export function Toaster() {
  const [items, setItems] = useState<LiveToast[]>([]);
  const seq = useRef(0);
  const timers = useRef(new Map<number, { handle: number; due: number; left: number }>());
  const paused = useRef(false);

  const remove = useCallback((id: number) => {
    const t = timers.current.get(id);
    if (t) window.clearTimeout(t.handle);
    timers.current.delete(id);
    setItems((xs) => xs.map((x) => (x.id === id ? { ...x, leaving: true } : x)));
    window.setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), TOAST_EXIT_MS);
  }, []);

  const arm = useCallback((id: number, ms: number) => {
    const prev = timers.current.get(id);
    if (prev) window.clearTimeout(prev.handle);
    if (paused.current) {
      timers.current.set(id, { handle: 0, due: 0, left: ms });
      return;
    }
    timers.current.set(id, { handle: window.setTimeout(() => remove(id), ms), due: Date.now() + ms, left: ms });
  }, [remove]);

  useEffect(() => {
    function onToast(e: Event) {
      const detail = (e as CustomEvent<ToastInput>).detail;
      if (!detail) return;
      const id = ++seq.current;
      setItems((xs) => {
        /* ثلاثةٌ على الأكثر — والأقدمُ يخرج بحركته */
        const live = xs.filter((x) => !x.leaving);
        if (live.length >= 3) window.setTimeout(() => remove(live[0].id), 0);
        return [...xs, { ...detail, id, state: "idle" }];
      });
      arm(id, detail.duration ?? (detail.undo ? 8000 : 4500));
    }
    window.addEventListener(TOAST_EVENT, onToast);
    return () => window.removeEventListener(TOAST_EVENT, onToast);
  }, [arm, remove]);

  function pause() {
    if (paused.current) return;
    paused.current = true;
    for (const [id, t] of timers.current) {
      window.clearTimeout(t.handle);
      timers.current.set(id, { handle: 0, due: 0, left: t.due ? Math.max(1200, t.due - Date.now()) : t.left });
    }
  }
  function resume() {
    if (!paused.current) return;
    paused.current = false;
    for (const [id, t] of timers.current) arm(id, Math.max(1800, t.left));
  }

  const runUndo = useCallback(async (t: LiveToast) => {
    if (!t.undo || t.state !== "idle") return;
    setItems((xs) => xs.map((x) => (x.id === t.id ? { ...x, state: "undoing" } : x)));
    let ok = true;
    let why: string | undefined;
    try {
      const out = await t.undo.run();
      if (typeof out === "string") { ok = false; why = out; } else ok = out !== false;
    } catch {
      ok = false;
    }
    setItems((xs) => xs.map((x) => (x.id === t.id ? { ...x, state: ok ? "undone" : "undo-failed", undoError: why } : x)));
    /* سببُ الفشل يُقرأ — يبقى أطول من «تراجعتَ» */
    arm(t.id, ok ? 3000 : 7000);
  }, [arm]);

  /*
    ⌘Z / Ctrl+Z يتراجع عن أحدث إشعارٍ حيٍّ يقبل التراجع — من يعمل بالمفاتيح
    (J/K ثمّ فعل) لا يطارد زرّاً في زاوية الشاشة قبل أن تنتهي مهلتُه. وفي حقلٍ
    يُكتب فيه يبقى ⌘Z للكتابة.
  */
  const live = useRef<LiveToast[]>([]);
  useEffect(() => { live.current = items; }, [items]);
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || shortcutKey(e) !== "z") return;
      const el = e.target;
      if (el instanceof HTMLElement && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)) return;
      const t = [...live.current].reverse().find((x) => x.undo && x.state === "idle" && !x.leaving);
      if (!t) return;
      e.preventDefault();
      void runUndo(t);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [runUndo]);

  return (
    /* بلا `aria-live` هنا: كلُّ إشعارٍ منطقةٌ حيّة بدوره (`status` · `alert`)، والاثنان معاً يُقرآن مرّتين */
    <div
      onMouseEnter={pause}
      onMouseLeave={resume}
      onFocus={pause}
      onBlur={resume}
      className="toaster no-print pointer-events-none fixed inset-x-3 bottom-[calc(var(--above-tabbar)+0.5rem)] z-[70] flex flex-col items-center gap-2 sm:inset-x-auto sm:bottom-6 sm:end-6 sm:items-end lg:bottom-6"
    >
      {items.map((t) => {
        const tone = t.state === "undo-failed" ? "danger" : t.state === "undone" ? "info" : t.tone ?? "ok";
        const Icon = t.state === "undone" ? Undo2 : TOAST_ICON[tone];
        return (
          <div
            key={t.id}
            role={tone === "danger" ? "alert" : "status"}
            data-leaving={t.leaving || undefined}
            className="toast pointer-events-auto flex w-full max-w-sm animate-rise items-start gap-3 rounded-xl border border-line bg-overlay px-4 py-3 text-ink shadow-overlay"
          >
            <Icon className={`mt-0.5 h-[18px] w-[18px] shrink-0 ${TOAST_TONE[tone]}`} strokeWidth={2} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-bold leading-snug">
                {t.state === "undone" ? "تراجعتَ." : t.state === "undo-failed" ? "تعذّر التراجع، ولم يتغيّر شيء." : t.title}
              </p>
              {t.body && t.state === "idle" && <p className="mt-0.5 text-xs leading-relaxed text-muted">{t.body}</p>}
              {t.state === "undo-failed" && t.undoError && <p className="mt-0.5 text-xs leading-relaxed text-muted">{t.undoError}</p>}
            </div>
            {t.undo && (t.state === "idle" || t.state === "undoing") && (
              <button
                type="button"
                aria-busy={t.state === "undoing"}
                onClick={() => runUndo(t)}
                className={`${buttonClass("subtle", "sm")} -my-1`}
              >
                <Undo2 className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                <span>{t.undo.label ?? "تراجع"}</span>
              </button>
            )}
            {t.link && t.state === "idle" && (
              <Link href={t.link.href} onClick={() => remove(t.id)} className={`${buttonClass("subtle", "sm")} -my-1`}>
                {t.link.label}
              </Link>
            )}
            <button
              type="button"
              onClick={() => remove(t.id)}
              aria-label="أغلق الإشعار"
              className="-me-1 -mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-md text-muted transition-colors hover:bg-hover hover:text-ink"
            >
              <X className="h-4 w-4" strokeWidth={2} aria-hidden />
            </button>
          </div>
        );
      })}
    </div>
  );
}

/* ─────────────────────────── الحوار والورقة ─────────────────────────── */

/**
 * سحبُ الورقة إلى الأسفل لإغلاقها — على الجوّال وحده.
 *
 * يُكتب الإزاحةُ في `--drag` فيتبع الإصبعَ بلا رسمٍ من React، ويُغلَق إن
 * جاوز ربعَ الارتفاع أو قُذف بسرعة. وما دون ذلك يعود بنابضه إلى موضعه.
 */
export function useDragToDismiss<T extends HTMLElement>(onDismiss: () => void) {
  const ref = useRef<T>(null);
  const start = useRef<{ y: number; t: number } | null>(null);

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    if (e.pointerType === "mouse") return;
    start.current = { y: e.clientY, t: performance.now() };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    ref.current?.setAttribute("data-dragging", "");
  }, []);

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    if (!start.current || !ref.current) return;
    const dy = Math.max(0, e.clientY - start.current.y);
    ref.current.style.setProperty("--drag", `${dy}px`);
  }, []);

  const onPointerUp = useCallback((e: React.PointerEvent) => {
    const el = ref.current;
    const s = start.current;
    start.current = null;
    if (!el || !s) return;
    el.removeAttribute("data-dragging");
    const dy = Math.max(0, e.clientY - s.y);
    const v = dy / Math.max(1, performance.now() - s.t);
    if (dy > el.offsetHeight * 0.25 || v > 0.6) {
      onDismiss();
      /* يخرج من حيث تركه الإصبع، ثمّ يُصفَّر للفتح القادم */
      window.setTimeout(() => el.style.removeProperty("--drag"), 400);
    } else {
      el.style.removeProperty("--drag");
    }
  }, [onDismiss]);

  return { ref, handle: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp } };
}

/**
 * حوارٌ أصليّ (`<dialog>`) — يحبس التركيز ويُغلَق بـEscape ويعيد التركيز
 * إلى ما فتحه. على الحاسوب لوحٌ في الوسط، وعلى الجوّال ورقةٌ من الأسفل
 * تُسحب لتُغلق. ويدخل ويخرج بحركة (`globals.css` · `.sheet`).
 *
 * للعمل متعدّد الخطوات وحده؛ والقرارُ الصغير `Popover`، والتفصيلُ لوحُ الفحص.
 */
export function Sheet({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  size?: "sm" | "md" | "lg";
}) {
  const { ref, handle } = useDragToDismiss<HTMLDialogElement>(onClose);
  const titleId = useId();
  /* محتوى الورقة يُبنى عند أوّل فتح ثمّ يبقى (فلا يضيع ما كُتب فيه) — وما لم تُفتح لا يُرسَل مع الصفحة */
  const [built, setBuilt] = useState(open);
  if (open && !built) setBuilt(true);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open, ref]);

  const width = size === "lg" ? "sm:w-[min(52rem,calc(100vw-3rem))]" : size === "sm" ? "sm:w-[min(26rem,calc(100vw-3rem))]" : "sm:w-[min(36rem,calc(100vw-3rem))]";

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
      className={`sheet m-0 mt-auto max-h-[92dvh] w-full max-w-none overflow-clip rounded-t-2xl border border-line bg-overlay p-0 text-ink shadow-overlay sm:m-auto sm:rounded-2xl ${width}`}
    >
      <div className="flex max-h-[92dvh] flex-col">
        <div className="grabber" aria-hidden {...handle} />
        <div className="flex touch-none items-start gap-3 border-b border-line px-5 pb-3.5 pt-3 sm:touch-auto sm:pt-4" {...handle}>
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-base font-bold">{title}</h2>
            {description && <p className="mt-0.5 text-xs leading-relaxed text-muted">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label="أغلق"
            className="-me-2 grid h-11 w-11 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-ink sm:h-9 sm:w-9"
          >
            <X className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden />
          </button>
        </div>
        {/* بلا تذييل: آخرُ صفٍّ فوق شريط المنزل وشريطِ سفاري الطافي لا تحتهما */}
        <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-4 ${footer ? "pb-4" : "pb-[calc(1.5rem+var(--safe-bottom))]"}`}>{built && children}</div>
        {built && footer && (
          <div className="flex flex-wrap justify-end gap-2 border-t border-line bg-sunken/50 px-5 py-3 pb-[calc(0.75rem+var(--safe-bottom))]">
            {footer}
          </div>
        )}
      </div>
    </dialog>
  );
}

/* ─────────────────────────── التحديدُ المتعدّد ─────────────────────────── */

/*
  الجدولُ يرسمه الخادم، والتحديدُ حالٌ في المتصفّح: مربّعاتٌ تحمل مفتاحَ صفّها
  (`data-select`)، وشريطٌ (`BulkBar`) يقرؤها من DOM الجدول نفسه — كما يقرأ
  `TableFilter` صفوفَه. وحدثُ `tph:select` يُعلِم الشريطَ ومربّعَ «الكلّ» بما تغيّر.
*/
const SELECT_EVENT = "tph:select";

function selectRoot(el: Element | null): HTMLElement | null {
  return el?.closest<HTMLElement>("[data-filter-root]") ?? null;
}

function boxes(root: HTMLElement): HTMLInputElement[] {
  return Array.from(root.querySelectorAll<HTMLInputElement>("input[data-select]"));
}

/** المربّعاتُ الظاهرة بترتيبها — وما أخفاه البحثُ أو طُوي من البطاقات خارجها. */
function visibleBoxes(root: HTMLElement): HTMLInputElement[] {
  return boxes(root).filter((b) => b.offsetParent !== null && !b.closest("[hidden]"));
}

function setSelected(root: HTMLElement, id: string, on: boolean) {
  for (const b of boxes(root)) if (b.dataset.select === id) b.checked = on;
}

function selectedIds(root: HTMLElement): string[] {
  return [...new Set(boxes(root).filter((b) => b.checked).map((b) => b.dataset.select ?? ""))].filter(Boolean);
}

/** مربّعُ الصفّ — `Shift` مع النقر يحدّد المدى بينه وبين آخر ما نُقر. */
export function SelectBox({ id, label }: { id: string; label: string }) {
  return (
    <label className="relative grid h-11 w-8 shrink-0 cursor-pointer place-items-center sm:h-8">
      <input
        type="checkbox"
        data-select={id}
        data-select-label={label}
        aria-label={`حدّد ${label}`}
        className="h-4 w-4 accent-[var(--accent)]"
        onClick={(e) => {
          const root = selectRoot(e.currentTarget);
          if (!root) return;
          const on = e.currentTarget.checked;
          const list = visibleBoxes(root);
          const at = list.indexOf(e.currentTarget);
          const from = list.findIndex((b) => b.dataset.select === root.dataset.selectAnchor);
          if (e.shiftKey && from !== -1 && at !== -1) {
            for (const b of list.slice(Math.min(from, at), Math.max(from, at) + 1)) setSelected(root, b.dataset.select ?? "", on);
          } else {
            setSelected(root, id, on);
          }
          root.dataset.selectAnchor = id;
          root.dispatchEvent(new Event(SELECT_EVENT));
        }}
      />
    </label>
  );
}

function useSelection(ref: React.RefObject<HTMLElement | null>): { ids: string[]; root: HTMLElement | null } {
  const [ids, setIds] = useState<string[]>([]);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const r = selectRoot(ref.current);
    setRoot(r);
    if (!r) return;
    const sync = () => setIds(selectedIds(r));
    r.addEventListener(SELECT_EVENT, sync);
    /* بعد فعلٍ ثمّ `router.refresh()` تخرج صفوفٌ من الجدول — فيخرج معها ما كان محدَّداً منها */
    const observer = new MutationObserver(sync);
    observer.observe(r, { childList: true, subtree: true });
    return () => {
      r.removeEventListener(SELECT_EVENT, sync);
      observer.disconnect();
    };
  }, [ref]);
  return { ids, root };
}

/** مربّعُ «الكلّ» في رأس الجدول — يحدّد الظاهرَ وحده (ما أخفاه البحثُ لا يُحدَّد من ورائه). */
export function SelectAll() {
  const ref = useRef<HTMLInputElement>(null);
  const { ids, root } = useSelection(ref);
  const total = root ? new Set(visibleBoxes(root).map((b) => b.dataset.select)).size : 0;
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = ids.length > 0 && ids.length < total;
  }, [ids, total]);
  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label="حدّد كل الصفوف الظاهرة في هذا الجدول"
      checked={total > 0 && ids.length >= total}
      onChange={(e) => {
        if (!root) return;
        const on = e.currentTarget.checked;
        if (!on) for (const b of boxes(root)) b.checked = false;
        else for (const b of visibleBoxes(root)) setSelected(root, b.dataset.select ?? "", true);
        root.dispatchEvent(new Event(SELECT_EVENT));
      }}
      className="h-4 w-4 accent-[var(--accent)]"
    />
  );
}

/**
 * شريطُ الأفعال الجماعيّة — يظهر أسفلَ الشاشة ما دام شيءٌ محدَّداً: «محدَّد N — افعل كذا».
 * يُمرَّر في `bulk` لـ`DataTable`؛ و`children` يأخذ المحدَّدَ (بمفاتيحه وأسمائه) ودالّةَ
 * إفراغه. الفعلُ نفسُه عند صاحب الصفحة: يرسل المعرّفاتِ والخادمُ يحكم على كلّ صفّ.
 */
export function BulkBar({ children }: {
  children: (selected: { id: string; label: string }[], clear: () => void) => React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { ids, root } = useSelection(ref);
  const clear = useCallback(() => {
    if (!root) return;
    for (const b of boxes(root)) b.checked = false;
    root.dispatchEvent(new Event(SELECT_EVENT));
  }, [root]);
  const selected = ids.map((id) => ({
    id,
    label: root ? boxes(root).find((b) => b.dataset.select === id)?.dataset.selectLabel ?? id : id,
  }));
  return (
    <div ref={ref}>
      {ids.length > 0 && (
        <div
          role="region"
          aria-label="إجراءات على المحدد"
          className="no-print sticky bottom-(--above-tabbar) z-20 mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-accent-line bg-overlay px-4 py-3 shadow-overlay"
        >
          <p className="text-[13px] font-bold"><T s="المحدد: {0}" a={[<span key="0" className="nums nums-count">{ids.length}</span>]} /></p>
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{children(selected, clear)}</div>
          <button type="button" onClick={clear} className={buttonClass("quiet", "sm")}>ألغِ التحديد</button>
        </div>
      )}
    </div>
  );
}

/* ─────────────────────────── الشرح خلف «؟» ─────────────────────────── */

/*
  «كلام وشرح كثير» (أحمد، ٥ ديسمبر ٢٠٢٦): تحت كلّ عنوانٍ فقرة، فتضيع الأرقام بين النصوص.
  فالعنوانُ وحده يُرى، وبجانبه «؟» يفتح شرحَه في موضعه. الزرُّ والنصُّ في موضعين من الرأس
  (العنوانُ في سطر، والشرحُ تحته)، فيتشاركان الحالَ بسياقٍ صغير لا بخاصّيّة.
*/
const HintCtx = createContext<{ open: boolean; toggle: () => void; id: string } | null>(null);

export function HintScope({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return <HintCtx value={{ open, toggle: () => setOpen((o) => !o), id }}>{children}</HintCtx>;
}

export function HintButton() {
  const c = use(HintCtx);
  if (!c) return null;
  return (
    <button
      type="button"
      aria-expanded={c.open}
      aria-controls={c.id}
      aria-label={c.open ? "أخفِ الشرح" : "ما هذا؟"}
      title={c.open ? "أخفِ الشرح" : "ما هذا؟"}
      onClick={c.toggle}
      className={`no-print -my-2 inline-grid h-11 w-11 shrink-0 place-items-center rounded-full transition-colors sm:h-8 sm:w-8 ${c.open ? "text-accent" : "text-muted hover:bg-hover hover:text-ink"}`}
    >
      <CircleHelp className="h-4 w-4" strokeWidth={2} aria-hidden />
    </button>
  );
}

export function HintBody({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  const c = use(HintCtx);
  if (!c?.open) return null;
  return <div id={c.id} className={`animate-fade ${className}`}>{children}</div>;
}
