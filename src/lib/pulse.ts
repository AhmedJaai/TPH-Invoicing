/**
 * نبضُ المقهى — ما بيع في يوم العمل حتى آخر قراءةٍ لفودكس، مقارَناً بنظيره قبل أسبوع **حتى الساعة نفسها**.
 *
 * و«الساعةُ نفسها» ساعةُ آخر مزامنة لا ساعةُ الحائط: ما بيع منذ المزامنة لم يصلنا بعد، فمقارنتُه بنظيرٍ
 * يصل إلى الآن تُنقص اليومَ دائماً — وتقول «−٦٤٪» إن تأخّرت المزامنةُ خمس ساعات (٢٢ ديسمبر ٢٠٢٦).
 *
 * يومُ العمل يبدأ الخامسةَ فجراً: المقهى يفتح نحو الثامنة ويُغلق بعد الثانية ليلاً، فطلبُ الواحدة
 * ليلاً من يوم أمس (`business_date` في فودكس). والمقارنةُ بالساعة نفسها لا باليوم كلّه — يومٌ لم
 * ينتهِ يُقاس بما مضى من نظيره، وإلّا بدا كلُّ صباحٍ «−٨٠٪».
 *
 * دالّةٌ خالصة. المالُ هللاتٌ شاملةُ الضريبة (ما دفعه الزبائن)، والمجهولُ `null`.
 */
import { addDays as shiftDay, hourInRiyadh, todayInRiyadh } from "./riyadh-time";

/** ساعةُ بدء يوم العمل بتوقيت الرياض. */
export const BUSINESS_DAY_START_HOUR = 5;

/** ترتيبُ الساعات في يوم العمل: ٥ … ٢٣ ثمّ ٠ … ٤. */
export const BUSINESS_HOURS: readonly number[] = Array.from({ length: 24 }, (_, i) => (i + BUSINESS_DAY_START_HOUR) % 24);

export interface HourSales { hour: number; paidMinor: number; orders: number }

export interface PulseInput {
  /** `YYYY-MM-DD` يومُ العمل الجاري. */
  businessDay: string;
  /** ساعةُ الآن بتوقيت الرياض (٠–٢٣). */
  nowHour: number;
  today: readonly HourSales[];
  /** اليومُ نفسه قبل أسبوع — كاملاً، للرسم. */
  lastWeek: readonly HourSales[];
  /** اليومُ نفسه قبل أسبوع حتى اللحظة نفسها — للمقارنة. */
  lastWeekToNow: { paidMinor: number; orders: number } | null;
  /** أمس كاملاً، ومتوسطُ أيّام الأسبوع نفسها قبله (حتى أربعة). */
  yesterday: { paidMinor: number; orders: number } | null;
  /** يومُ «أمس» نفسُه (`YYYY-MM-DD`). */
  yesterdayDay: string;
  yesterdayUsualMinor: number | null;
  /** آخرُ مزامنةٍ ناجحة — ISO. */
  syncedAt: string | null;
  /** لحظةُ آخر ما نعرفه من بيع اليوم — ISO، وساعتُها بالرياض. `null` لم يُقرأ فودكس منذ بدأ يومُ العمل. */
  readUntil: { at: string; hour: number } | null;
  /** أكثرُ الأصناف طلباً اليوم حتى الآن، بالكمّيّة (مِلّي) — بلا مرتجعٍ ولا ملغى ولا ضيافة. */
  topItems?: readonly { name: string; quantityMilli: number }[];
}

export interface PulseView {
  businessDay: string;
  paidMinor: number;
  orders: number;
  avgOrderMinor: number | null;
  /** لحظةُ آخر ما نعرفه من بيع اليوم — `null` لم يُقرأ بعد، فـ«صفر» ليس جواباً. */
  readUntil: string | null;
  /** الفرقُ عن نظيره حتى الساعة نفسها، بنقاط الأساس (١٠٠ = ١٪) — `null` لا نظيرَ معروف. */
  vsLastWeekBp: number | null;
  lastWeekToNowMinor: number | null;
  /** أعمدةُ الساعات بترتيب يوم العمل، حتى آخر ساعةٍ فيها بيعٌ في أيٍّ من اليومين أو الآن. */
  hours: { hour: number; todayMinor: number | null; lastWeekMinor: number }[];
  peakMinor: number;
  yesterday: { paidMinor: number; orders: number; vsUsualBp: number | null } | null;
  /**
   * آخرُ يوم عملٍ اكتمل — «أمس» بلسان صاحب المقهى. بعد منتصف الليل وقبل الخامسة يومُ العمل الجاري
   * أُغلق للتوّ (المقهى يُغلق نحو الثانية والنصف) فهو هو، ويُقارَن بنظيره قبل أسبوع؛ وبعدها أمسُ بمعتاده.
   */
  lastDay: { day: string; paidMinor: number; orders: number; vsBp: number | null; against: "LAST_WEEK" | "USUAL" } | null;
  syncedAt: string | null;
  /** أكثرُ ثلاثة أصنافٍ طلباً اليوم — «ما الذي يُطلب الآن؟». */
  topItems: { name: string; quantityMilli: number }[];
}

const bp = (now: number, before: number | null) => (before === null || before <= 0 ? null : Math.round(((now - before) * 10_000) / before));

export function buildPulse(i: PulseInput): PulseView {
  const paidMinor = i.today.reduce((s, h) => s + h.paidMinor, 0);
  const orders = i.today.reduce((s, h) => s + h.orders, 0);
  const todayBy = new Map(i.today.map((h) => [h.hour, h.paidMinor]));
  const weekBy = new Map(i.lastWeek.map((h) => [h.hour, h.paidMinor]));
  const nowIndex = BUSINESS_HOURS.indexOf(i.nowHour);
  const readIndex = i.readUntil ? BUSINESS_HOURS.indexOf(i.readUntil.hour) : -1;
  const before = i.readUntil ? i.lastWeekToNow : null;
  /* الساعاتُ من أوّل بيعٍ في أيٍّ من اليومين إلى آخره — لا ساعاتُ الإغلاق الفارغة */
  const active = BUSINESS_HOURS.map((h, idx) => ({ h, idx })).filter(({ h }) => (todayBy.get(h) ?? 0) > 0 || (weekBy.get(h) ?? 0) > 0);
  const first = active.length ? active[0].idx : nowIndex;
  const last = Math.max(active.length ? active[active.length - 1].idx : nowIndex, nowIndex);
  const hours = BUSINESS_HOURS.slice(Math.min(first, nowIndex), last + 1).map((hour) => {
    const idx = BUSINESS_HOURS.indexOf(hour);
    return {
      hour,
      /* ساعةٌ لم تأتِ بعد، أو أتت ولم تُقرأ، ليست صفراً */
      todayMinor: idx > readIndex ? null : todayBy.get(hour) ?? 0,
      lastWeekMinor: weekBy.get(hour) ?? 0,
    };
  });
  const peakMinor = hours.reduce((m, h) => Math.max(m, h.todayMinor ?? 0, h.lastWeekMinor), 0);
  return {
    businessDay: i.businessDay,
    paidMinor,
    orders,
    avgOrderMinor: orders > 0 ? Math.round(paidMinor / orders) : null,
    readUntil: i.readUntil?.at ?? null,
    vsLastWeekBp: before ? bp(paidMinor, before.paidMinor) : null,
    lastWeekToNowMinor: before?.paidMinor ?? null,
    hours,
    peakMinor,
    yesterday: i.yesterday ? { ...i.yesterday, vsUsualBp: bp(i.yesterday.paidMinor, i.yesterdayUsualMinor) } : null,
    lastDay: i.nowHour < BUSINESS_DAY_START_HOUR && i.nowHour >= 3
      ? (orders > 0 ? { day: i.businessDay, paidMinor, orders, vsBp: before ? bp(paidMinor, before.paidMinor) : null, against: "LAST_WEEK" as const } : null)
      : i.yesterday ? { day: i.yesterdayDay, ...i.yesterday, vsBp: bp(i.yesterday.paidMinor, i.yesterdayUsualMinor), against: "USUAL" as const } : null,
    syncedAt: i.syncedAt,
    topItems: [...(i.topItems ?? [])].filter((t) => t.quantityMilli > 0).sort((a, b) => b.quantityMilli - a.quantityMilli).slice(0, 3),
  };
}

/** يومُ العمل لساعةٍ ويومٍ بتوقيت الرياض: قبل الخامسة فجراً يومُ أمس. */
export function businessDayOf(riyadhDay: string, riyadhHour: number, addDays: (d: string, n: number) => string): string {
  return riyadhHour < BUSINESS_DAY_START_HOUR ? addDays(riyadhDay, -1) : riyadhDay;
}

/** يومُ العمل الجاري الآن — «اليوم» الذي يقصده من يسأل بعد منتصف الليل والمقهى مفتوح. */
export function currentBusinessDay(at: Date = new Date()): string {
  return businessDayOf(todayInRiyadh(at), hourInRiyadh(at), shiftDay);
}

/** يومٌ اكتمل وبيعُه دون معتاد يومه بهذا فأكثر — يُسأل عنه (خمسةُ أيّامٍ من مئةٍ وستّين في التاريخ). */
export const LOW_DAY_BP = -3500;

/** أمسُ أقلُّ من معتاده بكثير؟ — للمقارنة بالمعتاد وحدها (يومٌ مكتمل بأربعة أسابيعه). */
export function lowSalesDay(p: PulseView | null): { day: string; paidMinor: number; vsBp: number } | null {
  const d = p?.lastDay;
  if (!d || d.against !== "USUAL" || d.vsBp === null || d.vsBp > LOW_DAY_BP) return null;
  return { day: d.day, paidMinor: d.paidMinor, vsBp: d.vsBp };
}
