"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useCalm } from "./calm";

const BorderBeam = dynamic(() => import("border-beam").then((m) => m.BorderBeam), { ssr: false });

/**
 * ضوءٌ يدور على الحافّة ما دام شيءٌ يعمل (`border-beam` من libraries.dev). يُحمَّل عند أوّل حاجةٍ إليه،
 * ومن طلب الهدوء لا يراه — والحالُ مقولةٌ نصّاً حيث يُستعمل.
 */
export function Beam({ on, radius, children, className }: { on: boolean; radius: number; children: React.ReactNode; className?: string }) {
  const calm = useCalm();
  const [ever, setEver] = useState(false);
  if (on && !ever) setEver(true);
  return (
    <div className={`relative ${className ?? ""}`}>
      {children}
      {ever && !calm && (
        <BorderBeam active={on} size="md" colorVariant="mono" theme="dark" staticColors strength={0.9} borderRadius={radius} className="pointer-events-none absolute! inset-0" aria-hidden>
          <span className="block h-full w-full" />
        </BorderBeam>
      )}
    </div>
  );
}

/** أيُنتظر انتقالٌ الآن؟ — من ضغطة الرابط نفسها حتى تصل صفحتُه، فالردُّ على الضغطة في إطارها. */
export function useNavigating(): boolean {
  const path = usePathname();
  const query = useSearchParams().toString();
  const here = `${path}?${query}`;
  const [from, setFrom] = useState<string | null>(null);
  if (from !== null && from !== here) setFrom(null);
  useEffect(() => {
    let give = 0;
    function onClick(e: MouseEvent) {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!(a instanceof HTMLAnchorElement) || a.target || a.origin !== location.origin || a.hasAttribute("download")) return;
      if (a.pathname === location.pathname && a.search === location.search) return;
      setFrom(`${location.pathname}?${new URLSearchParams(location.search)}`);
      window.clearTimeout(give);
      give = window.setTimeout(() => setFrom(null), 10_000);
    }
    document.addEventListener("click", onClick);
    return () => { document.removeEventListener("click", onClick); window.clearTimeout(give); };
  }, []);
  return from === here;
}
