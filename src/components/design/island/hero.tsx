"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

export interface HeroAnswer { label: string; minor: number }

let shown: HeroAnswer | null = null;
const heard = new Set<() => void>();
function set(next: HeroAnswer | null) {
  if (shown?.label === next?.label && shown?.minor === next?.minor) return;
  shown = next;
  heard.forEach((f) => f());
}
const listen = (f: () => void) => { heard.add(f); return () => { heard.delete(f); }; };

/** جوابُ الصفحة بعد أن غاب عن الشاشة — تعرضه الجزيرة، و`null` ما دام ظاهراً. */
export const useHeroAnswer = () => useSyncExternalStore(listen, () => shown, () => null);

/**
 * جوابُ الصفحة الكبير في وسطها تحت الجزيرة. حين يغيب بالتمرير تحمله الجزيرةُ معها، وحين يعود تتركه —
 * فالرقمُ الذي جئتَ له أمامك مهما نزلت. و`minor` المبلغُ الذي حسبه الخادم كما هو.
 */
export function Hero({ label, minor, children, className = "" }: { label: string; minor: number | null; children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || minor === null) return;
    const io = new IntersectionObserver(([e]) => set(e.isIntersecting || e.boundingClientRect.top > 0 ? null : { label, minor }), { rootMargin: "-72px 0px 0px" });
    io.observe(el);
    return () => { io.disconnect(); set(null); };
  }, [label, minor]);
  return <div ref={ref} className={`isle-hero ${className}`}>{children}</div>;
}
