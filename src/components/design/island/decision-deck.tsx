"use client";

import { AnimatePresence, motion } from "motion/react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useOptimistic, useState, useTransition } from "react";
import { Calm, SPRINGS } from "./calm";

export interface WalletCard {
  id: string;
  href: string;
  /** سطرُه وهو ينتظر خلف المفتوح. */
  strip: React.ReactNode;
  /** ما نعرفه منه قبل أن يصل تفصيلُه. */
  preview: React.ReactNode;
}

/** كم بندٍ يُرى طرفُه خلف المفتوح. */
const BEHIND = 3;
const STEP = 46;

/**
 * «يحتاج قرارك» قراراً واحداً في كلّ مرّة: البندُ المفتوح في الوسط بتفصيله، والتالي يطلّ من خلفه بعنوانه
 * ومبلغه. تضغط التاليَ فيتقدّم في الحال بما نعرفه عنه، ويحلّ تفصيلُه حين يصل؛ والسابقُ ينزاح جانباً.
 * تنقّلٌ وحده — القرارُ نفسُه بأزراره كما هي.
 */
export function DecisionDeck({ cards, selectedId, detail, all }: { cards: readonly WalletCard[]; selectedId: string; detail: React.ReactNode; all: React.ReactNode }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [at, aim] = useOptimistic(Math.max(0, cards.findIndex((c) => c.id === selectedId)));
  /* جهةُ الحركة: التقدّمُ يُزيح السابقَ إلى جهته، والرجوعُ عكسه */
  const [last, setLast] = useState({ at, dir: 1 });
  if (last.at !== at) setLast({ at, dir: at > last.at ? 1 : -1 });
  const dir = last.at === at ? last.dir : at > last.at ? 1 : -1;

  const card = cards[at];
  const waiting = cards.slice(at + 1, at + 1 + BEHIND);
  const go = (i: number, href: string) => start(() => { aim(i); router.push(href, { scroll: false }); });

  return (
    <Calm>
      <div
        className="mx-auto mt-6 max-w-4xl"
        onClickCapture={(e) => {
          if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          const a = (e.target as Element).closest("a[href]");
          if (!(a instanceof HTMLAnchorElement) || a.pathname !== location.pathname) return;
          const item = new URLSearchParams(a.search).get("item");
          const i = cards.findIndex((c) => c.id === item);
          if (i < 0 || i === at) return;
          e.preventDefault();
          e.stopPropagation();
          go(i, a.pathname + a.search);
        }}
      >
        {cards.length > 1 && (
          <div className="mb-3 flex items-center justify-between text-xs text-muted lg:hidden">
            <button type="button" disabled={at === 0} onClick={() => go(at - 1, cards[at - 1].href)} className="inline-flex min-h-11 items-center gap-1 pe-3 font-bold disabled:opacity-35"><ChevronRight className="h-4 w-4 ltr:rotate-180" strokeWidth={2} aria-hidden />السابق</button>
            <span aria-live="polite"><strong className="nums nums-count text-ink">{at + 1}</strong> من <span className="nums nums-count">{cards.length}</span></span>
            <button type="button" disabled={at === cards.length - 1} onClick={() => go(at + 1, cards[at + 1].href)} className="inline-flex min-h-11 items-center gap-1 ps-3 font-bold disabled:opacity-35">التالي<ChevronLeft className="h-4 w-4 ltr:rotate-180" strokeWidth={2} aria-hidden /></button>
          </div>
        )}
        <div className="relative" style={{ height: waiting.length * STEP }}>
          <AnimatePresence initial={false}>
            {waiting.map((c, d) => (
              <motion.a
                key={c.id}
                href={c.href}
                initial={{ opacity: 0, y: (waiting.length - d - 1) * STEP - 22, scale: 0.9 }}
                animate={{ opacity: 1, y: (waiting.length - d - 1) * STEP, scale: 1 - (d + 1) * 0.028 }}
                exit={{ opacity: 0, transition: { duration: 0.12 } }}
                transition={SPRINGS.panel}
                style={{ zIndex: BEHIND - d }}
                className="wallet-strip absolute inset-x-0 top-0 flex h-20 items-start rounded-[24px] px-5 pt-3.5 text-[13px]"
              >
                {c.strip}
              </motion.a>
            ))}
          </AnimatePresence>
        </div>
        <AnimatePresence initial={false} mode="popLayout" custom={dir}>
          <motion.div
            key={card?.id ?? "none"}
            custom={dir}
            variants={{
              from: (d: number) => (d > 0 ? { opacity: 0, y: -STEP, scale: 0.97 } : { opacity: 0, x: "calc(var(--flow, -1) * -60%)", rotate: 0 }),
              here: { opacity: 1, x: "0%", y: 0, scale: 1, rotate: 0 },
              away: (d: number) => (d > 0 ? { opacity: 0, x: "calc(var(--flow, -1) * -60%)", rotate: 2, transition: { duration: 0.22, ease: [0.4, 0, 1, 1] } } : { opacity: 0, y: -STEP, scale: 0.97, transition: { duration: 0.18 } }),
            }}
            initial="from"
            animate="here"
            exit="away"
            transition={SPRINGS.panel}
            className="wallet-open relative z-10"
            aria-busy={busy}
          >
            {!card || card.id === selectedId ? detail : <div className="isle-card isle-plain flex min-h-72 flex-col">{card.preview}</div>}
          </motion.div>
        </AnimatePresence>
        {all}
      </div>
    </Calm>
  );
}
