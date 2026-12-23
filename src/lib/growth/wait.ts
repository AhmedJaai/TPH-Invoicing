/**
 * «هل البطءُ سببُ النقص؟» — انتظارُ الطلبات في الأوقات التي نقصت بعينها، لا في اليوم كلِّه.
 *
 * كانت الصفحةُ تعرض رقماً واحداً لليوم: «انتظارُ أبطأ الطلبات زاد ٢٣٪» بجانب «المبيعات تنزل ١٤٪»،
 * فيُفهم أنّ البطء طرد الزبائن. والأرقامُ تقول العكس (٢٣ ديسمبر ٢٠٢٦): النقصُ في ليل الخميس
 * والجمعة، والبطءُ في الصباح. فلا يُوضَع الرقمان متجاورين إلّا مقيسين على الوقت نفسِه.
 */
import { formatDuration, serviceSpeed, type PrepSample } from "@/lib/finance/performance";
import { DAYPARTS, changeBp, daypartOf, weekdayOf, type DaypartId } from "./cube";
import { mainSegments, type Trend } from "./trend";

export interface DatedSample extends PrepSample { day: string }

/** دون هذا من الطلبات المقيسة لا يُقال «أبطأ». */
export const MIN_TIMED = 100;
/** ما دونه ليس زيادةً تُقال. */
const SLOWER_BP = 1_500;
/** وما دون هذا «لم يزد». */
const SAME_BP = 700;

export interface WaitPair { nowSec: number; beforeSec: number; bp: number }

export interface WaitView {
  /** أبطأ الطلبات (طلبٌ من كلّ عشرة ينتظر أكثر) في الأوقات التي تفسّر معظم الفرق — `null` لا يكفي ما قيس. */
  inMain: WaitPair | null;
  /** أكثرُ وقتٍ من اليوم زاد انتظارُه زيادةً تُقال — `null` لم يزد في وقت. */
  worst: (WaitPair & { daypart: DaypartId; label: string }) | null;
}

function pair(now: readonly PrepSample[], before: readonly PrepSample[]): WaitPair | null {
  const [a, b] = [serviceSpeed(now), serviceSpeed(before)];
  if (a.measured < MIN_TIMED || b.measured < MIN_TIMED || a.p90Sec === null || b.p90Sec === null) return null;
  const bp = changeBp(a.p90Sec, b.p90Sec);
  return bp === null ? null : { nowSec: a.p90Sec, beforeSec: b.p90Sec, bp };
}

export function waitView(t: Trend, now: readonly DatedSample[], before: readonly DatedSample[]): WaitView {
  const main = new Set(mainSegments(t).map((s) => s.key));
  const inMainOf = (xs: readonly DatedSample[]) => xs.filter((x) =>
    main.has(`${t.peakWeekdays.includes(weekdayOf(x.day)) ? "PEAK" : "REST"}:${daypartOf(x.hour)}`));
  const parts = DAYPARTS.flatMap((p) => {
    const only = (xs: readonly DatedSample[]) => xs.filter((x) => daypartOf(x.hour) === p.id);
    const w = pair(only(now), only(before));
    return w && w.bp >= SLOWER_BP ? [{ ...w, daypart: p.id, label: p.label }] : [];
  });
  return {
    inMain: main.size === 0 ? null : pair(inMainOf(now), inMainOf(before)),
    worst: parts.sort((a, b) => b.bp - a.bp)[0] ?? null,
  };
}

/** جملةُ الصفحة تحت «أين نقصت» — `null` المبيعاتُ لا تنزل أو لا يكفي ما قيس. ولا تقول «السبب». */
export function waitSentence(t: Trend, w: WaitView): string | null {
  if (t.direction !== "FALLING" || w.inMain === null) return null;
  const { nowSec, beforeSec, bp } = w.inMain;
  const was = `كان أبطأ الطلبات ينتظر ${formatDuration(beforeSec)} وصار ${formatDuration(nowSec)}`;
  if (bp >= SLOWER_BP) return `والانتظار زاد في هذه الأوقات نفسها: ${was}. ابدأ به.`;
  if (bp > SAME_BP) return `والانتظار في هذه الأوقات زاد قليلاً: ${was}.`;
  if (bp > 0) return `والانتظار في هذه الأوقات بقي كما هو تقريباً: ${was}. فلا يظهر أن البطء هو ما أنقصها.`;
  return `والانتظار في هذه الأوقات لم يزد: ${was}. فلا يظهر أن البطء هو ما أنقصها.`;
}
