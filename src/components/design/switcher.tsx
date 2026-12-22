"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { DESIGN_COOKIE, DESIGNS, type DesignVersion } from "@/lib/design-version";

function remember(version: DesignVersion | null) {
  document.cookie = version
    ? `${DESIGN_COOKIE}=${version}; path=/; max-age=7776000; samesite=lax`
    : `${DESIGN_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/** يحفظ ثمّ يفتح — تحميلٌ كاملٌ فالقشرةُ تُبنى بالنسخة من أوّلها. */
export function OpenDesign({ version }: { version: DesignVersion }) {
  useEffect(() => {
    remember(version);
    window.location.replace("/");
  }, [version]);
  return <p className="grid min-h-screen place-items-center text-sm text-muted">يفتح النسخة…</p>;
}

/**
 * مبدّلُ النسخ — زاويةُ الشاشة، ويُبقيك في صفحتك فتقارن الشاشةَ الواحدة بأشكالها.
 * للتجربة وحدها: لا يُرسَم في الإنتاج، ويُحذف بعد الاختيار.
 */
export function DesignSwitcher({ version }: { version: DesignVersion | null }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [aim, setAim] = useState<DesignVersion | null>(version);
  const shown = busy ? aim : version;

  function choose(next: DesignVersion | null) {
    if (next === version && !busy) return;
    setAim(next);
    remember(next);
    start(() => router.refresh());
  }

  /* `data-design` يكتبه الخادم؛ والتبديلُ بلا تحميلٍ يكتبه هنا مع وصول القشرة الجديدة */
  useEffect(() => {
    if (version) document.documentElement.dataset.design = version;
    else delete document.documentElement.dataset.design;
  }, [version]);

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
