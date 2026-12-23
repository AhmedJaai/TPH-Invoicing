/**
 * القائمة — «ماذا أفعل بكلّ صنف؟».
 *
 * كانت الشاشةُ ترتّب الأصناف بـ**نسبة** الهامش وتقترح رفعَ سعر الكيكة حتى تبلغ كلفتُها ٣٥٪. والنسبةُ تخدع:
 * كيكةٌ هامشُها ٥٨٪ تُبقي أربعةَ عشر ريالاً، وقهوةٌ هامشُها ٨٦٪ تُبقي عشرة. وما يُدفع به الراتبُ والإيجار
 * ريالاتٌ لا نِسَب. فالحكمُ هنا بأمرين: **كم ريالاً يبقى من الواحد** بعد الضريبة ومكوّناته، و**كم يُباع منه**.
 *
 * والبارد والحارّ من المشروب نفسِه صنفٌ واحد: لا يُسقَط الحارُّ من القائمة لأنّه قليل ومكوّناتُه هي هي.
 * دالّةٌ خالصة: المالُ هللاتٌ والكمّيّةُ مِلّي، والقرارُ لصاحب المقهى.
 */
import { netInsideGross } from "@/lib/vat";

export interface MenuItemInput {
  key: string;
  name: string;
  quantityMilli: number;
  /** شاملاً الضريبة، قبل خصم الطلب. */
  salesMinor: number;
  /** كلفةُ مكوّنات ما بيع منه — `null` لا وصفةَ أو مكوّنٌ بلا كلفة. */
  costMinor: number | null;
  /** أوّلُ يومٍ بيع فيه. */
  firstDay: string;
  lastDay: string;
  previousQuantityMilli: number;
  /** مكوّناتُ وصفته بأسمائها — بها يُعرف ما يُشترى له وحده. */
  ingredients: readonly string[];
}

/**
 * `QUIET` قليلٌ ولا يُشترى له شيءٌ وحده: كابتشينو من حليب اللاتيه وبنّه، فإسقاطُه لا يوفّر شيئاً.
 * و`REVIEW` قليلٌ وله ما يُشترى له وحده فيقف في الرفّ أو يفسد.
 */
export type MenuVerdict = "STAR" | "PRICE" | "SHOW" | "QUIET" | "REVIEW" | "NEW" | "UNKNOWN";

export interface MenuFamily {
  key: string;
  name: string;
  /** البارد والحارّ حين يكونان معاً. */
  parts: { name: string; quantityMilli: number }[];
  quantityMilli: number;
  /** ما كان سيُباع منه في أيّامٍ غاب فيها عن البيع (`lib/growth/absence.ts`) — تقديرٌ لا بيع. */
  missedMilli: number;
  previousQuantityMilli: number;
  salesMinor: number;
  costMinor: number | null;
  /** متوسّطُ ما بيع به الواحد شاملاً الضريبة. */
  priceMinor: number;
  /** ما يبقى من الواحد بعد الضريبة ومكوّناته. */
  keepUnitMinor: number | null;
  keepMinor: number | null;
  marginBp: number | null;
  /** ما يُشترى له وحده. */
  own: string[];
  /** كلفتُه أقلُّ من أن تُصدَّق: الوصفةُ ناقصة، فلا يُحكم بها. */
  suspect: boolean;
  verdict: MenuVerdict;
}

export interface MenuView {
  families: MenuFamily[];
  /** متوسّطُ ما يبقى من الصنف المباع، موزوناً بالكمّيّة. */
  averageKeepUnitMinor: number;
  /** فوقه «يُباع كثيراً». */
  popularMilli: number;
  keepMinor: number;
}

/** «يُباع كثيراً» من بلغ ٧٠٪ من متوسّط الأصناف — القاعدةُ المعروفة في هندسة القوائم. */
const POPULAR_SHARE_PCT = 70;
/** لا صنفَ يُباع وكلفتُه دون ٣٪ من سعره إلّا ووصفتُه ناقصة (الكركديه، أرخصُها، نحو ٥٪). */
const SUSPECT_MARGIN_BP = 9_700;
/**
 * أوصفتُه ناقصة؟ — كلفةٌ لا تُصدَّق أمام ما بيع به. القاعدةُ هنا وحدها، وتُسأل حيث يُعرض هامش: كانت
 * «القائمة» تقول «وصفتُه ناقصة» و«المبيعات» تعرض للصنف نفسِه هامشاً ٩٧٫٧٪ (٢٣ ديسمبر ٢٠٢٦).
 */
export const recipeLooksShort = (netMinor: number, costMinor: number | null): boolean =>
  costMinor !== null && netMinor > 0 && (netMinor - costMinor) * 10_000 >= netMinor * SUSPECT_MARGIN_BP;
/** أيّامٌ لا يُحكم قبلها على صنفٍ جديد. */
export const NEW_ITEM_DAYS = 28;

const VARIANT = /^(hot|iced)\s+/i;
export const familyKey = (name: string): string => name.trim().replace(VARIANT, "").replace(/\s+/g, " ").toLowerCase();
/** اسمُ العائلة بلا «حار» و«بارد» — كما يُعرض. */
export const familyName = (name: string): string => { const n = name.trim().replace(VARIANT, ""); return n.charAt(0).toUpperCase() + n.slice(1); };

const perUnit = (minor: number, milli: number) => Math.round((minor * 1000) / milli);

/**
 * @param newSince ما بيع أوّلَ مرّةٍ في هذا اليوم أو بعده «جديد».
 * @param missed ما كان سيُباع من كلّ صنفٍ في غيابه، بمفتاح عائلته. به وبما بيع يُقال «يُباع كثيراً أو قليلاً»:
 *   قهوةٌ غابت ثمانية أيّامٍ من ثمانيةٍ وعشرين ليست صنفاً لا يُطلب. والمالُ يبقى ممّا بيع وحده.
 */
export function buildMenu(items: readonly MenuItemInput[], newSince: string, missed: Readonly<Record<string, number>> = {}): MenuView | null {
  const groups = new Map<string, MenuItemInput[]>();
  for (const i of items) {
    if (i.quantityMilli <= 0) continue;
    const k = familyKey(i.name);
    groups.set(k, [...(groups.get(k) ?? []), i]);
  }
  const users = new Map<string, Set<string>>();
  for (const [key, list] of groups) for (const i of list) for (const g of i.ingredients) users.set(g, (users.get(g) ?? new Set()).add(key));

  const drafts = [...groups].map(([key, list]) => {
    const sum = (f: (i: MenuItemInput) => number) => list.reduce((s, i) => s + f(i), 0);
    const quantityMilli = sum((i) => i.quantityMilli);
    const salesMinor = sum((i) => i.salesMinor);
    const costMinor = list.some((i) => i.costMinor === null) ? null : sum((i) => i.costMinor ?? 0);
    const net = netInsideGross(salesMinor);
    const keepMinor = costMinor === null ? null : net - costMinor;
    const biggest = [...list].sort((a, b) => b.quantityMilli - a.quantityMilli);
    return {
      key, name: list.length > 1 ? familyName(biggest[0].name) : biggest[0].name,
      parts: list.length > 1 ? biggest.map((i) => ({ name: i.name, quantityMilli: i.quantityMilli })) : [],
      quantityMilli, missedMilli: missed[key] ?? 0, previousQuantityMilli: sum((i) => i.previousQuantityMilli), salesMinor, costMinor,
      priceMinor: perUnit(salesMinor, quantityMilli),
      keepMinor, keepUnitMinor: keepMinor === null ? null : perUnit(keepMinor, quantityMilli),
      marginBp: keepMinor === null || net <= 0 ? null : Math.round((keepMinor * 10_000) / net),
      own: [...new Set(list.flatMap((i) => i.ingredients))].filter((g) => users.get(g)?.size === 1),
      suspect: recipeLooksShort(net, costMinor),
      isNew: list.every((i) => i.firstDay >= newSince),
    };
  });
  const known = drafts.filter((d) => d.keepMinor !== null && !d.suspect);
  const sold = known.reduce((s, d) => s + d.quantityMilli, 0);
  if (sold === 0) return null;
  const keepMinor = known.reduce((s, d) => s + (d.keepMinor ?? 0), 0);
  const averageKeepUnitMinor = perUnit(keepMinor, sold);
  const popularMilli = Math.round((sold * POPULAR_SHARE_PCT) / 100 / known.length);

  const families = drafts.map(({ isNew, ...d }): MenuFamily => {
    const popular = d.quantityMilli + d.missedMilli >= popularMilli;
    const rich = d.keepUnitMinor !== null && d.keepUnitMinor >= averageKeepUnitMinor;
    const verdict: MenuVerdict = d.keepUnitMinor === null || d.suspect ? "UNKNOWN" : isNew ? "NEW"
      : popular ? (rich ? "STAR" : "PRICE") : rich ? "SHOW" : d.own.length > 0 ? "REVIEW" : "QUIET";
    return { ...d, verdict };
  }).sort((a, b) => (b.keepMinor ?? -1) - (a.keepMinor ?? -1) || b.salesMinor - a.salesMinor);
  return { families, averageKeepUnitMinor, popularMilli, keepMinor };
}

export interface PriceTrial {
  newPriceMinor: number;
  /** ما يزيد على كلّ واحدٍ بعد الضريبة. */
  extraUnitMinor: number;
  /** في الأسبوع إن لم يترك أحد. */
  weeklyMinor: number;
  /** من كلّ مئة مشترٍ: كم يتركونه فيتعادل الأمر — بنقاط الأساس. */
  breakEvenLossBp: number;
  /** عددُهم في الأسبوع. */
  breakEvenLossMilli: number;
}

/**
 * «أرفع سعرَه ريالاً: ماذا يصير؟» — لا يتنبّأ بمن سيترك، بل يقول كم يجوز أن يترك قبل أن تخسر:
 * الزيادةُ ÷ (ما يبقى بعد الزيادة). والخفضُ (زيادةٌ سالبة) يصير فيه الرقمُ سالباً: كم يلزم أن **يزيد** البيع.
 */
export function priceTrial(i: { priceMinor: number; keepUnitMinor: number; weeklyMilli: number }, stepMinor: number): PriceTrial | null {
  const newPriceMinor = i.priceMinor + stepMinor;
  const extraUnitMinor = netInsideGross(newPriceMinor) - netInsideGross(i.priceMinor);
  const after = i.keepUnitMinor + extraUnitMinor;
  if (after <= 0 || newPriceMinor <= 0) return null;
  const breakEvenLossBp = Math.round((extraUnitMinor * 10_000) / after);
  return {
    newPriceMinor, extraUnitMinor,
    weeklyMinor: Math.round((extraUnitMinor * i.weeklyMilli) / 1000),
    breakEvenLossBp, breakEvenLossMilli: Math.round((i.weeklyMilli * breakEvenLossBp) / 10_000),
  };
}
