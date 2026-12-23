"use client";

import { useEffect, useRef } from "react";
import { calmMotion } from "@/lib/motion/springs";

/** صفٌّ أفقيّ يُجلب مختارُه إلى أوّله حين يتغيّر — داخل صندوقه وحده، فلا تقفز الصفحة. */
export function RailScroll({ current, label, children }: { current: string; label: string; children: React.ReactNode }) {
  const ref = useRef<HTMLOListElement>(null);
  const first = useRef(true);
  useEffect(() => {
    const box = ref.current;
    const el = box?.querySelector<HTMLElement>(`[data-rail="${CSS.escape(current)}"]`);
    if (box && el) {
      const b = box.getBoundingClientRect();
      const e = el.getBoundingClientRect();
      const dx = getComputedStyle(box).direction === "rtl" ? e.right - b.right : e.left - b.left;
      box.scrollBy({ left: dx, behavior: first.current || calmMotion() ? "auto" : "smooth" });
    }
    first.current = false;
  }, [current]);
  return <ol ref={ref} aria-label={label} className="mt-5 flex snap-x gap-3 overflow-x-auto overscroll-x-contain pb-3 pt-1">{children}</ol>;
}
