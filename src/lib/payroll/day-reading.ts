/**
 * ماذا يقول تسجيلُ اليوم؟ — متى حضر ومتى انصرف، وما الذي نقص، وكم لم يعمل.
 *
 * قاعدةٌ واحدة لكلّ من يشتقّ خصماً من التسجيل (`services/attendance-day.service.ts`). كانت أربعَ نسخٍ
 * تأخذ «أوّلَ حضورٍ وآخرَ انصراف» كما هما، فخُصم على من لم يخطئ (ديسمبر ٢٠٢٦، وألغاها المالكُ بيده):
 *   - حضورٌ وانصرافٌ في الدقيقة نفسها **آخرَ الدوام**: نسي أن يسجّل حضوره — وكان يُحسب متأخّراً ٣٦٠ دقيقة.
 *   - انصرافٌ ثمّ حضورٌ بعده: ما زال في دوامه (أعاد التسجيلَ بموقعه) — وكان يُحسب منصرفاً قبل ٥٤٠ دقيقة.
 *   - جاء قبل دوامه وانصرف قبل نهايته وقد أتمّ ساعاته: لا وقتَ لم يعمله — وكان يُخصم ما انصرف قبله.
 *
 * وما لا يُعرف لا يُخصم: يُسأل عنه الموظّفُ في تطبيقه، وما يخصم أو يُسقط خصماً يُقرّه صاحبُ المقهى.
 *
 * نقيّ: دقائقُ صحيحة.
 */
import { earlyMinutesAt, lateMinutesAt, MAX_SHIFT_MINUTES, OUT_AFTER_END_MS, OUT_PAIRS_WITHIN_MS, shiftStartAt, type DayShift } from "./attendance";

/** ضغطتان بينهما هذا أو أقلّ لمسةٌ واحدة لا دوام — من ضغط «حضور» ثمّ «انصراف» في لحظتها. */
export const TOUCH_MS = 10 * 60 * 1000;
export interface DayMark {
  kind: "IN" | "OUT";
  at: Date;
  review: "ACCEPTED" | "REJECTED" | null;
  /** قاله الموظّفُ بعد وقته ولم يشهد له جوالُه لحظتَها (`SAID`). */
  said: boolean;
}

export interface DayReading {
  /** `null`: لا يُعرف متى حضر. */
  arrivedAt: Date | null;
  leftAt: Date | null;
  /** ما نقص — يُسأل عنه الموظّف. */
  missing: "IN" | "OUT" | null;
  /** أوّلُ حضوره بعد نهاية دوامه المكتوب: دوامٌ غيرُ المكتوب، لا تأخير. */
  otherShift: boolean;
  /** ما يُحسب عليه — وصفرٌ حين لا يُعرف. */
  lateMinutes: number;
  earlyMinutes: number;
  /** انصرف قبل النهاية بهذا ولم يُحسب، لأنّه حضر قبل دوامه بقدره. */
  offsetMinutes: number;
}

const NOTHING: DayReading = { arrivedAt: null, leftAt: null, missing: null, otherShift: false, lateMinutes: 0, earlyMinutes: 0, offsetMinutes: 0 };

export function readDay(day: string, shift: DayShift, marks: readonly DayMark[]): DayReading {
  /* قال «حضرتُ أبكر» فردّه المالك: يُحكم بما سجّله جوالُه كما هو */
  const refused = marks.some((m) => m.said && m.kind === "IN" && m.review === "REJECTED");
  let list = marks
    .filter((m) => m.review !== "REJECTED" && !(m.said && m.kind === "IN" && m.review === null))
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  if (list.length === 0) return NOTHING;

  const start = shift.off || !shift.start ? null : shiftStartAt(day, shift.start).getTime();
  const end = start === null || shift.off ? null : start + shift.minutes * 60_000;
  const middle = start === null || end === null ? null : (start + end) / 2;

  /* انصرف آخرَ دوامه ثمّ ضُغط «حضور» في دقائق: الزرُّ يتبدّل بعد الضغطة، ولا عودةَ إلى العمل */
  const last = list.at(-1)!, before = list.at(-2);
  if (middle !== null && last.kind === "IN" && before?.kind === "OUT" && before.at.getTime() >= middle && last.at.getTime() - before.at.getTime() <= TOUCH_MS) {
    list = list.slice(0, -1);
  }

  const firstIn = list.find((m) => m.kind === "IN");
  const lastOut = list.findLast((m) => m.kind === "OUT");
  let arrivedAt = firstIn?.at ?? null;
  /* انصرافٌ بعده حضورٌ ليس انصرافَه الأخير */
  let leftAt = lastOut && !list.some((m) => m.kind === "IN" && m.at > lastOut.at) ? lastOut.at : null;

  /* نسي حضورَه وضغط الاثنين حين انصرف (أو «حضور» بدل «انصراف») — أو ضغطهما حين جاء */
  let touched = false;
  if (arrivedAt && middle !== null && end !== null) {
    const pair = leftAt !== null && leftAt.getTime() - arrivedAt.getTime() <= TOUCH_MS;
    const lateHalf = arrivedAt.getTime() >= middle;
    if (pair && !lateHalf) leftAt = null;
    else if (!refused && ((pair && lateHalf) || (leftAt === null && Math.abs(arrivedAt.getTime() - end) <= TOUCH_MS))) {
      arrivedAt = null;
      touched = true;
    }
  }

  const otherShift = arrivedAt !== null && end !== null && arrivedAt.getTime() >= end && !refused;
  const missing = arrivedAt === null ? "IN" as const : leftAt === null ? "OUT" as const : null;
  if (shift.off || !shift.start || otherShift) return { ...NOTHING, arrivedAt, leftAt, missing, otherShift };

  const cap = Math.min(shift.minutes, MAX_SHIFT_MINUTES);
  const lateMinutes = arrivedAt ? Math.min(cap, lateMinutesAt(arrivedAt, day, shift.start)) : 0;
  /* انصرافٌ بلا حضورٍ أصلاً لا يُحسب مبكّراً: لا يُعرف دوامُ أيّ يومٍ كان */
  const left = leftAt && (arrivedAt || touched) ? Math.min(cap, earlyMinutesAt(leftAt, day, shift.start, shift.minutes)) : 0;
  /* لا يُحسب عليه إلّا ما لم يعمله: من جاء أبكر بنصف ساعة وانصرف أبكر بها أتمّ دوامه */
  const short = arrivedAt && leftAt ? Math.max(0, shift.minutes - Math.round((leftAt.getTime() - arrivedAt.getTime()) / 60_000)) : left;
  const earlyMinutes = Math.min(left, short);
  return { arrivedAt, leftAt, missing, otherShift: false, lateMinutes, earlyMinutes, offsetMinutes: left - earlyMinutes };
}

/**
 * متى يُغلق حضورُ اليوم: بعد نهاية دوامه بأربع ساعات (ما دامت ضغطةُ «انصراف» تُحسب له،
 * `OUT_AFTER_END_MS`)، وبلا وقتٍ مكتوب أو لمن جاء في غير وقته: بعد عشرين ساعةً من حضوره.
 */
export function dayClosesAt(day: string, shift: DayShift, arrivedAt: Date | null): Date {
  const end = shift.off || !shift.start ? null : shiftStartAt(day, shift.start).getTime() + shift.minutes * 60_000;
  if (end !== null && (arrivedAt === null || arrivedAt.getTime() < end)) return new Date(end + OUT_AFTER_END_MS);
  return new Date((arrivedAt ?? shiftStartAt(day, "12:00")).getTime() + OUT_PAIRS_WITHIN_MS);
}

/** ما يُسأل عنه الآن: الحضورُ المنسيّ فورَ أن يُعرف نسيانُه، والانصرافُ بعد أن يُغلق اليوم. */
export function askable(reading: DayReading, day: string, shift: DayShift, now: Date): "IN" | "OUT" | null {
  if (reading.missing === "OUT") return now >= dayClosesAt(day, shift, reading.arrivedAt) ? "OUT" : null;
  return reading.missing;
}

/**
 * «انصرفتُ ٤:٠٠ م» ← لحظتُها في دوام ذلك اليوم: ما قبل بداية الدوام بأكثر من أربع ساعاتٍ بعد
 * منتصف ليلته، وما قبل حضوره (`after`) كذلك. `null`: وقتٌ غير مفهوم.
 */
export function saidInstant(day: string, shift: DayShift, clock: string, after: Date | null = null): Date | null {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(clock)) return null;
  const at = shiftStartAt(day, clock);
  const from = after ? after.getTime() + 1 : shiftStartAt(day, shift.off || !shift.start ? "05:00" : shift.start).getTime() - 4 * 60 * 60 * 1000;
  return at.getTime() >= from ? at : new Date(at.getTime() + 24 * 60 * 60 * 1000);
}
