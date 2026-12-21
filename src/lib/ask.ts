/**
 * سؤالٌ بالكلمات في لوحة الأوامر — «كم دفعتُ للمراعي في سبتمبر؟» · «كم بعت click ph هذا الشهر؟»
 *
 * محلّلٌ **حتميّ** لا نموذجَ لغويّ: كلماتٌ ثابتة تقول نوعَ السؤال (دفعتُ · اشتريتُ ·
 * عليّ)، وشهرٌ باسمه، وما بقي اسمُ مورّدٍ يطابقه الخادمُ بأسمائه المسجّلة. والرقمُ
 * من الخادم دائماً (`ask.service.ts`)؛ وما لا يُفهَم ليس سؤالاً فيمضي البحثُ كما كان،
 * واسمٌ يحتمل مورّدَين يُسأل عنه ولا يُخمَّن.
 */
import { addDays, formatDay, formatWeekday } from "./riyadh-time";
import { normalizeArabic, normalizeDigits } from "./search";

export type AskKind = "PAID" | "BOUGHT" | "OWED" | "SOLD";

export interface Question {
  kind: AskKind;
  /** YYYY-MM — و`null` «منذ البداية». */
  month: string | null;
  /** ما بقي بعد كلمات السؤال والشهر — مطبَّعاً، يُطابَق به اسمُ المورّد، أو الصنفِ في «بعتُ» (والفارغُ فيها: المقهى كلُّه). */
  nameText: string;
  /** أيّامٌ بعينها («أمس» · «الخميس الماضي» · «هذا الأسبوع») — في «بعتُ» وحدها، ولا شهرَ معها. */
  days?: { from: string; to: string; label: string };
}

const KIND_WORDS: readonly (readonly [AskKind, readonly string[]])[] = [
  ["PAID", ["دفعت", "دفعنا", "سددت", "سددنا", "حولت", "حولنا"]],
  ["BOUGHT", ["اشتريت", "اشترينا", "شريت", "مشتريات", "مشترياتي"]],
  ["SOLD", ["بعت", "بعنا", "مبيعات", "مبيعاتي", "انباع", "نبيع", "ابيع"]],
  ["OWED", ["علي", "ادين", "باقي", "مستحق", "عليا"]],
];

const MONTHS = ["يناير", "فبراير", "مارس", "ابريل", "مايو", "يونيو", "يوليو", "اغسطس", "سبتمبر", "اكتوبر", "نوفمبر", "ديسمبر"];

/** كلماتٌ تربط ولا تسمّي — تُسقَط قبل قراءة اسم المورّد. */
const FILLER = new Set(["كم", "في", "من", "الى", "عند", "على", "عن", "ل", "لل", "شهر", "هذا", "الشهر", "الماضي", "ريال", "ريالا", "؟", "?", "له", "لهم", "انا", "حق", "مع"]);

/** «كم كوب matcha بعت» — وحدةُ البيع ليست من اسم الصنف. */
const SOLD_FILLER = new Set(["كوب", "كوبا", "حبه", "قطعه", "طلب", "صنف", "اليوم", "البدايه", "الافتتاح", "منذ"]);

const WEEKDAYS = ["الاحد", "الاثنين", "الثلاثاء", "الاربعاء", "الخميس", "الجمعه", "السبت"];
const DAY_WORDS = new Set(["يوم", "ايام", "امس", "اول", "قبل", "البارحه", "اليوم", "الاسبوع", "هذا", "الماضي", "الماضيه", "الفايت", ...WEEKDAYS]);
const weekdayOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();

/**
 * الأيّامُ المقصودة من يوم العمل `today`. واسمُ اليوم آخرُ مرّةٍ مضت («الخميس» يومَ الخميس هو الأسبوعُ
 * الماضي، واليومُ يُسأل عنه بـ«اليوم»)، والجوابُ يكتب تاريخَه فلا لبس. والأسبوعُ من الأحد.
 */
function askedDays(words: readonly string[], text: string, today: string): Question["days"] {
  const one = (day: string, word = "") => ({ from: day, to: day, label: `${word}${formatWeekday(day)}` });
  if (/(اول|قبل) امس/.test(text)) return one(addDays(today, -2), "أول أمس، ");
  if (words.includes("امس") || words.includes("البارحه")) return one(addDays(today, -1), "أمس، ");
  const sunday = addDays(today, -weekdayOf(today));
  if (text.includes("الاسبوع الماضي") || text.includes("الاسبوع الفايت")) return { from: addDays(sunday, -7), to: addDays(sunday, -1), label: `في أسبوع ${formatDay(addDays(sunday, -7))}` };
  if (text.includes("هذا الاسبوع")) return { from: sunday, to: today, label: "هذا الأسبوع حتى الآن" };
  if (words.includes("اليوم")) return one(today, "اليوم، ");
  const at = WEEKDAYS.findIndex((w) => words.includes(w));
  if (at === -1) return undefined;
  const back = (weekdayOf(today) - at + 7) % 7 || 7;
  return one(addDays(today, -back), "يوم ");
}

function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
}

/**
 * `currentMonth` بصيغة YYYY-MM (بتوقيت الرياض) — به يُفهَم «هذا الشهر» و«سبتمبر» بلا سنة.
 * و`today` يومُ العمل — به يُفهَم «أمس» و«الخميس الماضي»؛ وبلاه لا تُقرأ الأيّام.
 */
export function parseQuestion(raw: string, currentMonth: string, today?: string): Question | null {
  const text = normalizeArabic(normalizeDigits(raw)).replace(/[؟?،,.]/g, " ").replace(/\s+/g, " ").trim();
  const words = text.split(" ").filter(Boolean);
  if (words[0] !== "كم" || words.length < 2) return null;

  const kind = KIND_WORDS.find(([, list]) => words.some((w) => list.includes(w)))?.[0];
  if (!kind) return null;

  let month: string | null = null;
  const used = new Set<number>();
  words.forEach((w, i) => {
    if (KIND_WORDS.some(([, list]) => list.includes(w))) used.add(i);
    const iso = /^(\d{4})-(\d{2})$/.exec(w);
    if (iso && Number(iso[2]) >= 1 && Number(iso[2]) <= 12) { month = w; used.add(i); return; }
    const at = MONTHS.indexOf(w);
    if (at === -1) return;
    used.add(i);
    const year = /^\d{4}$/.test(words[i + 1] ?? "") ? Number(words[i + 1]) : null;
    if (year !== null) used.add(i + 1);
    const mm = String(at + 1).padStart(2, "0");
    /* شهرٌ بلا سنة: آخرُ مرّةٍ مرّ — «ديسمبر» في يناير هو ديسمبر الماضي لا القادم */
    const thisYear = `${currentMonth.slice(0, 4)}-${mm}`;
    month = year !== null ? `${year}-${mm}` : thisYear <= currentMonth ? thisYear : `${Number(currentMonth.slice(0, 4)) - 1}-${mm}`;
  });
  if (month === null && text.includes("هذا الشهر")) month = currentMonth;
  if (month === null && text.includes("الشهر الماضي")) month = shiftMonth(currentMonth, -1);

  const days = kind === "SOLD" && month === null && today ? askedDays(words, text, today) : undefined;
  const name = words
    .filter((w, i) => !used.has(i) && !FILLER.has(w) && !(days && DAY_WORDS.has(w)) && !(kind === "SOLD" && SOLD_FILLER.has(w)))
    /* «للمراعي» = «ل» + «المراعي»، و«لبيكوف» تبقى: حرفُ الجرّ لا يُنزَع من اسمٍ يبدأ به */
    .map((w) => (w.startsWith("لل") && w.length > 3 ? `ال${w.slice(2)}` : w))
    .join(" ")
    .trim();
  /* «كم بعت في نوفمبر؟» و«كم بعت أمس؟» سؤالٌ تامّ عن المقهى كلّه؛ و«كم بعت» وحدها بدايةُ جملة */
  if (kind === "SOLD" && name === "") return month === null && !days ? null : { kind, month, nameText: "", ...(days && { days }) };
  if (name.length < 2) return null;
  return { kind, month, nameText: name, ...(days && { days }) };
}

/** أيُّ المورّدين يقصد؟ — بالاسم المطبَّع وأسمائه البديلة. واحدٌ يُجاب، وأكثرُ يُسأل، ولا أحدَ «لم يُعرف». */
export function matchSuppliersByText<T extends { names: readonly string[] }>(suppliers: readonly T[], supplierText: string): T[] {
  const needle = normalizeArabic(supplierText);
  const bare = needle.startsWith("ال") ? needle.slice(2) : needle;
  const exact = suppliers.filter((s) => s.names.some((n) => normalizeArabic(n) === needle));
  if (exact.length > 0) return exact;
  return suppliers.filter((s) => s.names.some((n) => {
    const name = normalizeArabic(n);
    return name.includes(needle) || (bare.length >= 3 && name.includes(bare));
  }));
}

/**
 * يحاول الاسمَ كما كُتب، ثمّ بلا لام الجرّ **حين لا يطابق شيءٌ وحده**: «لبيكوف»
 * تجد «بيكوف»، ومورّدٌ اسمُه يبدأ باللام لا يُسلَب حرفَه.
 */
export function resolveAskedSupplier<T extends { names: readonly string[] }>(suppliers: readonly T[], supplierText: string): T[] {
  const direct = matchSuppliersByText(suppliers, supplierText);
  if (direct.length > 0 || !supplierText.startsWith("ل") || supplierText.length < 4) return direct;
  return matchSuppliersByText(suppliers, supplierText.slice(1));
}
