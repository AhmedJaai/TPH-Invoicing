import { Hourglass } from "lucide-react";
import { Money } from "./money";
import { DAY, countNounGen } from "@/lib/arabic";
import { RUNWAY_BLOCK_LABEL } from "@/lib/cash-runway";
import { loadRunway } from "@/services/cash-runway.service";
import { T } from "@/components/i18n/t";

/**
 * سطرٌ تحت الرصيد: «يغطّي نحو ٢٣ يوماً من الصادر» بأساسه — أو لماذا لا يُحسب.
 * حدٌّ أدنى: الواردُ غير محسوب، ويُقال ذلك في السطر نفسه.
 */
export async function RunwayLine() {
  const r = await loadRunway();
  /* الرصيدُ المجهول تقوله البطاقةُ نفسُها — لا يُكرَّر تحتها */
  if (r.blocked === "NO_BALANCE") return null;
  return (
    <p className="flex items-start gap-2 text-xs leading-relaxed text-ink-soft">
      <Hourglass className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" strokeWidth={2} aria-hidden />
      {r.days === null || r.dailyOutflowMinor === null ? (
        <span className="text-muted"><T s="أيام النقد الباقية: {0}." a={[r.blocked ? RUNWAY_BLOCK_LABEL[r.blocked] : "لا يمكن حسابها"]} /></span>
      ) : (
        <span>
          <T s="يكفي الرصيد نحو {0} من المصروفات، بمعدل {1} يومياً في آخر {2} من الكشف، على افتراض أنه لن يدخل مال. الداخل غير محسوب." a={[<span key="0" className="font-bold text-ink">{r.days === 0 ? "صفر أيام" : countNounGen(r.days, DAY)}</span>, <Money key="1" minor={r.dailyOutflowMinor} />, countNounGen(r.basisDays, DAY)]} />
          {r.sentMinor > 0 && <T s=" حُسب بعد طرح {0} أرباحاً حوّلتها ولم يصل كشفها." a={[<Money key="0" minor={r.sentMinor} />]} />}
        </span>
      )}
    </p>
  );
}
