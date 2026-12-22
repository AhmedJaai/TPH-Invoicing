"use client";

import { Money } from "@/components/money";

/**
 * رقمٌ يدور خانةً خانةً كعدّادٍ ميكانيكيّ (`.digit` في `versions.css`؛ الأصلُ Sliding Number من Motion
 * Primitives): كلُّ خانةٍ تنزلق إلى رقمها الجديد من حيث هي، فلا يظهر مبلغٌ لم يُحسب بين القديم والجديد.
 * وقارئُ الشاشة يسمع المبلغَ نفسَه مرّةً، ومن طلب الهدوء يراه مباشرةً.
 */
export function RollingMoney({ minor, currency = false }: { minor: number; currency?: boolean }) {
  const whole = String(Math.floor(Math.abs(minor) / 100));
  const frac = String(Math.abs(minor) % 100).padStart(2, "0");
  return (
    <span className="whitespace-nowrap">
      <span className="sr-only"><Money minor={minor} /></span>
      <span aria-hidden className="digits nums" dir="ltr">
        {minor < 0 && "−"}
        {/* المفتاحُ من اليمين: خانةُ الآحاد تبقى هي نفسها حين يطول الرقم */}
        {[...whole].map((d, i) => {
          const place = whole.length - i;
          return <Digit key={`w${place}`} d={d} place={place} comma={place > 1 && place % 3 === 1} />;
        })}
        <span className="nums-frac">.<Digit d={frac[0]} place={0} /><Digit d={frac[1]} place={0} /></span>
      </span>
      {currency && <span className="ms-1.5 text-[max(0.5em,11px)] font-bold tracking-normal text-muted">ر.س</span>}
    </span>
  );
}

function Digit({ d, place, comma = false }: { d: string; place: number; comma?: boolean }) {
  return (
    <>
      <span className="digit" style={{ "--d": d, "--p": place } as React.CSSProperties}><span>{d}</span></span>
      {comma && ","}
    </>
  );
}
