import { BellOff, Clock, RotateCcw } from "lucide-react";
import { PostAction } from "./post-action";
import { T } from "@/components/i18n/t";

/**
 * فعلا الملاحظة المحسوبة: «ذكّرني بعد أسبوع» و«أسكِتها» — ولمن أسكت «أعِدها».
 *
 * الملاحظةُ تحذيرٌ لا حكم: صاحبُها يعرف ما لا يعرفه النظام (كان المقهى مغلقاً،
 * الزيادةُ متّفقٌ عليها). والإسكاتُ يُتراجَع عنه من الإشعار، ويُكتب في السجلّ.
 */
export function SignalControls({
  signalKey,
  silenced = false,
  dismissLabel = "أسكتها",
  snoozeDays = 7,
  compact = false,
}: {
  signalKey: string;
  /** أُسكتت من قبل — فيُعرض «أعِدها» وحده. */
  silenced?: boolean;
  dismissLabel?: string;
  snoozeDays?: number;
  /** في صفٍّ فيه زرٌّ قبلهما: بلا أيقونةٍ على الجوّال، فتستوي الثلاثةُ في سطر. */
  compact?: boolean;
}) {
  const icon = `h-3.5 w-3.5 ${compact ? "max-sm:hidden" : ""}`;
  if (silenced) {
    return (
      <PostAction url="/api/signal" body={{ key: signalKey, action: "reopen" }} variant="quiet" done="أُعيد التنبيه">
        <T s="{0}أعد التنبيه" a={[<RotateCcw key="0" className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />]} /></PostAction>
    );
  }
  return (
    <>
      <PostAction
        url="/api/signal"
        body={{ key: signalKey, action: "snooze", days: snoozeDays }}
        undo={{ body: { key: signalKey, action: "reopen" } }}
        variant="quiet"
      >
        <T s="{0}ذكّرني بعد {1}" a={[<Clock key="0" className={icon} strokeWidth={2} aria-hidden />, snoozeDays === 7 ? "أسبوع" : snoozeDays === 30 ? "شهر" : `${snoozeDays} يوماً`]} /></PostAction>
      <PostAction
        url="/api/signal"
        body={{ key: signalKey, action: "dismiss" }}
        undo={{ body: { key: signalKey, action: "reopen" } }}
        variant="quiet"
      >
        <BellOff className={icon} strokeWidth={2} aria-hidden />
        {dismissLabel}
      </PostAction>
    </>
  );
}
