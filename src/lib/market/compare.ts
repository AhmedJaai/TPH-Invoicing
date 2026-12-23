/**
 * «نزلت مبيعاتي — أم نزل السوق كلُّه؟» و«ماذا ينتظرني في الأسابيع القادمة؟».
 *
 * النظامُ يعرف المقهى وحده، والمقهى لم يُكمل سنة: فلا يُعرف منه موسمٌ ولا يُقال أهذا النزولُ من عنده أم
 * من جيوب الناس. وإنفاقُ المملكة في المطاعم والمقاهي منشورٌ أسبوعاً بأسبوع (`pos-report.ts`) بأسابيعنا
 * نفسِها، فيُقسم به الفرقُ قسمةً تامّة: ما فعله السوق (لو سار المقهى معه)، والباقي من عند المقهى.
 *
 * والمقارنةُ على الأسابيع التي نُشرت وحدها: التقريرُ يصدر الثلاثاء، فأسبوعٌ لم يُنشر لا يُخمَّن.
 */
import { addDays } from "@/lib/riyadh-time";
import { changeBp } from "@/lib/growth/cube";
import type { Trend, Window } from "@/lib/growth/trend";
import type { MarketWeek } from "./pos-report";

const WEEKS = 4;
/** أقلُّ من هذا والسوقُ «ثابت». */
export const FLAT_BP = 300;
const MILLION_MINOR = 100_000_000;

export interface MarketRow {
  weekStart: string;
  weekEnd: string;
  marketMinor: number;
  cafeMinor: number;
  /** ما وصل المقهى من كلّ مليون ريالٍ صُرفت في مطاعم المملكة ومقاهيها. */
  perMillionMinor: number;
}

export type Blame = "CAFE" | "MARKET" | "BOTH" | "AHEAD" | "NONE";

export interface MarketCompare {
  from: string;
  to: string;
  /** تغيّرُ آخر أربعة أسابيع منشورة عن الأربعة التي قبلها. */
  marketBp: number;
  /** وكلُّ ما دُفع بالبطاقات في جدّة في الأسابيع نفسها — شاهدٌ من المدينة، لا من المقاهي وحدها. */
  cityBp: number | null;
  cafeBp: number;
  deltaMinor: number;
  /** ما كان المقهى سيتغيّر لو سار مع السوق، والباقي من عنده — مجموعُهما `deltaMinor`. */
  marketEffectMinor: number;
  ownEffectMinor: number;
  blame: Blame;
  /** مقابل أفضل أربعة أسابيع بلغها المقهى — `null` لم يُنشر أحدُ أسابيعها أو هي الحاليّة. */
  sinceBest: { from: string; to: string; marketBp: number; cafeBp: number } | null;
  rows: MarketRow[];
}

const sum = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0);

/** إنفاقُ السوق في أربعة أسابيع تبدأ بـ`from` — `null` إن غاب أسبوعٌ منها. */
function marketOver(byWeek: ReadonlyMap<string, MarketWeek>, from: string, pick: (w: MarketWeek) => number = (w) => w.cafes.minor): number | null {
  const list = Array.from({ length: WEEKS }, (_, i) => byWeek.get(addDays(from, i * 7)));
  return list.every((w) => w !== undefined) ? sum(list.map((w) => pick(w!))) : null;
}

function blameOf(cafeBp: number, marketBp: number): Blame {
  if (Math.abs(cafeBp) < FLAT_BP && Math.abs(marketBp) < FLAT_BP) return "NONE";
  if (cafeBp >= marketBp + FLAT_BP) return "AHEAD";
  if (cafeBp <= -FLAT_BP) return marketBp > -FLAT_BP ? "CAFE" : cafeBp >= marketBp - FLAT_BP ? "MARKET" : "BOTH";
  return cafeBp <= marketBp - FLAT_BP ? "CAFE" : "NONE";
}

/** `null` لا يكفي ما نُشر لمقارنة أربعة أسابيع بأربعة — «غير معروف» لا «السوق ثابت». */
export function compareWithMarket(trend: Pick<Trend, "weeks" | "best" | "now">, market: readonly MarketWeek[]): MarketCompare | null {
  const byWeek = new Map(market.map((w) => [w.weekStart, w]));
  /* أسابيعُ المقهى الكاملة التي نُشر سوقُها، والأسبوعُ المبتور (إغلاقٌ أو قراءةٌ ناقصة) لا يُقاس به */
  const both = trend.weeks.filter((w) => byWeek.has(w.from));
  const last = both.at(-1);
  if (!last) return null;
  const cafe = (from: string): Window[] => trend.weeks.filter((w) => w.from >= from && w.from < addDays(from, WEEKS * 7));
  const nowFrom = addDays(last.from, -(WEEKS - 1) * 7);
  const beforeFrom = addDays(nowFrom, -WEEKS * 7);
  const [cafeNow, cafeBefore] = [cafe(nowFrom), cafe(beforeFrom)];
  const [marketNow, marketBefore] = [marketOver(byWeek, nowFrom), marketOver(byWeek, beforeFrom)];
  if (cafeNow.length !== WEEKS || cafeBefore.length !== WEEKS || marketNow === null || marketBefore === null) return null;

  const paidNow = sum(cafeNow.map((w) => w.paidMinor));
  const paidBefore = sum(cafeBefore.map((w) => w.paidMinor));
  const cafeBp = changeBp(paidNow, paidBefore);
  const marketBp = changeBp(marketNow, marketBefore);
  if (cafeBp === null || marketBp === null) return null;
  const [cityNow, cityBefore] = [marketOver(byWeek, nowFrom, (w) => w.city.minor), marketOver(byWeek, beforeFrom, (w) => w.city.minor)];
  const deltaMinor = paidNow - paidBefore;
  const marketEffectMinor = Math.round(paidBefore * (marketNow / marketBefore - 1));

  const bestMarket = trend.best.from === trend.now.from ? null : marketOver(byWeek, trend.best.from);
  const bestCafeBp = changeBp(paidNow, trend.best.paidMinor);
  const bestMarketBp = bestMarket === null ? null : changeBp(marketNow, bestMarket);

  return {
    from: nowFrom, to: last.to, marketBp, cafeBp, cityBp: cityNow === null || cityBefore === null ? null : changeBp(cityNow, cityBefore), deltaMinor, marketEffectMinor, ownEffectMinor: deltaMinor - marketEffectMinor,
    blame: blameOf(cafeBp, marketBp),
    sinceBest: bestMarketBp === null || bestCafeBp === null ? null : { from: trend.best.from, to: trend.best.to, marketBp: bestMarketBp, cafeBp: bestCafeBp },
    rows: both.filter((w) => w.openDays === 7).map((w) => {
      const marketMinor = byWeek.get(w.from)!.cafes.minor;
      return { weekStart: w.from, weekEnd: w.to, marketMinor, cafeMinor: w.paidMinor, perMillionMinor: Math.round((w.paidMinor * MILLION_MINOR) / marketMinor) };
    }),
  };
}

/* ─────────────────────────── ما ينتظر السوق ─────────────────────────── */

export interface SeasonWeek {
  weekStart: string;
  weekEnd: string;
  /** إنفاقُ الأسبوع المقابل من العام الماضي مقابل الأسابيع الأربعة التي سبقت هذه الأسابيعَ في عامها. */
  bp: number;
  /** فيه نزولُ الرواتب (السابعُ والعشرون وما بعده غالبُ أيّامه). */
  payday: boolean;
}

/** السنةُ تُقابَل بالأسبوع لا بالتاريخ: ٥٢ أسبوعاً، فيبقى الأحدُ أحداً. */
const YEAR_DAYS = 364;

/** أسبوعُ الرواتب: أربعةُ أيّامٍ منه على الأقلّ من السابع والعشرين إلى الثاني. */
export function isPaydayWeek(weekStart: string): boolean {
  const days = Array.from({ length: 7 }, (_, i) => Number(addDays(weekStart, i).slice(8, 10)));
  return days.filter((d) => d >= 27 || d <= 2).length >= 4;
}

/** الأسابيعُ الأربعة القادمة كما كانت العام الماضي. فارغةٌ إن لم يُنشر عامُها. */
export function seasonAhead(market: readonly MarketWeek[], today: string, weeks = WEEKS): SeasonWeek[] {
  const byWeek = new Map(market.map((w) => [w.weekStart, w]));
  /* الأحدُ القادم */
  let next = addDays(today, 1);
  while (new Date(`${next}T00:00:00Z`).getUTCDay() !== 0) next = addDays(next, 1);
  const base = marketOver(byWeek, addDays(next, -YEAR_DAYS - WEEKS * 7));
  if (base === null) return [];
  return Array.from({ length: weeks }, (_, i) => addDays(next, i * 7)).flatMap((weekStart) => {
    const then = byWeek.get(addDays(weekStart, -YEAR_DAYS));
    const bp = then ? changeBp(then.cafes.minor * WEEKS, base) : null;
    return bp === null ? [] : [{ weekStart, weekEnd: addDays(weekStart, 6), bp, payday: isPaydayWeek(weekStart) }];
  });
}

export interface RamadanAhead {
  startsOn: string;
  inDays: number;
  /** أوّلُ أسبوعين كاملين من رمضان الماضي، مقابل الأسابيع الأربعة قبله. */
  bp: number;
}

const HIJRI_PARTS = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura-nu-latn", { timeZone: "UTC", day: "numeric", month: "numeric" });

function isRamadanFirst(day: string): boolean {
  const p = HIJRI_PARTS.formatToParts(new Date(`${day}T12:00:00Z`));
  const get = (type: string) => p.find((x) => x.type === type)?.value;
  return get("month") === "9" && get("day") === "1";
}

/** أوّلُ رمضان بعد `day` (شاملاً) بتقويم أمّ القرى. */
export function ramadanFrom(day: string): string {
  for (let i = 0; i <= 384; i++) if (isRamadanFirst(addDays(day, i))) return addDays(day, i);
  throw new Error("لا رمضانَ في سنةٍ كاملة");
}

/** يُقال قبله بعشرة أسابيع — والتخطيطُ له يحتاجها. `null` بعيدٌ أو لم يُنشر رمضانُ الماضي. */
export function ramadanAhead(market: readonly MarketWeek[], today: string, withinDays = 70): RamadanAhead | null {
  const startsOn = ramadanFrom(today);
  const inDays = Math.round((Date.parse(startsOn) - Date.parse(today)) / 86_400_000);
  if (inDays > withinDays) return null;
  const last = ramadanFrom(addDays(startsOn, -360));
  const byWeek = new Map(market.map((w) => [w.weekStart, w]));
  let firstFull = last;
  while (new Date(`${firstFull}T00:00:00Z`).getUTCDay() !== 0) firstFull = addDays(firstFull, 1);
  const inside = [byWeek.get(firstFull), byWeek.get(addDays(firstFull, 7))];
  /* أسبوعُ بدايته نصفُه منه — فالأساسُ أربعةٌ قبله */
  const startWeek = addDays(firstFull, firstFull === last ? 0 : -7);
  const base = marketOver(byWeek, addDays(startWeek, -WEEKS * 7));
  if (base === null || inside.some((w) => w === undefined)) return null;
  const bp = changeBp(sum(inside.map((w) => w!.cafes.minor)) * 2, base);
  return bp === null ? null : { startsOn, inDays, bp };
}
