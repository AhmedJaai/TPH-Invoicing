"use client";

import { useEffect } from "react";
import { slideFrom } from "@/lib/motion/springs";

const ROWS = ".data-table > tbody > tr:not(.row-host)";
/** أبعدُ ما ينزلقه صفّ — ما وراءه يدخل من طرف الشاشة لا من آخر الجدول. */
const REACH = 260;

/**
 * الصفوفُ تنتقل إلى مواضعها عند الترتيب والبحث وعند تمدّد سطرٍ بينها، فتُتابع العينُ الصفَّ ولا تبحث
 * عنه من جديد. يُقاس قبل الضغطة ويُقارَن بعد التغيّر، ولا يُحرَّك إلّا ما يُرى.
 */
export function RowMotion() {
  useEffect(() => {
    const root = document.getElementById("app-content");
    if (!root) return;
    let before = new Map<HTMLElement, number>();
    let taken = 0;
    const visible = () => {
      const out = new Map<HTMLElement, number>();
      for (const tr of root.querySelectorAll<HTMLElement>(ROWS)) {
        const r = tr.getBoundingClientRect();
        if (r.height === 0 || r.bottom < -REACH) continue;
        if (r.top > window.innerHeight + REACH) break;
        out.set(tr, r.top + window.scrollY);
      }
      return out;
    };
    const snap = () => { before = visible(); taken = performance.now(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === "Escape" || e.key === " ") snap(); };
    const seen = new MutationObserver((changes) => {
      if (before.size === 0 || performance.now() - taken > 4000) return;
      const moved = changes.some((c) => c.type === "attributes" ? (c.target as HTMLElement).matches(ROWS) : c.target.nodeName === "TBODY");
      if (!moved) return;
      const now = visible();
      for (const [tr, y] of now) {
        const was = before.get(tr);
        if (was !== undefined) slideFrom(tr, Math.max(-REACH, Math.min(REACH, was - y)));
      }
      before = now;
    });
    seen.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden"] });
    document.addEventListener("click", snap, true);
    document.addEventListener("input", snap, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      seen.disconnect();
      document.removeEventListener("click", snap, true);
      document.removeEventListener("input", snap, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, []);
  return null;
}
