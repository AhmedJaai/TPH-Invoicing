/**
 * لحظةُ إنجاز — تُطلَق بجوار الإشعار لا بدله: الإشعارُ يقول ويُتراجع منه، واللحظةُ تُرى وتذهب وحدها.
 * ولا يسمعها إلّا من يعرضها (`design/moments.tsx`)، فلا أثرَ لها في الشكل الحاليّ.
 */
export type Moment =
  /** حوالةٌ التقت بصاحبها. */
  | { kind: "match"; from: string; to: string; amountMinor: number }
  /** شهرٌ أُقفل — `YYYY-MM`. */
  | { kind: "close"; month: string }
  /** إقرارُ ربعٍ سُجّل — `YYYY-QN`. */
  | { kind: "vat"; period: string };

export const MOMENT_EVENT = "tph:moment";

export function moment(m: Moment) {
  window.dispatchEvent(new CustomEvent<Moment>(MOMENT_EVENT, { detail: m }));
}
