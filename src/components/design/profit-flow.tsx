"use client";

import Link from "next/link";
import { useState } from "react";
import { Money } from "@/components/money";
import { T } from "@/components/i18n/t";
import { ITEM, countNoun } from "@/lib/arabic";

export interface FlowPart { id: string; label: string; amountMinor: number; kind: "cost" | "profit" | "loss"; href: string | null; share: string | null }

const GAP = 14;
/** أدنى خانةٍ لسطرٍ واحد من ألف. */
const SLOT = 68;

/**
 * «أين ذهب كلُّ ريال؟» — مجرى الإيراد يتفرّع إلى ما أكله وما بقي، وعرضُ كلّ فرعٍ بقدر مبلغه.
 * مرّر على فرعٍ أو سطره فيبرز وحده. والسماكاتُ موضعٌ، والأرقامُ من قائمة الدخل كما هي.
 */
export function ProfitFlow({ revenueMinor, parts, unknown }: { revenueMinor: number; parts: readonly FlowPart[]; unknown: number }) {
  const [on, setOn] = useState<string | null>(null);
  const drawn = parts.filter((p) => p.kind !== "loss" && p.amountMinor > 0);
  /* كلُّ فرعٍ في خانةٍ تسع سطرَه، وسماكتُه بقدر مبلغه: يُبحث عن أكبر مقياسٍ يسع الكلّ */
  const H = 1000;
  const fits = (k: number) => drawn.reduce((s, p) => s + Math.max(SLOT, p.amountMinor * k + GAP), 0) <= H;
  let low = 0;
  let high = H / Math.max(1, revenueMinor);
  for (let i = 0; i < 40; i++) { const mid = (low + high) / 2; if (fits(mid)) low = mid; else high = mid; }
  const depth = drawn.reduce((s, p) => s + p.amountMinor * low, 0);
  const bands = drawn.reduce<{ at: { inY: number; outY: number }; out: (FlowPart & { y0: number; y1: number; h: number })[] }>((acc, p) => {
    const h = p.amountMinor * low;
    const slot = Math.max(SLOT, h + GAP);
    return {
      at: { inY: acc.at.inY + h, outY: acc.at.outY + slot },
      out: [...acc.out, { ...p, y0: acc.at.inY, y1: acc.at.outY + (slot - h) / 2, h }],
    };
  }, { at: { inY: (H - depth) / 2, outY: 0 }, out: [] }).out;
  const path = (b: (typeof bands)[number]) =>
    `M0 ${b.y0}C450 ${b.y0} 550 ${b.y1} 1000 ${b.y1}V${b.y1 + b.h}C550 ${b.y1 + b.h} 450 ${b.y0 + b.h} 0 ${b.y0 + b.h}Z`;
  const lossPart = parts.find((p) => p.kind === "loss");

  return (
    <div className="min-w-0">
      <div className="flex h-[26rem] gap-0 sm:h-[30rem]">
        <div className="hidden w-36 shrink-0 flex-col justify-center pe-4 sm:flex">
          <span className="text-xs font-bold text-muted">الإيراد دون الضريبة</span>
          <span className="mt-1 text-xl font-bold"><Money minor={revenueMinor} /></span>
        </div>
        <div className="relative min-w-0 flex-1" aria-hidden>
          <div className="draw absolute inset-0">
            <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" className="h-full w-full rtl:-scale-x-100">
              <defs>
                <linearGradient id="flow-profit"><stop offset="0" stopColor="var(--accent)" stopOpacity="0.3" /><stop offset="1" stopColor="var(--ok)" stopOpacity="0.62" /></linearGradient>
                <linearGradient id="flow-cost"><stop offset="0" stopColor="var(--accent)" stopOpacity="0.3" /><stop offset="1" stopColor="var(--warn)" stopOpacity="0.36" /></linearGradient>
              </defs>
              {bands.map((b) => (
                <path
                  key={b.id}
                  d={path(b)}
                  fill={b.kind === "profit" ? "url(#flow-profit)" : "url(#flow-cost)"}
                  opacity={on === null || on === b.id ? 1 : 0.35}
                  style={{ transition: "opacity 160ms" }}
                  onPointerEnter={() => setOn(b.id)}
                  onPointerLeave={() => setOn(null)}
                />
              ))}
            </svg>
          </div>
        </div>
        <ul className="relative w-44 shrink-0 sm:w-64">
          {bands.map((b) => (
              <li
                key={b.id}
                onPointerEnter={() => setOn(b.id)}
                onPointerLeave={() => setOn(null)}
                className={`absolute inset-x-0 -translate-y-1/2 ps-3 transition-opacity duration-150 ${on !== null && on !== b.id ? "opacity-45" : ""}`}
                style={{ top: `${(b.y1 + b.h / 2) / 10}%` }}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className={`min-w-0 truncate text-xs ${b.kind === "profit" ? "font-bold text-ok" : "text-ink-soft"}`} title={b.label}>
                    {b.href ? <Link href={b.href} className="relative after:absolute after:-inset-1.5 hover:text-accent hover:underline hover:underline-offset-4">{b.label}</Link> : b.label}
                  </span>
                  <span className="shrink-0 text-[13px] font-bold"><Money minor={b.amountMinor} /></span>
                </span>
                {b.share && b.h > 90 && <span className="block text-[11px] text-muted">{b.share}</span>}
              </li>
          ))}
        </ul>
      </div>
      <p className="mt-3 text-sm sm:hidden"><span className="text-muted">الإيراد دون الضريبة</span> <strong><Money minor={revenueMinor} /></strong></p>
      {lossPart && <p className="mt-3 text-sm font-bold text-danger"><T s="{0}: {1}" a={[lossPart.label, <Money key="1" minor={lossPart.amountMinor} />]} /></p>}
      {unknown > 0 && <p className="mt-2 text-xs text-warn">{unknown === 1 ? "بند واحد مبلغه غير معروف فلم يُرسم، وتجده في القائمة." : <T s="{0} مبالغها غير معروفة فلم تُرسم، وتجدها في القائمة." a={[countNoun(unknown, ITEM)]} />}</p>}
    </div>
  );
}
