/**
 * «ما غاب عن البيع» — المبيعاتُ ليست الطلب: صنفٌ لم يُبع قد يكون غير موجودٍ لا غير مرغوب.
 *
 * كانت كلُّ شاشةٍ تقرأ ما بيع، فصنفٌ غاب ثمانية أيّامٍ يظهر «يُباع قليلاً، راجع بقاءه» ولا يقول أحدٌ إنّه لم
 * يكن على القائمة. ولا يسجّل فودكس متى نفد الصنف. فيُعرف من البيع نفسِه: يُحسب كم مرّةً كان **يُنتظر** أن
 * يُطلب في الطلبات التي مرّت بلا بيعه، بنصيبه من مثلها (وقتُ اليوم، والخميسُ والجمعة أو غيرُهما). فإن
 * انتُظر ثماني مرّاتٍ ولم يُطلب ولا مرّة فليست صدفة (أقلُّ من واحدٍ في الألف).
 *
 * ولا يُقال «نفد»: قد يكون أُوقف قصداً. ومشروبُ الموظّف شاهدٌ أنّ الصنف موجود وإن لم يشتره زبون —
 * الكورتادو لم يُبع أسبوعاً وصُنع لموظّفٍ في وسطه.
 *
 * دالّةٌ خالصة. المالُ هللاتٌ والكمّيّةُ مِلّي، والمنتظَرُ تقديرٌ يُقرَّب مرّةً في آخره.
 */
import { DAYPARTS, WINDOW_DAYS, daypartOf, weekdayOf } from "./cube";
import { addDays, daysBetween } from "@/lib/riyadh-time";

export interface OrderSeen {
  /** لحظةُ الطلب، بالثواني. */
  at: number;
  /** يومُ العمل. */
  day: string;
  /** ساعةُ الرياض ٠–٢٣. */
  hour: number;
  /** ما في الطلب من أصنافٍ وإضافات، شاملاً الضريبة. */
  totalMinor: number;
}

/** صنفٌ في طلب — `order` موضعُ الطلب في القائمة المرتّبة. */
export interface ItemSold { order: number; key: string; name: string; quantityMilli: number }
/** صُنع لموظّف: لا يُعدّ بيعاً، ويشهد أنّ الصنف موجود. */
export interface MadeForStaff { at: number; key: string }

export interface Absence {
  key: string;
  name: string;
  lastDay: string;
  /** لحظةُ آخر بيعٍ، وأوّلِ بيعٍ بعده — `null` لم يعد. */
  lastAt: number;
  backAt: number | null;
  backDay: string | null;
  /** طلباتٌ مرّت وهو غائب. */
  orders: number;
  /** كم كان يُنتظر أن يُباع منه فيها. */
  missedMilli: number;
  /** منها ما وقع داخل نافذة «القائمة». */
  missedInWindowMilli: number;
}

export type AbsenceEffect = "LOWER" | "SAME" | "UNKNOWN";
export interface AbsenceItem {
  key: string;
  name: string;
  /** الغيابُ يوماً أو أكثر — الأحدثُ أوّلاً. */
  gaps: Absence[];
  /** متوسّطُ الطلب في غيابه أمام مثلِه من الطلبات وهو موجود. */
  effect: AbsenceEffect;
  usualTicketMinor: number;
  absentTicketMinor: number;
}

/** صنفٌ ينتهي بيعُه قبل الإقفال ليلةً بعد ليلة ويعود في غده. */
export interface EndsEarly {
  key: string;
  name: string;
  nights: number;
  /** من كم ليلةٍ من ليالي ذلك اليوم. */
  ofNights: number;
  weekdays: number[];
  /** ساعةُ آخر بيعٍ المعتادة بدقائق اليوم، وكم طلباً يأتي بعدها. */
  medianMinute: number;
  medianOrdersAfter: number;
  effect: AbsenceEffect;
}

export interface AbsenceView {
  /** آخرُ يومٍ فيه بيعٌ مقروء. */
  asOf: string;
  now: Absence[];
  items: AbsenceItem[];
  /** لم يُبع منذ أسبوعين فأكثر: خرج من القائمة في الأغلب، ولا يُسأل عنه. */
  stopped: { key: string; name: string; lastDay: string }[];
  endsEarly: EndsEarly[];
  /** ما فات كلَّ صنفٍ في نافذة «القائمة» — ليُحكم عليه بما كان سيُباع لا بما بيع. */
  missedMilli: Record<string, number>;
}

/** كم يُقرأ من التاريخ: نافذةُ المعتاد قبل أقدم غيابٍ يُعرض. */
export const READ_DAYS = 120;
/** المعتادُ من آخر ألفٍ ومئة طلبٍ قبل الغياب — نحو ثمانية أيّام، فلا يُقاس على موسمٍ مضى. */
const USUAL_ORDERS = 1_100;
/** يُنتظر ثماني مرّاتٍ ولا يُباع ولا مرّة: احتمالُ الصدفة دون ٠٫٠٤٪. */
const EXPECTED_MIN = 8;
/** لا معتادَ لصنفٍ بيع أقلَّ من هذا في نافذته. */
const SOLD_MIN = 12;
/** نصيبُ وقتٍ قليلِ الطلبات يُسحب نحو نصيب الصنف كلِّه بهذا الوزن. */
const SHRINK = 60;
/** بعدها ليس غياباً بل خرج من القائمة. */
export const STOPPED_DAYS = 14;
const EARLY_DAYS = 56;
/** ليالٍ لا يُقال دونها «يتكرّر»، ونصيبُها من ليالي يومها. */
const EARLY_NIGHTS = 4;
const EARLY_SHARE_PCT = 60;
/** ما يُطلب في أقلَّ من طلبٍ من كلّ عشرين لا تكفي بقيّةُ ليلةٍ للحكم عليه. */
const EARLY_ITEM_PCT = 5;
/** فرقُ متوسّطٍ دون ضعف خطئه لا يُقال. */
const CLEAR_Z = 2;
const EFFECT_ORDERS = 60;

const CELLS = DAYPARTS.length * 2;
const cellOf = (o: Pick<OrderSeen, "day" | "hour">): number => {
  const wd = weekdayOf(o.day);
  return DAYPARTS.findIndex((d) => d.id === daypartOf(o.hour)) + (wd === 4 || wd === 5 ? DAYPARTS.length : 0);
};

/** أوّلُ طلبٍ لحظتُه عند هذه أو بعدها. */
function positionOf(orders: readonly OrderSeen[], at: number): number {
  let [a, b] = [0, orders.length];
  while (a < b) { const m = (a + b) >> 1; if (orders[m].at < at) a = m + 1; else b = m; }
  return a;
}
const median = (xs: readonly number[]): number => { const s = [...xs].sort((a, b) => a - b); return s[s.length >> 1] ?? 0; };

interface Span { from: number; to: number }

/** متوسّطُ الطلب في غياب الصنف أمام مثلِه (الوقتُ نفسُه واليومُ نفسُه) قبله وبعده. */
function effectOf(orders: readonly OrderSeen[], cells: readonly number[], spans: readonly Span[]): Pick<AbsenceItem, "effect" | "usualTicketMinor" | "absentTicketMinor"> {
  let [n, actual, usual, variance] = [0, 0, 0, 0];
  const absent = new Set<number>();
  for (const s of spans) for (let i = s.from; i < s.to; i++) absent.add(i);
  for (const s of spans) {
    const [count, sum, square] = [new Float64Array(CELLS), new Float64Array(CELLS), new Float64Array(CELLS)];
    let [N, S] = [0, 0];
    /* الجانبان معاً: البيعُ كلُّه يصعد وينزل، ومن قاس على ما قبله وحده نسب النزولَ إلى الصنف */
    for (const [a, b] of [[Math.max(0, s.from - USUAL_ORDERS), s.from], [s.to, Math.min(orders.length, s.to + USUAL_ORDERS)]]) {
      for (let i = a; i < b; i++) {
        if (absent.has(i)) continue;
        const [c, v] = [cells[i], orders[i].totalMinor];
        count[c]++; sum[c] += v; square[c] += v * v; N++; S += v;
      }
    }
    if (N < USUAL_ORDERS / 4) continue;
    for (let i = s.from; i < s.to; i++) {
      const c = cells[i];
      const mean = (sum[c] + (30 * S) / N) / (count[c] + 30);
      usual += mean; actual += orders[i].totalMinor; n++;
      variance += count[c] > 5 ? square[c] / count[c] - (sum[c] / count[c]) ** 2 : (S / N) ** 2;
    }
  }
  if (n < EFFECT_ORDERS || variance <= 0) return { effect: "UNKNOWN", usualTicketMinor: 0, absentTicketMinor: 0 };
  const z = (actual - usual) / Math.sqrt(variance);
  return { effect: z <= -CLEAR_Z ? "LOWER" : "SAME", usualTicketMinor: Math.round(usual / n), absentTicketMinor: Math.round(actual / n) };
}

/**
 * @param orders طلباتُ الزبائن مرتّبةً باللحظة.
 * @returns `null` لا يكفي ما قُرئ لمعرفة المعتاد.
 */
export function findAbsences(orders: readonly OrderSeen[], sold: readonly ItemSold[], staff: readonly MadeForStaff[]): AbsenceView | null {
  const N = orders.length;
  if (N < USUAL_ORDERS) return null;
  const asOf = orders[N - 1].day;
  const cells = orders.map(cellOf);
  /* كلُّ يومِ عملٍ وموضعُ أوّل طلبٍ فيه */
  const days: { day: string; from: number; to: number }[] = [];
  orders.forEach((o, i) => {
    const d = days[days.length - 1];
    if (d?.day === o.day) d.to = i + 1; else days.push({ day: o.day, from: i, to: i + 1 });
  });
  const nextDay = new Map(days.map((d, i) => [d.day, days[i + 1]?.day]));
  const lastFullDay = days[days.length - 2]?.day ?? asOf;
  const [windowFrom, earlyFrom] = [addDays(asOf, -(WINDOW_DAYS - 1)), addDays(asOf, -(EARLY_DAYS - 1))];
  /* «في كلّ خميس»: من كم خميس */
  const nightsOf = new Map<number, number>();
  for (const { day: d } of days) if (d >= earlyFrom && d < asOf) nightsOf.set(weekdayOf(d), (nightsOf.get(weekdayOf(d)) ?? 0) + 1);

  const items = new Map<string, { name: string; milli: Map<number, number>; seen: Set<number> }>();
  for (const s of sold) {
    const it = items.get(s.key) ?? items.set(s.key, { name: s.name, milli: new Map(), seen: new Set() }).get(s.key)!;
    it.name = s.name;
    it.milli.set(s.order, (it.milli.get(s.order) ?? 0) + s.quantityMilli);
    it.seen.add(s.order);
  }
  for (const m of staff) items.get(m.key)?.seen.add(Math.min(positionOf(orders, m.at), N - 1));

  const view: AbsenceView = { asOf, now: [], items: [], stopped: [], endsEarly: [], missedMilli: {} };
  for (const [key, it] of items) {
    const at = [...it.seen].sort((a, b) => a - b);
    const before = new Int32Array(N + 1);
    const milliBefore = new Float64Array(N + 1);
    for (let i = 0; i < N; i++) { const q = it.milli.get(i); before[i + 1] = before[i] + (q ? 1 : 0); milliBefore[i + 1] = milliBefore[i] + (q ?? 0); }

    const lastSale = orders[at[at.length - 1]];
    const isStopped = daysBetween(lastSale.day, asOf) >= STOPPED_DAYS;
    const gaps: (Absence & Span)[] = [];
    for (let k = 0; k < at.length; k++) {
      const [x, y] = [at[k], at[k + 1] ?? N];
      const from = Math.max(0, x - USUAL_ORDERS);
      const had = before[x + 1] - before[from];
      if (had < SOLD_MIN || y - x - 1 < EXPECTED_MIN) continue;
      const [hits, all] = [new Float64Array(CELLS), new Float64Array(CELLS)];
      for (let i = from; i <= x; i++) { all[cells[i]]++; if (it.milli.has(i)) hits[cells[i]]++; }
      const share = had / (x - from + 1);
      const perSale = (milliBefore[x + 1] - milliBefore[from]) / had;
      let [expected, inWindow] = [0, 0];
      for (let i = x + 1; i < y; i++) {
        const e = (hits[cells[i]] + SHRINK * share) / (all[cells[i]] + SHRINK);
        expected += e;
        if (orders[i].day >= windowFrom) inWindow += e;
      }
      if (expected < EXPECTED_MIN) continue;
      const [last, back] = [orders[x], y < N ? orders[y] : null];
      if (back === null && isStopped) continue;
      /* الغيابُ يومُ عملٍ كاملٌ فأكثر: من انتهى في ليلته وعاد في غده يُقال في «ينتهي قبل الإقفال» */
      if (back === null ? last.day >= lastFullDay : back.day === nextDay.get(last.day) || back.day === last.day) continue;
      const missedInWindowMilli = Math.round(inWindow * perSale);
      if (missedInWindowMilli > 0) view.missedMilli[key] = (view.missedMilli[key] ?? 0) + missedInWindowMilli;
      gaps.push({
        key, name: it.name, lastDay: last.day, lastAt: last.at, backAt: back?.at ?? null, backDay: back?.day ?? null,
        orders: y - x - 1, missedMilli: Math.round(expected * perSale), missedInWindowMilli, from: x + 1, to: y,
      });
    }

    if (isStopped) {
      /* ما كان يُباع فعلاً وتوقّف — لا صنفٌ جُرّب مرّتين */
      if (lastSale.day >= addDays(asOf, -EARLY_DAYS) && at.length >= SOLD_MIN) view.stopped.push({ key, name: it.name, lastDay: lastSale.day });
    } else {
      const recent = gaps.filter((g) => g.backDay === null || g.backDay >= windowFrom);
      if (recent.length > 0) {
        const strip = (g: Absence & Span): Absence => ({ key: g.key, name: g.name, lastDay: g.lastDay, lastAt: g.lastAt, backAt: g.backAt, backDay: g.backDay, orders: g.orders, missedMilli: g.missedMilli, missedInWindowMilli: g.missedInWindowMilli });
        view.items.push({ key, name: it.name, gaps: recent.map(strip).reverse(), ...effectOf(orders, cells, gaps) });
        view.now.push(...recent.filter((g) => g.backAt === null).map(strip));
      }
    }
    if (isStopped || before[N] * 100 < N * EARLY_ITEM_PCT) continue;
    const early = earlyPattern(key, it.name, endsOf(orders, cells, days.filter((d) => d.day < asOf), at, it.milli, earlyFrom), nightsOf);
    if (early) view.endsEarly.push({ ...early.found, effect: effectOf(orders, cells, early.nights).effect });
  }
  view.now.sort((a, b) => b.missedMilli - a.missedMilli);
  /* الغائبُ الآن أوّلاً: هو وحده ما يُفعل فيه شيءٌ اليوم */
  const isNow = (i: AbsenceItem) => Number(i.gaps[0].backAt === null);
  view.items.sort((a, b) => isNow(b) - isNow(a) || sumMissed(b) - sumMissed(a));
  view.stopped.sort((a, b) => b.lastDay.localeCompare(a.lastDay));
  view.endsEarly.sort((a, b) => b.nights - a.nights);
  return view;
}

interface Night extends Span { day: string; minute: number; after: number }

/**
 * ليالٍ انتهى فيها الصنفُ وبقي من الطلبات ما كان يُنتظر أن يُطلب فيه ثمانيَ مرّات.
 *
 * والمعتادُ هنا ممّا قبل آخر بيعٍ في كلّ يومٍ وحده: صنفٌ ينتهي كلَّ جمعةٍ عند العاشرة نصيبُه بعدها صفر،
 * فمن قاس على اليوم كلِّه قال «لا يُطلب ليلاً» وصدّق الغيابَ نفسَه.
 */
function endsOf(orders: readonly OrderSeen[], cells: readonly number[], days: readonly (Span & { day: string })[], at: readonly number[], milli: ReadonlyMap<number, number>, since: string): Night[] {
  const ended = new Uint8Array(orders.length);
  const lastIn = new Map<string, number>();
  for (const i of at) lastIn.set(orders[i].day, i);
  for (const d of days) for (let i = (lastIn.get(d.day) ?? d.from - 1) + 1; i < d.to; i++) ended[i] = 1;
  const out: Night[] = [];
  for (const d of days) {
    const x = lastIn.get(d.day);
    if (x === undefined || d.day < since || d.to - x - 1 < EXPECTED_MIN) continue;
    const [hits, all] = [new Float64Array(CELLS), new Float64Array(CELLS)];
    let [H, A] = [0, 0];
    for (let i = Math.max(0, x - USUAL_ORDERS); i <= x; i++) {
      if (ended[i]) continue;
      all[cells[i]]++; A++;
      if (milli.has(i)) { hits[cells[i]]++; H++; }
    }
    if (H < SOLD_MIN) continue;
    let expected = 0;
    for (let i = x + 1; i < d.to; i++) expected += (hits[cells[i]] + (SHRINK * H) / A) / (all[cells[i]] + SHRINK);
    if (expected >= EXPECTED_MIN) out.push({ day: d.day, minute: Math.floor(orders[x].at / 60), after: d.to - x - 1, from: x + 1, to: d.to });
  }
  return out;
}

const sumMissed = (i: AbsenceItem) => i.gaps.reduce((s, g) => s + g.missedMilli, 0);

function earlyPattern(key: string, name: string, nights: readonly Night[], nightsOf: ReadonlyMap<number, number>): { found: Omit<EndsEarly, "effect">; nights: Night[] } | null {
  const by = new Map<number, Night[]>();
  for (const n of nights) by.set(weekdayOf(n.day), [...(by.get(weekdayOf(n.day)) ?? []), n]);
  const often = [...by].filter(([wd, list]) => list.length >= EARLY_NIGHTS && list.length * 100 >= (nightsOf.get(wd) ?? 0) * EARLY_SHARE_PCT).sort((a, b) => a[0] - b[0]);
  if (often.length === 0) return null;
  const all = often.flatMap(([, list]) => list);
  return {
    nights: all,
    found: {
      key, name, nights: all.length, ofNights: often.reduce((s, [wd]) => s + (nightsOf.get(wd) ?? 0), 0), weekdays: often.map(([wd]) => wd),
      medianMinute: median(all.map((n) => riyadhMinute(n.minute))) % MINUTES, medianOrdersAfter: median(all.map((n) => n.after)),
    },
  };
}

const MINUTES = 24 * 60;
/** دقيقةُ يوم العمل بتوقيت الرياض — ما بعد منتصف الليل يتبع ليلتَه فيُرتَّب بعدها. */
function riyadhMinute(epochMinute: number): number {
  const m = (epochMinute + 3 * 60) % MINUTES;
  return m < 5 * 60 ? m + MINUTES : m;
}
