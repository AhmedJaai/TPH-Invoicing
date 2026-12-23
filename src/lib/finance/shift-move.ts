/**
 * النقلةُ التي تنفع — «من أنقل، ومن أيّ وقتٍ إلى أيّ وقت؟»
 *
 * «الساعات» تقول أين الزحام وأين الفراغ، وتترك الجوابَ على صاحب المقهى: يقابل قائمتين بجدول ثمانية موظّفين
 * في سبعة أيّام. وهنا تُجرَّب كلُّ نقلةٍ لموظّفٍ واحد — وقتُ بدايته في أيّام وسط الأسبوع أو كلّها، والطولُ كما هو —
 * وتُقاس بسؤالٍ واحد: **كم طلباً يحمل الموظّفُ حين يصل الطلب؟** (متوسّطٌ على الطلبات لا على الساعات: الساعةُ
 * الفارغة لا ينتظر فيها أحد، والمزدحمةُ ينتظر فيها كثيرون).
 *
 * ولا تُقترح نقلةٌ:
 *   · تترك ساعةً مفتوحةً بلا أحد، ولا تُنزل ما بعد منتصف الليل عن أقلّ من يغلق اليوم
 *   · ولا تجعل ساعةً أزحمَ من أزحم ساعةٍ اليوم
 *   · ولا تترك أقلَّ من إحدى عشرة ساعة راحةٍ بين دوامين
 *   · ولا تخفّف أقلَّ من خمسةٍ بالمئة: النقلُ مشقّةٌ على الموظّف
 *
 * **و«لا نقلةَ تنفع» جوابٌ يُقال** ومعه أنفعُ ما جُرّب: في ٢٣ ديسمبر ٢٠٢٦ كانت أحسنُها تخفّف ٢٪، فالدوامُ موزّعٌ
 * على الزحام كما هو — وبلا هذا الجواب تترك الصفحةُ صاحبَها يبحث عن نقلةٍ لا توجد.
 *
 * دالّةٌ خالصة: الطلباتُ بأجزاء المئة والموظّفون دقائق. اقتراحٌ يُعرض، والدوامُ يغيّره صاحبُه.
 */
import type { StaffShift } from "./hour-worth";

/** متوسّطُ طلبات ساعةٍ في يومٍ من الأسبوع (`HourCell`). */
export interface Demand { weekday: number; slot: number; ordersCenti: number }

export const MIN_REST_MINUTES = 11 * 60;
/** أقلُّ تخفيفٍ يُقترح لأجله، بنقاط الأساس. */
export const MIN_RELIEF_BP = 500;
const HOUR = 60;
const DAY_MINUTES = 24 * HOUR;

/** يومان لا يستحقّان أن يُحفظ لهما وقتٌ آخر. */
const MIN_DAYS = 3;
const MIDNIGHT = 24;

/** ساعاتٌ متّصلة تغيّر من فيها، وما يحمله الموظّفُ فيها قبلها وبعدها (طلباتٌ في الساعة، بأجزاء المئة). */
export interface LoadShift { fromSlot: number; toSlot: number; beforeCenti: number; afterCenti: number }

export interface ShiftMove {
  employeeId: string;
  weekdays: number[];
  /** دقائقُ من منتصف ليل يوم العمل. */
  fromStart: number;
  toStart: number;
  minutes: number;
  /** كم خفّ ما يحمله الموظّف حين يصل الطلب، بنقاط الأساس. */
  reliefBp: number;
  gains: LoadShift | null;
  gives: LoadShift | null;
}

const key = (weekday: number, slot: number) => `${weekday}:${slot}`;

function staffOf(shifts: readonly StaffShift[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const s of shifts) {
    for (let slot = Math.floor(s.startMinute / HOUR); slot * HOUR < s.startMinute + s.minutes; slot++) {
      const m = Math.min(s.startMinute + s.minutes, (slot + 1) * HOUR) - Math.max(s.startMinute, slot * HOUR);
      if (m > 0) out.set(key(s.weekday, slot), (out.get(key(s.weekday, slot)) ?? 0) + m);
    }
  }
  return out;
}

/** ما يحمله الموظّفُ حين يصل الطلب، مجموعاً على الطلبات. ساعةٌ لا دوامَ فيها اليوم خارجَ الحساب في الطرفين. */
function felt(demand: readonly Demand[], staff: ReadonlyMap<string, number>): number {
  return demand.reduce((s, d) => {
    const minutes = staff.get(key(d.weekday, d.slot)) ?? 0;
    return minutes === 0 ? s : s + (d.ordersCenti * d.ordersCenti * HOUR) / minutes;
  }, 0);
}

/** الأيّامُ المنقولة التي لا راحةَ كافيةً قبلها أو بعدها. */
function tired(shifts: readonly StaffShift[], moved: ReadonlySet<number>): number | null {
  const byDay = new Map(shifts.map((s) => [s.weekday, s]));
  for (const s of shifts) {
    const next = byDay.get((s.weekday + 1) % 7);
    if (!next || next.startMinute + DAY_MINUTES - (s.startMinute + s.minutes) >= MIN_REST_MINUTES) continue;
    if (moved.has(next.weekday)) return next.weekday;
    if (moved.has(s.weekday)) return s.weekday;
  }
  return null;
}

/** ما يحمله الموظّفُ في مدًى من الساعات عبر أيّام النقلة، قبلها وبعدها. */
function loadIn(from: number, to: number, days: readonly number[], demand: ReadonlyMap<string, number>, before: ReadonlyMap<string, number>, after: ReadonlyMap<string, number>): LoadShift | null {
  let orders = 0, was = 0, now = 0;
  for (const w of days) for (let slot = from; slot < to; slot++) {
    orders += demand.get(key(w, slot)) ?? 0;
    was += before.get(key(w, slot)) ?? 0;
    now += after.get(key(w, slot)) ?? 0;
  }
  return to <= from || was === 0 || now === 0 ? null : { fromSlot: from, toSlot: to, beforeCenti: Math.round((orders * HOUR) / was), afterCenti: Math.round((orders * HOUR) / now) };
}

export interface MoveAdvice {
  /** أنفعُ نقلةٍ لكلّ موظّف، الأنفعُ أوّلاً — بدائلُ يُختار منها لا خطّةٌ تُنفَّذ معاً: كلٌّ قيست وحدها. */
  moves: ShiftMove[];
  /** أنفعُ ما جُرّب وإن لم يبلغ الحدّ، بنقاط الأساس — صفرٌ لم تخفّف نقلةٌ شيئاً. */
  bestBp: number;
}

/** `null` لا يُعرف ما يُقاس عليه: لا طلبَ في ساعةٍ فيها دوام. */
export function moveAdvice(demand: readonly Demand[], shifts: readonly StaffShift[]): MoveAdvice | null {
  const before = staffOf(shifts);
  const covered = demand.filter((d) => (before.get(key(d.weekday, d.slot)) ?? 0) > 0);
  const base = felt(covered, before);
  if (base <= 0) return null;
  const orders = new Map(demand.map((d) => [key(d.weekday, d.slot), d.ordersCenti]));
  const load = (d: Demand, staff: ReadonlyMap<string, number>) => (d.ordersCenti * HOUR) / Math.max(1, staff.get(key(d.weekday, d.slot)) ?? 0);
  const worst = Math.max(...covered.map((d) => load(d, before)));
  /* بعد منتصف الليل: أقلُّ من يغلق اليومَ في أيّ يوم، بالموظّف الكامل. وقبله واحدٌ يكفي — والزحامُ يحرسه حدُّه */
  const nights = [...before].filter(([k, m]) => Number(k.split(":")[1]) >= MIDNIGHT && m >= HOUR).map(([, m]) => Math.floor(m / HOUR) * HOUR);
  const closing = nights.length === 0 ? HOUR : Math.min(...nights);
  const floorAt = (slot: number) => (slot >= MIDNIGHT ? closing : HOUR);
  /* لا يبدأ أحدٌ قبل من يفتح ذلك اليوم، ولا ينتهي بعد من يغلق */
  const opens = new Map<number, number>(), closes = new Map<number, number>();
  for (const s of shifts) {
    opens.set(s.weekday, Math.min(opens.get(s.weekday) ?? Infinity, s.startMinute));
    closes.set(s.weekday, Math.max(closes.get(s.weekday) ?? 0, s.startMinute + s.minutes));
  }

  const out: ShiftMove[] = [];
  let bestBp = 0;
  for (const employeeId of new Set(shifts.map((s) => s.employeeId))) {
    const mine = shifts.filter((s) => s.employeeId === employeeId);
    const others = shifts.filter((s) => s.employeeId !== employeeId);
    let best: ShiftMove | null = null;
    /* أيّامٌ بوقتٍ واحد تُنقل معاً: النقلةُ جملةٌ واحدة يفهمها من يُنقل */
    const times = [...new Set(mine.map((s) => `${s.startMinute}:${s.minutes}`))];
    for (const time of times) {
      const same = mine.filter((s) => `${s.startMinute}:${s.minutes}` === time);
      const { startMinute: fromStart, minutes } = same[0];
      for (let toStart = 0; toStart + minutes <= 2 * DAY_MINUTES; toStart += HOUR) {
        if (Math.abs(toStart - fromStart) < 2 * HOUR) continue;
        const move = (days: ReadonlySet<number>) => mine.map((s) => (days.has(s.weekday) ? { ...s, startMinute: toStart } : s));
        const all = staffOf([...others, ...move(new Set(same.map((s) => s.weekday)))]);
        /* كلُّ يومٍ يُحكم عليه وحده: ساعاتُه لا تمسّ ساعاتِ غيره */
        const days = new Set(same.map((s) => s.weekday).filter((w) => {
          if (toStart < (opens.get(w) ?? Infinity) || toStart + minutes > (closes.get(w) ?? 0)) return false;
          const today = covered.filter((d) => d.weekday === w);
          return today.every((d) => {
            const was = before.get(key(w, d.slot)) ?? 0, now = all.get(key(w, d.slot)) ?? 0;
            return (now >= was || now >= Math.min(was, floorAt(d.slot))) && load(d, all) <= Math.max(worst, load(d, before));
          }) && felt(today, all) < felt(today, before);
        }));
        for (let t = tired(move(days), days); t !== null; t = tired(move(days), days)) days.delete(t);
        if (days.size < MIN_DAYS) continue;
        const after = staffOf([...others, ...move(days)]);
        const reliefBp = Math.round(((base - felt(covered, after)) * 10_000) / base);
        bestBp = Math.max(bestBp, reliefBp);
        if (reliefBp < MIN_RELIEF_BP || (best !== null && reliefBp <= best.reliefBp)) continue;
        const weekdays = same.map((s) => s.weekday).filter((w) => days.has(w));
        const range = (a: number, b: number) => loadIn(Math.ceil(a / HOUR), Math.floor(b / HOUR), weekdays, orders, before, after);
        const earlier = toStart < fromStart;
        const [oldEnd, newEnd] = [fromStart + minutes, toStart + minutes];
        best = {
          employeeId, weekdays, fromStart, toStart, minutes, reliefBp,
          gains: earlier ? range(toStart, Math.min(fromStart, newEnd)) : range(Math.max(oldEnd, toStart), newEnd),
          gives: earlier ? range(Math.max(newEnd, fromStart), oldEnd) : range(fromStart, Math.min(toStart, oldEnd)),
        };
      }
    }
    if (best) out.push(best);
  }
  return { moves: out.sort((a, b) => b.reliefBp - a.reliefBp), bestBp };
}
