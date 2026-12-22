/**
 * «اليوم» و«الشهر الجاري» بتوقيت الرياض — لا بتوقيت الخادم.
 *
 * كان يُكتب `new Date().toISOString().slice(0, 7)` وهو شهر UTC. فمن
 * منتصف ليل أوّل الشهر حتى الثالثة فجراً بتوقيت الرياض يُختار الشهر
 * الخطأ: «دفعة أوّل الشهر» تعرض شهراً قبل المقصود، و«الإقفال» يقترح
 * الشهر السابق للسابق، والمقارنة تعود «▼ ٩٨٪».
 */
const RIYADH = "Asia/Riyadh";

function parts(at: Date): { year: string; month: string; day: string } {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: RIYADH, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(at);
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return { year: get("year"), month: get("month"), day: get("day") };
}

/** YYYY-MM-DD بتوقيت الرياض. */
/** ساعةُ الرياض الآن (0–23). */
export function hourInRiyadh(at: Date = new Date()): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: RIYADH, hour: "2-digit", hour12: false }).format(at)) % 24;
}

export function todayInRiyadh(at: Date = new Date()): string {
  const { year, month, day } = parts(at);
  return `${year}-${month}-${day}`;
}

/** كم يوماً مضى على يومٍ (`YYYY-MM-DD`) حتى اليوم بتوقيت الرياض. */
export function daysSinceRiyadh(day: string, at: Date = new Date()): number {
  const t = (d: string) => Date.parse(`${d}T00:00:00Z`);
  return Math.round((t(todayInRiyadh(at)) - t(day)) / MS_PER_DAY);
}

/** YYYY-MM بتوقيت الرياض. */
export function currentMonthRiyadh(at: Date = new Date()): string {
  return todayInRiyadh(at).slice(0, 7);
}

/**
 * شهرُ الدفعة: الشهرُ الذي تخصّه إن ذُكر، وإلّا شهرُ سدادها بتوقيت الرياض.
 *
 * وهي نفسُها `payment_month` في القاعدة (هجرة الشهر المقفل، `at time zone
 * 'Asia/Riyadh'`) — فالخدمةُ والمؤثِّر يفحصان قفلَ الشهر نفسه. كانت القاعدة
 * تحسبه بتوقيت الجلسة، فحوالةُ ٢١:٣٠Z آخرَ أغسطس سبتمبريّةٌ هنا وأغسطسيّةٌ هناك.
 */
export function paymentMonthOf(appliesToMonth: string | null | undefined, paidAt: Date): string {
  return appliesToMonth ?? currentMonthRiyadh(paidAt);
}

/** رقم اليوم من الشهر بتوقيت الرياض. */
export function dayOfMonthRiyadh(at: Date = new Date()): number {
  return Number(parts(at).day);
}

/*
 * التاريخ كما يُقرأ، لا كما يُخزَّن.
 *
 * كان `toISOString().slice(0, 10)` في اثنتي عشرة صفحة: صيغةٌ أبطأ قراءةً
 * على الجوّال، **وبتوقيت UTC**. فإقفالٌ يقع الواحدة والنصف فجراً بتوقيت
 * الرياض يُكتب بتاريخ اليوم السابق — في سجلٍّ مرجعُه الزمن.
 *
 * وتبقى قيم ISO في `value` و`href` كما هي: الترتيب والترشيح يُقرآن آلةً،
 * وهذه للعين وحدها.
 */
const DAY_FORMAT = new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", {
  timeZone: RIYADH, day: "numeric", month: "short", year: "numeric",
});

const MONTH_NAME = new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", {
  timeZone: RIYADH, month: "long", year: "numeric",
});

function asDate(value: Date | string): Date {
  /* سلسلةُ يومٍ بلا وقت تُقرأ UTC، وهو ما كُتبت به — فلا تُزاح يوماً */
  return value instanceof Date ? value : new Date(`${value}T12:00:00Z`);
}

/** «14 سبتمبر 2026» بتوقيت الرياض. */
export function formatDay(value: Date | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const d = asDate(value);
  return Number.isNaN(d.getTime()) ? String(value) : DAY_FORMAT.format(d);
}

const WEEKDAY = new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", { timeZone: RIYADH, weekday: "long" });
const DAY_NUM = new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", { timeZone: RIYADH, day: "numeric" });

/** «الأحد 28» — لموعدٍ في الأيّام القريبة، حيث الشهرُ معلومٌ من السياق. */
export function formatWeekday(value: Date | string): string {
  const d = asDate(value);
  return Number.isNaN(d.getTime()) ? String(value) : `${WEEKDAY.format(d)} ${DAY_NUM.format(d)}`;
}

const CLOCK = new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", { timeZone: RIYADH, hour: "numeric", minute: "2-digit" });
const DAY_NAME = new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", { timeZone: RIYADH, weekday: "long", day: "numeric", month: "long" });
/** «4:20 م» — ساعةُ لحظةٍ بتوقيت الرياض. */
export function formatClock(value: Date | string): string {
  return CLOCK.format(new Date(value));
}

/**
 * لحظةٌ بساعتها بتوقيت الرياض: «اليوم 3:12 ص» · «أمس 4:05 م» · «السبت، 26 سبتمبر · 3:12 ص».
 * لما يُسأل عنه «متى بالضبط؟» — آخرُ مزامنة، آخرُ تسمية — لا «قبل ساعة» وحدها.
 */
export function formatMoment(value: Date, at: Date = new Date()): string {
  const day = todayInRiyadh(value);
  const days = daysSinceRiyadh(day, at);
  const clock = CLOCK.format(value);
  if (days === 0) return `اليوم ${clock}`;
  if (days === 1) return `أمس ${clock}`;
  return `${DAY_NAME.format(value)} · ${clock}`;
}

/** «أغسطس 2026» من `YYYY-MM`. */
export function formatMonth(month: string): string {
  if (!/^\d{4}-\d{2}$/.test(month)) return month;
  return MONTH_NAME.format(new Date(`${month}-15T12:00:00Z`));
}

/** «من 22 نوفمبر إلى 19 ديسمبر 2026» — السنةُ مرّةً واحدة ما لم تختلف؛ ولا سهمان متعاكسان في صفحتين. */
export function formatRange(from: Date | string, to: Date | string): string {
  const [a, b] = [formatDay(from), formatDay(to)];
  const year = / \d{4}$/.exec(b)?.[0];
  return `من ${year && a.endsWith(year) ? a.slice(0, -year.length) : a} إلى ${b}`;
}

/**
 * رقمُ اليوم بتوقيت الرياض — عددٌ صحيح يُطرَح.
 *
 * فرقُ الأيّام كان يُحسب بقسمة فرق الطوابع، فيدخل كسرُ يومٍ في حدّ نافذةٍ
 * تُقاس بالأيّام. والرياض بلا توقيتٍ صيفيّ: ثلاث ساعاتٍ ثابتة.
 */
export function riyadhDayNumber(at: Date): number {
  return Math.floor((at.getTime() + 3 * 3_600_000) / MS_PER_DAY);
}

/* ─────────────────────────── حسابُ الأيّام والأشهر — مالكٌ واحد ─────────────────────────── */

/*
 * اليومُ التقويميّ `YYYY-MM-DD` والشهرُ `YYYY-MM` يُحسبان هنا وحده.
 *
 * كانت «زِد أيّاماً» مكتوبةً ستَّ مرّات، و«رقمُ اليوم» ستّاً بصيغتين، و«آخرُ
 * يومٍ في الشهر» إحدى عشرة، والرقم `86_400_000` في خمسةٍ وثلاثين موضعاً. كلُّها
 * كانت تعطي الجواب نفسه — والخطرُ في السابعة التي تُكتب بعدها بخطأ.
 */

/** مِلّي‑ثانية في اليوم. */
export const MS_PER_DAY = 86_400_000;

/**
 * يومُ التاريخ المخزَّن `YYYY-MM-DD` — **كما خُزّن (UTC)، لا يومُ الرياض**.
 *
 * تواريخُ المستندات والحركات تُحفَظ عند منتصف ليل UTC، فيومُها هو يومُ UTC.
 * و«اليوم» الذي نحن فيه شيءٌ آخر: `todayInRiyadh()`.
 */
export function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** يومُ التاريخ المخزَّن، أو `null` إن لم يكن تاريخ — «غير معروف» لا يومٌ مخترَع. */
export function isoDayOrNull(date: Date | null | undefined): string | null {
  return date ? isoDay(date) : null;
}

/** رقمُ اليوم التقويميّ منذ ١٩٧٠ — عددٌ صحيح يُطرَح. وما لا يُقرأ `NaN`. */
export function dayNumber(day: string): number {
  return Math.round(Date.parse(`${day}T00:00:00Z`) / MS_PER_DAY);
}

/** كم يوماً من `from` إلى `to` — موجبٌ إن كان `to` بعده. */
export function daysBetween(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from);
}

/** يزيح يوماً أيّاماً — نصّاً إلى نصّ، بلا منطقةٍ زمنيّة. */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return isoDay(new Date(Date.UTC(y, m - 1, d + n)));
}

/** عددُ أيّام الشهر `YYYY-MM`. */
export function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** آخرُ يومٍ من الشهر `YYYY-MM` — `YYYY-MM-DD`. */
export function monthEndDay(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return isoDay(new Date(Date.UTC(y, m, 0)));
}

/* ─────────────────────────── اختصاراتُ التاريخ والهجريّ ─────────────────────────── */

/**
 * أشيعُ ما يُدخَل في حقل تاريخ: اليوم، أمس، آخرُ الشهر الماضي — بتوقيت الرياض.
 * تملأ الحقلَ بضغطةٍ بدل ثلاث عجلاتٍ في منتقي الهاتف. `today` بصيغة YYYY-MM-DD.
 */
export function dateShortcuts(today: string = todayInRiyadh()): { label: string; value: string }[] {
  const firstOfMonth = `${today.slice(0, 7)}-01`;
  return [
    { label: "اليوم", value: today },
    { label: "أمس", value: addDays(today, -1) },
    { label: "آخر الشهر الماضي", value: addDays(firstOfMonth, -1) },
  ];
}

const HIJRI = new Intl.DateTimeFormat("ar-SA-u-ca-islamic-umalqura-nu-latn", {
  timeZone: "UTC", day: "numeric", month: "long", year: "numeric",
});

/**
 * مقابلُ اليوم بتقويم أمّ القرى — للعرض وحده (عقودُ الإيجار وبعضُ المعاملات
 * الحكوميّة هجريّة). لا يُخزَّن ولا يُحسَب به؛ وما لا يُفهَم `null`.
 */
export function formatHijri(day: string | null | undefined): string | null {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const at = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(at.getTime())) return null;
  return HIJRI.format(at);
}
