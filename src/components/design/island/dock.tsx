"use client";

import { motion, useMotionValue, useSpring, useTransform, type MotionValue } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { NavLink as Link } from "@/components/nav-link";
import { NavGlyph } from "@/components/icons";
import { CountBadge, type ShellCounts } from "@/components/nav";
import { useShellPath } from "@/components/use-shell-path";
import { activeArea, entryHref, groupedAreas, type NavArea } from "@/lib/nav";
import type { Role } from "@/lib/permissions";
import { SPRINGS, useCalm } from "./calm";

const REACH = 130;

/**
 * الرصيف — المساحاتُ كلُّها أسفلَ الشاشة بأسمائها وأعدادها: ضغطةٌ واحدة لأيّها. ما تحت الفأرة يكبر وجاراه
 * معه، وضوءٌ واحد ينزلق إلى مساحتك. وحين تنزل في الصفحة تنطوي الأسماءُ فلا يأخذ من القراءة، وتعود حين تصعد.
 */
export function Dock({ role, counts }: { role: Role; counts: Promise<ShellCounts> }) {
  const area = activeArea(useShellPath());
  const x = useMotionValue(Infinity);
  const calm = useCalm();
  const slim = useSlim();
  return (
    <nav aria-label="التنقل الرئيسي" className="no-print pointer-events-none fixed inset-x-0 bottom-3.5 z-30 hidden justify-center lg:flex">
      <div className="dock-fade" aria-hidden />
      <div
        className="dock pointer-events-auto relative flex items-end gap-1 rounded-[24px] p-1.5"
        data-slim={slim || undefined}
        onPointerMove={(e) => { if (e.pointerType === "mouse" && !calm) x.set(e.clientX); }}
        onPointerLeave={() => x.set(Infinity)}
      >
        {groupedAreas(role).map((g, i) => (
          <ul key={g.group} className={`flex items-end gap-0.5 ${i > 0 ? "border-s border-(--isle-line) ps-1" : ""}`}>
            {g.areas.map((a) => <Item key={a.href} area={a} href={entryHref(role, a)} on={area?.href === a.href} counts={counts} x={x} />)}
          </ul>
        ))}
      </div>
    </nav>
  );
}

function Item({ area, href, on, counts, x }: { area: NavArea; href: string; on: boolean; counts: Promise<ShellCounts>; x: MotionValue<number> }) {
  const ref = useRef<HTMLLIElement>(null);
  const away = useTransform(x, (v) => {
    if (!Number.isFinite(v)) return REACH;
    const b = ref.current?.getBoundingClientRect();
    return b ? v - b.x - b.width / 2 : REACH;
  });
  const near = useSpring(useTransform(away, [-REACH, 0, REACH], [0, 1, 0]), { stiffness: 320, damping: 30, mass: 0.35 });
  const scale = useTransform(near, [0, 1], [1, 1.5]);
  const lift = useTransform(near, [0, 1], [0, -4]);
  return (
    <li ref={ref} className="relative w-16">
      {on && <motion.span layoutId="dock-on" transition={SPRINGS.panel} className="absolute inset-0 rounded-[18px] bg-(--isle-lit)" aria-hidden />}
      <Link href={href} aria-current={on ? "page" : undefined} className={`dock-link relative flex flex-col items-center rounded-[18px] px-1 pb-1.5 pt-2 text-[11px] leading-4 ${on ? "font-bold text-(--isle-ink)" : "text-(--isle-soft) hover:text-(--isle-ink)"}`}>
        <motion.span style={{ scale, y: lift }} className="relative origin-bottom">
          <NavGlyph icon={area.icon} className="h-[21px] w-[21px]" />
          <CountBadge counts={counts} href={area.href} className="dock-count absolute -end-3 -top-1.5" />
        </motion.span>
        <span className="dock-name"><span className="block overflow-hidden whitespace-nowrap">{area.short}</span></span>
      </Link>
    </li>
  );
}

/** أيُطوى الرصيف؟ — نعم وأنت تنزل، ولا وأنت تصعد أو في أوّل الصفحة أو آخرها. */
function useSlim(): boolean {
  const [slim, setSlim] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    function onScroll() {
      const y = window.scrollY;
      const end = y + window.innerHeight > document.documentElement.scrollHeight - 80;
      if (y < 120 || end) setSlim(false);
      else if (Math.abs(y - last) > 12) setSlim(y > last);
      if (Math.abs(y - last) > 12 || y < 120) last = y;
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return slim;
}
