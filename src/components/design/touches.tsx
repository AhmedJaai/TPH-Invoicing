"use client";

import { PanelGlow } from "./glow";
import { MomentHost } from "./moments";
import { RowMotion } from "./row-motion";

/** ما تشترك فيه النسخُ الخمس فوق الصفحة. و«الجزيرة» تعرض لحظاتِ الإنجاز بنفسها. */
export function Touches({ moments }: { moments: boolean }) {
  return <><RowMotion /><PanelGlow />{moments && <MomentHost />}</>;
}
