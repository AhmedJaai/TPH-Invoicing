"use client";

import { useEffect, useRef, useState } from "react";
import { Money } from "@/components/money";
import { calmMotion } from "@/lib/motion/springs";

/**
 * رقمٌ يتبع الإصبع: كلّما تغيّر هدفُه لحقه من حيث هو، فلا يقفز ولا يومض. بالهللات الصحيحة وحدها،
 * ومن طلب الهدوء يظهر له الرقمُ الجديد مباشرةً.
 */
export function RollingMoney({ minor, currency = false }: { minor: number; currency?: boolean }) {
  const [shown, setShown] = useState(minor);
  const at = useRef(minor);
  useEffect(() => {
    if (at.current === minor) return;
    let raf = 0;
    let before = performance.now();
    const calm = calmMotion();
    const step = (now: number) => {
      const dt = Math.min(48, now - before);
      before = now;
      const left = minor - at.current;
      /* يقطع ما بقي بنسبةٍ ثابتة من الزمن — يصل في نحو ٢٥٠ مللي ثانية ولا يتجاوز */
      const next = calm || Math.abs(left) < 100 ? minor : Math.round(at.current + left * (1 - Math.exp(-dt / 55)));
      at.current = next;
      setShown(next);
      if (next !== minor) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [minor]);
  return <Money minor={shown} currency={currency} />;
}
