"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import { activeArea, activeChild, entryHref, groupedAreas, homeHref, visibleAccountLinks, visibleChildren, type NavGroup } from "@/lib/nav";
import type { Role } from "@/lib/permissions";
import { openCommandPalette } from "@/lib/ui-events";
import { NavLink as Link } from "@/components/nav-link";
import { BrandMark, NavGlyph } from "@/components/icons";
import { CaptureButton, CountBadge, type ShellCounts } from "@/components/nav";
import { NotificationsBell } from "@/components/notifications";
import { LinkPending } from "@/components/ui-client";
import { Kbd } from "@/components/ui";
import { useScrolledTitle } from "@/components/topbar";
import { useShellPath } from "@/components/use-shell-path";
import { useMarker } from "./context";

const GROUP_NAME: Record<NavGroup, string> = { today: "اليوم", money: "المال", ops: "التشغيل" };

/**
 * «المكتب» — لا شريطَ جانبيّاً: ثلاثُ مجموعاتٍ في سطرٍ واحد، وكلٌّ تُفتح لوحاً فيه مساحاتُها وأعدادُها
 * وألسنتُها، فأيُّ صفحةٍ على ضغطتين. والعرضُ كلُّه للعمل.
 */
export function DeskBar({ role, counts, controls, account }: { role: Role; counts: Promise<ShellCounts>; controls: React.ReactNode; account: React.ReactNode }) {
  const pathname = useShellPath();
  const area = activeArea(pathname);
  const groups = groupedAreas(role);
  const [open, setOpen] = useState<NavGroup | null>(null);
  const [last, setLast] = useState<NavGroup>("today");
  const root = useRef<HTMLElement>(null);
  const scrolled = useScrolledTitle(pathname);
  const { box, at } = useMarker<HTMLDivElement>(`${pathname}|${groups.length}`);

  /* الانتقالُ يُغلق اللوح — أثناء الرسم لا في أثر */
  const [shownFor, setShownFor] = useState(pathname);
  if (shownFor !== pathname) {
    setShownFor(pathname);
    setOpen(null);
  }

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setOpen(null);
      root.current?.querySelector<HTMLElement>(`[data-group="${open}"]`)?.focus();
    }
    function onDown(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) setOpen(null);
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  function toggle(g: NavGroup) {
    setLast(g);
    setOpen((o) => (o === g ? null : g));
  }
  const shown = open ?? last;

  return (
    <header ref={root} className="topbar desk-bar no-print sticky top-0 z-30 pt-(--safe-top)">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-2 px-4 sm:px-6 lg:h-16">
        <Link href={homeHref(role)} className="flex shrink-0 items-center gap-3 lg:pe-5" aria-label="البداية">
          <span className="grid h-9 w-11 place-items-center rounded-[10px] bg-frame text-frame-accent"><BrandMark className="h-6 w-auto" /></span>
          <span className="hidden text-[15px] font-bold xl:block">ذا بوبليك هاوس</span>
        </Link>
        <p className="min-w-0 flex-1 truncate text-[16px] font-bold lg:hidden" aria-live="off">{scrolled ?? area?.label ?? "ذا بوبليك هاوس"}</p>

        <nav aria-label="التنقل الرئيسي" className="hidden lg:block">
          <div ref={box} className="relative flex items-center gap-1">
            {at && <span aria-hidden className="desk-mark absolute start-0 top-0 rounded-[10px] bg-sunken" style={{ width: at.w, height: at.h, insetInlineStart: "auto", left: 0, transform: `translateX(${at.x}px)` }} />}
            {groups.map((g) => {
              const here = area?.group === g.group;
              return (
                <button
                  key={g.group}
                  type="button"
                  data-group={g.group}
                  data-current={here ? "" : undefined}
                  aria-expanded={open === g.group}
                  aria-controls="desk-panel"
                  onClick={() => toggle(g.group)}
                  className={`relative flex h-10 items-center gap-1.5 rounded-[10px] px-3.5 text-[14px] transition-colors ${here || open === g.group ? "font-bold text-ink" : "text-ink-soft hover:text-ink"}`}
                >
                  {GROUP_NAME[g.group]}
                  {here && area && area.label !== GROUP_NAME[g.group] && <span className="font-medium text-muted">/ <span className="text-ink">{area.label}</span></span>}
                  <ChevronDown className={`h-3.5 w-3.5 text-muted transition-transform duration-200 ${open === g.group ? "rotate-180" : ""}`} strokeWidth={2.25} aria-hidden />
                </button>
              );
            })}
          </div>
        </nav>

        <div className="hidden flex-1 lg:block" />
        <button
          type="button"
          onClick={openCommandPalette}
          className="hidden h-10 w-56 items-center gap-2 rounded-[10px] bg-sunken px-3 text-start text-[13px] text-muted transition-colors hover:text-ink lg:flex xl:w-72"
        >
          <Search className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
          <span className="flex-1 truncate">ابحث أو انتقل</span>
          <Kbd>⌘K</Kbd>
        </button>
        <button type="button" onClick={openCommandPalette} aria-label="ابحث أو انتقل" className="grid h-11 w-11 place-items-center rounded-lg text-ink-soft lg:hidden">
          <Search className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden />
        </button>
        <NotificationsBell />
        <div className="hidden lg:block"><CaptureButton role={role} variant="bar" /></div>
      </div>

      {/* اللوحُ في مكانه دائماً، وينكشف من تحت السطر: `clip-path` و`transform` لا ارتفاعٌ يُقاس */}
      <div id="desk-panel" data-open={open ? "" : undefined} inert={!open} className="desk-panel absolute inset-x-0 top-full hidden lg:block">
        <div className="mx-auto max-w-[1600px] px-6 pb-5 pt-1">
          <div className="grid grid-cols-[minmax(0,1fr)_15rem] overflow-hidden rounded-2xl bg-overlay shadow-overlay">
            <div className="relative p-4">
              {groups.map((g) => (
                <ul key={g.group} hidden={shown !== g.group} className="desk-areas grid grid-cols-2 gap-1 xl:grid-cols-3" data-on={open === g.group ? "" : undefined}>
                  {g.areas.map((a) => {
                    const kids = visibleChildren(role, a);
                    const child = area?.href === a.href ? activeChild(pathname, a) : undefined;
                    return (
                      <li key={a.href} className={`rounded-xl p-3 transition-colors hover:bg-hover ${area?.href === a.href ? "bg-sunken" : ""}`}>
                        <Link href={entryHref(role, a)} className="flex items-start gap-3">
                          <NavGlyph icon={a.icon} className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2 text-[14.5px] font-bold">
                              {a.label}
                              <CountBadge counts={counts} href={a.href} className="desk-count" />
                              <LinkPending />
                            </span>
                            <span className="mt-0.5 block text-xs leading-relaxed text-muted">{a.question}</span>
                          </span>
                        </Link>
                        {kids.length > 0 && (
                          <p className="mt-2 flex flex-wrap gap-x-3.5 gap-y-1 ps-8 text-xs">
                            {kids.map((c) => (
                              <Link key={c.href} href={c.href} className={`py-0.5 hover:text-accent ${child?.href === c.href ? "font-bold text-accent" : "text-ink-soft"}`}>{c.label}</Link>
                            ))}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ))}
            </div>
            <div className="flex flex-col gap-4 bg-sunken/70 p-5">
              <ul className="space-y-0.5 text-[13px]">
                {visibleAccountLinks(role).map((l) => (
                  <li key={l.href}><Link href={l.href} className="flex items-center gap-2.5 rounded-lg py-1.5 text-ink-soft hover:text-ink"><NavGlyph icon={l.icon} className="h-4 w-4" />{l.label}</Link></li>
                ))}
              </ul>
              <div className="mt-auto">{controls}</div>
              {account}
            </div>
          </div>
        </div>
      </div>
      <div aria-hidden data-open={open ? "" : undefined} className="desk-scrim pointer-events-none fixed inset-0 -z-10 hidden lg:block" />
    </header>
  );
}
