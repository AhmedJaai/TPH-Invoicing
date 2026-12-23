"use client";

import { NavLink as Link } from "./nav-link";
import { useRouter } from "next/navigation";
import { Suspense, ViewTransition, use, useEffect, useRef, useState } from "react";
import { Camera, Ellipsis, FolderOpen, Plus, Search, Upload } from "lucide-react";
import { can, type Role } from "@/lib/permissions";
import {
  activeArea,
  activeChild,
  entryHref,
  groupedAreas,
  homeHref,
  mobileTabs,
  visibleAccountLinks,
  visibleChildren,
  visibleParts,
  activePart,
  type NavArea,
} from "@/lib/nav";
import { queueCapture } from "@/lib/capture-queue";
import { BrandMark, NavGlyph } from "./icons";
import { Kbd } from "./ui";
import { openCommandPalette } from "@/lib/ui-events";
import { LinkPending, Sheet, toast } from "./ui-client";
import { useShellPath } from "./use-shell-path";
import { useShellCounts } from "./shell-counts";
import { T } from "@/components/i18n/t";
import { ScrollStrip } from "./scroll-x";

/**
 * التنقّل حول عمل صاحب المقهى لا حول جداول القاعدة.
 *
 * على الحاسوب: إطارٌ جانبيٌّ داكن بلون العلامة — ثابتٌ لا يقفز، والمجموعاتُ
 * (اليوم · المال · التشغيل) عناوينُ ترتّب المداخل، وبجانب كلّ مدخلٍ عددُه
 * واختصارُه. وعلى الجوّال: شريطٌ سفليّ يبلغه الإبهام، وفي وسطه زرُّ
 * الالتقاط — أكثرُ فعلٍ يتكرّر في النظام.
 *
 * البنيةُ في `lib/nav.ts` مختبَرة، وهذا رسمُها.
 */

/** عدّادا القشرة — `null` حين تعذّر العدّ فيُكتب «؟» لا صفرٌ يقول «لا شيء ينتظرك». */
export type ShellCounts = {
  pending: number | null;
  documents: number | null;
  /** كم بنداً من الطابور يقع في كلّ مساحة (بمسارها) — عددٌ بجانب اسمها. */
  areas?: Record<string, number>;
  /** وكم في كلّ لسانٍ داخلها — عددٌ بجانب اسم اللسان أعلى الصفحة. */
  tabs?: Record<string, number>;
};

export function Sidebar({
  role,
  counts,
  footer,
}: {
  role: Role;
  counts?: Promise<ShellCounts>;
  /** المستخدمُ وضوابطُ العرض — مكوّناتُ خادمٍ تُمرَّر ولا تُستورَد هنا. */
  footer?: React.ReactNode;
}) {
  const pathname = useShellPath();
  const groups = groupedAreas(role);
  const area = activeArea(pathname);
  const scrollRef = useRef<HTMLDivElement>(null);

  /* موضعُك يُرى دائماً: إن وقع المدخلُ المفتوح تحت حافّة الشريط مُرِّر إليه */
  useEffect(() => {
    const box = scrollRef.current;
    const on = box?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!box || !on) return;
    const b = box.getBoundingClientRect();
    const r = on.getBoundingClientRect();
    if (r.top < b.top || r.bottom > b.bottom) on.scrollIntoView({ block: "nearest" });
  }, [pathname]);

  return (
    <nav className="flex h-full flex-col" aria-label="التنقل الرئيسي">
      <div className="flex items-center gap-2.5 px-4 pb-4 pt-5">
        <Link href={homeHref(role)} className="flex min-w-0 items-center gap-2.5 rounded-lg">
          <BrandMark className="h-8 w-auto text-frame-accent" />
          <span className="min-w-0">
            <span className="block truncate text-[15px] font-bold leading-tight tracking-tight text-frame-ink">ذا بوبليك هاوس</span>
            <span className="block truncate text-[11px] text-frame-muted">المال والتشغيل</span>
          </span>
        </Link>
      </div>

      <div className="space-y-2 px-3 pb-4">
        <button
          type="button"
          onClick={openCommandPalette}
          className="flex h-10 w-full items-center gap-2 rounded-lg border border-frame-line bg-frame-raised px-3 text-start text-[13px] text-frame-muted transition-colors hover:border-frame-muted/50 hover:text-frame-ink"
        >
          <Search className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
          <span className="flex-1 truncate">ابحث أو انتقل…</span>
          <Kbd tone="frame">⌘K</Kbd>
        </button>
        <CaptureButton role={role} variant="frame" />
      </div>

      {/*
        المداخلُ والإعداداتُ تمرّ معاً، والمستخدمُ وحده مثبَّتٌ أسفل. كانت الإعداداتُ
        مثبَّتةً تحت التمرير فتأكل ١٨٠ بكسلاً، و«الموظفون» يختفي تحتها على شاشة
        حاسوبٍ بارتفاع ٨٦٠ — والصفحةُ المفتوحة لا يُرى موضعُها في الشريط.
      */}
      <div ref={scrollRef} className="frame-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {groups.map((g) => (
          <div key={g.group} className="mb-3">
            {g.label && (
              <p className="px-2.5 pb-1.5 text-[11px] font-bold tracking-wide text-frame-muted">{g.label}</p>
            )}
            <ul className="space-y-0.5">
              {g.areas.map((a) => {
                const current = area?.href === a.href;
                return (
                  <li key={a.href}>
                    <Link
                      href={entryHref(role, a)}
                      aria-current={current ? "page" : undefined}
                      className={`group relative flex h-9 items-center gap-3 rounded-lg px-2.5 text-[14px] transition-colors ${
                        current
                          ? "bg-frame-raised font-bold text-frame-ink"
                          : "text-frame-muted hover:bg-frame-raised/60 hover:text-frame-ink"
                      }`}
                    >
                      {/* العلامةُ تنزلق من المساحة القديمة إلى الجديدة — والشريطُ نفسُه ثابت */}
                      {current && (
                        <ViewTransition name="sidebar-current" share="tab-slide" default="none">
                          <span aria-hidden className="absolute inset-y-2 start-0 w-[3px] rounded-full bg-frame-accent" />
                        </ViewTransition>
                      )}
                      <NavGlyph icon={a.icon} className={`h-[18px] w-[18px] shrink-0 ${current ? "text-frame-accent" : ""}`} />
                      <span className="min-w-0 flex-1 truncate">{a.label}</span>
                      <LinkPending />
                      <CountBadge counts={counts} href={a.href} className="rounded-full bg-frame-accent px-1.5 text-[11px] font-bold leading-5 text-frame" />
                      {/* يظهر بالفأرة **وبالتركيز** — من يتنقّل بالمفاتيح أحوجُ إليه. ومكانُه محجوزٌ فلا يزيح الاسم */}
                      <span aria-hidden className="opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                        <Kbd tone="frame">G {a.chord.toUpperCase()}</Kbd>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        <ul className="space-y-0.5 border-t border-frame-line pt-2">
          {visibleAccountLinks(role).map((l) => {
            const on = pathname === l.href;
            return (
              <li key={l.href}>
                <Link
                  href={l.href}
                  aria-current={on ? "page" : undefined}
                  className={`flex h-9 items-center gap-3 rounded-lg px-2.5 text-[13px] transition-colors ${
                    on ? "bg-frame-raised font-bold text-frame-ink" : "text-frame-muted hover:bg-frame-raised/60 hover:text-frame-ink"
                  }`}
                >
                  <NavGlyph icon={l.icon} className="h-4 w-4 shrink-0" />
                  <span className="truncate">{l.label}</span>
                  <LinkPending />
                </Link>
              </li>
            );
          })}
        </ul>
      </div>

      {footer && <div className="border-t border-frame-line px-3 pb-3 pt-3">{footer}</div>}
    </nav>
  );
}

/**
 * ألسنةُ المساحة — تحت عنوان الصفحة على كلّ مقاس. واسمُ اللسان هو عنوانُ
 * الصفحة التي يفتحها.
 */
export function AreaTabs({ role }: { role: Role }) {
  const pathname = useShellPath();
  const area = activeArea(pathname);
  if (!area) return null;
  const children = visibleChildren(role, area);
  if (children.length === 0) return null;
  const child = activeChild(pathname, area);
  const parts = child ? visibleParts(role, child) : [];
  const part = child ? activePart(pathname, child) : undefined;

  return (
    <>
    <ScrollStrip
      className="area-tabs -mb-px flex items-center gap-6 overflow-x-auto border-b border-line"
      aria-label={area.label}
    >
      {children.map((c) => {
        const on = child?.href === c.href;
        return (
          <Link
            key={c.href}
            href={c.href}
            aria-current={on ? "page" : undefined}
            className={`relative flex min-h-11 shrink-0 items-center text-[13px] transition-colors ${
              on ? "font-bold text-ink" : "text-muted hover:text-ink"
            }`}
          >
            {c.label}
            <TabCount href={c.href} />
            <LinkPending />
            {/* الخطُّ ينزلق من اللسان القديم إلى الجديد — عنصرٌ واحدٌ يتحرّك لا خطّان يومضان */}
            {on && (
              <ViewTransition name="area-tab" share="tab-slide" default="none">
                <span aria-hidden className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-accent" />
              </ViewTransition>
            )}
          </Link>
        );
      })}
    </ScrollStrip>
    {/* لسانٌ يجمع صفحات: مفتاحٌ صغير بينها تحت الألسنة — الصفحةُ وأخواتُها في موضعٍ واحد */}
    {parts.length > 0 && (
      /* شريطٌ موصول (لا حبّاتٌ متفرّقة) كي لا يُشبه مرشّحَ الأشهر الذي تحته في الصفحة */
      <ScrollStrip className="mt-3 flex w-fit max-w-full items-center gap-0.5 overflow-x-auto rounded-xl border border-line bg-sunken/70 p-1" aria-label={child?.label}>
        {parts.map((p) => {
          const on = part?.href === p.href;
          return (
            <Link
              key={p.href}
              href={p.href}
              aria-current={on ? "page" : undefined}
              className={`inline-flex min-h-11 shrink-0 items-center rounded-lg px-3.5 text-[13px] transition-colors sm:min-h-8 ${
                on ? "bg-raised font-bold text-ink shadow-raised" : "text-muted hover:text-ink"
              }`}
            >
              {p.label}
              <TabCount href={`part:${p.href}`} />
              <LinkPending />
            </Link>
          );
        })}
      </ScrollStrip>
    )}
    </>
  );
}

/**
 * شريطُ الجوّال السفليّ: ثلاثُ مساحاتٍ وزرُّ الالتقاط في الوسط و«المزيد».
 *
 * يُركَّب في جذر الصفحة لا داخل ترويسة: `backdrop-blur` على الأب يُنشئ
 * إطاراً حاوياً يحبس `fixed` داخله فيظهر الشريطُ أعلى الشاشة.
 */
export function MobileTabBar({
  role,
  counts,
  footer,
}: {
  role: Role;
  counts?: Promise<ShellCounts>;
  footer?: React.ReactNode;
}) {
  const pathname = useShellPath();
  const [moreOpen, setMoreOpen] = useState(false);
  const area = activeArea(pathname);
  const { tabs, more } = mobileTabs(role, pathname);
  const canCapture = can(role, "document:upload");
  const left = tabs.slice(0, 2);
  const right = tabs.slice(2);

  /* الانتقالُ يغلق الورقة — يُضبط أثناء الرسم لا في أثر، فلا رسمٌ مزدوج */
  const [shownFor, setShownFor] = useState(pathname);
  if (shownFor !== pathname) {
    setShownFor(pathname);
    setMoreOpen(false);
  }

  return (
    <>
      {/* `data-under-inspector`: لوحُ الفحص على الجوّال يُخمِله — كان يبقى في ترتيب Tab خلف لوحٍ يعلن أنّه `aria-modal` */}
      <div data-under-inspector="" className="tabbar no-print safe-sides fixed inset-x-0 bottom-0 z-30 border-t border-line bg-raised/95 backdrop-blur-md lg:hidden">
        <nav className="mx-auto flex max-w-lg items-stretch pb-(--safe-bottom)" aria-label="المساحات">
          {left.map((a) => (
            <Tab key={a.href} role={role} area={a} current={area?.href === a.href} counts={counts} />
          ))}
          {canCapture && (
            <div className="flex flex-1 items-start justify-center">
              <CaptureButton role={role} variant="fab" />
            </div>
          )}
          {right.map((a) => (
            <Tab key={a.href} role={role} area={a} current={area?.href === a.href} counts={counts} />
          ))}
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-expanded={moreOpen}
            aria-haspopup="dialog"
            className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-[11px] transition-colors ${moreOpen ? "text-accent" : "text-muted"}`}
          >
            <T s="{0}المزيد" a={[<Ellipsis key="0" className="h-[22px] w-[22px]" strokeWidth={1.75} aria-hidden />]} /></button>
        </nav>
      </div>

      <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} title="كل المساحات">
        {/* زرُّ الوسط يفتح الكاميرا وحدها — وهذا بابُ الملفّ (PDF وصل في واتساب) من حيث أنت */}
        {canCapture && (
          <div className="mb-4">
            <CaptureButton role={role} variant="file" />
          </div>
        )}
        <ul className="grid grid-cols-3 gap-2">
          {[...tabs, ...more].map((a) => {
            const on = area?.href === a.href;
            return (
              <li key={a.href}>
                <Link
                  href={entryHref(role, a)}
                  onClick={() => setMoreOpen(false)}
                  aria-current={on ? "page" : undefined}
                  className={`flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-xl border px-2 text-center text-xs font-bold ${
                    on ? "border-accent-line bg-accent-soft text-accent" : "border-line bg-raised text-ink"
                  }`}
                >
                  <NavGlyph icon={a.icon} className="h-5 w-5" />
                  {a.label}
                </Link>
              </li>
            );
          })}
        </ul>
        {visibleAccountLinks(role).length > 0 && (
          <ul className="mt-4 divide-y divide-line rounded-xl border border-line bg-raised">
            {visibleAccountLinks(role).map((l) => (
              <li key={l.href}>
                <Link href={l.href} onClick={() => setMoreOpen(false)} className="flex min-h-12 items-center gap-3 px-4 text-sm">
                  <NavGlyph icon={l.icon} className="h-[18px] w-[18px] text-muted" />
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        )}
        {footer && <div className="mt-4 rounded-xl border border-line bg-raised p-3">{footer}</div>}
      </Sheet>
    </>
  );
}

function Tab({ role, area, current, counts }: { role: Role; area: NavArea; current: boolean; counts?: Promise<ShellCounts> }) {
  return (
    <Link
      href={entryHref(role, area)}
      aria-current={current ? "page" : undefined}
      className={`relative flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-[11px] transition-colors ${
        current ? "font-bold text-accent" : "text-muted"
      }`}
    >
      <span className="relative">
        <NavGlyph icon={area.icon} className="h-[22px] w-[22px]" />
        <CountBadge counts={counts} href={area.href} className="absolute -end-2.5 -top-1.5 min-w-4 rounded-full bg-accent px-1 text-center text-[10px] font-bold leading-4 text-accent-ink" />
      </span>
      {area.short}
    </Link>
  );
}

/** الشارةُ تنتظر عددها وحدها — فلا ينتظره رسمُ الصفحة. */
export function CountBadge({ counts, href, className }: { counts?: Promise<ShellCounts>; href: string; className: string }) {
  if (!counts) return null;
  if (href !== "/attention" && href !== "/documents") {
    return (
      <Suspense fallback={null}>
        <AreaDot counts={counts} href={href} frame={className.includes("frame")} className={className} />
      </Suspense>
    );
  }
  return (
    <Suspense fallback={null}>
      <CountBadgeValue counts={counts} href={href} className={className} />
    </Suspense>
  );
}

/**
 * كم بنداً مما ينتظر قراراً يقع في هذه المساحة — عددٌ لا نقطة (أحمد، ٢٣ أكتوبر ٢٠٢٦):
 * النقطةُ تقول «شيءٌ هنا» ولا تقول أهو بندٌ أم سبعة. والعددُ من بنود «يحتاج قرارك» نفسها.
 */
function AreaDot({ counts, href, frame, className }: { counts: Promise<ShellCounts>; href: string; /** على الإطار الزيتيّ — لونُ إبرازه الكريميّ. */ frame: boolean; /** موضعُ الشارة على أيقونة شريط الجوّال */ className: string }) {
  const n = use(counts).areas?.[href] ?? 0;
  if (n === 0) return null;
  /* نصُّ الإطار على مسحة ٢٠٪ من الكريميّ — كان الكريميُّ على مسحته ‎3.54:1‎ (axe، ٥ ديسمبر ٢٠٢٦)؛ يقيسه `contrast-guards` */
  return (
    <span
      className={`nums nums-count ${frame ? "min-w-5 shrink-0 rounded-full bg-frame-accent/20 px-1.5 text-center text-[11px] font-bold leading-5 text-frame-ink" : className}`}
      data-tip={`فيها ${n} مما يحتاج قرارك`}
      aria-label={`فيها ${n} مما يحتاج قرارك`}
    >
      {n}
    </span>
  );
}

/** عددُ بنود «يحتاج قرارك» التي تفتح هذا اللسان — ينتظر وحده ولا ينتظره رسمُ الألسنة. */
function TabCount({ href }: { href: string }) {
  const counts = useShellCounts();
  if (!counts) return null;
  return (
    <Suspense fallback={null}>
      <TabCountValue counts={counts} href={href} />
    </Suspense>
  );
}

function TabCountValue({ counts, href }: { counts: Promise<ShellCounts>; href: string }) {
  const n = use(counts).tabs?.[href] ?? 0;
  if (n === 0) return null;
  return (
    <span
      className="nums nums-count ms-1.5 min-w-5 rounded-full bg-warn-bg px-1.5 text-center text-[11px] font-bold leading-5 text-warn"
      data-tip={`فيها ${n} مما يحتاج قرارك`}
      aria-label={`فيها ${n} مما يحتاج قرارك`}
    >
      {n}
    </span>
  );
}

function CountBadgeValue({ counts, href, className }: { counts: Promise<ShellCounts>; href: string; className: string }) {
  const c = use(counts);
  const n = href === "/attention" ? c.pending : c.documents;
  /*
    شارةُ أيقونة التطبيق المثبَّت (Badging API) بعدد «يحتاج قرارك» — يُرى على
    الشاشة الرئيسيّة للهاتف بلا فتح التطبيق. والمتصفّحُ الذي لا يعرفها يتجاهل.
  */
  useEffect(() => {
    if (href !== "/attention" || n === null || !("setAppBadge" in navigator)) return;
    const done = n > 0 ? navigator.setAppBadge(n) : navigator.clearAppBadge();
    done.catch(() => { /* غيرُ مثبَّتٍ أو بلا إذن — لا شارة */ });
  }, [href, n]);
  if (n === 0) return null;
  return (
    <span className={`nums nums-count ${className}`} aria-label={n === null ? "تعذّر العد" : `${n} بانتظارك`}>
      {n === null ? "؟" : n}
    </span>
  );
}

/**
 * زرُّ الالتقاط — أكثرُ فعلٍ يتكرّر في النظام.
 *
 * يفتح الكاميرا على الجوّال (ومنتقي الملفّات على الحاسوب) **من حيث أنت**،
 * ثمّ ينقل الملفّ إلى قارئ المستندات. كان زرّاً ينقلك إلى صفحة الرفع
 * لتضغط زرّاً ثانياً فيها.
 */
export function CaptureButton({ role, variant }: { role: Role; variant: "frame" | "fab" | "bar" | "file" }) {
  const router = useRouter();
  const ref = useRef<HTMLInputElement>(null);
  if (!can(role, "document:upload")) return null;

  function onFiles(files: FileList | null) {
    if (!files?.length) return;
    const n = queueCapture(files);
    if (n === 0) {
      toast({ tone: "warn", title: "الملفات المقبولة: PDF أو صور فقط.", body: "اختر فاتورة أو إيصالاً أو كشفاً بإحدى هاتين الصيغتين." });
      return;
    }
    router.push("/upload");
  }

  const input = (
    <input
      ref={ref}
      aria-label="اختر مستنداً أو صوّره"
      type="file"
      multiple
      accept="image/*,application/pdf,.pdf"
      capture={variant === "fab" ? "environment" : undefined}
      className="sr-only"
      tabIndex={-1}
      onChange={(e) => {
        onFiles(e.target.files);
        e.target.value = "";
      }}
    />
  );

  if (variant === "fab") {
    return (
      <>
        {input}
        <button
          type="button"
          onClick={() => ref.current?.click()}
          aria-label="صوّر مستنداً بالكاميرا"
          className="-mt-5 grid h-14 w-14 place-items-center rounded-2xl bg-accent text-accent-ink shadow-lifted ring-4 ring-surface transition-transform active:scale-95"
        >
          <Camera className="h-6 w-6" strokeWidth={2} aria-hidden />
        </button>
      </>
    );
  }

  if (variant === "file") {
    return (
      <>
        {input}
        <button
          type="button"
          onClick={() => ref.current?.click()}
          className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-accent-line bg-accent-soft px-4 text-start text-sm font-bold text-accent"
        >
          <FolderOpen className="h-5 w-5 shrink-0" strokeWidth={2} aria-hidden />
          <span className="min-w-0">
            <T s="ارفع ملفاً من جهازك{0}" a={[<span key="0" className="block text-[11px] font-medium text-ink-soft">PDF أو صور محفوظة، وزر الوسط للكاميرا</span>]} /></span>
        </button>
      </>
    );
  }

  if (variant === "bar") {
    return (
      <>
        {input}
        <button
          type="button"
          onClick={() => ref.current?.click()}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-accent px-3 text-[13px] font-bold text-accent-ink shadow-xs transition-colors hover:bg-accent-strong"
        >
          <T s="{0}ارفع مستنداً" a={[<Upload key="0" className="h-4 w-4" strokeWidth={2} aria-hidden />]} /></button>
      </>
    );
  }

  return (
    <>
      {input}
      <button
        type="button"
        onClick={() => ref.current?.click()}
        className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-frame-accent text-[13px] font-bold text-frame transition-[filter] hover:brightness-110"
      >
        <T s="{0}ارفع مستنداً{1}" a={[<Plus key="0" className="h-4 w-4" strokeWidth={2.5} aria-hidden />, <Kbd key="1" tone="inherit">U</Kbd>]} /></button>
    </>
  );
}

/** يفتح منتقي الالتقاط من اختصار لوحة المفاتيح — أوّلُ زرٍّ ظاهرٍ منه. */
export function triggerCapture() {
  const input = document.querySelector<HTMLInputElement>('input[type="file"][accept^="image/*"]');
  input?.click();
}
