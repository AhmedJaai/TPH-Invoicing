/**
 * «غيّرتَ السعر. هل نفع؟» — يُقرأ من البيع نفسِه، بلا أن يسجّل أحدٌ شيئاً.
 *
 * سعرُ الصنف مكتوبٌ في كلّ سطرِ بيع، فتغيُّره ظاهرٌ: ماتشا بـ٢٩ حتى ٢٢ أغسطس، ثمّ بـ٢٥. ولم يُقَل لصاحبها قطّ
 * أعوّض ما زاد من البيع ما نقص من السعر؟ والجوابُ ثلاثُ خطوات:
 *
 * ١. **ما تغيّر معاً يُقاس معاً**: خُفّضت خمسةُ أصنافٍ في يومٍ واحد فانتقل الزبونُ من أحدها إلى الآخر — وقياسُ
 *    كلٍّ وحدَه يقول إنّ واحداً نجح وواحداً فشل، ولم يقع إلّا انتقال.
 * ٢. **المتوقَّع بلا تغيير**: ما كان يُباع منها، معدَّلاً بما جرى لباقي القائمة في الأسابيع نفسها.
 * ٣. **يُقارَن بما يلزم**: سعرٌ أقلّ يُبقي أقلّ من كلّ كوب، فلا يعوَّض إلّا ببيعٍ أكثر بقدرٍ معلوم. وما كان
 *    الفرقُ فيه دون تذبذب العدد نفسِه «غير واضح» لا «نجح».
 *
 * والعرضُ أيّاماً ثمّ يعود السعرُ (عرضُ اليوم الوطنيّ) ليس تغييرَ سعر: يُفصل ويُقاس بأيّام الأسبوع نفسها قبله.
 * خالصٌ بلا قاعدة. الهللاتُ والمِلّي صحيحة، والكلفةُ كلفةُ اليوم.
 */
import { netInsideGross } from "@/lib/vat";
import { addDays, daysBetween } from "@/lib/riyadh-time";

/** صنفٌ في يومٍ واحد. */
export interface DaySale { key: string; name: string; day: string; quantityMilli: number; salesMinor: number; unitMinor: number }

export interface PriceMove { key: string; name: string; fromMinor: number; toMinor: number }

/** أربعةُ أسابيع قبله وأربعةٌ بعده. */
export const PRICE_WINDOW_DAYS = 28;
/** دون أسبوعين لا يُحكم. */
export const PRICE_MIN_DAYS = 14;
/** سعرٌ دام أقلّ من هذا ثمّ عاد كما كان عرضٌ لا تغيير. */
const PROMO_MAX_DAYS = 10;
/** ما تغيّر في أسبوعٍ واحد قرارٌ واحد. */
const SAME_DECISION_DAYS = 7;
/** أقلُّ ما يُباع قبله ليُقاس. */
const MIN_UNITS = 30;

export type PriceVerdict = "WAIT" | "PAID" | "LOST" | "UNCLEAR";

export interface PriceEvent {
  day: string;
  moves: PriceMove[];
  /** سعرٌ خُفض أم رُفع. */
  direction: "DOWN" | "UP";
  verdict: PriceVerdict;
  daysLeft: number;
  /** في الأسبوع: ما كان يُباع معدَّلاً بباقي القائمة، وما صار. */
  expectedMilli: number;
  actualMilli: number;
  /** كم يلزم أن يتغيّر البيع ليبقى الربحُ كما كان، وكم تغيّر — بنقاط الأساس. */
  neededBp: number;
  gotBp: number;
  /** ما يبقى في الأسبوع بعد المكوّنات: المتوقَّع بلا تغيير، وما وقع. */
  expectedKeepMinor: number;
  actualKeepMinor: number;
}

export interface PromoEvent {
  from: string;
  to: string;
  days: number;
  items: number;
  /** متوسّطُ الخصم بنقاط الأساس. */
  offBp: number;
  /** المقهى كلُّه في أيّام العرض، ومعتادُ الأيّام نفسها من الأسبوع في الأربعة أسابيع قبلها. */
  actualMilli: number;
  usualMilli: number;
  actualKeepMinor: number;
  usualKeepMinor: number;
}

interface Run { price: number; from: string; to: string }

/** أسعارُ الصنف متتابعةً: سعرُ كلّ يومٍ هو ما بيع به أكثرُه. */
function runsOf(days: readonly DaySale[]): Run[] {
  const out: Run[] = [];
  for (const d of days) {
    const last = out[out.length - 1];
    if (last && last.price === d.unitMinor) last.to = d.day;
    else out.push({ price: d.unitMinor, from: d.day, to: d.day });
  }
  return out;
}

export function findPriceEvents(rows: readonly DaySale[], unitCost: ReadonlyMap<string, number>, lastDay: string): { changes: PriceEvent[]; promos: PromoEvent[] } {
  const byKey = new Map<string, DaySale[]>();
  for (const r of rows) {
    if (r.day > lastDay || r.quantityMilli <= 0 || r.unitMinor <= 0) continue;
    const list = byKey.get(r.key);
    if (list) list.push(r); else byKey.set(r.key, [r]);
  }
  const moves: (PriceMove & { day: string })[] = [];
  const dips: { key: string; from: string; to: string; offBp: number }[] = [];
  const firstDay = [...rows].reduce((m, r) => (r.day < m ? r.day : m), lastDay);

  for (const [key, list] of byKey) {
    list.sort((a, b) => a.day.localeCompare(b.day));
    const steady: Run[] = [];
    const runs = runsOf(list);
    for (let k = 0; k < runs.length; k++) {
      const r = runs[k];
      const prev = steady[steady.length - 1];
      const next = runs[k + 1];
      if (prev && next && next.price === prev.price && daysBetween(r.from, r.to) < PROMO_MAX_DAYS) {
        if (r.price < prev.price) dips.push({ key, from: r.from, to: r.to, offBp: Math.round(((prev.price - r.price) * 10_000) / prev.price) });
        prev.to = next.to;
        k++;
      } else steady.push({ ...r });
    }
    for (let k = 1; k < steady.length; k++) {
      moves.push({ key, name: list[list.length - 1].name, fromMinor: steady[k - 1].price, toMinor: steady[k].price, day: steady[k].from });
    }
  }

  const promos = groupPromos(dips, rows, unitCost, firstDay);
  const inPromo = (day: string) => promos.some((p) => day >= p.from && day <= p.to);
  moves.sort((a, b) => a.day.localeCompare(b.day));
  const changes: PriceEvent[] = [];
  const left = moves.filter((m) => unitCost.has(m.key));
  while (left.length > 0) {
    const first = left[0];
    const down = first.toMinor < first.fromMinor;
    const mine = left.filter((m) => daysBetween(first.day, m.day) <= SAME_DECISION_DAYS && (m.toMinor < m.fromMinor) === down);
    for (const m of mine) left.splice(left.indexOf(m), 1);
    const e = measureChange(mine, down, rows, unitCost, firstDay, lastDay, inPromo);
    if (e) changes.push(e);
  }
  return { changes: changes.reverse(), promos: promos.reverse() };
}

function measureChange(
  moves: readonly (PriceMove & { day: string })[], down: boolean, rows: readonly DaySale[], unitCost: ReadonlyMap<string, number>,
  firstDay: string, lastDay: string, inPromo: (day: string) => boolean,
): PriceEvent | null {
  const start = moves[0].day;
  const settled = moves[moves.length - 1].day;
  const beforeFrom = addDays(start, -PRICE_WINDOW_DAYS);
  if (beforeFrom < firstDay) return null;
  const cap = addDays(settled, PRICE_WINDOW_DAYS - 1);
  const afterTo = cap < lastDay ? cap : lastDay;
  const afterDays = daysBetween(settled, afterTo) + 1;
  if (afterDays < 1) return null;

  const keys = new Set(moves.map((m) => m.key));
  const tally = (from: string, to: string) => {
    const days = new Set<string>();
    let mine = 0, rest = 0, sales = 0, cost = 0;
    for (const r of rows) {
      if (r.day < from || r.day > to || inPromo(r.day)) continue;
      days.add(r.day);
      if (!keys.has(r.key)) { rest += r.quantityMilli; continue; }
      mine += r.quantityMilli; sales += r.salesMinor;
      cost += Math.round((r.quantityMilli * (unitCost.get(r.key) ?? 0)) / 1000);
    }
    return { days: days.size, mine, rest, keep: netInsideGross(sales) - cost };
  };
  const b = tally(beforeFrom, addDays(start, -1));
  const a = tally(settled, afterTo);
  if (b.mine < MIN_UNITS * 1000 || b.days === 0 || a.days === 0 || b.rest === 0 || a.mine === 0) return null;

  /* باقي القائمة في الأيّام نفسها هو المقياس: زاد المقهى كلُّه فالمتوقَّعُ يزيد مثلَه */
  const scale = a.rest / b.rest;
  const expected = b.mine * scale;
  const expectedKeep = b.keep * scale;
  const unitBefore = b.keep / b.mine;
  const unitAfter = a.keep / a.mine;
  if (unitAfter <= 0 || unitBefore <= 0) return null;
  const needed = unitBefore / unitAfter - 1;
  const got = a.mine / expected - 1;
  /* تذبذبُ العدد: ضعفُ ما يقع بالصدفة وحدها، فالزبونُ يطلب اثنين والطقسُ يتبدّل */
  const noise = Math.sqrt(2 * (1000 / b.mine + 1000 / a.mine));
  const away = (Math.log(1 + got) - Math.log(1 + needed)) / noise;
  const waiting = afterDays < PRICE_MIN_DAYS;
  const weekly = (v: number) => Math.round((v * 7) / a.days);
  return {
    day: start, moves: moves.map(({ key, name, fromMinor, toMinor }) => ({ key, name, fromMinor, toMinor })), direction: down ? "DOWN" : "UP",
    verdict: waiting ? "WAIT" : away >= 1.6 ? "PAID" : away <= -1.6 ? "LOST" : "UNCLEAR",
    daysLeft: waiting ? PRICE_MIN_DAYS - afterDays : 0,
    expectedMilli: weekly(expected), actualMilli: weekly(a.mine),
    neededBp: Math.round(needed * 10_000), gotBp: Math.round(got * 10_000),
    expectedKeepMinor: weekly(expectedKeep), actualKeepMinor: weekly(a.keep),
  };
}

function groupPromos(dips: readonly { key: string; from: string; to: string; offBp: number }[], rows: readonly DaySale[], unitCost: ReadonlyMap<string, number>, firstDay: string): PromoEvent[] {
  const out: PromoEvent[] = [];
  const left = [...dips].sort((a, b) => a.from.localeCompare(b.from));
  while (left.length > 0) {
    const first = left[0];
    const mine = left.filter((d) => daysBetween(first.from, d.from) <= 3);
    for (const d of mine) left.splice(left.indexOf(d), 1);
    if (mine.length < 3) continue;
    /* أيّامُ العرض ما كان فيه أكثرُ الأصناف مخفّضاً — صنفٌ بيع آخرَ مرّةٍ بسعر العرض لا يمدّه */
    const count = new Map<string, number>();
    for (const d of mine) for (let k = 0; k <= daysBetween(d.from, d.to); k++) count.set(addDays(d.from, k), (count.get(addDays(d.from, k)) ?? 0) + 1);
    const days = [...count].filter(([, n]) => n >= Math.max(3, mine.length / 4)).map(([d]) => d).sort();
    if (days.length === 0) continue;
    const sum = (list: readonly string[]) => {
      const set = new Set(list);
      let quantity = 0, sales = 0, cost = 0;
      const seen = new Set<string>();
      for (const r of rows) {
        if (!set.has(r.day) || !unitCost.has(r.key)) continue;
        seen.add(r.day);
        quantity += r.quantityMilli; sales += r.salesMinor;
        cost += Math.round((r.quantityMilli * (unitCost.get(r.key) ?? 0)) / 1000);
      }
      return { quantity, keep: netInsideGross(sales) - cost, days: seen.size };
    };
    const usualDays = days.flatMap((d) => [7, 14, 21, 28].map((n) => addDays(d, -n))).filter((d) => d >= firstDay && !days.includes(d));
    const now = sum(days);
    const usual = sum(usualDays);
    if (usual.days === 0) continue;
    const share = (v: number) => Math.round((v * days.length) / usual.days);
    out.push({
      from: days[0], to: days[days.length - 1], days: days.length, items: mine.length,
      offBp: Math.round(mine.reduce((s, d) => s + d.offBp, 0) / mine.length),
      actualMilli: now.quantity, usualMilli: share(usual.quantity), actualKeepMinor: now.keep, usualKeepMinor: share(usual.keep),
    });
  }
  return out;
}
