"use client";

import { CircleCheck } from "lucide-react";
import { onRadioKeys } from "@/components/radio-keys";
import { DESIGNS, type DesignVersion } from "@/lib/design-version";
import { useDesignChoice } from "./use-design-choice";

const OPTIONS: readonly { id: DesignVersion | null; name: string; line: string }[] = [
  { id: null, name: "الحالي", line: "الشكل الذي تعرفه: شريط جانبي وبطاقات." },
  ...DESIGNS.map((d) => ({ id: d.id, name: `${d.letter} · ${d.name}`, line: d.line })),
];

/** أشكالُ التطبيق في الإعدادات — صورةُ كلٍّ منها من شاشة «اليوم» نفسِها، بمبالغ مخفيّة. */
export function DesignChoice({ version }: { version: DesignVersion | null }) {
  const { shown, busy, choose } = useDesignChoice(version);
  return (
    <div role="radiogroup" aria-label="شكل التطبيق" aria-busy={busy} onKeyDown={onRadioKeys} className="grid grid-cols-2 gap-3 xl:grid-cols-3">
      {OPTIONS.map((o) => {
        const on = shown === o.id, file = o.id ?? "now";
        return (
          <button
            key={file}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={`${o.name}: ${o.line}`}
            tabIndex={on ? 0 : -1}
            onClick={() => choose(o.id)}
            className={`flex flex-col overflow-hidden rounded-2xl border bg-raised text-start transition-[border-color,box-shadow,transform] duration-200 active:scale-[0.985] ${
              on ? "border-accent shadow-overlay" : "border-line shadow-raised hover:border-line-strong"
            } ${busy && on ? "opacity-70" : ""}`}
          >
            <span aria-hidden className="relative block aspect-[16/10] w-full overflow-hidden border-b border-line bg-sunken">
              {(["light", "dark"] as const).map((t) => (
                // eslint-disable-next-line @next/next/no-img-element -- صورةٌ ثابتة صغيرة بمقاسها، والمخفيّةُ منهما لا تُحمَّل
                <img key={t} src={`/looks/${file}-${t}.webp`} alt="" width={560} height={350} loading="lazy" className={`icon-${t} absolute inset-0 h-full w-full object-cover object-top`} />
              ))}
            </span>
            <span className="flex w-full items-start gap-2 p-3 sm:p-3.5">
              <span className="min-w-0 flex-1">
                <strong className="block text-sm">{o.name}</strong>
                <span className="mt-0.5 block text-xs leading-relaxed text-ink-soft">{o.line}</span>
              </span>
              <CircleCheck aria-hidden strokeWidth={2} className={`h-5 w-5 shrink-0 text-accent transition-opacity ${on ? "" : "opacity-0"}`} />
            </span>
          </button>
        );
      })}
    </div>
  );
}
