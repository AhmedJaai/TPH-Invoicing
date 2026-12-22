"use client";

import { useEffect } from "react";

const NEAR = 260;

/**
 * ضوءُ المؤشّر على حوافّ الألواح: ما قرُب منه يضيء طرفُه الأقرب، فتُحسّ الألواحُ أجساماً لا صوراً (الأصلُ
 * Spotlight Card من React Bits). مستمعٌ واحد للصفحة كلّها، ويكتب موضعَين لا غير؛ ولا يعمل على اللمس.
 */
export function PanelGlow() {
  useEffect(() => {
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    let raf = 0;
    let x = 0;
    let y = 0;
    let lit = new Set<HTMLElement>();
    function paint() {
      raf = 0;
      const next = new Set<HTMLElement>();
      document.querySelectorAll<HTMLElement>("#main :is(.bench-panel, .isle-card)").forEach((el) => {
        const b = el.getBoundingClientRect();
        const dx = Math.max(b.left - x, 0, x - b.right);
        const dy = Math.max(b.top - y, 0, y - b.bottom);
        const far = Math.hypot(dx, dy);
        if (far > NEAR) return;
        next.add(el);
        el.style.setProperty("--gx", `${Math.round(x - b.left)}px`);
        el.style.setProperty("--gy", `${Math.round(y - b.top)}px`);
        el.style.setProperty("--glow", (1 - far / NEAR).toFixed(2));
      });
      for (const el of lit) if (!next.has(el)) el.style.setProperty("--glow", "0");
      lit = next;
    }
    function onMove(e: PointerEvent) {
      x = e.clientX;
      y = e.clientY;
      if (!raf) raf = requestAnimationFrame(paint);
    }
    function off() {
      for (const el of lit) el.style.setProperty("--glow", "0");
      lit = new Set();
    }
    window.addEventListener("pointermove", onMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", off);
    return () => {
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", off);
      if (raf) cancelAnimationFrame(raf);
      off();
    };
  }, []);
  return null;
}
