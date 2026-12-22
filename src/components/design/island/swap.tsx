"use client";

import { motion } from "motion/react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { slideFrom } from "@/lib/motion/springs";
import { Calm, SPRINGS } from "./calm";

export interface SwapPane { id: string; label: string; node: React.ReactNode }

/**
 * وجهان لجوابٍ واحد في موضعٍ واحد: الضوءُ ينزلق إلى اللسان المختار، والوجهُ يدخل من جهته ويخرج الآخرُ إلى
 * جهته (الأصلُ Direction Aware Tabs من Cult UI). وإن اختلف طولاهما انزلق ما تحتهما إلى موضعه
 * ولم يقفز.
 */
export function Swap({ panes, label, className = "" }: { panes: readonly SwapPane[]; label: string; className?: string }) {
  const id = useId();
  const [at, setAt] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const tall = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const now = el.offsetHeight;
    const dy = tall.current === null ? 0 : tall.current - now;
    tall.current = now;
    for (let s = el.nextElementSibling; s; s = s.nextElementSibling) slideFrom(s, dy);
  }, [at]);
  if (panes.length === 1) return <div className={className}>{panes[0].node}</div>;
  return (
    <Calm>
      <div ref={root} className={`min-w-0 ${className}`}>
        <div
          role="tablist"
          aria-label={label}
          className="swap-tabs mx-auto flex w-fit max-w-full gap-0.5 rounded-full p-1"
          onKeyDown={(e) => {
            const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
            const d = e.key === (rtl ? "ArrowLeft" : "ArrowRight") ? 1 : e.key === (rtl ? "ArrowRight" : "ArrowLeft") ? -1 : 0;
            if (d === 0) return;
            e.preventDefault();
            const next = (at + d + panes.length) % panes.length;
            setAt(next);
            e.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")[next]?.focus();
          }}
        >
          {panes.map((p, i) => (
            <button key={p.id} type="button" role="tab" id={`${id}-${p.id}`} aria-selected={i === at} aria-controls={`${id}-${p.id}-p`} tabIndex={i === at ? 0 : -1} onClick={() => setAt(i)} className={`relative min-h-11 rounded-full px-4 text-[13px] transition-colors lg:min-h-9 ${i === at ? "font-bold text-ink" : "text-ink-soft hover:text-ink"}`}>
              {i === at && <motion.span layoutId={`${id}-on`} transition={SPRINGS.panel} className="absolute inset-0 rounded-full bg-raised shadow-raised" aria-hidden />}
              <span className="relative">{p.label}</span>
            </button>
          ))}
        </div>
        <div className="relative mt-6 overflow-x-clip">
          {panes.map((p, i) => (
            <div key={p.id} role="tabpanel" id={`${id}-${p.id}-p`} aria-labelledby={`${id}-${p.id}`} inert={i !== at} data-on={i === at || undefined} className="swap-pane min-w-0" style={{ "--side": Math.sign(i - at) } as React.CSSProperties}>{p.node}</div>
          ))}
        </div>
      </div>
    </Calm>
  );
}
