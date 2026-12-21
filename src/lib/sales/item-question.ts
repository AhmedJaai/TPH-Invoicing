/**
 * «كم بعت click ph؟» — أيُّ صنفٍ يقصد، ومتى، وبكم.
 *
 * سُئل المستشارُ عن صنفٍ يُباع منذ شهرٍ فقال «غير موجود»: كانت أداتُه تعطيه أعلى خمسة عشر صنفاً، وما
 * سواها عنده لا وجودَ له. فهنا مطابقةُ الاسم على **كلّ** ما بيع، بحروفه لا برسمه («clickph» و«Click PH»
 * واحد)، وتجميعُ البيع كما يُسأل عنه. خالصٌ بلا قاعدة.
 */
import { hourLabel } from "@/lib/finance/sales-heatmap";
import { businessHourOrder } from "@/lib/finance/performance";
import { formatDay, formatMonth, addDays } from "@/lib/riyadh-time";
import { normalizeArabic, normalizeDigits } from "@/lib/search";
import { WEEKDAY_LABEL, weekdayOf } from "./weekday-habit";

const words = (s: string) => normalizeArabic(normalizeDigits(s)).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const tight = (s: string) => words(s).join("");

/** حرفٌ زائدٌ أو ناقصٌ أو مبدَّل — «mathca» و«matcha». الطولُ دون أربعةٍ لا يُسامَح فيه. */
function near(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const rest = (x: string, y: string) => x.slice(i + 1) === y.slice(i + 1);
  if (a.length === b.length) return rest(a, b) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/**
 * الأصنافُ التي يحتملها النصّ. الاسمُ كما هو يغلب («Matcha» لا يُسأل فيه عن «House Matcha»)، ثمّ ما فيه
 * كلُّ الكلمات، ثمّ ما فيه كلُّها بحرفٍ مختلف. وأكثرُ من واحدٍ يُسأل عنه ولا يُخمَّن.
 */
export function matchSoldItems<T extends { name: string }>(items: readonly T[], asked: string): T[] {
  const want = words(asked);
  if (want.length === 0) return [];
  const exact = items.filter((i) => tight(i.name) === want.join(""));
  if (exact.length > 0) return exact;
  const by = (same: (w: string, x: string) => boolean) => items.filter((i) => {
    const has = words(i.name);
    return want.every((w) => has.some((x) => same(w, x)));
  });
  const whole = by((w, x) => x === w || (w.length >= 3 && x.startsWith(w)));
  if (whole.length > 0) return whole;
  const joined = want.join("");
  const inside = joined.length >= 4 ? items.filter((i) => tight(i.name).includes(joined)) : [];
  return inside.length > 0 ? inside : by(near);
}

export const GROUPS = ["total", "day", "week", "month", "weekday", "hour"] as const;
export type Group = (typeof GROUPS)[number];

/** `count`: طلباتٌ للمقهى كلّه، أو كمّيّةٌ بالمِلّي لصنف. */
export interface SaleCell { day: string; hour: number; count: number; minor: number }

export interface GroupRow { key: string; label: string; count: number; minor: number }

const KEY: Record<Group, (c: SaleCell) => { key: string; label: string }> = {
  total: () => ({ key: "", label: "المجموع" }),
  day: (c) => ({ key: c.day, label: formatDay(c.day) }),
  week: (c) => {
    const from = addDays(c.day, -weekdayOf(c.day));
    return { key: from, label: `أسبوع ${formatDay(from)}` };
  },
  month: (c) => ({ key: c.day.slice(0, 7), label: formatMonth(c.day.slice(0, 7)) }),
  weekday: (c) => ({ key: String(weekdayOf(c.day)), label: WEEKDAY_LABEL[weekdayOf(c.day)] }),
  hour: (c) => ({ key: String(businessHourOrder(c.hour)).padStart(2, "0"), label: hourLabel(c.hour) }),
};

export function groupSales(cells: readonly SaleCell[], group: Group): GroupRow[] {
  const by = new Map<string, GroupRow>();
  for (const c of cells) {
    const k = KEY[group](c);
    const row = by.get(k.key) ?? { ...k, count: 0, minor: 0 };
    row.count += c.count;
    row.minor += c.minor;
    by.set(k.key, row);
  }
  return [...by.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}
