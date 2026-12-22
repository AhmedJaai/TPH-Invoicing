import { NOW, SENT, UNDATED, type CashAnswer } from "./cash-answer";
import type { Commitment } from "./commitments";
import { addDays, daysBetween, formatDay, formatMonth, formatWeekday, monthEndDay } from "./riyadh-time";

/**
 * خطُّ الزمن — ما دخل البنك قبل اليوم، والرصيدُ الآن، وما يُستحقّ بأيّامه.
 *
 * ترتيبٌ للعرض وحده: الرصيدُ بعد كلّ يومٍ من `buildCashAnswer` كما هو، وكلُّ داخلٍ حركةٌ بمبلغها من
 * السجلّ. لا يُجمع هنا مبلغٌ ولا يُشتقّ رقم — تُحسب المواضعُ على المحور وحدها.
 */
export interface StreamItem { id: string; label: string; sub: string | null; amountMinor: number | null; href: string | null }
export interface StreamStop {
  key: string;
  /** موضعُه بالأيّام من اليوم (٠). */
  at: number;
  /** «الأحد 27 ديسمبر». */
  title: string;
  /** رقمُ اليوم وحده، أو كلمةٌ لما لا يومَ له. */
  short: string;
  outMinor: number;
  afterMinor: number | null;
  unknownCount: number;
  items: StreamItem[];
  flag: "tight" | "short" | null;
}
export interface StreamEntry { id: string; at: number; slot: number; slots: number; title: string; label: string; amountMinor: number }
export interface StreamTick { at: number; label: string; month: string | null }
export interface StreamView {
  from: number;
  to: number;
  balanceMinor: number | null;
  /** «آخر رصيد معروف، يوم …» — أو `null` لا يومَ له. */
  asOf: string | null;
  endMinor: number | null;
  endTitle: string;
  stops: StreamStop[];
  past: StreamEntry[];
  ticks: StreamTick[];
}

/** كم يوماً قبل اليوم تُرسم حركاتُه الداخلة. */
export const STREAM_BACK_DAYS = 14;

export function weekdayDate(day: string): string {
  return `${formatWeekday(day).replace(/\s*\d+$/, "")} ${Number(day.slice(8, 10))} ${formatMonth(day.slice(0, 7)).replace(/\s*\d{4}$/, "")}`;
}

/** الخميسُ والجمعة — أزحمُ أيّام المقهى، فيُميَّزان في رسم الأيّام. */
export function isWeekend(day: string): boolean {
  const w = new Date(`${day}T12:00:00Z`).getUTCDay();
  return w === 4 || w === 5;
}

const isDay = (key: string) => key !== NOW && key !== SENT && key !== UNDATED;

export function buildStream({ answer, today, hrefFor, incoming, back = STREAM_BACK_DAYS }: {
  answer: CashAnswer;
  today: string;
  hrefFor: (c: Commitment) => string | null;
  /** الداخلُ إلى الحساب: كلُّ حركةٍ بيومها ومبلغها. */
  incoming: readonly { id: string; day: string; label: string; amountMinor: number }[];
  back?: number;
}): StreamView {
  const end = monthEndDay(answer.horizonEnd.month);
  const to = Math.max(1, daysBetween(today, end));
  const from = -back;

  let last = 0;
  const stops = answer.days.map((d): StreamStop => {
    /* ما فات موعدُه وما حُوّل وما لا يومَ له: يطرحها الحسابُ قبل الأيّام احتياطاً، فتقع عند «الآن» بترتيبها */
    const at = isDay(d.day) ? Math.max(last, daysBetween(today, d.day)) : last + 0.45;
    last = at;
    return {
      key: d.day,
      at,
      title: d.day === NOW ? "فات موعده" : d.day === SENT ? "حوّلته ولم يصل كشفه" : d.day === UNDATED ? "بلا موعد" : weekdayDate(d.day),
      short: d.day === NOW ? "فات" : d.day === SENT ? "حُوّل" : d.day === UNDATED ? "بلا موعد" : String(Number(d.day.slice(8, 10))),
      outMinor: d.outMinor,
      afterMinor: d.afterMinor,
      unknownCount: d.unknownCount,
      items: d.items.map((c) => ({ id: c.id, label: c.label, sub: c.sub ?? null, amountMinor: c.amountMinor, href: hrefFor(c) })),
      flag: answer.firstShort?.day === d.day ? "short" : answer.tightest?.day === d.day ? "tight" : null,
    };
  });

  const byDay = new Map<string, number>();
  for (const e of incoming) byDay.set(e.day, (byDay.get(e.day) ?? 0) + 1);
  const seen = new Map<string, number>();
  const past = incoming.flatMap((e): StreamEntry[] => {
    const at = daysBetween(today, e.day);
    if (at < from || at > 0) return [];
    const slot = seen.get(e.day) ?? 0;
    seen.set(e.day, slot + 1);
    return [{ id: e.id, at, slot, slots: byDay.get(e.day) ?? 1, title: weekdayDate(e.day), label: e.label, amountMinor: e.amountMinor }];
  });

  const ticks: StreamTick[] = [];
  let month = "";
  for (let at = from; at <= to; at++) {
    const day = addDays(today, at);
    const m = day.slice(0, 7);
    const date = Number(day.slice(8, 10));
    /* أوّلُ الشهر يُكتب دائماً، وما جاوره من علامات الأسابيع يُترَك له مكانَه */
    const crowds = at !== 0 && (date <= 3 || addDays(day, 3).slice(0, 7) !== m);
    if (date !== 1 && (at % 7 !== 0 || crowds)) continue;
    ticks.push({ at, label: at === 0 ? "اليوم" : String(date), month: m === month ? null : formatMonth(m).replace(/\s*\d{4}$/, "") });
    month = m;
  }

  return {
    from,
    to,
    balanceMinor: answer.balanceMinor,
    asOf: answer.balanceAsOf ? formatDay(answer.balanceAsOf) : null,
    endMinor: answer.horizonEnd.afterMinor,
    endTitle: `آخر ${formatMonth(answer.horizonEnd.month)}`,
    stops,
    past,
    ticks,
  };
}
