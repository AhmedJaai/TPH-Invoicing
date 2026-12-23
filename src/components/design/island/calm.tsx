"use client";

import { MotionConfig } from "motion/react";
import { useSyncExternalStore } from "react";

function watch(done: () => void) {
  const seen = new MutationObserver(done);
  seen.observe(document.documentElement, { attributes: true, attributeFilter: ["data-motion"] });
  return () => seen.disconnect();
}

/** نوابضُ «الجزيرة» — مخمَّدةٌ تصل ولا ترتدّ، والثقيلُ أبطأ من الخفيف. */
export const SPRINGS = {
  light: { type: "spring", stiffness: 520, damping: 40, mass: 0.7 },
  panel: { type: "spring", stiffness: 380, damping: 38, mass: 0.9 },
  heavy: { type: "spring", stiffness: 260, damping: 32, mass: 1 },
} as const;

/** أيطلب صاحبُ الجهاز الهدوء من «المظهر»؟ — و«تقليل الحركة» في الجهاز تقرؤه `motion` بنفسها. */
export const useCalm = () => useSyncExternalStore(watch, () => document.documentElement.dataset.motion === "calm", () => false);

/** كلُّ حركةٍ من `motion` تمرّ بهذا: الهدوءُ يُبقي التلاشي ويوقف الانتقال. */
export function Calm({ children }: { children: React.ReactNode }) {
  return <MotionConfig reducedMotion={useCalm() ? "always" : "user"} transition={SPRINGS.panel}>{children}</MotionConfig>;
}
