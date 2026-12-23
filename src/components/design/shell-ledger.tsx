"use client";

import { Search } from "lucide-react";
import { activeArea, entryHref, groupedAreas, homeHref, visibleAccountLinks } from "@/lib/nav";
import type { Role } from "@/lib/permissions";
import { openCommandPalette } from "@/lib/ui-events";
import { NavLink as Link } from "@/components/nav-link";
import { BrandMark } from "@/components/icons";
import { CaptureButton, CountBadge, type ShellCounts } from "@/components/nav";
import { NotificationsBell } from "@/components/notifications";
import { LinkPending } from "@/components/ui-client";
import { Kbd } from "@/components/ui";
import { useScrolledTitle } from "@/components/topbar";
import { useShellPath } from "@/components/use-shell-path";
import { useMarker } from "./context";

/**
 * «الدفتر» — فهرسٌ على هامش الصفحة: أسماءٌ وأعدادها، وخطٌّ واحد يفصله، ومؤشّرٌ ينزلق على الخطّ نفسه.
 * لا أيقونات ولا خانات ملوّنة، ولا بحثَ ولا رفعَ هنا: كلٌّ منهما مرّةً واحدة في السطر العلويّ.
 */
export function LedgerIndex({ role, counts, footer }: { role: Role; counts: Promise<ShellCounts>; footer: React.ReactNode }) {
  const pathname = useShellPath();
  const area = activeArea(pathname);
  const { box, at } = useMarker<HTMLDivElement>(pathname);
  return (
    <nav className="flex h-full flex-col" aria-label="التنقل الرئيسي">
      <Link href={homeHref(role)} className="flex items-center gap-3 px-6 pb-7 pt-6">
        <BrandMark className="h-8 w-auto text-accent" />
        <span className="font-display text-[17px] font-bold leading-tight">ذا بوبليك هاوس</span>
      </Link>
      <div ref={box} className="frame-scroll relative min-h-0 flex-1 overflow-y-auto pb-4">
        {at && (
          <span
            aria-hidden
            className="ledger-mark absolute end-0 top-0 w-[3px] bg-accent"
            style={{ height: at.h - 14, transform: `translateY(${at.y + 7}px)` }}
          />
        )}
        {groupedAreas(role).map((g) => (
          <div key={g.group} className="mb-5">
            {g.label && <p className="px-6 pb-1 text-[11px] font-medium text-muted">{g.label}</p>}
            <ul>
              {g.areas.map((a) => {
                const on = area?.href === a.href;
                return (
                  <li key={a.href}>
                    <Link
                      href={entryHref(role, a)}
                      aria-current={on ? "page" : undefined}
                      data-current={on ? "" : undefined}
                      className={`flex h-[34px] items-center gap-2 pe-6 ps-6 text-[14.5px] transition-colors ${on ? "font-bold text-ink" : "text-ink-soft hover:text-ink"}`}
                    >
                      <span className="min-w-0 truncate">{a.label}</span>
                      <LinkPending />
                      <span aria-hidden className="ledger-leader" />
                      <CountBadge counts={counts} href={a.href} className="ledger-count" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        <ul>
          {visibleAccountLinks(role).map((l) => {
            const on = pathname === l.href;
            return (
              <li key={l.href}>
                <Link
                  href={l.href}
                  aria-current={on ? "page" : undefined}
                  data-current={on ? "" : undefined}
                  className={`flex h-[30px] items-center px-6 text-[12.5px] transition-colors ${on ? "font-bold text-ink" : "text-muted hover:text-ink"}`}
                >
                  {l.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
      <div className="px-5 pb-4 pt-3">{footer}</div>
    </nav>
  );
}

/** السطرُ العلويّ: بحثٌ واحد، وما وصل، والعرض، ورفعٌ واحد. وعنوانُ الصفحة يظهر فيه حين يغيب تحته. */
export function LedgerTopline({ role, controls }: { role: Role; controls: React.ReactNode }) {
  const pathname = useShellPath();
  const area = activeArea(pathname);
  const scrolled = useScrolledTitle(pathname);
  return (
    <header className="topbar no-print sticky top-0 z-20 bg-surface/94 pt-(--safe-top) backdrop-blur-md">
      <div className="flex h-14 items-center gap-2 px-4 sm:px-6 lg:h-[60px] lg:px-10">
        <Link href={homeHref(role)} className="lg:hidden" aria-label="البداية"><BrandMark className="h-7 w-auto text-accent" /></Link>
        <p className="min-w-0 flex-1 truncate font-display text-[17px] font-bold lg:hidden" aria-live="off">{scrolled ?? area?.label ?? "ذا بوبليك هاوس"}</p>
        <button
          type="button"
          onClick={openCommandPalette}
          className="hidden h-9 min-w-0 flex-1 items-center gap-2.5 text-start text-[13px] text-muted transition-colors hover:text-ink lg:flex"
        >
          <Search className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
          {scrolled ? <span key="t" className="truncate font-display text-base font-bold text-ink animate-fade">{scrolled}</span> : <span className="truncate">ابحث عن مورّد أو فاتورة أو مبلغ</span>}
          <Kbd>⌘K</Kbd>
        </button>
        <button type="button" onClick={openCommandPalette} aria-label="ابحث أو انتقل" className="grid h-11 w-11 place-items-center rounded-lg text-ink-soft lg:hidden">
          <Search className="h-[18px] w-[18px]" strokeWidth={1.9} aria-hidden />
        </button>
        <NotificationsBell />
        <div className="hidden lg:block">{controls}</div>
        <div className="ms-2 hidden lg:block"><CaptureButton role={role} variant="bar" /></div>
      </div>
    </header>
  );
}
