"use client";

import dynamic from "next/dynamic";

/*
  قطعُ «الجزيرة» ومكتبةُ حركتها تصل من اختارها وحده — فلا يثقل الشكلُ الحاليّ ولا النسخُ الأخرى بها.
  والخادمُ يرسمها مع الصفحة، فلا تظهر فارغةً ثمّ تمتلئ.
*/
export const IslandShell = dynamic(() => import("./island").then((m) => m.IslandShell));
export const MorphCard = dynamic(() => import("./morph-card").then((m) => m.MorphCard));
export const LooseDeck = dynamic(() => import("./deck").then((m) => m.LooseDeck));
export const Swap = dynamic(() => import("./swap").then((m) => m.Swap));
export const DecisionDeck = dynamic(() => import("./decision-deck").then((m) => m.DecisionDeck));
