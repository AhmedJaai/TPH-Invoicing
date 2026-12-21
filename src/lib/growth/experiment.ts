/**
 * التجربة — «غيّرتُ شيئاً. هل نفع؟».
 *
 * كلُّ قرارٍ في المقهى تجربة: مدُّ ساعات العمل، عرضُ الصباح، صنفٌ جديد. وكان النظامُ يسجّل ما
 * اشتُري لها ولا يقول أبداً بكم عادت — مُدّت ساعاتُ وسط الأسبوع إلى ما بعد الثانية ليلاً، فتضاعف
 * طلبُها، ولم يُقَل لصاحبها إنّ الزيادة مئاتُ الريالات في الأسبوع لا آلافُها. و«قبل وبعد» وحدها تكذب: من جرّب في شهرٍ صاعدٍ نسب إلى نفسه
 * ما صعد وحده. فالقياسُ ثلاثُ خطوات:
 *
 * ١. **المتوقَّع بلا التجربة**: معتادُ الوقت نفسِه في الأيّام نفسِها من الأسبوع، في الأربعة أسابيع قبلها.
 * ٢. **يُعدَّل بما جرى لباقي المقهى**: هبط الباقي ١٠٪ فالمتوقَّعُ يهبط مثلَه — فما بقي يخصّ التجربة.
 * ٣. **يُوزَن بتذبذب التاريخ**: تُعاد الحسبةُ نفسُها على كلّ يومٍ مضى لم يُجرَّب فيه شيء، ولا يُقال
 *    «نجحت» إلّا إن فاق الأثرُ ما يقع وحده.
 *
 * والمقيسُ **مبيعاتٌ لا ربح**: كلفةُ الموادّ وساعاتُ الموظّفين ليست هنا، ويُقال ذلك بجانب الرقم.
 * خالصٌ بلا قاعدة، والمالُ هللاتٌ صحيحة.
 */
import { BUSINESS_DAY_START_HOUR } from "@/lib/pulse";
import { businessHourOrder } from "@/lib/finance/performance";
import { addDays, daysBetween } from "@/lib/riyadh-time";
import { eachDay, openDays, weekdayOf, type Cell } from "./cube";

export interface Scope {
  /** 0 الأحد … 6 السبت. الفارغةُ: كلُّ الأيّام. */
  weekdays: readonly number[];
  /** من ساعةٍ إلى ساعةٍ (لا تدخل) بترتيب يوم العمل: من ١ إلى ٥ بعد منتصف الليل. `null`: كلُّ الساعات. */
  hourFrom: number | null;
  hourTo: number | null;
}

/** أربعةُ أسابيع قبلها تُقاس بها. */
export const BASELINE_DAYS = 28;
/** دون أسبوعين لا يُحكم — أسبوعٌ واحد حظُّه يغلب أثرَه. */
export const MIN_AFTER_DAYS = 14;
/** ثمانيةُ أسابيع ثمّ يثبت الحكم: ما بعدها أثّر فيه غيرُها. */
export const MAX_AFTER_DAYS = 56;
/** أقلُّ إعاداتٍ على التاريخ ليُعرف التذبذب. */
export const MIN_PLACEBOS = 28;

export type Verdict = "RUNNING" | "UNKNOWN" | "UP" | "LIKELY_UP" | "NONE" | "LIKELY_DOWN" | "DOWN";

export interface Effect {
  from: string;
  to: string;
  days: number;
  /** في وقت التجربة وأيّامها. */
  actualMinor: number;
  expectedMinor: number;
  actualOrders: number;
  expectedOrders: number;
  /** الزيادةُ أو النقصُ في الأسبوع بعد عزل ما جرى لباقي المقهى. */
  weeklyMinor: number;
  weeklyOrders: number;
  /** ما كان يُباع في الأسبوع في هذا الوقت قبلها. */
  baselineWeeklyMinor: number;
  /** تغيّرُ باقي المقهى في الفترة نفسها — `null` التجربةُ على المقهى كلّه فلا باقيَ يُعزَل به. */
  restBp: number | null;
}

export interface Measured {
  verdict: Verdict;
  /** `null` لا يكفي ما قبلها ليُقاس. */
  effect: Effect | null;
  /** بقي ليُحكم عليها. */
  daysLeft: number;
  /** من كلّ مئة فترةٍ عاديّة: كم منها تذبذبت بهذا القدر — `null` لا يُعرف. */
  noisePct: number | null;
}

export function inScope(c: { day: string; hour: number }, s: Scope): boolean {
  if (s.weekdays.length > 0 && !s.weekdays.includes(weekdayOf(c.day))) return false;
  if (s.hourFrom === null || s.hourTo === null) return true;
  const at = businessHourOrder(c.hour);
  const from = businessHourOrder(s.hourFrom);
  const to = s.hourTo === BUSINESS_DAY_START_HOUR ? 24 : businessHourOrder(s.hourTo);
  return at >= from && at < to;
}

const isWhole = (s: Scope) => (s.weekdays.length === 0 || s.weekdays.length === 7) && (s.hourFrom === null || s.hourTo === null);

interface DaySums { paid: number; orders: number; restPaid: number }

interface Indexed {
  /** لكلّ يومٍ مفتوح: ما في النطاق وما خارجه. */
  days: Map<string, DaySums>;
  first: string | null;
}

function indexBy(cells: readonly Cell[], scope: Scope): Indexed {
  const open = openDays(cells);
  const days = new Map<string, DaySums>();
  for (const d of open) days.set(d, { paid: 0, orders: 0, restPaid: 0 });
  for (const c of cells) {
    const t = days.get(c.day);
    if (!t) continue;
    if (inScope(c, scope)) {
      t.paid += c.paidMinor;
      t.orders += c.orders;
    } else t.restPaid += c.paidMinor;
  }
  return { days, first: [...open].sort()[0] ?? null };
}

/** يومُ أسبوعٍ واحد: مجموعُه في نافذةٍ وكم مرّةً فُتح فيه. */
function byWeekday(ix: Indexed, from: string, to: string) {
  const out = Array.from({ length: 7 }, () => ({ days: 0, paid: 0, orders: 0, rest: 0 }));
  for (const d of eachDay(from, to)) {
    const t = ix.days.get(d);
    if (!t) continue;
    const w = out[weekdayOf(d)];
    w.days++;
    w.paid += t.paid;
    w.orders += t.orders;
    w.rest += t.restPaid;
  }
  return out;
}

function effectOf(ix: Indexed, scope: Scope, from: string, to: string): Effect | null {
  const beforeFrom = addDays(from, -BASELINE_DAYS);
  if (!ix.first || beforeFrom < ix.first) return null;
  const before = byWeekday(ix, beforeFrom, addDays(from, -1));
  const after = byWeekday(ix, from, to);
  let expected = 0;
  let expectedOrders = 0;
  let expectedRest = 0;
  let actual = 0;
  let actualOrders = 0;
  let actualRest = 0;
  for (let w = 0; w < 7; w++) {
    const a = after[w];
    const b = before[w];
    if (a.days === 0) continue;
    /* يومٌ من الأسبوع لم يُفتح قبلها قطّ: لا معتادَ له، ولا يُخترع */
    if (b.days === 0) return null;
    expected += Math.round((b.paid * a.days) / b.days);
    expectedOrders += (b.orders * a.days) / b.days;
    expectedRest += Math.round((b.rest * a.days) / b.days);
    actual += a.paid;
    actualOrders += a.orders;
    actualRest += a.rest;
  }
  const controlled = !isWhole(scope) && expectedRest > 0;
  if (controlled) {
    expected = Math.round((expected * actualRest) / expectedRest);
    expectedOrders = (expectedOrders * actualRest) / expectedRest;
  }
  const days = daysBetween(from, to) + 1;
  return {
    from, to, days,
    actualMinor: actual, expectedMinor: expected,
    actualOrders, expectedOrders: Math.round(expectedOrders),
    weeklyMinor: Math.round(((actual - expected) * 7) / days),
    weeklyOrders: Math.round(((actualOrders - expectedOrders) * 7) / days),
    baselineWeeklyMinor: Math.round((before.reduce((s, b) => s + b.paid, 0) * 7) / BASELINE_DAYS),
    restBp: controlled ? Math.round(((actualRest - expectedRest) * 10_000) / expectedRest) : null,
  };
}

/** @param lastDay آخرُ يوم عملٍ اكتمل. */
export function measure(cells: readonly Cell[], scope: Scope, startedOn: string, endedOn: string | null, lastDay: string): Measured {
  const cap = addDays(startedOn, MAX_AFTER_DAYS - 1);
  const to = [lastDay, cap, ...(endedOn ? [endedOn] : [])].sort()[0];
  const days = daysBetween(startedOn, to) + 1;
  const ended = endedOn !== null && endedOn <= lastDay;
  if (days < 1) return { verdict: "RUNNING", effect: null, daysLeft: MIN_AFTER_DAYS, noisePct: null };

  const ix = indexBy(cells.filter((c) => c.day <= lastDay), scope);
  const effect = effectOf(ix, scope, startedOn, to);
  if (days < MIN_AFTER_DAYS) {
    /* أُوقفت قبل أسبوعين: لن يكتمل قياسُها */
    return { verdict: ended ? "UNKNOWN" : "RUNNING", effect, daysLeft: ended ? 0 : MIN_AFTER_DAYS - days, noisePct: null };
  }
  if (!effect || !ix.first) return { verdict: "UNKNOWN", effect, daysLeft: 0, noisePct: null };

  let tried = 0;
  let asBig = 0;
  for (let s = addDays(ix.first, BASELINE_DAYS); addDays(s, days - 1) < startedOn; s = addDays(s, 1)) {
    const p = effectOf(ix, scope, s, addDays(s, days - 1));
    if (!p) continue;
    tried++;
    if (Math.abs(p.weeklyMinor) >= Math.abs(effect.weeklyMinor)) asBig++;
  }
  if (tried < MIN_PLACEBOS) return { verdict: "UNKNOWN", effect, daysLeft: 0, noisePct: null };
  const noisePct = Math.round((asBig * 100) / tried);
  const up = effect.weeklyMinor > 0;
  const verdict: Verdict = noisePct <= 5 ? (up ? "UP" : "DOWN") : noisePct <= 20 ? (up ? "LIKELY_UP" : "LIKELY_DOWN") : "NONE";
  return { verdict, effect, daysLeft: 0, noisePct };
}

/** أسابيعُ وقت التجربة: أربعةٌ قبلها ثمّ ما بعدها حتى آخر أسبوعٍ اكتمل. */
export function scopeWeeks(cells: readonly Cell[], scope: Scope, startedOn: string, lastDay: string, before = 4): { from: string; to: string; paidMinor: number; orders: number; after: boolean }[] {
  const ix = indexBy(cells.filter((c) => c.day <= lastDay), scope);
  const out = [];
  for (let from = addDays(startedOn, -7 * before); addDays(from, 6) <= lastDay && out.length < before + MAX_AFTER_DAYS / 7; from = addDays(from, 7)) {
    const to = addDays(from, 6);
    if (ix.first && from < ix.first) continue;
    let paidMinor = 0;
    let orders = 0;
    for (const d of eachDay(from, to)) {
      const t = ix.days.get(d);
      if (t) { paidMinor += t.paid; orders += t.orders; }
    }
    out.push({ from, to, paidMinor, orders, after: from >= startedOn });
  }
  return out;
}

/**
 * أثبت الأثرُ أم خفت؟ — زيادةُ أوّل أسبوعين وآخر أسبوعين فوق المعتاد. فضولُ الأيّام الأولى ليس عادةَ زبائن.
 * `null` دون أربعة أسابيع كاملة بعدها.
 */
export function staying(weeks: readonly { paidMinor: number; after: boolean }[]): { firstMinor: number; lastMinor: number } | null {
  const before = weeks.filter((w) => !w.after);
  const after = weeks.filter((w) => w.after);
  if (after.length < 4 || before.length === 0) return null;
  const usual = before.reduce((s, w) => s + w.paidMinor, 0) / before.length;
  const gain = (two: readonly { paidMinor: number }[]) => Math.round(two.reduce((s, w) => s + w.paidMinor, 0) / two.length - usual);
  return { firstMinor: gain(after.slice(0, 2)), lastMinor: gain(after.slice(-2)) };
}

/* ─────────────────────────── ما يكتبه الإنسان ─────────────────────────── */

export const DECISIONS = ["KEEP", "STOP"] as const;
export type Decision = (typeof DECISIONS)[number];
export const DECISION_LABEL: Record<Decision, string> = { KEEP: "أُبقيت", STOP: "أُوقفت" };

export interface ExperimentFields extends Scope {
  title: string;
  note: string | null;
  startedOn: string;
  endedOn: string | null;
}

/** ما يمنع الحفظ، بجملةٍ تُقرأ — والقاعدةُ تفرضه بعدها. */
export function experimentProblem(e: Pick<ExperimentFields, "startedOn" | "endedOn" | "hourFrom" | "hourTo">, today: string): string | null {
  if (e.startedOn > today) return "يوم البداية لم يأتِ بعد. سجّل التجربة حين تبدأ.";
  if (e.endedOn && e.endedOn < e.startedOn) return "يوم التوقّف قبل يوم البداية.";
  if (e.endedOn && e.endedOn > today) return "يوم التوقّف لم يأتِ بعد. اتركه فارغاً ما دامت التجربة قائمة.";
  if ((e.hourFrom === null) !== (e.hourTo === null)) return "اختر ساعة البداية وساعة النهاية معاً، أو اتركهما لكل الساعات.";
  if (e.hourFrom !== null && e.hourTo !== null) {
    const to = e.hourTo === BUSINESS_DAY_START_HOUR ? 24 : businessHourOrder(e.hourTo);
    if (to <= businessHourOrder(e.hourFrom)) return "ساعة النهاية يجب أن تكون بعد ساعة البداية في يوم العمل نفسه.";
  }
  return null;
}

/* ─────────────────────────── ما يلاحظه النظام وحده ─────────────────────────── */

export interface HourShift { scope: Scope; startedOn: string; weeklyOrdersNow: number; weeklyOrdersBefore: number }

/** أدنى طلباتٍ في الأسبوع ليُقال «بيعٌ في ساعةٍ لم تكن». */
const SHIFT_MIN_WEEKLY = 3;

/**
 * ساعاتٌ بدأ المقهى يبيع فيها ولم يكن — مُدّ الدوامُ ولم يُقَل للنظام.
 *
 * يُنظر إلى أقوى يومين وباقي الأسبوع كلٌّ على حدة (الخميسُ كان يسهر أصلاً)، وتُضمّ الساعاتُ
 * المتجاورة، ويومُ البداية هو أوضحُ يومٍ يفصل بين قبلٍ وبعد.
 */
export function newHours(cells: readonly Cell[], peak: readonly [number, number], lastDay: string): HourShift[] {
  const recentFrom = addDays(lastDay, -27);
  const priorFrom = addDays(lastDay, -83);
  const window = cells.filter((c) => c.day >= priorFrom && c.day <= lastDay);
  if (window.length === 0 || !cells.some((c) => c.day <= addDays(priorFrom, 6))) return [];
  const out: HourShift[] = [];
  const groups: number[][] = [[...peak], [0, 1, 2, 3, 4, 5, 6].filter((d) => !peak.includes(d))];
  for (const weekdays of groups) {
    const mine = window.filter((c) => weekdays.includes(weekdayOf(c.day)));
    const isNew = Array.from({ length: 24 }, (_, i) => (i + BUSINESS_DAY_START_HOUR) % 24).map((hour) => {
      const at = mine.filter((c) => c.hour === hour);
      const recent = at.filter((c) => c.day >= recentFrom).reduce((s, c) => s + c.orders, 0) / 4;
      const prior = at.filter((c) => c.day < recentFrom).reduce((s, c) => s + c.orders, 0) / 8;
      const enough = recent >= SHIFT_MIN_WEEKLY;
      return { hour, hit: enough && recent >= prior * 2.5, rose: enough && recent >= prior * 1.5 };
    });
    for (let i = 0; i < isNew.length; i++) {
      if (!isNew[i].hit) continue;
      /* جارتُها التي زادت معها منها: من سهر إلى الثالثة جاء بعضُ زبائنه في الواحدة */
      let a = i;
      let j = i;
      while (a > 0 && isNew[a - 1].rose) a--;
      while (j + 1 < isNew.length && isNew[j + 1].rose) j++;
      const scope: Scope = { weekdays, hourFrom: isNew[a].hour, hourTo: (isNew[j].hour + 1) % 24 };
      const startedOn = splitDay(mine, scope, priorFrom, lastDay);
      if (startedOn) {
        const inIt = mine.filter((c) => inScope(c, scope));
        const weeks = (from: string, to: string) => (daysBetween(from, to) + 1) / 7;
        const sum = (from: string, to: string) => inIt.filter((c) => c.day >= from && c.day <= to).reduce((s, c) => s + c.orders, 0);
        out.push({
          scope, startedOn,
          weeklyOrdersNow: Math.round(sum(startedOn, lastDay) / weeks(startedOn, lastDay)),
          weeklyOrdersBefore: Math.round(sum(priorFrom, addDays(startedOn, -1)) / weeks(priorFrom, addDays(startedOn, -1))),
        });
      }
      i = j;
    }
  }
  return out;
}

/** اليومُ الذي يفصل أوضحَ فصلٍ بين متوسّطين (أكبرُ تباينٍ بين جزأين)، وفي كلّ جزءٍ خمسةُ أيّامٍ على الأقلّ. */
function splitDay(cells: readonly Cell[], scope: Scope, from: string, to: string): string | null {
  const open = openDays(cells);
  const days = eachDay(from, to).filter((d) => open.has(d));
  const orders = new Map<string, number>();
  for (const c of cells) if (inScope(c, scope)) orders.set(c.day, (orders.get(c.day) ?? 0) + c.orders);
  const x = days.map((d) => orders.get(d) ?? 0);
  const total = x.reduce((a, b) => a + b, 0);
  let best: { day: string; score: number } | null = null;
  let left = 0;
  for (let i = 1; i < x.length; i++) {
    left += x[i - 1];
    if (i < 5 || x.length - i < 5) continue;
    const gap = (total - left) / (x.length - i) - left / i;
    if (gap <= 0) continue;
    const score = (gap * gap * i * (x.length - i)) / x.length;
    if (!best || score > best.score) best = { day: days[i], score };
  }
  return best?.day ?? null;
}
