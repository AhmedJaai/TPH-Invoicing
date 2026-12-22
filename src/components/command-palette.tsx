"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, Clock, CornerDownLeft, FileText, Landmark, Package, Search, Store, Zap, Receipt, type LucideIcon,
} from "lucide-react";
import { Money } from "./money";
import { KIND_LABEL, parseSearch, type SearchHit } from "@/lib/search";
import { COMMAND_GROUP_LABEL, commandsFor, matchCommands, type Command } from "@/lib/commands";
import { activeArea } from "@/lib/nav";
import { request } from "@/lib/http-client";
import { can, type Role } from "@/lib/permissions";
import { NavGlyph } from "./icons";
import { PALETTE_EVENT, openCommandPalette, openShortcuts } from "@/lib/ui-events";
import { movePaletteCursor, type PaletteKey } from "@/lib/palette-keys";
import { parseQuestion } from "@/lib/ask";
import { formatUnits } from "@/lib/finance/format";
import { currentBusinessDay } from "@/lib/pulse";
import { currentMonthRiyadh } from "@/lib/riyadh-time";
import { followSystemTheme, toggleAmounts, toggleTheme } from "./view-controls";
import { shortcutKey } from "@/lib/shortcut-keys";
import { Kbd } from "./ui";
import { T } from "@/components/i18n/t";

/**
 * لوحةُ الأوامر — البحثُ والانتقالُ والفعلُ من موضعٍ واحد.
 *
 * الكتابةُ تجد الأفعالَ والصفحاتِ فوراً (معروفةٌ للمتصفّح)، والسجلّاتِ —
 * مورّداً أو فاتورةً أو مبلغاً أو حركةً — من الخادم بعد مهلة. والرقمُ
 * يُفهَم مبلغاً («2,450» ± ريال) أو رقمَ فاتورة («INV-88»)، ويُقال ذلك
 * تحت الحقل كي يُعرف ما يُبحث عنه. وبلا كتابة: آخرُ ما فتحتَه ثمّ الأفعال.
 *
 * وتُفتَح بـ⌘K أو Ctrl+K أو «/» من أيّ صفحة، ومن زرٍّ ظاهر. و`<dialog>`
 * الأصليّ يحبس التركيز ويُغلَق بـEscape ويعيد التركيز إلى ما فتحه.
 */

const DEBOUNCE_MS = 180;
const MIN_CHARS = 2;
const RECENT_KEY = "tph.recent";
const RECENT_MAX = 6;

/** يُعاد تصديره للمستوردين القدامى — تعريفه في `lib/ui-events.ts`. */
export { openCommandPalette };

type Recent = { label: string; hint?: string; href: string; kind: "page" | SearchHit["kind"] };

type Row =
  | { type: "hit"; hit: SearchHit }
  | { type: "verb"; hit: SearchHit; verb: { label: string; href: string } }
  | { type: "command"; command: Command }
  | { type: "recent"; recent: Recent };

const HIT_ICON: Record<SearchHit["kind"], LucideIcon> = {
  invoice: Receipt,
  supplier: Store,
  product: Package,
  bankTransaction: Landmark,
  document: FileText,
};

/** أمثلةٌ تُضغط — السؤالُ بالكلمات كان يعمل ولا شيءَ في الشاشة يدلّ عليه. والناقصُ منها يُكمَل بالاسم. */
const ASK_EXAMPLES = [
  { label: "كم بعت أمس؟", text: "كم بعت أمس؟" },
  { label: "كم بعت هذا الأسبوع؟", text: "كم بعت هذا الأسبوع؟" },
  { label: "كم بعت من صنف…", text: "كم بعت من " },
  { label: "كم دفعت لمورّد…", text: "كم دفعت " },
];

/** جوابُ السؤال بالكلمات كما يردّه `/api/ask` — يُقرأ بفحصٍ لا بتحويل نوع. */
type PaletteAnswer =
  | { state: "ANSWER"; label: string; amountMinor: number; basis: string; href: string; quantityMilli: number | null }
  | { state: "AMBIGUOUS"; names: string[] }
  | { state: "UNKNOWN_SUPPLIER" | "UNKNOWN_ITEM" | "NO_SALES"; text: string }
  | { state: "FAILED"; error: string }
  | { state: "NONE" };

function readAnswer(v: unknown): PaletteAnswer {
  if (typeof v !== "object" || v === null || !("state" in v)) return { state: "NONE" };
  if (v.state === "ANSWER" && "label" in v && typeof v.label === "string" && "amountMinor" in v && typeof v.amountMinor === "number"
    && Number.isSafeInteger(v.amountMinor) && "basis" in v && typeof v.basis === "string" && "href" in v && typeof v.href === "string" && v.href.startsWith("/")) {
    const quantityMilli = "quantityMilli" in v && typeof v.quantityMilli === "number" && Number.isSafeInteger(v.quantityMilli) ? v.quantityMilli : null;
    return { state: "ANSWER", label: v.label, amountMinor: v.amountMinor, basis: v.basis, href: v.href, quantityMilli };
  }
  if (v.state === "AMBIGUOUS" && "names" in v && Array.isArray(v.names)) {
    return { state: "AMBIGUOUS", names: v.names.filter((n): n is string => typeof n === "string") };
  }
  if ((v.state === "UNKNOWN_SUPPLIER" || v.state === "UNKNOWN_ITEM" || v.state === "NO_SALES") && "text" in v && typeof v.text === "string") return { state: v.state, text: v.text };
  return { state: "NONE" };
}

function readRecent(): Recent[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list)
      ? list.filter((r): r is Recent => typeof r?.href === "string" && typeof r?.label === "string").slice(0, RECENT_MAX)
      : [];
  } catch {
    return [];
  }
}

function pushRecent(r: Recent) {
  try {
    const next = [r, ...readRecent().filter((x) => x.href !== r.href)].slice(0, RECENT_MAX);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* متصفّحٌ يمنع التخزين — تبقى اللوحة بلا «الأخيرة» */
  }
}

export function CommandPalette({ role, canSearch }: { role: Role; canSearch: boolean }) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [answer, setAnswer] = useState<{ q: string; value: PaletteAnswer } | null>(null);
  const canAsk = can(role, "amounts:view");
  const [recent, setRecent] = useState<Recent[]>([]);
  /* اللوحةُ في كلّ صفحة، وصفوفُها الستّون بأيقوناتها كانت تُرسَل معها ولو لم تُفتح — فلا تُبنى إلّا عند أوّل فتح */
  const [opened, setOpened] = useState(false);

  const commands = useMemo(() => commandsFor(role), [role]);

  const open = useCallback((viaKeyboard = false) => {
    const d = dialogRef.current;
    if (!d || d.open) return;
    setOpened(true);
    setRecent(readRecent());
    /* المفتوحُ بالمفاتيح يظهر فوراً بلا حركة (`globals.css`) */
    if (viaKeyboard) d.setAttribute("data-keyboard", "");
    else d.removeAttribute("data-keyboard");
    d.showModal();
    inputRef.current?.select();
  }, []);

  const close = useCallback(() => dialogRef.current?.close(), []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const el = e.target as HTMLElement | null;
      const typing = el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
      /* بموضع المفتاح: Ctrl+K ولوحةُ الكتابة عربيّة يصل «ن» */
      const key = shortcutKey(e);
      if ((e.metaKey || e.ctrlKey) && !e.altKey && key === "k") {
        e.preventDefault();
        if (dialogRef.current?.open) close();
        else open(true);
      } else if (key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !typing && !e.isComposing && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        open(true);
      }
    }
    window.addEventListener("keydown", onKey);
    const openByPointer = () => open(false);
    window.addEventListener(PALETTE_EVENT, openByPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(PALETTE_EVENT, openByPointer);
    };
  }, [open, close]);

  /*
    لوحةُ مفاتيح الهاتف لا تُنقص `vh`: كانت النتائجُ السفلى تقع تحتها ولا تُبلَغ
    بالتمرير. فيُكتب ارتفاعُ ما يُرى فعلاً (`visualViewport`) في `--vvh`، والقائمةُ
    تُقصّ عليه.
  */
  useEffect(() => {
    const vv = window.visualViewport;
    const d = dialogRef.current;
    if (!vv || !d) return;
    const sync = () => d.style.setProperty("--vvh", `${Math.round(vv.height)}px`);
    sync();
    vv.addEventListener("resize", sync);
    return () => vv.removeEventListener("resize", sync);
  }, []);

  useEffect(() => {
    if (!canSearch || q.trim().length < MIN_CHARS) return;
    /* الطلبُ الأقدم يُلغى حين يُكتب حرفٌ جديد — وإلّا غلب ردٌّ بطيء ما بعده */
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      setBusy(true);
      setFailed(null);
      try {
        const r = await request<{ hits: SearchHit[] }>(`/api/search?q=${encodeURIComponent(q)}`, {
          signal: abort.signal,
        });
        if (abort.signal.aborted) return;
        if (!r.ok) {
          setFailed(r.error);
          setHits([]);
          return;
        }
        setHits(r.data.hits);
      } catch {
        /* أُلغي لأنّ بحثاً أحدث بدأ — لا عطب */
      } finally {
        if (!abort.signal.aborted) setBusy(false);
      }
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [q, canSearch]);

  /*
    سؤالٌ بالكلمات («كم دفعتُ للمراعي في سبتمبر؟»): يُفهَم هنا بمحلّلٍ حتميّ ليُعرف
    أسؤالٌ هو، والرقمُ من الخادم. ولمن يرى المبالغ وحده — وغيرُه يمضي بحثُه كما كان.
  */
  const asking = useMemo(
    () => canAsk && parseQuestion(q, currentMonthRiyadh(), currentBusinessDay()) !== null,
    [q, canAsk],
  );
  useEffect(() => {
    if (!asking) return;
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const r = await request<{ answer?: unknown }>(`/api/ask?q=${encodeURIComponent(q)}`, { signal: abort.signal });
        if (abort.signal.aborted) return;
        setAnswer(r.ok ? { q, value: readAnswer(r.data.answer) } : { q, value: { state: "FAILED", error: r.error } });
      } catch {
        /* أُلغي لأنّ سؤالاً أحدث بدأ — لا عطب */
      }
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [q, asking]);
  /* الجوابُ جوابُ ما كُتب الآن — جوابُ نصٍّ سابق لا يُعرَض فوق سؤالٍ غيره */
  const shownAnswer = asking && answer?.q === q ? answer.value : null;
  /* «كم بعت» بلا زمنٍ ولا اسم بدايةُ سؤال — يُدَلّ على إتمامه ولا يُقال «لا نتائج» */
  const unfinished = canAsk && !asking && /^كم(\s|$)/.test(q.trim());

  function onChange(value: string) {
    setQ(value);
    setActive(0);
    if (value.trim().length < MIN_CHARS) {
      setHits([]);
      setFailed(null);
      setBusy(false);
    }
  }

  const matched = useMemo(() => matchCommands(q, commands), [q, commands]);
  const searching = canSearch && q.trim().length >= MIN_CHARS;
  const intent = useMemo(() => (canSearch && q.trim().length >= MIN_CHARS ? parseSearch(q) : null), [q, canSearch]);

  /*
    الترتيب: بلا كتابة — الأخيرةُ ثمّ الأفعال والصفحات. وبكتابة: الأفعالُ
    والصفحاتُ أوّلاً حين تكون كلمة، والسجلّاتُ أوّلاً حين تكون رقماً —
    من كتب «٢٦٠٣٤٢» يطلب فاتورةً لا صفحة.
  */
  const numeric = intent !== null && intent.kind !== "TEXT";
  const commandRows: Row[] = matched.map((command) => ({ type: "command", command }));
  /* تحت كلّ سجلٍّ أفعالُه — «سجّل سدادها» لا «افتحها ثمّ ابحث عن الزرّ» */
  const hitRows: Row[] = hits.flatMap((hit): Row[] => [
    { type: "hit", hit },
    ...(hit.verbs ?? []).map((verb): Row => ({ type: "verb", hit, verb })),
  ]);
  const recentRows: Row[] = q.trim() === "" ? recent.map((r) => ({ type: "recent", recent: r })) : [];
  const rows: Row[] = numeric ? [...hitRows, ...commandRows] : [...recentRows, ...commandRows, ...hitRows];
  const current = Math.min(active, Math.max(rows.length - 1, 0));

  const go = useCallback(
    (row: Row) => {
      close();
      setQ("");
      setHits([]);
      if (row.type === "command" && row.command.event) {
        if (row.command.event === "shortcuts") openShortcuts();
        if (row.command.event === "theme") toggleTheme();
        if (row.command.event === "theme-system") followSystemTheme();
        if (row.command.event === "amounts") toggleAmounts();
        return;
      }
      if (row.type === "hit") {
        pushRecent({ label: row.hit.title, hint: KIND_LABEL[row.hit.kind], href: row.hit.href, kind: row.hit.kind });
        router.push(row.hit.href, { scroll: false });
      } else if (row.type === "verb") {
        router.push(row.verb.href, { scroll: false });
      } else if (row.type === "command") {
        pushRecent({ label: row.command.label, hint: row.command.hint, href: row.command.href, kind: "page" });
        router.push(row.command.href);
      } else {
        pushRecent(row.recent);
        router.push(row.recent.href, { scroll: false });
      }
    },
    [close, router],
  );

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${current}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const groupOf = (r: Row) => (r.type === "hit" || r.type === "verb" ? "RECORDS" : r.type === "recent" ? "RECENT" : r.command.group);

  function ask(text: string) {
    onChange(text);
    inputRef.current?.focus();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    /* سؤالٌ أُجيب: ↵ يفتح مصدرَه، لا أوّلَ صفحةٍ تشبه كلماته */
    if (e.key === "Enter" && !e.nativeEvent.isComposing && shownAnswer?.state === "ANSWER") {
      e.preventDefault();
      close();
      router.push(shownAnswer.href);
      return;
    }
    if (rows.length === 0) return;
    if (e.key === "Enter") { e.preventDefault(); go(rows[current]); return; }
    /*
      Tab بين المجموعات، و Home/End للطرفين حين الحقلُ فارغ وحده — وفيه نصٌّ يبقيان
      لمؤشّر الكتابة. والحسابُ في `movePaletteCursor` (مختبَر).
    */
    const key: PaletteKey | null =
      e.key === "ArrowDown" || e.key === "ArrowUp" ? e.key
      : e.key === "Tab" ? (e.shiftKey ? "PrevGroup" : "NextGroup")
      : (e.key === "Home" || e.key === "End") && e.currentTarget.value === "" ? e.key
      : null;
    if (key === null) return;
    e.preventDefault();
    setActive(movePaletteCursor(rows.map(groupOf), current, key));
  }

  const GROUP_LABEL: Record<string, string> = { ...COMMAND_GROUP_LABEL, RECORDS: "في سجلاتك", RECENT: "فتحتها مؤخراً" };

  const intentLine =
    intent?.kind === "AMOUNT" && intent.amountMinor !== undefined ? <><T s="ابحث عن مبلغ {0} بفارق ريال في الفواتير والحركات" a={[<Money key="0" minor={intent.amountMinor} />]} /></>
    : intent?.kind === "NUMBER" ? <><T s="ابحث عن الرقم {0} في الفواتير والمراجع" a={[<bdi key="0" dir="ltr" className="font-mono">{intent.term}</bdi>]} /></>
    : intent?.kind === "MONTH" ? <><T s="ابحث في شهر {0}" a={[<bdi key="0" dir="ltr">{intent.term}</bdi>]} /></>
    : intent?.kind === "DATE" ? <><T s="ابحث في يوم {0}" a={[<bdi key="0" dir="ltr">{intent.term}</bdi>]} /></>
    : intent?.kind === "VAT" ? <>ابحث عن رقم ضريبي بين المورّدين</>
    : null;

  return (
    <dialog
      ref={dialogRef}
      aria-label="ابحث أو انتقل"
      onClick={(e) => { if (e.target === dialogRef.current) close(); }}
      className="palette m-0 mx-auto mt-2 w-[min(42rem,calc(100vw-1.5rem))] sm:mt-[10vh] max-w-none overflow-hidden rounded-2xl border border-line bg-overlay p-0 text-ink shadow-overlay"
    >
      <div className="flex items-center gap-3 border-b border-line px-4">
        <Search className="h-[18px] w-[18px] shrink-0 text-accent" strokeWidth={2} aria-hidden />
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          type="text"
          enterKeyHint="search"
          autoComplete="off"
          dir="rtl"
          aria-label="ابحث أو اكتب أمراً"
          role="combobox"
          aria-expanded
          aria-controls="palette-results"
          aria-autocomplete="list"
          aria-activedescendant={rows.length > 0 ? `palette-row-${current}` : undefined}
          placeholder={canSearch ? "مورّد، أو رقم فاتورة، أو مبلغ، أو أمر مثل «أقفل الشهر»" : "اكتب أمراً أو اسم صفحة"}
          className="palette-input min-h-14 w-full bg-transparent py-4 text-[15px] placeholder:text-muted"
        />
        {busy ? (
          <span aria-hidden className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-line border-t-accent" />
        ) : (
          <span className="hidden shrink-0 sm:block"><Kbd>Esc</Kbd></span>
        )}
      </div>

      {opened && <>
      {canAsk && q === "" && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-line-soft px-4 py-2.5" role="group" aria-label="اسأل بالكلمات">
          <span className="me-1 text-[11px] font-bold text-muted">اسأل</span>
          {ASK_EXAMPLES.map((x) => (
            <button key={x.label} type="button" onClick={() => ask(x.text)}
              className="min-h-11 rounded-full border border-line bg-raised px-3 text-xs text-ink-soft transition-colors hover:bg-hover hover:text-ink sm:min-h-8">
              {x.label}
            </button>
          ))}
        </div>
      )}

      {unfinished && (
        <p className="border-b border-line-soft bg-accent-soft/50 px-4 py-3 text-xs leading-relaxed text-ink-soft" role="status">
          أكمل السؤال باسم صنف أو مورّد، أو بزمن مثل «أمس» أو «هذا الأسبوع» أو «في نوفمبر».
        </p>
      )}

      {asking && (
        <div className="border-b border-line-soft bg-accent-soft/50 px-4 py-3" role="status">
          {shownAnswer === null ? (
            <p className="text-xs text-muted">يحسب الجواب…</p>
          ) : shownAnswer.state === "ANSWER" ? (
            <Link href={shownAnswer.href} onClick={() => close()} className="group block">
              <span className="block text-[11px] font-bold text-ink-soft">{shownAnswer.label}</span>
              {shownAnswer.quantityMilli === null ? (
                <span className="mt-0.5 block text-xl font-bold leading-tight"><Money minor={shownAnswer.amountMinor} currency /></span>
              ) : (
                <span className="mt-0.5 flex flex-wrap items-baseline gap-x-2.5 leading-tight">
                  <span className="nums text-xl font-bold">{formatUnits(shownAnswer.quantityMilli)}</span>
                  <span className="text-[13px] font-bold text-ink-soft"><T s="بقيمة {0}" a={[<Money key="0" minor={shownAnswer.amountMinor} currency />]} /></span>
                </span>
              )}
              <span className="mt-0.5 block text-[11px] text-muted">{shownAnswer.basis} · <span className="font-bold text-accent group-hover:underline">افتح مصدره</span></span>
            </Link>
          ) : shownAnswer.state === "AMBIGUOUS" ? (
            <p className="text-xs leading-relaxed text-ink-soft"><T s="أيهم تقصد؟ {0}. اكتب الاسم كاملاً." a={[shownAnswer.names.join(" · ")]} /></p>
          ) : shownAnswer.state === "UNKNOWN_SUPPLIER" ? (
            <p className="text-xs leading-relaxed text-ink-soft"><T s="لا يوجد مورّد في اسمه «{0}»، فلا رقم يُعرض." a={[shownAnswer.text]} /></p>
          ) : shownAnswer.state === "UNKNOWN_ITEM" ? (
            <p className="text-xs leading-relaxed text-ink-soft"><T s="لم يُبع شيء باسم «{0}»، فلا رقم يُعرض." a={[shownAnswer.text]} /></p>
          ) : shownAnswer.state === "NO_SALES" ? (
            <p className="text-xs leading-relaxed text-ink-soft"><T s="لا مبيعات مقروءة من فودكس {0}." a={[shownAnswer.text]} /></p>
          ) : shownAnswer.state === "FAILED" ? (
            <p className="text-xs font-bold text-danger">{shownAnswer.error}</p>
          ) : null}
        </div>
      )}

      {intentLine && (
        <p className="border-b border-line-soft bg-sunken/60 px-4 py-2 text-[11px] text-ink-soft">{intentLine}</p>
      )}

      <p className="sr-only" aria-live="polite">
        {busy ? "يبحث" : failed ? "تعذّر البحث" : `${rows.length} نتيجة`}
      </p>

      <ul id="palette-results" ref={listRef} role="listbox" aria-label="النتائج" className="max-h-[min(62vh,30rem,calc(var(--vvh,100dvh)-8.5rem))] overflow-y-auto overscroll-contain py-2">
        {rows.map((r, i) => {
          const g = groupOf(r);
          const first = i === 0 || groupOf(rows[i - 1]) !== g;
          const selected = i === current;
          const key = r.type === "hit" ? `h-${r.hit.kind}-${r.hit.id}`
            : r.type === "verb" ? `v-${r.hit.kind}-${r.hit.id}-${r.verb.href}`
            : r.type === "recent" ? `r-${r.recent.href}` : `c-${r.command.id}`;
          return (
            <li key={key} role="presentation">
              {first && (
                <p className="px-4 pb-1.5 pt-3 text-[11px] font-bold text-muted" aria-hidden>
                  {GROUP_LABEL[g]}
                </p>
              )}
              <button
                type="button"
                id={`palette-row-${i}`}
                data-index={i}
                role="option"
                aria-selected={selected}
                tabIndex={-1}
                onClick={() => go(r)}
                onMouseMove={() => { if (active !== i) setActive(i); }}
                className={`mx-2 flex min-h-12 w-[calc(100%-1rem)] items-center gap-3 rounded-lg px-2.5 py-2 text-start transition-colors ${
                  selected ? "bg-accent-soft" : ""
                }`}
              >
                <RowIcon row={r} selected={selected} />
                <RowBody row={r} />
                {selected && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={2} aria-hidden />}
              </button>
            </li>
          );
        })}
      </ul>

      {searching && busy && hits.length === 0 && rows.length === 0 && <p className="px-4 pb-4 text-xs text-muted">يبحث في سجلاتك…</p>}
      {failed && <p className="px-4 pb-3 text-xs text-danger"><T s="تعذّر البحث في السجلات: {0}" a={[failed]} /></p>}
      {rows.length === 0 && !busy && !asking && !unfinished && (
        <p className="px-4 py-8 text-center text-xs text-muted">
          <T s="لا نتائج لـ«{0}».{1}" a={[q, canSearch && " جرّب رقم فاتورة أو مبلغاً أو اسم مورّد."]} /></p>
      )}

      <div className="hidden items-center gap-4 border-t border-line bg-sunken/50 px-4 py-2.5 text-[11px] text-muted sm:flex">
        <span className="flex items-center gap-1"><T s="{0}{1} للتنقل" a={[<Kbd key="0">↑</Kbd>, <Kbd key="1">↓</Kbd>]} /></span>
        <span className="flex items-center gap-1"><T s="{0} للمجموعة التالية" a={[<Kbd key="0">Tab</Kbd>]} /></span>
        <span className="flex items-center gap-1"><T s="{0} للفتح" a={[<Kbd key="0">↵</Kbd>]} /></span>
        <span className="ms-auto flex items-center gap-1"><T s="{0} كل الاختصارات" a={[<Kbd key="0">?</Kbd>]} /></span>
      </div>
      </>}
    </dialog>
  );
}

function RowIcon({ row, selected }: { row: Row; selected: boolean }) {
  const box = `grid h-8 w-8 shrink-0 place-items-center rounded-lg ${selected ? "bg-raised text-accent" : "bg-sunken text-ink-soft"}`;
  if (row.type === "verb") {
    return <span className={`${box} ms-6 h-7 w-7`}><Zap className="h-3.5 w-3.5" strokeWidth={2} aria-hidden /></span>;
  }
  if (row.type === "hit") {
    const Icon = HIT_ICON[row.hit.kind];
    return <span className={box}><Icon className="h-4 w-4" strokeWidth={2} aria-hidden /></span>;
  }
  if (row.type === "recent") {
    return <span className={box}><Clock className="h-4 w-4" strokeWidth={2} aria-hidden /></span>;
  }
  if (row.command.group === "ACTION") {
    return <span className={box}><Zap className="h-4 w-4" strokeWidth={2} aria-hidden /></span>;
  }
  const area = activeArea(row.command.href.split(/[?#]/)[0]);
  return (
    <span className={box}>
      {area ? <NavGlyph icon={area.icon} className="h-4 w-4" /> : <ArrowLeft className="h-4 w-4" strokeWidth={2} aria-hidden />}
    </span>
  );
}

function RowBody({ row }: { row: Row }) {
  if (row.type === "verb") {
    return (
      <span className="flex min-w-0 flex-1 items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-[13px] font-medium">{row.verb.label}</span>
        <span className="min-w-0 max-w-[45%] shrink truncate text-[11px] text-muted">{row.hit.title}</span>
      </span>
    );
  }
  if (row.type === "command") {
    return (
      <span className="flex min-w-0 flex-1 items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-sm font-medium">{row.command.label}</span>
        {row.command.hint && <span className="min-w-0 max-w-[45%] shrink truncate text-[11px] text-muted">{row.command.hint}</span>}
      </span>
    );
  }
  if (row.type === "recent") {
    return (
      <span className="flex min-w-0 flex-1 items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-sm">{row.recent.label}</span>
        {row.recent.hint && <span className="min-w-0 max-w-[45%] shrink truncate text-[11px] text-muted">{row.recent.hint}</span>}
      </span>
    );
  }
  return (
    <span className="flex min-w-0 flex-1 items-center justify-between gap-3">
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium">{row.hit.title}</span>
        <span className="block truncate text-[11px] text-muted">
          {KIND_LABEL[row.hit.kind]} · {row.hit.subtitle}
        </span>
      </span>
      {row.hit.amountMinor !== undefined && (
        <span className="shrink-0 text-[13px] font-bold">
          <Money minor={row.hit.amountMinor} />
        </span>
      )}
    </span>
  );
}
