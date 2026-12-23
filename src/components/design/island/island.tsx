"use client";

import { AnimatePresence, motion } from "motion/react";
import { Suspense, useEffect, useRef, useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import { BrandMark, NavGlyph } from "@/components/icons";
import { Money } from "@/components/money";
import { CaptureButton, CountBadge, type ShellCounts } from "@/components/nav";
import { NavLink as Link } from "@/components/nav-link";
import { NotificationsBell } from "@/components/notifications";
import { useScrolledTitle } from "@/components/topbar";
import { Kbd } from "@/components/ui";
import { useShellPath } from "@/components/use-shell-path";
import { activeArea, activeChild, homeHref, visibleAccountLinks, visibleChildren } from "@/lib/nav";
import type { Role } from "@/lib/permissions";
import { openCommandPalette } from "@/lib/ui-events";
import { MomentView, useMoment } from "../moments";
import { Beam, useNavigating } from "./beam";
import { Calm } from "./calm";
import { Dock } from "./dock";
import { useHeroAnswer } from "./hero";

/**
 * «الجزيرة» — جسمٌ واحد أعلى الشاشة يتغيّر شكلُه بما يلزم: أين أنت، والبحثُ والإشعاراتُ والرفعُ في موضعٍ
 * ثابت؛ تُضغط فتكبر إلى ألسنة المساحة وضبطِها؛ تنزل في الصفحة فتحمل جوابَها معك؛ وحين يُنجَز شيءٌ
 * تعرضه وتعود. الفكرةُ من Dynamic Island في Cult UI (`THIRD-PARTY.md`).
 */
export function IslandShell({ role, counts, controls, account }: { role: Role; counts: Promise<ShellCounts>; controls: React.ReactNode; account: React.ReactNode }) {
  return (
    <Calm>
      <Suspense fallback={<div className="h-(--app-header) lg:h-0" />}>
        <Island role={role} counts={counts} controls={controls} account={account} />
      </Suspense>
      <Dock role={role} counts={counts} />
    </Calm>
  );
}

function Island({ role, counts, controls, account }: { role: Role; counts: Promise<ShellCounts>; controls: React.ReactNode; account: React.ReactNode }) {
  const path = useShellPath();
  const area = activeArea(path);
  const title = useScrolledTitle(path);
  const answer = useHeroAnswer();
  const now = useMoment();
  const busy = useNavigating();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);

  /* الانتقالُ يُغلقها — أثناء الرسم لا في أثر */
  const [shownFor, setShownFor] = useState(path);
  if (shownFor !== path) {
    setShownFor(path);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setOpen(false);
      root.current?.querySelector<HTMLElement>("[data-isle-toggle]")?.focus();
    }
    function onDown(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  /* الإشعارُ ينزل تحت لحظة الإنجاز. سمةٌ على الجذر لا `:has()` عليه: تلك تعيد حساب أنماط الصفحة كلِّها مع كلّ عنصرٍ يُضاف */
  const celebrating = now !== null;
  useEffect(() => {
    document.documentElement.toggleAttribute("data-isle-moment", celebrating);
    return () => document.documentElement.removeAttribute("data-isle-moment");
  }, [celebrating]);

  const away = answer !== null || title !== null;
  const label = answer?.label ?? title ?? area?.label ?? "ذا بوبليك هاوس";
  const face = `${label}|${answer ? answer.minor : ""}`;

  return (
    <header className="topbar isle-bar no-print pointer-events-none sticky top-0 z-40 h-(--app-header) pt-(--safe-top) lg:h-0 lg:pt-0">
      <div className="isle-fade" aria-hidden data-on={away || undefined} />
      <div className="relative flex justify-center px-3 pt-2 lg:pt-3">
        <Beam on={busy} radius={27} className="pointer-events-auto max-w-full max-lg:w-full">
          <motion.div ref={root} layout data-moment={now ? "" : undefined} className="isle relative overflow-hidden" style={{ borderRadius: 27 }}>
            <motion.div layout="position" className={now ? "hidden" : "flex h-[54px] items-center gap-1 pe-1.5 ps-2"}>
              <Link href={homeHref(role)} aria-label="البداية" className="grid h-10 w-11 shrink-0 place-items-center rounded-full text-(--isle-lead) transition-colors hover:bg-(--isle-lit)"><BrandMark className="h-6 w-auto" /></Link>
              <button
                type="button"
                data-isle-toggle=""
                aria-expanded={open}
                aria-controls="isle-deck"
                onClick={() => setOpen((o) => !o)}
                className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-full ps-3 pe-2.5 text-start text-[14px] font-bold transition-colors hover:bg-(--isle-lit) lg:min-w-40"
              >
                {/* دخولٌ بلا خروج: خروجُ `popLayout` يزرع ورقةَ أنماطٍ في كلّ انتقال فيُعاد حساب أنماط الصفحة كلِّها */}
                <motion.span key={face} initial={{ opacity: 0, y: away ? 14 : -14 }} animate={{ opacity: 1, y: 0 }} className="flex min-w-0 flex-1 items-center gap-2.5">
                  {!away && area && <NavGlyph icon={area.icon} className="h-[18px] w-[18px] shrink-0 text-(--isle-lead)" />}
                  <span className={`truncate ${answer ? "text-xs font-medium text-(--isle-soft)" : ""}`}>{label}</span>
                  {answer && <span className="text-[16px]"><Money minor={answer.minor} /></span>}
                </motion.span>
                <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-(--isle-soft) transition-transform duration-200 ${open ? "rotate-180" : ""}`} strokeWidth={2.25} aria-hidden />
              </button>
              <div className="isle-tools flex shrink-0 items-center gap-0.5">
                <button type="button" onClick={openCommandPalette} aria-label="ابحث أو انتقل" data-tip="ابحث أو انتقل (⌘K)" className="grid h-10 w-10 place-items-center"><Search className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden /></button>
                <NotificationsBell />
                <div className="isle-upload hidden lg:block"><CaptureButton role={role} variant="bar" /></div>
              </div>
            </motion.div>

            {now && (
              <motion.div key={now.n} layout="position" aria-hidden initial={{ opacity: 0 }} animate={{ opacity: now.leaving ? 0 : 1 }} className="moment moment-card isle-moment max-w-[calc(100vw-1.5rem)] px-7 py-5">
                <MomentView m={now.m} />
              </motion.div>
            )}

            <AnimatePresence initial={false}>
              {open && !now && (
                <motion.div
                  key="deck"
                  id="isle-deck"
                  layout="position"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1, transition: { delay: 0.09, duration: 0.18 } }}
                  exit={{ opacity: 0, transition: { duration: 0.07 } }}
                  className="isle-deck w-[min(35rem,calc(100vw-1.5rem))] px-3 pb-3"
                >
                  <Deck role={role} path={path} counts={counts} controls={controls} account={account} />
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        </Beam>
      </div>
    </header>
  );
}

/** ما في الجزيرة حين تكبر: سؤالُ المساحة وألسنتُها، والبحثُ، وما هو لصاحب الجهاز. */
function Deck({ role, path, counts, controls, account }: { role: Role; path: string; counts: Promise<ShellCounts>; controls: React.ReactNode; account: React.ReactNode }) {
  const area = activeArea(path);
  const kids = area ? visibleChildren(role, area) : [];
  const child = area ? activeChild(path, area) : undefined;
  return (
    <>
      {area && (
        <div className="px-3 pb-3 pt-1">
          <p className="flex items-center gap-2 text-[13px] leading-relaxed text-(--isle-soft)">{area.question}<CountBadge counts={counts} href={area.href} className="dock-count" /></p>
          {kids.length > 1 && (
            <p className="mt-2.5 flex flex-wrap gap-1.5">
              {kids.map((c) => (
                <Link key={c.href} href={c.href} aria-current={child?.href === c.href ? "page" : undefined} className={`inline-flex min-h-11 items-center rounded-full px-3.5 text-[13px] transition-colors lg:min-h-8 ${child?.href === c.href ? "bg-(--isle-lead) font-bold text-(--isle)" : "bg-(--isle-lit) text-(--isle-ink) hover:bg-(--isle-line)"}`}>{c.label}</Link>
              ))}
            </p>
          )}
        </div>
      )}
      <button type="button" onClick={openCommandPalette} className="flex h-12 w-full items-center gap-2.5 rounded-[18px] bg-(--isle-lit) px-4 text-start text-[13.5px] text-(--isle-soft) transition-colors hover:text-(--isle-ink)">
        <Search className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden /><span className="flex-1">ابحث عن مورّد أو فاتورة أو مبلغ، أو انتقل</span><span className="hidden lg:inline"><Kbd>⌘K</Kbd></span>
      </button>
      <div className="mt-2 flex flex-wrap items-center gap-x-1 gap-y-2 px-1">
        {visibleAccountLinks(role).map((l) => (
          <Link key={l.href} href={l.href} className="inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-[12.5px] text-(--isle-soft) transition-colors hover:bg-(--isle-lit) hover:text-(--isle-ink)"><NavGlyph icon={l.icon} className="h-4 w-4" />{l.label}</Link>
        ))}
        <span className="ms-auto">{controls}</span>
      </div>
      <div className="mt-2 border-t border-(--isle-line) px-2 pt-3">{account}</div>
    </>
  );
}
