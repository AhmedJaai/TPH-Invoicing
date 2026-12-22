"use client";

import { motion } from "motion/react";
import { useEffect, useId, useRef, useState } from "react";
import { Maximize2, X } from "lucide-react";
import { Calm, SPRINGS } from "./calm";

/**
 * بطاقةٌ تكبر إلى تفصيلها في وسط الشاشة وتعود إلى مكانها — بلا مغادرة الصفحة (الأصلُ Morphing Dialog من
 * Motion Primitives). السطحُ وحده ينتقل ويتمدّد، والكلامُ يتلاشى فوقه، فلا يُمطّ حرفٌ ولا رقم.
 */
export function MorphCard({ title, count, link, children, detail, className = "" }: {
  title: string;
  count?: React.ReactNode;
  link?: React.ReactNode;
  children: React.ReactNode;
  /** ما يُعرض حين تكبر — وبلا هذا بطاقةٌ عاديّة. */
  detail?: React.ReactNode;
  className?: string;
}) {
  const id = useId();
  const [state, setState] = useState<"shut" | "open" | "leaving">("shut");
  const open = state === "open";
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (state === "shut") return;
    const d = dialog.current;
    if (d && !d.open) d.showModal();
    if (state !== "leaving") return;
    /* الستارُ والكلامُ يذهبان معاً، والسطحُ عائدٌ إلى بطاقته — ثمّ يُغلَق الحوار ويعود التركيزُ إلى زرّه */
    const t = window.setTimeout(() => { setState("shut"); opener.current?.focus({ preventScroll: true }); }, 200);
    return () => window.clearTimeout(t);
  }, [state]);

  const leave = () => setState((s) => (s === "open" ? "leaving" : s));
  const head = (
    <div className="flex items-start gap-3">
      <h2 id={`${id}-t`} className="min-w-0 flex-1 text-sm font-bold">{title}{count}</h2>
      {link}
    </div>
  );
  return (
    <Calm>
      <section aria-label={title} className={`isle-card relative isolate flex min-w-0 flex-col ${className}`} data-lifted={state !== "shut" || undefined}>
        {!open && <motion.div layoutId={id} transition={SPRINGS.heavy} className="isle-surface absolute inset-0 -z-10" style={{ borderRadius: 28 }} aria-hidden />}
        <div className="flex items-start gap-2">
          <h2 className="min-w-0 flex-1 text-sm font-bold">{title}{count}</h2>
          {link}
          {detail && (
            <button ref={opener} type="button" onClick={() => setState("open")} aria-haspopup="dialog" aria-label={`كبّر: ${title}`} data-tip="كبّرها" className="-me-2 -mt-2 grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-hover hover:text-ink lg:h-9 lg:w-9">
              <Maximize2 className="h-4 w-4" strokeWidth={2} aria-hidden />
            </button>
          )}
        </div>
        <div className="mt-3 flex min-w-0 flex-1 flex-col">{children}</div>
      </section>
      {state !== "shut" && (
        <dialog
          ref={dialog}
          aria-labelledby={`${id}-t`}
          data-leaving={state === "leaving" || undefined}
          onCancel={(e) => { e.preventDefault(); leave(); }}
          onClick={(e) => { if (e.target === dialog.current) leave(); }}
          className="morph m-auto w-[min(70rem,calc(100vw-2rem))] max-w-none bg-transparent p-0 text-ink"
        >
          <div className="relative isolate">
            {open && <motion.div layoutId={id} transition={SPRINGS.heavy} className="isle-surface absolute inset-0 -z-10 bg-overlay! shadow-overlay" style={{ borderRadius: 32 }} aria-hidden />}
            <div className="morph-body max-h-[86dvh] overflow-y-auto overscroll-contain p-5 sm:p-8">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">{head}</div>
                <button type="button" onClick={leave} aria-label="أغلق" className="-me-2 -mt-2.5 grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-hover hover:text-ink"><X className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden /></button>
              </div>
              <div className="mt-5">{detail}</div>
            </div>
          </div>
        </dialog>
      )}
    </Calm>
  );
}
