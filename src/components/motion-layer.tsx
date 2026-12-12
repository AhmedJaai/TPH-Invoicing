"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { AREAS } from "@/lib/nav";
import { navDirection } from "@/lib/nav-direction";

/**
 * طبقةُ الحركة — سلوكان صغيران لا يملكهما CSS وحده (`motion.css` يملك الشكل):
 *
 * ١. **اتّجاهُ الانتقال**: الضغطُ على رابطٍ داخليّ يكتب `data-nav` على `<html>`
 *    («forward» أو «back» من نموذج التنقّل، و«back» لزرّ الرجوع في المتصفّح)،
 *    فتنزلق الصفحةُ الجديدة من جهة التقدّم — معكوسةً في العربيّة. ويُمحى بعد
 *    أن يستقرّ الانتقال، فلا يحرّك تحديثاً لاحقاً بلا ضغطة.
 *
 * ٢. **ما تحت الفأرة**: على الحاسوب وحده (فأرةٌ دقيقة تحوم) — البطاقةُ أو الزرّ
 *    تحت المؤشّر يأخذ موضعَه (`--mx` · `--my`) فيضيء حوله، وحقلُ العمق
 *    (`data-depth`، شاشة الدخول) يأخذ ميلَه (`--px` · `--py`). لا شيء على
 *    اللمس، ولا شيء لمن طلب حركةً أقلّ أو اختار «الهادئة».
 *
 * مستمعٌ واحد لكلّ نوعٍ على المستند، وكتابةٌ واحدة في الإطار — لا مستمعَ لكلّ بطاقة.
 */
export function MotionLayer() {
  const pathname = usePathname();

  /* الانتقالُ استقرّ: يُمحى الاتّجاه بعد أطول مدّة (‎--dur-4‎) بهامش */
  useEffect(() => {
    const root = document.documentElement;
    if (!root.dataset.nav) return;
    const t = window.setTimeout(() => { delete root.dataset.nav; }, 700);
    return () => window.clearTimeout(t);
  }, [pathname]);

  useEffect(() => {
    const root = document.documentElement;
    let stale: number | undefined;
    const mark = (dir: string) => {
      if (dir === "none") { delete root.dataset.nav; return; }
      root.dataset.nav = dir;
      /* انتقالٌ أُلغي (رابطٌ لم يُكمَل) لا يترك اتّجاهاً معلّقاً */
      window.clearTimeout(stale);
      stale = window.setTimeout(() => { delete root.dataset.nav; }, 4000);
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!(a instanceof HTMLAnchorElement) || a.target || a.hasAttribute("download")) return;
      const url = new URL(a.href, location.href);
      if (url.origin !== location.origin) return;
      mark(navDirection(location.pathname, url.pathname, AREAS));
    };
    const onPop = () => mark("back");
    document.addEventListener("click", onClick, { capture: true });
    window.addEventListener("popstate", onPop);
    return () => {
      document.removeEventListener("click", onClick, { capture: true });
      window.removeEventListener("popstate", onPop);
      window.clearTimeout(stale);
    };
  }, []);

  useEffect(() => {
    const fine = window.matchMedia("(hover: hover) and (pointer: fine)");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    const root = document.documentElement;
    const still = () => !fine.matches || reduce.matches || root.dataset.motion === "calm";

    let lit: HTMLElement | null = null;
    let field: HTMLElement | null = null;
    let frame = 0;
    let last: PointerEvent | null = null;

    const unlight = () => {
      if (lit) delete lit.dataset.lit;
      lit = null;
    };
    const settle = () => {
      if (!field) return;
      field.style.setProperty("--px", "0");
      field.style.setProperty("--py", "0");
      field = null;
    };

    const paint = () => {
      frame = 0;
      const e = last;
      if (!e || !(e.target instanceof Element)) return;
      const target = e.target.closest<HTMLElement>("[data-spot], .btn");
      if (target !== lit) {
        unlight();
        if (target && !target.matches(":disabled")) {
          lit = target;
          lit.dataset.lit = "";
        }
      }
      if (lit) {
        const r = lit.getBoundingClientRect();
        lit.style.setProperty("--mx", `${e.clientX - r.left}px`);
        lit.style.setProperty("--my", `${e.clientY - r.top}px`);
      }
      const depth = e.target.closest<HTMLElement>("[data-depth]");
      if (depth !== field) settle();
      if (depth) {
        field = depth;
        const r = depth.getBoundingClientRect();
        /* من -١ إلى ١ حول المركز — والطبقاتُ تضربه بعمقها في `motion.css` */
        field.style.setProperty("--px", (((e.clientX - r.left) / r.width) * 2 - 1).toFixed(3));
        field.style.setProperty("--py", (((e.clientY - r.top) / r.height) * 2 - 1).toFixed(3));
      }
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || still()) return;
      last = e;
      if (!frame) frame = window.requestAnimationFrame(paint);
    };
    const onLeave = () => { unlight(); settle(); };

    document.addEventListener("pointermove", onMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      document.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      if (frame) window.cancelAnimationFrame(frame);
      onLeave();
    };
  }, []);

  return null;
}
