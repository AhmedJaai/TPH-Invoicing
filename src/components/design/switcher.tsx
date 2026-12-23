"use client";

import { useEffect } from "react";
import { rememberDesign } from "@/app/design/actions";
import { DESIGNS, type DesignVersion } from "@/lib/design-version";
import { useDesignChoice } from "./use-design-choice";

/** يحفظ ثمّ يفتح — تحميلٌ كاملٌ فالقشرةُ تُبنى بالنسخة من أوّلها. */
export function OpenDesign({ version }: { version: DesignVersion }) {
  useEffect(() => {
    void rememberDesign(version).finally(() => window.location.replace("/"));
  }, [version]);
  return <p className="grid min-h-screen place-items-center text-sm text-muted">يفتح النسخة…</p>;
}

/**
 * شريطُ المقارنة — زاويةُ الشاشة، ويُبقيك في صفحتك فتقارن الشاشةَ الواحدة بأشكالها.
 * للمعاينة والجهاز وحدهما؛ وفي الموقع الحيّ الاختيارُ من الإعدادات.
 */
export function DesignSwitcher({ version }: { version: DesignVersion | null }) {
  const { shown, busy, choose } = useDesignChoice(version);
  const items = [{ id: null, letter: "الحالي", name: "الشكل الحالي" }, ...DESIGNS] as const;
  return (
    <div
      data-design-switcher=""
      role="group"
      aria-label="نسخ التصميم"
      className="no-print fixed bottom-(--above-tabbar) left-1/2 z-[65] -translate-x-1/2 flex items-center gap-0.5 rounded-full border border-line bg-overlay p-1 shadow-overlay"
    >
      {items.map((d) => {
        const on = shown === d.id;
        return (
          <button
            key={d.letter}
            type="button"
            onClick={() => choose(d.id)}
            aria-pressed={on}
            aria-label={d.id ? `النسخة ${d.letter}: ${d.name}` : d.name}
            data-tip={d.name}
            className={`grid h-9 min-w-9 place-items-center rounded-full px-2.5 text-[13px] font-bold transition-colors ${
              on ? "bg-inverse-surface text-inverse-ink" : "text-ink-soft hover:bg-hover hover:text-ink"
            } ${busy && on ? "opacity-60" : ""}`}
          >
            {d.letter}
          </button>
        );
      })}
    </div>
  );
}
