/**
 * ساعةٌ تستحقّ — «هل يدفع هذا الوقتُ أجرَ من يعمل فيه؟» (أحمد سأل المستشار: أيستحقّ الفتحُ حتى الثالثة وسطَ الأسبوع؟).
 *
 * خريطةُ البيع تقول كم يدخل في الساعة، ولا تقول أيبقى منه شيء. فهنا لكلّ ساعةٍ من كلّ يومٍ من الأسبوع:
 *
 *   ما يبقى من بيعها (بعد الضريبة والمكوّنات ورسوم الشبكة) − أجرُ من يعمل فيها
 *
 * والأجرُ راتبُ الموظّف مقسوماً على ساعات عمله في الأسبوع، من جدول الدوام نفسِه. ومن لا وقتَ له في
 * الجدول (مشترياتٌ، نظافةٌ بلا موعد) لا يُحمَل على ساعة، ويُقال كم هو. والإيجارُ خارجه: يُدفع فُتح المقهى أم أُغلق.
 *
 * **والأجرُ مدفوعٌ على أيّ حال**: إغلاقُ ساعةٍ لا يوفّر راتباً — يوفّر نقلَ من فيها إلى ساعةٍ مزدحمة. لذلك
 * يُقاس كذلك كم طلباً يحمل الموظّفُ في الساعة: هناك يُرى الفراغُ والزحام معاً.
 *
 * دالّةٌ خالصة. المالُ هللاتٌ صحيحة، والطلباتُ أجزاءُ مئة، والموظّفون دقائق.
 */
import { BUSINESS_DAY_START_HOUR } from "@/lib/pulse";
import { openDays, weekdayOf, type Cell } from "@/lib/growth/cube";

/** ساعاتُ يوم العمل بترتيبها: الخامسةُ فجراً أوّلُها، والرابعةُ من اليوم التالي آخرُها. */
export const slotOf = (hour: number): number => (hour < BUSINESS_DAY_START_HOUR ? hour + 24 : hour);
export const hourOf = (slot: number): number => slot % 24;

/** من السبت، كما تُقرأ الأسابيع هنا. */
export const WEEK = [6, 0, 1, 2, 3, 4, 5] as const;

export interface StaffShift {
  employeeId: string;
  weekday: number;
  /** دقيقةُ البداية من منتصف ليل يوم العمل: السادسةُ مساءً ١٠٨٠. */
  startMinute: number;
  minutes: number;
}

export interface StaffPay {
  employeeId: string;
  /** أجرُه في الأسبوع. */
  weeklyMinor: number;
}

export interface HourCell {
  weekday: number;
  slot: number;
  /** متوسّطُ الساعة في يومٍ كهذا: طلباتٌ بأجزاء المئة، ومبيعاتٌ شاملة الضريبة. */
  ordersCenti: number;
  paidMinor: number;
  /** ما يبقى منها بعد الضريبة والمكوّنات ورسوم الشبكة. */
  keptMinor: number;
  /** دقائقُ العمل في هذه الساعة لكلّ من فيها: موظّفان ١٢٠. */
  staffMinutes: number;
  wageMinor: number;
  leftMinor: number;
}

export interface Stretch {
  weekday: number;
  fromSlot: number;
  /** لا تدخل. */
  toSlot: number;
  paidMinor: number;
  keptMinor: number;
  wageMinor: number;
  leftMinor: number;
  ordersCenti: number;
  staffMinutes: number;
}

export interface HourWorth {
  slots: number[];
  rows: { weekday: number; days: number; cells: HourCell[]; keptMinor: number; wageMinor: number; leftMinor: number }[];
  /** ما يبقى من بيع أسبوعٍ معتاد، وأجورُه، ومن لا وقتَ له في الجدول. */
  week: { paidMinor: number; keptMinor: number; wageMinor: number; leftMinor: number };
  offScheduleMinor: number;
  /** أوقاتٌ متّصلة لا تدفع أجرَ من فيها، الأكثرُ خسارةً أوّلاً. */
  weak: Stretch[];
  /** أزحمُ الأوقات على من فيها — طلباتُ الموظّف في الساعة. */
  busy: Stretch[];
  /** أهدأُ الأوقات وفيها موظّفان فأكثر — منها يُنقل من يُنقل. */
  quiet: Stretch[];
}

/** موظّفان في الساعة: دونهما لا يُنقل أحد — الواحدُ لازمٌ ليُفتح المقهى. */
const MOVABLE_MINUTES = 120;

/** ساعةٌ ينقصها أجرُها بأقلّ من هذا لا يُقال عنها شيء. */
const WEAK_FLOOR_MINOR = 10_00;

export const ordersPerStaffHour = (s: Pick<Stretch, "ordersCenti" | "staffMinutes">): number | null =>
  s.staffMinutes > 0 ? (s.ordersCenti / 100) * (60 / s.staffMinutes) : null;

export function buildHourWorth(i: {
  cells: readonly Cell[];
  shifts: readonly StaffShift[];
  pay: readonly StaffPay[];
  /** ما يبقى من كلّ ريالٍ **مدفوع** شاملاً الضريبة، بنقاط الأساس. */
  keepOfPaidBp: number;
}): HourWorth | null {
  const open = openDays(i.cells);
  if (open.size === 0) return null;
  const daysOf = new Map<number, number>();
  for (const d of open) daysOf.set(weekdayOf(d), (daysOf.get(weekdayOf(d)) ?? 0) + 1);

  const sums = new Map<string, { paid: number; orders: number }>();
  const key = (w: number, slot: number) => `${w}:${slot}`;
  const slots = new Set<number>();
  for (const c of i.cells) {
    if (!open.has(c.day) || c.orders === 0) continue;
    const k = key(weekdayOf(c.day), slotOf(c.hour));
    const s = sums.get(k) ?? { paid: 0, orders: 0 };
    sums.set(k, { paid: s.paid + c.paidMinor, orders: s.orders + c.orders });
    slots.add(slotOf(c.hour));
  }

  /* أجرُ الدقيقة لكلّ موظّف من ساعات أسبوعه؛ ودقائقُه في كلّ ساعة */
  const weeklyMinutes = new Map<string, number>();
  for (const s of i.shifts) weeklyMinutes.set(s.employeeId, (weeklyMinutes.get(s.employeeId) ?? 0) + s.minutes);
  const payOf = new Map(i.pay.map((p) => [p.employeeId, p.weeklyMinor]));
  const staff = new Map<string, { minutes: number; wage: number }>();
  for (const s of i.shifts) {
    const total = weeklyMinutes.get(s.employeeId) ?? 0;
    for (let slot = Math.floor(s.startMinute / 60); slot * 60 < s.startMinute + s.minutes; slot++) {
      const minutes = Math.min(s.startMinute + s.minutes, (slot + 1) * 60) - Math.max(s.startMinute, slot * 60);
      if (minutes <= 0 || total <= 0) continue;
      const k = key(s.weekday, slot);
      const at = staff.get(k) ?? { minutes: 0, wage: 0 };
      staff.set(k, { minutes: at.minutes + minutes, wage: at.wage + ((payOf.get(s.employeeId) ?? 0) * minutes) / total });
      slots.add(slot);
    }
  }
  const ordered = [...slots].sort((a, b) => a - b);

  const rows = WEEK.filter((w) => (daysOf.get(w) ?? 0) > 0).map((weekday) => {
    const days = daysOf.get(weekday) ?? 1;
    const cells = ordered.map((slot): HourCell => {
      const s = sums.get(key(weekday, slot));
      const paidMinor = s ? Math.round(s.paid / days) : 0;
      const keptMinor = Math.round((paidMinor * i.keepOfPaidBp) / 10_000);
      const at = staff.get(key(weekday, slot));
      const wageMinor = Math.round(at?.wage ?? 0);
      return { weekday, slot, ordersCenti: s ? Math.round((s.orders * 100) / days) : 0, paidMinor, keptMinor, staffMinutes: at?.minutes ?? 0, wageMinor, leftMinor: keptMinor - wageMinor };
    });
    const sum = (f: (c: HourCell) => number) => cells.reduce((t, c) => t + f(c), 0);
    return { weekday, days, cells, keptMinor: sum((c) => c.keptMinor), wageMinor: sum((c) => c.wageMinor), leftMinor: sum((c) => c.leftMinor) };
  });
  const all = rows.flatMap((r) => r.cells);
  const total = (f: (c: HourCell) => number) => all.reduce((t, c) => t + f(c), 0);
  const scheduled = new Set(i.shifts.map((s) => s.employeeId));

  return {
    slots: ordered, rows,
    week: { paidMinor: total((c) => c.paidMinor), keptMinor: total((c) => c.keptMinor), wageMinor: total((c) => c.wageMinor), leftMinor: total((c) => c.leftMinor) },
    offScheduleMinor: i.pay.filter((p) => !scheduled.has(p.employeeId)).reduce((s, p) => s + p.weeklyMinor, 0),
    weak: rows.flatMap((r) => stretches(r.cells, (c) => c.staffMinutes > 0 && c.leftMinor < 0))
      .filter((s) => s.leftMinor <= -WEAK_FLOOR_MINOR).sort((a, b) => a.leftMinor - b.leftMinor),
    busy: pairs(rows.map((r) => r.cells), 1, (a, b) => b - a),
    quiet: pairs(rows.map((r) => r.cells), MOVABLE_MINUTES, (a, b) => a - b),
  };
}

const stretchOf = (cells: readonly HourCell[]): Stretch => {
  const sum = (f: (c: HourCell) => number) => cells.reduce((t, c) => t + f(c), 0);
  return {
    weekday: cells[0].weekday, fromSlot: cells[0].slot, toSlot: cells[cells.length - 1].slot + 1,
    paidMinor: sum((c) => c.paidMinor), keptMinor: sum((c) => c.keptMinor), wageMinor: sum((c) => c.wageMinor), leftMinor: sum((c) => c.leftMinor),
    ordersCenti: sum((c) => c.ordersCenti), staffMinutes: sum((c) => c.staffMinutes),
  };
};

/** قِطَعٌ متّصلة من ساعات يومٍ واحد يصدق فيها الشرط. */
function stretches(cells: readonly HourCell[], hit: (c: HourCell) => boolean): Stretch[] {
  const out: Stretch[] = [];
  let run: HourCell[] = [];
  for (const c of cells) {
    if (hit(c) && (run.length === 0 || c.slot === run[run.length - 1].slot + 1)) { run.push(c); continue; }
    if (run.length > 0) out.push(stretchOf(run));
    run = hit(c) ? [c] : [];
  }
  if (run.length > 0) out.push(stretchOf(run));
  return out;
}

/** لكلّ يومٍ ساعتان متّصلتان: أزحمُهما على من فيهما، أو أهدؤهما — بحسب ترتيب `by`. */
function pairs(days: readonly (readonly HourCell[])[], minStaffMinutes: number, by: (a: number, b: number) => number): Stretch[] {
  const load = (s: Stretch) => ordersPerStaffHour(s) ?? 0;
  return days.flatMap((cells) => {
    const all = cells.slice(0, -1).flatMap((c, k) => {
      const next = cells[k + 1];
      return next.slot === c.slot + 1 && c.staffMinutes >= minStaffMinutes && next.staffMinutes >= minStaffMinutes ? [stretchOf([c, next])] : [];
    });
    return all.sort((a, b) => by(load(a), load(b))).slice(0, 1);
  }).sort((a, b) => by(load(a), load(b)));
}
