/**
 * أيُّ أصنافِ المورّد هذا السطر؟ — القراءةُ شيءٌ والتعرّفُ شيء.
 *
 * كان يُطلب من القارئ أن ينسخ الاسمَ حرفاً بحرف وأن يوحّده معاً، فالصنفُ الواحد يُكتب كلَّ مرّةٍ
 * بحسب ما بان من حروفه: قيس على ٤٩٧ فاتورة، ٢١٩ صنفاً حقيقيّاً كُتبت ٣١٩ اسماً، ومن ٩٣ صنفاً
 * تكرّر شراؤه ثبت اسمُ ٣٦. فصار القارئُ ينسخ ما يرى، ويشير إلى رقم الصنف في قائمة مورّده إن
 * عرفه، والخادمُ يحكم بأدلّةٍ لا يملكها النموذج: الرمزُ والمقاسُ والسعرُ المعتاد وشكلُ الحرف.
 *
 * والقاعدةُ قاعدةُ المطابقة في المشروع: **درجةٌ فوق حدّها وفارقٌ عن التالي فوق حدّه**. والمتشابهان
 * صنفان ما لم يثبت العكس: «نكهة جيفارد خوخ» ليست «نكهة جيفارد فانيلا» وإن اتّفق الباقي والسعر.
 */
import { foldArabicLetters } from "@/lib/arabic-letters";
import { latinDigits } from "@/lib/digits";
import { normalizeItem } from "@/lib/items";
import { parseLineQuantity } from "@/lib/line-pricing";
import { parseRiyals } from "@/lib/money";

export interface CatalogItem {
  /** الاسمُ الذي يُكتب به */
  name: string;
  /** كلُّ صيغةٍ قُيِّد بها أو أقرّها إنسان — يُقارَن بها ولا تُكتب */
  forms: readonly string[];
  /** أسعارُ وحدته الأخيرة بالهللات، الأحدثُ أوّلاً */
  unitPricesMinor: readonly number[];
  /** في كم فاتورةٍ ورد */
  invoices: number;
}

export interface ReadItem {
  description: string;
  /** سعرُ الوحدة الفعليّ إن عُرف */
  unitMinor?: number | null;
  /** ما أشار إليه النموذج: موضعُه في القائمة، من الصفر */
  claimed?: number | null;
}

export type IdentityReason = "SAME_WORDS" | "CODE" | "READER" | "LIKENESS";

export interface Identity {
  index: number;
  reason: IdentityReason;
  score: number;
}

/* ───────────────────────── الحرفُ وشكلُه ───────────────────────── */

/** الحروفُ التي لا يفرّق بينها إلّا النقط — وهو أوّلُ ما يمحوه الورقُ الحراريّ. */
const SHAPE_GROUPS = ["بتثنيئ", "جحخ", "دذ", "رزو", "سش", "صض", "طظ", "عغ", "فق", "هم"];
const SHAPE = new Map(SHAPE_GROUPS.flatMap((g, i) => [...g].map((c) => [c, i] as const)));
const SAME_SHAPE_COST = 0.35;
const SWAP_COST = 0.6;

const letterCost = (a: string, b: string): number => {
  if (a === b) return 0;
  const shape = SHAPE.get(a);
  return shape !== undefined && shape === SHAPE.get(b) ? SAME_SHAPE_COST : 1;
};

/** شبهُ كلمتين من ٠ إلى ١ بشكل حروفهما: «البرسيم» قريبةٌ من «المراعي» بقدر ما تُخلَطان في صورةٍ باهتة. */
export function wordLikeness(a: string, b: string): number {
  if (a === b) return 1;
  /* الرقمُ لا يُشبه الرقم: ١٠٠ ليست ٧٠ */
  if (/\d/.test(a) || /\d/.test(b)) return 0;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + letterCost(a[i - 1], b[j - 1]));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + SWAP_COST);
    }
  }
  return 1 - d[a.length][b.length] / Math.max(a.length, b.length);
}

/* ───────────────────────── الاسمُ وكلماتُه ───────────────────────── */

/** لا تسمّي صنفاً ولا تفرّق بين صنفين */
const GLUE = new Set(["و", "في", "من", "مع", "على", "ال", "pc", "x", "the", "of", "z2", "x000d"]);

/** «اوسكا330*24مل» — الرقمُ ملصقٌ بالكلمة العربيّة في نصّ الملفّ لا في الاسم. والرمزُ اللاتينيّ «EK43S» يبقى واحداً */
const unglued = (name: string) => foldArabicLetters(name).replace(/([\u0621-\u064A])(?=[\d٠-٩])/g, "$1 ").replace(/([a-z])(?=[\u0621-\u064A])/gi, "$1 ").replace(/([\u0621-\u064A])(?=[a-z])/gi, "$1 ");

const wordsOf = (name: string): string[] =>
  [...new Set(normalizeItem(unglued(name)).split(" ").map((w) => (w.length > 4 ? w.replace(/^ال/, "") : w)).filter((w) => w !== "" && !GLUE.has(w)))];

const isNumber = (w: string) => /^\d+(\.\d+)?$/.test(w);
/** رمزُ الصنف عند مورّده: «ZFG0253» · «100791» · «KR012120» — لا مقاسٌ ولا وزن */
const isCode = (w: string) => /^(?=.*\d{3})[a-z]{2,}[a-z0-9]*$/.test(w) || /^\d{5,}$/.test(w);

/** وحدةُ القياس تُطبع بأيّ لغة (`normalizeItem` يوحّدها) — لا تقول لغةَ الاسم ولا تسمّي صنفاً */
const UNITS = new Set(["kg", "g", "l", "ml", "ctn", "bag", "pack"]);
const isArabic = (w: string) => /[\u0621-\u064A]/.test(w);

interface Form { words: string[]; numbers: string[]; codes: string[] }

function formOf(name: string): Form {
  const words = wordsOf(name).filter((w) => !UNITS.has(w));
  return { words: words.filter((w) => !isNumber(w) && !isCode(w)), numbers: words.filter((w) => isNumber(w) && !isCode(w)), codes: words.filter(isCode) };
}

/**
 * الاسمُ المطبوع بلغتين يُقرأ نصفُه أحياناً («دبل 12 اونز…» وحدها) فيُقارَن بنصفه. أمّا إن قُرئ
 * النصفان فالمقارنةُ بهما معاً: «Vanilla Syrup 1L» واحدةٌ عند جيفارد وسويت بيرد، والعربيُّ يفرّق.
 */
function facing(a: Form, b: Form): [Form, Form] {
  const speaks = (f: Form) => ({ arabic: f.words.some(isArabic), latin: f.words.some((w) => !isArabic(w)) });
  const x = speaks(a);
  const y = speaks(b);
  const half = (f: Form, arabic: boolean): Form => ({ ...f, words: f.words.filter((w) => isArabic(w) === arabic) });
  if (x.arabic && x.latin && y.arabic !== y.latin) return [half(a, y.arabic), b];
  if (y.arabic && y.latin && x.arabic !== x.latin) return [a, half(b, x.arabic)];
  return [a, b];
}

/* ───────────────────────── المقارنة ───────────────────────── */

/** أمقاسان مختلفان؟ في هذا رقمٌ ليس في ذاك وفي ذاك رقمٌ ليس في هذا — ونقصُ رقمٍ من أحدهما ليس خلافاً. */
const numbersClash = (a: readonly string[], b: readonly string[]): boolean =>
  a.some((n) => !b.includes(n)) && b.some((n) => !a.includes(n));

/**
 * أهذه الكلمةُ تلك وقد تغيّر بعضُ حروفها؟ والقصيرةُ أشدّ: «موز» و«لوز» حرفٌ واحد، و«احمر» و«اخضر»
 * حرفان، و«FF» كاملُ الدسم و«LF» قليلُه — وكلُّها أصنافٌ مختلفة بالسعر نفسه أحياناً.
 */
function resembles(a: string, b: string): boolean {
  const length = Math.min(a.length, b.length);
  return a === b || (length > 2 && wordLikeness(a, b) >= (length === 3 ? 0.75 : length === 4 ? 0.7 : 0.6));
}

/**
 * كلماتٌ في هذا لا نظيرَ لها في ذاك. والعربيّةُ من حرفين بقيّةُ كلمةٍ تفرّقت، واللاتينيّةُ من
 * حرفين تسمّي: «MLK FF» كاملُ الدسم و«MLK LF» قليلُه.
 */
function strangers(a: Form, b: Form): string[] {
  const other = b.words.join("");
  return a.words.filter((w) => w.length >= (isArabic(w) ? 3 : 2) && !other.includes(w)
    && b.words.every((v) => !resembles(w, v) && !(v.length >= 3 && w.includes(v))));
}

type Weigh = (word: string) => number;

/** نصيبُ كلمات هذا التي لها نظيرٌ في ذاك، موزونةً بندرتها عند المورّد. */
function covered(a: Form, b: Form, weigh: Weigh): number {
  let sum = 0;
  let total = 0;
  for (const w of [...a.words, ...a.numbers]) {
    const weight = weigh(w);
    const best = isNumber(w) ? Number(b.numbers.includes(w)) : Math.max(0, ...b.words.map((v) => (resembles(w, v) ? wordLikeness(w, v) : 0)));
    total += weight;
    sum += weight * best;
  }
  return total === 0 ? 0 : sum / total;
}

/** الاسمان ملصقَي الكلمات: تفريقُ الكلمة («حلي ب») لا يبعدها عن أصلها. */
function gluedLikeness(a: Form, b: Form): number {
  const x = a.words.join("");
  const y = b.words.join("");
  return x === "" || y === "" ? 0 : wordLikeness(x, y);
}

interface Compared {
  score: number;
  /** في كلٍّ منهما ما لا نظيرَ له في الآخر: «خوخ» هنا و«فانيلا» هناك، أو مقاسان — صنفان مهما اتّفق الباقي */
  clash: boolean;
  /** في أحدهما وحده كلمةٌ زائدة: «طباعة لاصق» و«طباعة لاصق يوفي» — قد يكونان واحداً وقد لا يكونان */
  extra: boolean;
  /** في الورقة وحدها كلمةٌ أو رقمٌ ليس في الصنف: الورقةُ تقول أكثرَ ممّا نعرف */
  more: boolean;
  /** في أحدهما وحده رقم: «1L» و«8x1L» */
  size: boolean;
  code: boolean;
}

function compare(read: Form, known: readonly Form[], weigh: Weigh): Compared {
  let best: Compared = { score: 0, clash: true, extra: true, more: true, size: true, code: false };
  for (const form of known) {
    if (read.codes.length > 0 && form.codes.length > 0) {
      if (read.codes.some((c) => form.codes.includes(c))) return { score: 1, clash: false, extra: false, more: false, size: false, code: true };
      /* رمزان مختلفان صنفان — إلّا رمزاً سقطت منه خانة */
      if (!read.codes.some((c) => form.codes.some((d) => Math.min(c.length, d.length) >= 5 && (c.startsWith(d) || d.startsWith(c))))) continue;
    }
    const [a, b] = facing(read, form);
    if (a.words.length === 0 || b.words.length === 0) continue;
    const score = Math.max((covered(a, b, weigh) + covered(b, a, weigh)) / 2, 0.95 * gluedLikeness(a, b));
    const mine = strangers(a, b).length > 0;
    const theirs = strangers(b, a).length > 0;
    const found: Compared = { score, clash: numbersClash(a.numbers, b.numbers) || (mine && theirs), extra: mine || theirs, more: mine,
      size: a.numbers.some((n) => !b.numbers.includes(n)) || b.numbers.some((n) => !a.numbers.includes(n)), code: false };
    const rank = (c: Compared) => c.score * (c.clash ? 0.6 : c.extra ? 0.9 : 1);
    if (rank(found) > rank(best)) best = found;
  }
  return best;
}

/* ───────────────────────── السعر ───────────────────────── */

type PriceFit = "SAME" | "NEAR" | "FAR" | "UNKNOWN";

function priceFit(unitMinor: number | null | undefined, known: readonly number[]): PriceFit {
  if (!unitMinor || known.length === 0) return "UNKNOWN";
  if (known.some((p) => Math.abs(p - unitMinor) * 50 <= p)) return "SAME";
  const ratio = unitMinor / known[0];
  return ratio > 1.8 || ratio < 0.55 ? "FAR" : "NEAR";
}

/* ───────────────────────── الحكم ───────────────────────── */

/** ما يُقبل بالشبه وحده، وما يُقبل حين يشير إليه القارئ، وحين يصدّقه السعرُ معه */
const ALIKE = 0.8;
const ALIKE_SAME_PRICE = 0.65;
const CLAIMED = 0.55;
const CLAIMED_SAME_PRICE = 0.35;
const LEAD = 0.1;

/** يُهيّأ مرّةً لقائمة المورّد ثمّ يُسأل عن كلّ سطر. */
export function itemIdentifier(catalog: readonly CatalogItem[]): (read: ReadItem) => Identity | null {
  const keyOf = (name: string) => wordsOf(name).sort().join(" ");
  const known = catalog.map((item) => {
    const names = [...new Set([item.name, ...item.forms])];
    return { forms: names.map(formOf), keys: new Set(names.map(keyOf)) };
  });
  const seen = new Map<string, number>();
  for (const k of known) for (const w of new Set(k.forms.flatMap((f) => [...f.words, ...f.numbers]))) seen.set(w, (seen.get(w) ?? 0) + 1);
  /* «صينية» في كلّ أصناف المخبز لا تقول أيُّها، و«فستق» تقول */
  const weigh: Weigh = (w) => Math.log(1 + (catalog.length + 1) / (seen.get(w) ?? 0.5));

  return (read) => {
    const key = keyOf(read.description);
    if (key === "") return null;
    const fit = (index: number) => priceFit(read.unitMinor, catalog[index].unitPricesMinor);

    /* الكلماتُ نفسُها — وإن بِيع الصنفُ بالحبّة وبالكرتون باسمٍ واحد فالسعرُ يقول أيُّهما */
    const same = known.flatMap((k, i) => (k.keys.has(key) && fit(i) !== "FAR" ? [i] : []));
    const priced = same.filter((i) => fit(i) === "SAME");
    if (same.length === 1) return { index: same[0], reason: "SAME_WORDS", score: 1 };
    if (priced.length === 1) return { index: priced[0], reason: "SAME_WORDS", score: 1 };

    const form = formOf(read.description);
    const ranked = known
      .map((k, index) => ({ index, ...compare(form, k.forms, weigh), price: fit(index) }))
      .sort((a, b) => Number(a.clash) - Number(b.clash) || b.score - a.score || catalog[b.index].invoices - catalog[a.index].invoices);
    /** لا منافسَ يقاربه: والمنافسُ الذي يخالفه السعرُ حين يوافق السعرُ هذا ليس منافساً */
    const leads = (c: (typeof ranked)[number], by: number) => ranked.every((r) =>
      r.index === c.index || r.clash || (c.price === "SAME" && r.price === "FAR") || c.score - r.score >= by);

    const byCode = ranked.filter((r) => r.code);
    const coded = byCode.length === 1 ? byCode[0] : byCode.find((r) => leads(r, 0) && r.price === "SAME");
    if (coded) return { index: coded.index, reason: "CODE", score: 1 };

    const claimed = read.claimed === null || read.claimed === undefined ? undefined : ranked.find((r) => r.index === read.claimed);
    if (claimed && !claimed.clash) {
      const enough = claimed.price === "SAME" ? CLAIMED_SAME_PRICE : claimed.price === "FAR" ? ALIKE : CLAIMED;
      /* الورقةُ تزيد كلمةً أو يختلف المقاس، والسعرُ لا يشهد: «لاصق يوفي» ليس «لاصقاً»، والحبّةُ ليست كرتونها */
      const another = claimed.price !== "SAME" && (claimed.size || claimed.more);
      if (!another && claimed.score >= enough && leads(claimed, -LEAD)) return { index: claimed.index, reason: "READER", score: claimed.score };
    }

    const alike = ranked.find((r) => !r.clash && r.price !== "FAR" && r.score >= (r.price === "SAME" && !r.extra ? ALIKE_SAME_PRICE : ALIKE)
      && (!r.extra || r.price === "SAME") && leads(r, LEAD));
    return alike ? { index: alike.index, reason: "LIKENESS", score: alike.score } : null;
  };
}

/* ───────────────────────── بنودُ الفاتورة ───────────────────────── */

export interface NamedLine {
  description: string;
  quantity: string;
  lineTotal: string;
  knownItem?: string;
  printed?: string;
  newItem?: boolean;
}

const claimOf = (raw: string | undefined, size: number): number | null => {
  const n = /^\D*(\d{1,3})\D*$/.exec(latinDigits(raw ?? ""))?.[1];
  return n && Number(n) >= 1 && Number(n) <= size ? Number(n) - 1 : null;
};

/**
 * البندُ يُكتب باسم صنفه المعروف، ويبقى ما قُرئ من الورقة في `printed` لمن يراجع.
 *
 * وسطران بكلامين مختلفين في الفاتورة الواحدة صنفان في الغالب: فإن أشار الاثنان إلى صنفٍ واحد
 * أخذه أقربُهما إليه، وبقي الآخرُ كما قُرئ. وما لم يُعرف يُعلَّم `newItem`: اسمُه يصير اسمَ الصنف
 * في كلّ فاتورةٍ بعدها، فهو الذي يستحقّ نظرةً على الورقة.
 */
export function nameLines<T extends NamedLine>(lines: readonly T[], catalog: readonly CatalogItem[]): (T & Pick<NamedLine, "printed" | "newItem">)[] {
  const identify = itemIdentifier(catalog);
  const found = lines.map((l) => {
    const quantity = Number(parseLineQuantity(l.quantity) ?? 0);
    const total = parseRiyals(l.lineTotal);
    return identify({
      description: l.description,
      unitMinor: quantity > 0 && total !== null ? Math.round(total / quantity) : null,
      claimed: claimOf(l.knownItem, catalog.length),
    });
  });
  const keyOf = (l: T) => normalizeItem(l.description);
  const names = new Set(catalog.map((c) => normalizeItem(c.name)));
  return lines.map((line, i) => {
    const mine = found[i];
    const outranked = mine && found.some((other, j) => other && j !== i && other.index === mine.index
      && keyOf(lines[j]) !== keyOf(line) && (other.score > mine.score || (other.score === mine.score && j < i && mine.score < 1)));
    /* «أكیاس» بياءٍ فارسيّة هي «أكياس» في العين — فلا تُقيَّد اسماً ثانياً */
    const kept: T = { ...line, description: foldArabicLetters(line.description) };
    delete kept.knownItem;
    if (!mine || outranked) return catalog.length > 0 && !names.has(normalizeItem(kept.description)) ? { ...kept, newItem: true } : kept;
    const name = catalog[mine.index].name;
    return name === line.description.trim() ? kept : { ...kept, description: name, printed: line.description.trim() };
  });
}
