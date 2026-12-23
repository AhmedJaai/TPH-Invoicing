"use client";

import { useCallback, useRef } from "react";

/**
 * سحبُ الإصبع أو المؤشّر على رسمٍ — يُرجع موضعَه كسراً من بداية القراءة (٠ أوّلُ الرسم)، في الاتّجاهين.
 * على اللمس لا يخطف التمريرَ العموديّ (`touch-action: pan-y`)، وعلى لوحة المفاتيح أسهمٌ وHome وEnd.
 */
export function useScrub({ onMove, onLeave, onStep, onEdge }: {
  onMove: (fraction: number) => void;
  onLeave?: () => void;
  /** خطوةٌ إلى الأمام (١) أو الخلف (−١) بزمن الرسم لا باتّجاه الشاشة. */
  onStep: (dir: 1 | -1) => void;
  onEdge?: (edge: "start" | "end") => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const held = useRef(false);
  const read = useCallback((clientX: number) => {
    const el = ref.current;
    if (!el) return 0;
    const r = el.getBoundingClientRect();
    const f = getComputedStyle(el).direction === "rtl" ? (r.right - clientX) / r.width : (clientX - r.left) / r.width;
    return Math.min(1, Math.max(0, f));
  }, []);
  return {
    ref,
    handlers: {
      onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
        held.current = true;
        if (e.pointerType !== "mouse") e.currentTarget.setPointerCapture(e.pointerId);
        onMove(read(e.clientX));
      },
      onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.pointerType === "mouse" || held.current) onMove(read(e.clientX));
      },
      onPointerUp: () => { held.current = false; },
      onPointerCancel: () => { held.current = false; onLeave?.(); },
      onPointerLeave: (e: React.PointerEvent<HTMLDivElement>) => {
        held.current = false;
        if (e.pointerType === "mouse") onLeave?.();
      },
      onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
        const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
        const step = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1
          : e.key === "ArrowRight" ? (rtl ? -1 : 1) : e.key === "ArrowLeft" ? (rtl ? 1 : -1) : null;
        if (step !== null) { e.preventDefault(); onStep(step); }
        else if (e.key === "Home" || e.key === "End") { e.preventDefault(); onEdge?.(e.key === "Home" ? "start" : "end"); }
        else if (e.key === "Escape") onLeave?.();
      },
    },
  };
}
