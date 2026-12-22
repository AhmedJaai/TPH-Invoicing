"use client";

import { animate, motion, useMotionValue, useTransform } from "motion/react";
import { useRef, useState } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Calm, SPRINGS } from "./calm";

export interface DeckCard { id: string; node: React.ReactNode }

/** كم ورقةٍ تُرى خلف التي في اليد. */
const BEHIND = 2;
const THROW = 90;

/**
 * رزمةٌ تُقلَّب ورقةً ورقة: ادفع التي في الأعلى فتذهب إلى آخر الرزمة وتتقدّم التي تحتها (الأصلُ Stack من
 * React Bits). التقليبُ تنقّلٌ وحده — لا يقرّر ولا يؤجّل شيئاً — والسهمان ولوحةُ المفاتيح يفعلانه كذلك.
 */
export function Deck({ cards, at, onAt, label, className = "min-h-64" }: { cards: readonly DeckCard[]; at: number; onAt: (i: number) => void; label: string; className?: string }) {
  const n = cards.length;
  const [gone, setGone] = useState<{ id: string; dir: number } | null>(null);
  const go = (d: number, dir = d === 1 ? 1 : -1) => {
    if (n < 2) return;
    setGone(d === 1 ? { id: cards[at].id, dir } : null);
    onAt((at + d + n) % n);
  };
  return (
    <Calm>
      <div
        role="group"
        aria-roledescription="رزمة"
        aria-label={label}
        className="flex min-w-0 flex-col"
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget && !(e.target as HTMLElement).closest("[data-deck-nav]")) return;
          const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
          if (e.key === (rtl ? "ArrowLeft" : "ArrowRight")) { e.preventDefault(); go(1); }
          if (e.key === (rtl ? "ArrowRight" : "ArrowLeft")) { e.preventDefault(); go(-1); }
        }}
      >
        <div className={`relative ${className}`} style={{ marginBottom: Math.min(n - 1, BEHIND) * 14 }}>
          {cards.map((c, i) => {
            const depth = (i - at + n) % n;
            const leaving = gone?.id === c.id;
            if (depth > BEHIND && !leaving) return null;
            return <Sheet key={c.id} card={c} depth={depth} n={n} away={leaving && depth !== 0 ? gone.dir : 0} onLanded={() => setGone(null)} onThrow={(dir) => go(1, dir)} />;
          })}
        </div>
        {n > 1 && (
          <div data-deck-nav="" className="mt-3 flex items-center gap-1 text-xs text-muted">
            <button type="button" onClick={() => go(-1)} aria-label="السابق" className="grid h-11 w-11 place-items-center rounded-full transition-colors hover:bg-hover hover:text-ink lg:h-9 lg:w-9"><ArrowRight className="h-4 w-4 ltr:rotate-180" strokeWidth={2} aria-hidden /></button>
            <span aria-live="polite"><strong className="nums nums-count text-ink">{at + 1}</strong> من <span className="nums nums-count">{n}</span></span>
            <button type="button" onClick={() => go(1)} aria-label="التالي" className="grid h-11 w-11 place-items-center rounded-full transition-colors hover:bg-hover hover:text-ink lg:h-9 lg:w-9"><ArrowLeft className="h-4 w-4 ltr:rotate-180" strokeWidth={2} aria-hidden /></button>
          </div>
        )}
      </div>
    </Calm>
  );
}

function Sheet({ card, depth, n, away, onLanded, onThrow }: { card: DeckCard; depth: number; n: number; away: number; onLanded: () => void; onThrow: (dir: number) => void }) {
  const x = useMotionValue(0);
  const rotate = useTransform(x, [-320, 320], [-7, 7]);
  const dragged = useRef(false);
  const top = depth === 0;
  return (
    <motion.article
      aria-hidden={!top}
      inert={!top}
      className="deck-sheet absolute inset-0 flex flex-col overflow-hidden rounded-[24px] p-5"
      style={{ x, rotate, zIndex: away ? n + 1 : n - depth, transformOrigin: "50% 100%" }}
      initial={{ y: BEHIND * 14, scale: 1 - BEHIND * 0.05, opacity: 0 }}
      animate={away ? { x: away * 420, opacity: 0, y: 0, scale: 1 } : { x: 0, y: depth * 14, scale: 1 - depth * 0.05, opacity: 1 }}
      transition={away ? { duration: 0.24, ease: [0.4, 0, 0.8, 0.6] } : SPRINGS.panel}
      onAnimationComplete={() => { if (away) onLanded(); }}
      drag={top && n > 1 ? "x" : false}
      dragMomentum={false}
      onDragStart={() => { dragged.current = true; }}
      onDragEnd={(_, i) => {
        window.setTimeout(() => { dragged.current = false; }, 0);
        if (Math.abs(i.offset.x) > THROW || Math.abs(i.velocity.x) > 600) onThrow(Math.sign(i.offset.x || i.velocity.x) || 1);
        else animate(x, 0, SPRINGS.light);
      }}
      onClickCapture={(e) => { if (dragged.current) { e.preventDefault(); e.stopPropagation(); } }}
      onDragStartCapture={(e) => e.preventDefault()}
    >
      {card.node}
    </motion.article>
  );
}

/** رزمةٌ تحفظ موضعَها بنفسها — لبطاقةٍ في «اليوم». */
export function LooseDeck({ cards, label, className }: { cards: readonly DeckCard[]; label: string; className?: string }) {
  const [at, setAt] = useState(0);
  return <Deck cards={cards} at={Math.min(at, cards.length - 1)} onAt={setAt} label={label} className={className} />;
}
