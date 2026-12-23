/**
 * الاتّجاه — «هل أبيع أكثر أم أقلّ ممّا أقدر عليه؟ وأين ذهب الفرق؟».
 *
 * كانت كلُّ مقارنةٍ في النظام بأسبوعٍ مضى أو بمعتاد أربعة أسابيع، فالانزلاقُ البطيء يصير هو «المعتاد»:
 * نزلت المبيعاتُ من ٥٬٧٠٠ إلى ٣٬٨٠٠ في اليوم على خمسة أشهر ولم يُقل شيء، لأنّ كلَّ أسبوعٍ
 * كان قريباً ممّا قبله. فالمقارنةُ هنا بشيئين معاً: الأربعةُ أسابيع التي قبلها، و**أفضلُ أربعةٍ بلغها المقهى**.
 *
 * والفرقُ يُقسَّم على أوقات الأسبوع قسمةً تامّة (مجموعُها الفرقُ نفسُه هللةً بهللة)، ثمّ يُسأل عنه:
 * زبائنُ أقلّ، أم طلباتٌ أصغر؟ — فالعلاجُ مختلف.
 */
import { WEEKDAY_LABEL } from "@/lib/sales/weekday-habit";
import { addDays } from "@/lib/riyadh-time";
import {
  DAYPARTS, WINDOW_DAYS, byDay, changeBp, daypartOf, inRange, sumDays, weekdayOf,
  type Cell, type DaypartId, type Tally,
} from "./cube";

export interface Window extends Tally { from: string; to: string; openDays: number }

export interface Segment {
  key: string;
  /** أقوى يومين أم باقي الأسبوع. */
  peak: boolean;
  daypart: DaypartId;
  label: string;
  now: Tally;
  before: Tally;
  deltaMinor: number;
}

export type Direction = "FALLING" | "RISING" | "STEADY";

export interface Trend {
  now: Window;
  before: Window;
  /** أعلى أربعة أسابيع متتالية بعد شهري الافتتاح — قد تكون هي الحاليّة. */
  best: Window;
  deltaMinor: number;
  deltaBp: number | null;
  vsBestMinor: number;
  vsBestBp: number | null;
  /** من الأسابيع الأربعة الأخيرة: كم منها دون متوسّط الأربعة التي قبلها. */
  weeksBelow: number;
  direction: Direction;
  /** أدنى من أفضل ما بلغه بكثير، وإن كان الشهرُ الأخير ثابتاً — الانزلاقُ البطيء. */
  slide: boolean;
  /** جزءُ الفرق الذي سببُه عددُ الطلبات، والباقي حجمُها. مجموعُهما `deltaMinor`. */
  ordersEffectMinor: number;
  ticketEffectMinor: number;
  /** أقوى يومين في الأسبوع (0 الأحد … 6 السبت). */
  peakWeekdays: [number, number];
  /** كلُّ الأوقات، الأكبرُ أثراً في اتّجاه الفرق أوّلاً. مجموعُ فروقها `deltaMinor`. */
  segments: Segment[];
  /** أسابيعُ كاملةٌ تنتهي بآخر يومٍ مكتمل — الأقدمُ أوّلاً. */
  weeks: Window[];
  /**
   * متوسّطُ آخر أسبوعين مقابل متوسّط الأربعة التي قبلهما. أربعةُ أسابيع بأربعةٍ تُخفي انكساراً في وسطها:
   * نزلت المبيعاتُ ٢٧٪ في أسبوعين (ديسمبر ٢٠٢٦) والعنوانُ يقول «١٤٪». `null` لا ستّةَ أسابيع كاملة.
   */
  latestBp: number | null;
}

/** ما دونه تذبذبٌ لا اتّجاه. */
export const TREND_BP = 500;
/** دون أفضل ما بلغه بهذا فأكثر: انزلاقٌ يُقال ولو ثبت الشهرُ الأخير. */
export const SLIDE_BP = 1_500;
/** زحامُ الافتتاح ليس ما يقدر عليه المقهى كلَّ شهر: أوّلُ ثمانية أسابيع لا يُقاس بها «الأفضل». */
export const OPENING_DAYS = 56;
/** أدنى أيّامٍ مفتوحة في كلّ نافذةٍ ليُقارَن بها — إجازةٌ من أربعة أيّام تُفسد الحكم. */
export const MIN_OPEN_DAYS = 25;

function windowOf(days: ReadonlyMap<string, Tally>, to: string, length = WINDOW_DAYS): Window {
  const from = addDays(to, -(length - 1));
  return { from, to, ...sumDays(days, from, to) };
}

/** متوسّطُ الطلب بالهللة — `null` بلا طلبات. */
export const ticketOf = (t: Tally): number | null => (t.orders > 0 ? Math.round(t.paidMinor / t.orders) : null);

/** أعلى يومين متوسّطاً في النافذة، بترتيب الأسبوع. */
export function peakWeekdaysOf(cells: readonly Cell[]): [number, number] {
  const sums = Array.from({ length: 7 }, () => 0);
  for (const c of cells) sums[weekdayOf(c.day)] += c.paidMinor;
  const [a, b] = sums.map((v, wd) => ({ v, wd })).sort((x, y) => y.v - x.v || x.wd - y.wd);
  return a.wd < b.wd ? [a.wd, b.wd] : [b.wd, a.wd];
}

export const peakLabel = (p: readonly [number, number]) => `${WEEKDAY_LABEL[p[0]]} و${WEEKDAY_LABEL[p[1]]}`;

/** آخرُ سبتٍ اكتمل قبل يوم العمل الجاري — الحكمُ أسبوعيّ، فلا يتبدّل الرقمُ كلَّ صباحٍ ولا يختلف بين شاشتين. */
export function lastCompleteWeekEnd(businessDay: string): string {
  return addDays(businessDay, -(weekdayOf(businessDay) + 1));
}

/**
 * @param lastDay آخرُ يوم عملٍ اكتمل — اليومُ الجاري خارجه وإلّا بدا كلُّ صباحٍ نزولاً.
 * @returns `null` حين لا يكفي التاريخُ المقروء لنافذتين — «غير معروف» لا «ثابت».
 */
export function buildTrend(cells: readonly Cell[], lastDay: string): Trend | null {
  const days = byDay(cells.filter((c) => c.day <= lastDay));
  const known = [...days.keys()].sort();
  const firstDay = known[0];
  if (!firstDay || firstDay > addDays(lastDay, -(2 * WINDOW_DAYS - 1))) return null;

  const now = windowOf(days, lastDay);
  const before = windowOf(days, addDays(lastDay, -WINDOW_DAYS));
  if (now.openDays < MIN_OPEN_DAYS || before.openDays < MIN_OPEN_DAYS) return null;

  const weeks: Window[] = [];
  for (let to = lastDay; addDays(to, -6) >= firstDay; to = addDays(to, -7)) weeks.unshift(windowOf(days, to, 7));

  let best = now;
  const settled = addDays(firstDay, OPENING_DAYS);
  for (let to = lastDay; addDays(to, -(WINDOW_DAYS - 1)) >= settled; to = addDays(to, -7)) {
    const w = windowOf(days, to);
    if (w.paidMinor > best.paidMinor) best = w;
  }

  const deltaMinor = now.paidMinor - before.paidMinor;
  const deltaBp = changeBp(now.paidMinor, before.paidMinor);
  const recent = weeks.slice(-4);
  const weeksBelow = recent.filter((w) => w.paidMinor * 4 < before.paidMinor).length;
  const weeksAbove = recent.filter((w) => w.paidMinor * 4 > before.paidMinor).length;
  const direction: Direction =
    deltaBp !== null && deltaBp <= -TREND_BP && weeksBelow >= 3 ? "FALLING"
      : deltaBp !== null && deltaBp >= TREND_BP && weeksAbove >= 3 ? "RISING"
        : "STEADY";
  const vsBestMinor = now.paidMinor - best.paidMinor;
  const vsBestBp = changeBp(now.paidMinor, best.paidMinor);

  /* الأثران يجمعان الفرقَ تماماً: ما يخصّ العددَ بسعر الطلب السابق، والباقي حجمُ الطلب */
  const ordersEffectMinor = before.orders > 0 ? Math.round(((now.orders - before.orders) * before.paidMinor) / before.orders) : 0;

  const windowCells = cells.filter((c) => inRange(c.day, before.from, now.to));
  const peakWeekdays = peakWeekdaysOf(windowCells);
  const segments = new Map<string, Segment>();
  for (const peak of [true, false]) {
    for (const p of DAYPARTS) {
      const key = `${peak ? "PEAK" : "REST"}:${p.id}`;
      segments.set(key, {
        key, peak, daypart: p.id,
        label: `${p.label}، ${peak ? peakLabel(peakWeekdays) : "باقي الأسبوع"}`,
        now: { orders: 0, paidMinor: 0 }, before: { orders: 0, paidMinor: 0 }, deltaMinor: 0,
      });
    }
  }
  for (const c of windowCells) {
    const peak = peakWeekdays.includes(weekdayOf(c.day));
    const s = segments.get(`${peak ? "PEAK" : "REST"}:${daypartOf(c.hour)}`);
    if (!s) continue;
    const side = c.day >= now.from ? s.now : s.before;
    side.orders += c.orders;
    side.paidMinor += c.paidMinor;
  }
  const sign = deltaMinor < 0 ? 1 : -1;
  const list = [...segments.values()]
    .map((s) => ({ ...s, deltaMinor: s.now.paidMinor - s.before.paidMinor }))
    .filter((s) => s.now.paidMinor !== 0 || s.before.paidMinor !== 0)
    .sort((a, b) => sign * (a.deltaMinor - b.deltaMinor) || a.key.localeCompare(b.key));

  return {
    now, before, best, deltaMinor, deltaBp, vsBestMinor, vsBestBp, weeksBelow, direction,
    slide: vsBestBp !== null && vsBestBp <= -SLIDE_BP,
    ordersEffectMinor, ticketEffectMinor: deltaMinor - ordersEffectMinor,
    peakWeekdays, segments: list, weeks, latestBp: latestOf(weeks),
  };
}

function latestOf(weeks: readonly Window[]): number | null {
  const six = weeks.slice(-6);
  if (six.length < 6 || six.some((w) => w.openDays < 7)) return null;
  const paid = (list: readonly Window[]) => list.reduce((s, w) => s + w.paidMinor, 0);
  return changeBp(paid(six.slice(4)) * 2, paid(six.slice(0, 4)));
}

/**
 * الأوقاتُ التي تفسّر معظمَ الفرق — أقلُّ عددٍ منها يبلغ أربعةَ أخماسه، وثلاثةٌ على الأكثر.
 * «أين أبدأ؟» لا «هذه عشرةُ أرقام».
 */
export function mainSegments(t: Trend): Segment[] {
  if (t.deltaMinor === 0) return [];
  const same = t.segments.filter((s) => Math.sign(s.deltaMinor) === Math.sign(t.deltaMinor));
  const goal = Math.abs(t.deltaMinor) * 4;
  const out: Segment[] = [];
  let acc = 0;
  for (const s of same) {
    if (out.length === 3 || acc * 5 >= goal) break;
    out.push(s);
    acc += Math.abs(s.deltaMinor);
  }
  return out;
}
