"use client";

import { LayoutGrid, Search } from "lucide-react";
import { activeArea, entryHref, homeHref, visibleAreas } from "@/lib/nav";
import type { Role } from "@/lib/permissions";
import { openCommandPalette } from "@/lib/ui-events";
import { NavLink as Link } from "@/components/nav-link";
import { BrandMark } from "@/components/icons";
import { CaptureButton, CountBadge, type ShellCounts } from "@/components/nav";
import { NotificationsBell } from "@/components/notifications";
import { ScrollStrip } from "@/components/scroll-x";
import { useScrolledTitle } from "@/components/topbar";
import { useShellPath } from "@/components/use-shell-path";
import { useMarker } from "./context";

/**
 * «المجرى» — المساحاتُ كلُّها على خطٍّ واحد، وموضعُك عقدةٌ تنزلق عليه. والعلامةُ تفتح «نظرة شاملة»:
 * المساحاتُ بحالها الآن، والضغطةُ تقترب من إحداها.
 */
export function StreamBar({ role, counts, controls }: { role: Role; counts: Promise<ShellCounts>; controls: React.ReactNode }) {
  const pathname = useShellPath();
  const area = activeArea(pathname);
  const scrolled = useScrolledTitle(pathname);
  const { box, at } = useMarker<HTMLDivElement>(pathname);
  const over = pathname === "/overview";
  return (
    <header className="topbar stream-bar no-print sticky top-0 z-30 bg-surface/92 pt-(--safe-top) backdrop-blur-md">
      <div className="flex h-14 items-center gap-2 px-4 sm:px-6 lg:h-[60px] lg:gap-3 lg:px-8">
        <Link href={homeHref(role)} className="lg:hidden" aria-label="البداية"><BrandMark className="h-7 w-auto text-accent" /></Link>
        <Link
          href="/overview"
          aria-current={over ? "page" : undefined}
          className={`hidden h-10 shrink-0 items-center gap-2.5 rounded-full pe-4 ps-3 text-[13px] font-bold transition-colors lg:flex ${over ? "bg-accent text-accent-ink" : "bg-sunken text-ink hover:bg-hover"}`}
        >
          <BrandMark className="h-6 w-auto" />
          <LayoutGrid className="h-4 w-4" strokeWidth={2} aria-hidden />
          <span className="hidden min-[1380px]:inline">نظرة شاملة</span>
          <span className="sr-only min-[1380px]:hidden">نظرة شاملة</span>
        </Link>
        <p className="min-w-0 flex-1 truncate text-[16px] font-bold lg:hidden" aria-live="off">{scrolled ?? area?.label ?? "ذا بوبليك هاوس"}</p>
        <Link href="/overview" aria-label="نظرة شاملة" className="grid h-11 w-11 place-items-center rounded-lg text-ink-soft lg:hidden"><LayoutGrid className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden /></Link>

        <ScrollStrip aria-label="التنقل الرئيسي" className="hidden min-w-0 flex-1 self-stretch overflow-x-auto lg:block">
          <div ref={box} className="relative flex h-full min-w-max items-stretch justify-between gap-1">
            <span aria-hidden className="absolute inset-x-0 bottom-0 h-px bg-line" />
            {at && <span aria-hidden className="stream-mark absolute bottom-0 left-0 h-[3px] w-px origin-left bg-accent" style={{ transform: `translateX(${at.x + 10}px) scaleX(${Math.max(8, at.w - 20)})` }} />}
            {visibleAreas(role).map((a) => {
              const on = area?.href === a.href;
              return (
                <Link
                  key={a.href}
                  href={entryHref(role, a)}
                  aria-current={on ? "page" : undefined}
                  data-current={on ? "" : undefined}
                  className={`relative flex items-center gap-1.5 whitespace-nowrap px-2.5 text-[13.5px] transition-colors ${on ? "font-bold text-ink" : "text-ink-soft hover:text-ink"}`}
                >
                  {a.short}
                  <CountBadge counts={counts} href={a.href} className="stream-count" />
                </Link>
              );
            })}
          </div>
        </ScrollStrip>

        <button type="button" onClick={openCommandPalette} aria-label="ابحث أو انتقل" data-tip="ابحث أو انتقل (⌘K)" className="grid h-11 w-11 place-items-center rounded-full text-ink-soft transition-colors hover:bg-hover hover:text-ink lg:h-10 lg:w-10">
          <Search className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden />
        </button>
        <NotificationsBell />
        <div className="hidden lg:block">{controls}</div>
        <div className="stream-upload hidden lg:block"><CaptureButton role={role} variant="bar" /></div>
      </div>
    </header>
  );
}
