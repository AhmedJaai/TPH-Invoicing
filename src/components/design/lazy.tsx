"use client";

import dynamic from "next/dynamic";
import { useEffect } from "react";
import type { DesignVersion } from "@/lib/design-version";

/*
  قطعُ كلّ نسخةٍ تصل من اختارها وحده — فلا يثقل الشكلُ الحاليّ بها ولا تثقل نسخةٌ بأختها. والخادمُ
  يرسمها مع الصفحة، فلا تظهر فارغةً ثمّ تمتلئ.
*/
const ledger = () => import("./shell-ledger");
const desk = () => import("./shell-desk");
const stream = () => import("./shell-stream");
const island = () => import("./island/island");
const touches = () => import("./touches");
const morph = () => import("./island/morph-card");
const deck = () => import("./island/deck");
const swap = () => import("./island/swap");
const wallet = () => import("./island/decision-deck");

export const LedgerIndex = dynamic(() => ledger().then((m) => m.LedgerIndex));
export const LedgerTopline = dynamic(() => ledger().then((m) => m.LedgerTopline));
export const DeskBar = dynamic(() => desk().then((m) => m.DeskBar));
export const StreamBar = dynamic(() => stream().then((m) => m.StreamBar));
export const IslandShell = dynamic(() => island().then((m) => m.IslandShell));
export const Touches = dynamic(() => touches().then((m) => m.Touches));
export const MorphCard = dynamic(() => morph().then((m) => m.MorphCard));
export const LooseDeck = dynamic(() => deck().then((m) => m.LooseDeck));
export const Swap = dynamic(() => swap().then((m) => m.Swap));
export const DecisionDeck = dynamic(() => wallet().then((m) => m.DecisionDeck));

/** ما ستفتحه الصفحاتُ التالية من قطع النسخة. */
const NEXT: Record<DesignVersion, readonly (() => Promise<unknown>)[]> = {
  a: [],
  b: [swap],
  c: [],
  d: [swap],
  e: [swap, morph, deck, wallet],
};

/** يجلب قطعَ النسخة والجهازُ فارغ، فلا تنتظرها أوّلُ صفحةٍ تحتاجها. */
export function WarmParts({ design }: { design: DesignVersion }) {
  useEffect(() => {
    const warm = () => { for (const load of NEXT[design]) void load().catch(() => undefined); };
    /* سفاري بلا `requestIdleCallback` */
    if (typeof window.requestIdleCallback !== "function") {
      const t = window.setTimeout(warm, 1200);
      return () => window.clearTimeout(t);
    }
    const id = window.requestIdleCallback(warm, { timeout: 3000 });
    return () => window.cancelIdleCallback(id);
  }, [design]);
  return null;
}
